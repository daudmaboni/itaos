-- 0095: Ad spend includes VAT and card/mobile-money charges (5 Dec 2026).
--
-- Meta's insights API reports spend before the 18% VAT it adds to the bill in Tanzania, and before the
-- bank / M-Pesa charge on the card top-up. The exact amount taken from the owner's card can't be read
-- from Meta, so each business sets one percentage (default 18 = VAT only; e.g. 20 to include a 2% bank
-- charge) and every spend figure in itaOS includes it.
--
-- How: ad_insights_daily.spend_meta keeps Meta's own number; spend = spend_meta × (1 + pct/100).
-- A trigger keeps them in step on every sync, so every report, Ad money, Kito and admin page that reads
-- `spend` gets the full cost with no other change. Changing the percentage recomputes past days.

alter table public.workspaces
  add column if not exists ad_tax_pct numeric not null default 18
  check (ad_tax_pct >= 0 and ad_tax_pct <= 50);
comment on column public.workspaces.ad_tax_pct is
  'Percent added to Meta ad spend for VAT and card/mobile-money charges (18 = Tanzania VAT only). Every spend figure includes it.';

alter table public.ad_insights_daily add column if not exists spend_meta numeric;
comment on column public.ad_insights_daily.spend_meta is
  'Spend exactly as Meta reports it (before VAT and payment charges). spend = spend_meta × (1 + workspaces.ad_tax_pct/100).';

create or replace function public.ad_spend_with_tax()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_pct numeric;
begin
  -- On insert an older sync may send Meta's figure in spend; take it as spend_meta.
  -- On update spend_meta is the only input: a write to spend alone is ignored (spend is recomputed), because
  -- in an upsert EXCLUDED.spend has already been through this trigger and would be taxed twice.
  if tg_op = 'INSERT' then
    new.spend_meta := coalesce(new.spend_meta, new.spend);
  end if;
  select ad_tax_pct into v_pct from public.workspaces where id = new.workspace_id;
  new.spend := round(coalesce(new.spend_meta, 0) * (1 + coalesce(v_pct, 0) / 100), 4);
  return new;
end $$;
revoke all on function public.ad_spend_with_tax() from public, anon, authenticated;

drop trigger if exists ad_spend_with_tax on public.ad_insights_daily;
create trigger ad_spend_with_tax before insert or update on public.ad_insights_daily
  for each row execute function public.ad_spend_with_tax();

-- When a business changes its percentage, recompute every day it has.
create or replace function public.ad_tax_recompute()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ad_tax_pct is distinct from old.ad_tax_pct then
    -- Touch each row: ad_spend_with_tax recomputes spend from spend_meta with the new percentage.
    update public.ad_insights_daily set spend_meta = spend_meta where workspace_id = new.id;
  end if;
  return new;
end $$;
revoke all on function public.ad_tax_recompute() from public, anon, authenticated;

drop trigger if exists ad_tax_recompute on public.workspaces;
create trigger ad_tax_recompute after update of ad_tax_pct on public.workspaces
  for each row execute function public.ad_tax_recompute();

-- Backfill: today's spend values are Meta's own. Moving them into spend_meta makes the trigger
-- recompute spend with each business's percentage.
update public.ad_insights_daily set spend_meta = spend where spend_meta is null;
