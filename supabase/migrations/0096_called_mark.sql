-- 6 Dec 2026: "called ☑️" mark in Chats. Every chat the owner has already phoned: either a tapped call result
-- where we reached the customer (talked, callback, sold, not interested), or a business message containing one of
-- the business's "called" words (workspaces.rule_called_texts, e.g. ☑️ ✔️). Same rule as called_by_message_at
-- (0092), done for the whole business at once. A cheap first-character check skips most messages before the
-- full squash compare (Kayani: ~10,000 business messages in 30 days → 0.15 s).
create or replace function public.called_chats(p_ws uuid)
returns table (conversation_id uuid, called_at timestamptz, how text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member(p_ws) then raise exception 'forbidden' using errcode = '42501'; end if;
  return query
  with pat as (
    select coalesce(array_agg(s), '{}') ps, coalesce(array_agg(left(s, 1)), '{}') fs
      from (select public.called_squash(p) s
              from public.workspaces w, unnest(w.rule_called_texts) p
             where w.id = p_ws) x
     where s <> ''
  ),
  by_msg as (
    select m.conversation_id cid, max(m.sent_at) at
      from public.messages m, pat
     where m.workspace_id = p_ws and m.direction = 'out' and m.body is not null
       and m.sent_at > now() - interval '60 days'
       and exists (select 1 from unnest(pat.fs) f where strpos(lower(m.body), f) > 0)
       and exists (select 1 from unnest(pat.ps) s where strpos(public.called_squash(m.body), s) > 0)
     group by 1
  ),
  by_tap as (
    select distinct on (a.conversation_id) a.conversation_id cid, a.created_at at, a.outcome
      from public.call_activity a
     where a.workspace_id = p_ws and a.outcome in ('talked', 'callback', 'sold', 'not_interested')
     order by a.conversation_id, a.created_at desc
  )
  select coalesce(t.cid, b.cid),
         greatest(t.at, b.at),
         case when b.at is not null and (t.at is null or b.at >= t.at) then 'message' else t.outcome end
    from by_tap t
    full join by_msg b on b.cid = t.cid;
end $$;

revoke all on function public.called_chats(uuid) from public, anon;
grant execute on function public.called_chats(uuid) to authenticated;
