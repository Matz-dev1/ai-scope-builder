-- create_workspace — SECURITY DEFINER RPC for inserting a workspace
-- with owner_id derived authoritatively from the live JWT.
--
-- Why an RPC instead of a plain INSERT:
--   The workspaces INSERT policy is `with check (auth.uid() = owner_id)`.
--   Clients have to send owner_id, and if the local session's user.id
--   ever drifts from the JWT being sent (stale token, refresh race,
--   newly-issued session), the check fails with 42501 "new row violates
--   row-level security policy". The error users hit was exactly this.
--
--   Wrapping the insert in a SECURITY DEFINER function lets us:
--     1. Read auth.uid() server-side from the live JWT (truth)
--     2. Set owner_id = that value, by definition matching
--     3. Bypass the INSERT policy because the function runs as its
--        owner (postgres) which is exempt from RLS
--
--   The function still verifies auth.uid() is non-null so anonymous
--   callers can't create workspaces.

create or replace function public.create_workspace(
  p_name text,
  p_staging_url text default null
)
returns public.workspaces
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_row public.workspaces;
begin
  if v_user is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  insert into public.workspaces (name, staging_url, owner_id)
  values (
    coalesce(nullif(trim(p_name), ''), 'Untitled workspace'),
    nullif(trim(coalesce(p_staging_url, '')), ''),
    v_user
  )
  returning * into v_row;
  return v_row;
end;
$$;

grant execute on function public.create_workspace(text, text) to authenticated;
