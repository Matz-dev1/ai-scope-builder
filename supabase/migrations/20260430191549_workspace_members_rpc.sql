-- 0008_workspace_members_rpc.sql — Phase 3 §5.5: list members of a
-- workspace for the @mention suggestion UI.
--
-- Returns the workspace owner + every distinct invited email that has
-- an active (non-revoked, non-expired) invitation. We resolve invited
-- emails to profile rows when one exists (the client has signed in at
-- least once); otherwise we still expose the email so the freelancer
-- can mention an invitee who hasn't logged in yet.
--
-- SECURITY DEFINER so it can read auth.users / profiles without the
-- owner's view of profile RLS limiting the list. Access is gated by
-- has_workspace_access() at the start: only members of the workspace
-- can call this for that workspace.

create or replace function public.workspace_members(ws uuid)
returns table (
  user_id      uuid,
  email        text,
  display_name text,
  is_owner     boolean
)
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if not public.has_workspace_access(ws) then
    -- Don't expose membership lists to non-members.
    return;
  end if;

  return query
  -- Owner row.
  select
    p.id           as user_id,
    p.email        as email,
    p.display_name as display_name,
    true           as is_owner
  from public.workspaces w
  join public.profiles p on p.id = w.owner_id
  where w.id = ws

  union all

  -- Active invitees, joined to profiles where they exist.
  select
    p.id           as user_id,
    i.email        as email,
    p.display_name as display_name,
    false          as is_owner
  from public.invitations i
  left join public.profiles p on p.email = i.email
  where i.workspace_id = ws
    and i.revoked_at is null
    and i.expires_at > now();
end;
$$;

comment on function public.workspace_members(uuid) is
  'Lists owner + active invitees for a workspace. Used by the @mention picker. SECURITY DEFINER, gated by has_workspace_access at the start.';

grant execute on function public.workspace_members(uuid) to authenticated;
