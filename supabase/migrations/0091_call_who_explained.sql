-- "Who to call" (5 Dec 2026): the customers worth a phone call now get a Call label on their chat.
--
-- Two new reasons Kito notes (at any temperature, not only "hot"), on an unsold customer chat:
--   described_problem  the customer explained their own problem in their own words
--                      ("hiyo hali ndio napitia", "dalili zilizotajwa ninazo", "korodani moja imekuwa ndogo")
--   asked_help         the customer typed that they want the service or an explanation
--                      ("naomba maelezo", "nahitaji hii huduma", "nisaidie"). The ad's ready-made first
--                      message does not count, and a bare "bei gani?" at the start doesn't either: there
--                      the business first asks what problem they have.
-- These show up straight away (no 2-hour wait), for 7 days after the customer's last message.
-- The 29 Nov buying signals keep their own rules (hot, quiet 2 h – 3 days); either rule is enough.
--
-- "Already called" without tapping anything: each business lists its own words (Settings → How itaOS reads
-- your chats). A message the business sends (any length since 0092) containing one of them, e.g.
-- "Karibu Ndugu ☑️", counts as "called, we talked". Default: ✔️ and ☑️. The customer comes back on the list
-- only after writing again, and not within 48 hours of that call.

alter table public.workspaces
  add column if not exists rule_called_texts text[] not null default array['✔️', '☑️'];
do $$ begin
  alter table public.workspaces add constraint rule_called_texts_max check (cardinality(rule_called_texts) <= 10);
exception when duplicate_object then null; end $$;
comment on column public.workspaces.rule_called_texts is 'A short business message containing one of these means the owner already called this customer (call_candidates).';

-- Loose compare for the "called" words: lower case, no spaces, hyphens or emoji variation selectors
-- ("Karibu ☑️" = "karibu☑").
create or replace function public.called_squash(t text) returns text
language sql immutable set search_path = public as $$
  select regexp_replace(lower(coalesce(t, '')), '[\s\-' || chr(65039) || chr(65038) || ']+', '', 'g')
$$;

-- When the business last sent one of its "called" messages in this chat (null if never).
create or replace function public.called_by_message_at(p_conv uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(m.sent_at)
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.workspaces w on w.id = c.workspace_id
   where m.conversation_id = p_conv and m.direction = 'out' and m.body is not null and length(m.body) <= 160
     and exists (select 1 from unnest(w.rule_called_texts) p
                  where public.called_squash(p) <> ''
                    and strpos(public.called_squash(m.body), public.called_squash(p)) > 0)
$$;
revoke all on function public.called_by_message_at(uuid) from public, anon, authenticated;

drop function if exists public.call_candidates(uuid);
create function public.call_candidates(p_ws uuid)
returns table (
  conversation_id uuid, contact_id uuid, contact_name text, phone text, state text,
  signals text[], quote text, opening text, voice boolean,
  last_in_at timestamptz, last_message_at timestamptz, last_dir text,
  last_outcome text, last_called_at timestamptz, callback_at timestamptz
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_ws) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with base as (
    select c.id cid, c.contact_id, coalesce(nullif(ct.name, ''), ct.wa_id) cname, ct.wa_id,
           c.kito_temp, c.kito_call_signals sig, c.kito_call_quote, c.kito_call_opening,
           c.last_message_at, c.last_dir, c.kito_outcome, c.outcome_override,
           (select max(m.sent_at) from public.messages m where m.conversation_id = c.id and m.direction = 'in') last_in
      from public.conversations c
      join public.contacts ct on ct.id = c.contact_id
     where c.workspace_id = p_ws and not ct.not_customer and not ct.no_calls
       and coalesce(c.kito_party, 'customer') = 'customer'
       and c.last_message_at > now() - interval '30 days'
       and coalesce(c.outcome_override, '') not in ('sold', 'lost')
       and c.kito_outcome is distinct from 'sold'
       and not exists (select 1 from public.orders o where o.conversation_id = c.id and o.status = 'paid')
  ),
  last_call as (
    select distinct on (a.conversation_id) a.conversation_id cid, a.outcome, a.created_at, a.callback_at
      from public.call_activity a
     where a.workspace_id = p_ws
     order by a.conversation_id, a.created_at desc
  ),
  joined as (
    -- The owner's "called" message counts as a call where we talked, unless a result tapped later is newer.
    select b.*,
           case when mc.at is not null and (lc.created_at is null or mc.at > lc.created_at) then 'talked' else lc.outcome end lout,
           greatest(lc.created_at, mc.at) lat,
           case when mc.at is not null and (lc.created_at is null or mc.at > lc.created_at) then null else lc.callback_at end lcb
      from base b
      left join last_call lc on lc.cid = b.cid
      left join lateral (select public.called_by_message_at(b.cid) at) mc on true
  ),
  judged as (
    select j.*,
      -- the new rule: the customer explained their problem or asked for the service
      (j.sig && array['described_problem', 'asked_help'] and j.last_in is not null
        and j.last_in > now() - interval '7 days') explained,
      -- the 29 Nov rule: a hot customer with a buying signal who went quiet
      (j.kito_temp = 'hot' and j.sig && array['asked_payment', 'asked_delivery', 'gave_location', 'bargained', 'bigger_package', 'promised_pay', 'wants_call', 'has_doubts']
        and j.last_in is not null and j.last_in > now() - interval '3 days'
        and (j.last_in <= now() - interval '2 hours' or 'wants_call' = any(j.sig))) buying
      from joined j
  )
  select j.cid, j.contact_id, j.cname, j.wa_id,
         case when j.lout = 'callback' and j.lcb <= now() then 'callback' else 'call' end,
         j.sig, j.kito_call_quote, j.kito_call_opening,
         exists (select 1 from public.messages m where m.conversation_id = j.cid and m.direction = 'in' and m.body like '[voice note] %'),
         j.last_in, j.last_message_at, j.last_dir, j.lout, j.lat, j.lcb
    from judged j
   where
     (j.lout = 'callback' and j.lcb <= now())
     or (
       (j.explained or j.buying)
       and not exists (select 1 from public.follow_up_tasks t where t.conversation_id = j.cid and t.source = 'kito_promise'
                        and t.kind = 'call' and t.status in ('open', 'snoozed') and t.due_at > now())
       and (
         j.lout is null
         or (j.lout = 'callback' and j.lcb <= now())
         or (j.lout = 'no_answer' and j.lat <= now() - interval '4 hours')
         -- talked (a tapped result or the owner's "called" message): back only once the customer writes again,
         -- 48 h on (the 29 Nov buying rule also brings a tapped "talked" back after 48 h)
         or (j.lout = 'talked' and j.lat <= now() - interval '48 hours' and (j.last_in > j.lat or (j.buying and not j.explained)))
         or (j.lout in ('not_interested', 'wrong_number', 'sold') and j.last_in > j.lat and j.lat <= now() - interval '48 hours')
       )
       and not (j.lout = 'callback' and j.lcb > now())
     );
end $$;

revoke all on function public.call_candidates(uuid) from public, anon;
grant execute on function public.call_candidates(uuid) to authenticated;
