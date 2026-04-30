-- 0006_invitation_rpc.sql — Phase 3 §5.3: client landing token lookup.
--
-- Clients open /c/<token> BEFORE they're signed in, so they can't read
-- public.invitations directly (owner-only RLS). This SECURITY DEFINER
-- function exposes just enough to drive the landing UI: the email the
-- invite is bound to, the workspace name + ID, and whether the
-- invitation is still active.
--
-- Returning the email lets us pre-fill the sign-in form so clients
-- can't fat-finger a different address (which would leave them signed
-- in but without workspace access).

create or replace function public.invitation_by_token(invite_token text)
returns table (
  workspace_id   uuid,
  workspace_name text,
  email          text,
  expires_at     timestamptz,
  is_active      boolean
)
language sql
security definer
stable
set search_path = public
as $$
  select
    i.workspace_id,
    w.name as workspace_name,
    i.email,
    i.expires_at,
    (i.revoked_at is null and i.expires_at > now()) as is_active
  from public.invitations i
  join public.workspaces w on w.id = i.workspace_id
  where i.token = invite_token
  limit 1;
$$;

comment on function public.invitation_by_token(text) is
  'Public-readable lookup for the /c/<token> client landing route. SECURITY DEFINER bypasses the owner-only RLS on public.invitations. Returns one row or no rows.';

-- Anyone (including unauthenticated visitors) can call this — it
-- exposes no PII beyond what the inviter typed and the workspace name.
grant execute on function public.invitation_by_token(text) to anon, authenticated;
