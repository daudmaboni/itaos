-- 5 Dec 2026: the owner also sends his price message ("… Karibu☑️") after a call, so a "called" word counts
-- in a business message of any length (0091 only counted messages up to 160 characters).
create or replace function public.called_by_message_at(p_conv uuid)
returns timestamptz language sql stable security definer set search_path = public as $$
  select max(m.sent_at)
    from public.messages m
    join public.conversations c on c.id = m.conversation_id
    join public.workspaces w on w.id = c.workspace_id
   where m.conversation_id = p_conv and m.direction = 'out' and m.body is not null
     and exists (select 1 from unnest(w.rule_called_texts) p
                  where public.called_squash(p) <> ''
                    and strpos(public.called_squash(m.body), public.called_squash(p)) > 0)
$$;
revoke all on function public.called_by_message_at(uuid) from public, anon, authenticated;
comment on column public.workspaces.rule_called_texts is 'A business message (any length) containing one of these means the owner already called this customer (call_candidates).';
