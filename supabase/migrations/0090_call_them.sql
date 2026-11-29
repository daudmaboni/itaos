-- "Call them" (29 Nov 2026): the hot customers a phone call could close now.
-- Kito already labels hot / warm / cold. On a hot, unsold chat it now also notes WHICH buying signals the customer
-- gave (asked how to pay, asked about delivery, gave a location, bargained, bigger package, promised to pay,
-- asked to be called, has doubts), the customer's own words for the strongest one, and an opening line for the call.
-- Fixed rules here (not the AI) decide who shows up and when:
--   hot + at least one signal + the customer went quiet 2 h – 3 days ago (no wait if they asked to be called),
--   never: already paid, marked lost/sold, not a customer, asked not to be called, a call promise with a later time,
--   or called recently (no answer: try again after 4 h; anything else: 48 h, until they write again).
--   A callback the owner booked shows up when it's due, whatever the label.
-- Calling is always manual (the phone's dialer). Only a recorded result counts as a call (call_activity).

alter table public.conversations
  add column if not exists kito_call_signals text[] not null default '{}',
  add column if not exists kito_call_quote text,
  add column if not exists kito_call_opening text;

alter table public.contacts
  add column if not exists no_calls boolean not null default false;

create table if not exists public.call_activity (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  outcome text not null check (outcome in ('sold', 'talked', 'callback', 'no_answer', 'not_interested', 'wrong_number')),
  callback_at timestamptz,
  note text check (char_length(note) <= 500),
  signals text[] not null default '{}',   -- what Kito saw when the owner called: lets us measure which signals close
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (outcome <> 'callback' or callback_at is not null)
);
create index if not exists call_activity_conv_idx on public.call_activity(conversation_id, created_at desc);
create index if not exists call_activity_ws_idx on public.call_activity(workspace_id, created_at desc);

alter table public.call_activity enable row level security;
drop policy if exists call_read on public.call_activity;
create policy call_read on public.call_activity for select using (public.is_member(workspace_id));
drop policy if exists call_insert on public.call_activity;
create policy call_insert on public.call_activity for insert with check (
  public.can_edit(workspace_id) and created_by = auth.uid()
  and exists (select 1 from public.conversations c where c.id = conversation_id and c.workspace_id = call_activity.workspace_id)
);
-- No update or delete from the app: a wrong result is fixed by recording the right one (the newest counts).
grant select, insert on public.call_activity to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.call_activity; exception when duplicate_object then null; when undefined_object then null; end;
end $$;

-- "Don't call this customer": editors only, and only for contacts in their own business.
create or replace function public.set_no_calls(p_contact uuid, p_value boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_ws uuid;
begin
  select workspace_id into v_ws from public.contacts where id = p_contact;
  if v_ws is null or not public.can_edit(v_ws) then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.contacts set no_calls = p_value where id = p_contact;
end $$;
revoke all on function public.set_no_calls(uuid, boolean) from public, anon;
grant execute on function public.set_no_calls(uuid, boolean) to authenticated;

create or replace function public.call_candidates(p_ws uuid)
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
    select b.*, lc.outcome lout, lc.created_at lat, lc.callback_at lcb
      from base b left join last_call lc on lc.cid = b.cid
  )
  select j.cid, j.contact_id, j.cname, j.wa_id,
         case when j.lout = 'callback' and j.lcb <= now() then 'callback' else 'call' end,
         j.sig, j.kito_call_quote, j.kito_call_opening,
         exists (select 1 from public.messages m where m.conversation_id = j.cid and m.direction = 'in' and m.body like '[voice note] %'),
         j.last_in, j.last_message_at, j.last_dir, j.lout, j.lat, j.lcb
    from joined j
   where
     -- a callback the owner booked, now due (shown whatever Kito's label says)
     (j.lout = 'callback' and j.lcb <= now())
     or (
       j.kito_temp = 'hot' and cardinality(j.sig) > 0 and j.last_in is not null
       and j.last_in > now() - interval '3 days'
       and (j.last_in <= now() - interval '2 hours' or 'wants_call' = any(j.sig))
       -- the customer asked to be called at a later time: the promise reminder handles it then
       and not exists (select 1 from public.follow_up_tasks t where t.conversation_id = j.cid and t.source = 'kito_promise'
                        and t.kind = 'call' and t.status in ('open', 'snoozed') and t.due_at > now())
       and (
         j.lout is null
         or (j.lout = 'callback' and j.lcb <= now())
         or (j.lout = 'no_answer' and j.lat <= now() - interval '4 hours')
         or (j.lout in ('talked') and j.lat <= now() - interval '48 hours')
         -- not interested / wrong number / said sold: only again once the customer writes after that call
         or (j.lout in ('not_interested', 'wrong_number', 'sold') and j.last_in > j.lat and j.lat <= now() - interval '48 hours')
       )
       and not (j.lout = 'callback' and j.lcb > now())
     );
end $$;

revoke all on function public.call_candidates(uuid) from public, anon;
grant execute on function public.call_candidates(uuid) to authenticated;
