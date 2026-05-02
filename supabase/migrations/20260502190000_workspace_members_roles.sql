-- Multi-tier permissions: owner / editor / commenter / viewer.
--
-- Replaces the 2-tier (owner OR invited-commenter) model with a
-- 4-role model. Schema is additive — workspaces.owner_id stays
-- as the single creator-of-record (still referenced by 14 RLS
-- policies and FK cascades). Everyone else is a workspace_members
-- row with an explicit role.
--
-- Compat strategy:
--   - has_role(ws, min_role) checks BOTH workspace_members AND
--     active invitations. Existing invitees (no workspace_members
--     row yet) keep working — their role comes from invitations.role
--     (default 'commenter') until they're explicitly added to
--     workspace_members.
--   - has_workspace_access(ws) similarly accepts membership OR
--     active invitation, so this migration does NOT break any
--     currently-active client.
--
-- Roles map to gates as:
--   owner      → can_admin (Settings, delete, member mgmt)
--   editor     → can_edit  (pages, tasks, snapshots, pins write)
--   commenter  → can_comment (post comments + reactions + uploads)
--   viewer     → read-only

-- ============================================================================
-- 1. workspace_members table
-- ============================================================================
create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'commenter', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_id_idx on public.workspace_members (user_id);

alter table public.workspace_members enable row level security;

-- Read: any workspace member (so the Members table in Settings can
-- show co-members). Includes the owner via has_workspace_access.
create policy "workspace_members: read by access"
  on public.workspace_members for select
  using (public.has_workspace_access(workspace_id));

-- Insert/Update/Delete: owner only. (Future: editors might be able
-- to invite/manage non-editor roles; for now keep tight.)
create policy "workspace_members: owner insert"
  on public.workspace_members for insert
  with check (public.is_owner(workspace_id));
create policy "workspace_members: owner update"
  on public.workspace_members for update
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));
create policy "workspace_members: owner delete"
  on public.workspace_members for delete
  using (public.is_owner(workspace_id));

grant select on public.workspace_members to authenticated;
grant all on public.workspace_members to service_role;

-- Realtime so role changes propagate to open tabs.
alter publication supabase_realtime add table public.workspace_members;

-- ============================================================================
-- 2. invitations.role — what role the invitee gets on accept
-- ============================================================================
alter table public.invitations
  add column role text not null default 'commenter'
  check (role in ('owner', 'editor', 'commenter', 'viewer'));

comment on column public.invitations.role is
  'Role granted on invitation acceptance. Default commenter (matches the previous 2-tier model where invited users could comment).';

-- ============================================================================
-- 3. Backfill — every existing owner gets a workspace_members row
-- ============================================================================
insert into public.workspace_members (workspace_id, user_id, role)
select w.id, w.owner_id, 'owner'
from public.workspaces w
on conflict (workspace_id, user_id) do nothing;

-- ============================================================================
-- 4. Auto-create the owner row on every new workspace insert.
--    Also keeps owner_id in sync as a safety net (the column stays
--    authoritative; this just bookkeeps the membership row).
-- ============================================================================
create or replace function public.workspace_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (workspace_id, user_id) do update set role = 'owner';
  return new;
end;
$$;

create trigger workspaces_owner_membership
  after insert on public.workspaces
  for each row
  execute function public.workspace_owner_membership();

-- ============================================================================
-- 5. Helper rewrites
-- ============================================================================

-- role_rank: ordinal so we can compare with >=. Immutable so
-- planner can inline.
create or replace function public.role_rank(role text) returns int
  language sql immutable
  as $$
  select case role
    when 'owner' then 4
    when 'editor' then 3
    when 'commenter' then 2
    when 'viewer' then 1
    else 0
  end;
$$;

-- has_workspace_access — extended to accept workspace_members
-- membership in addition to owner-or-active-invite.
create or replace function public.has_workspace_access(ws uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select public.is_owner(ws)
    or exists (
      select 1 from public.workspace_members m
      where m.workspace_id = ws and m.user_id = auth.uid()
    )
    or exists (
      select 1
      from public.invitations i
      join public.profiles p on p.id = auth.uid()
      where i.workspace_id = ws
        and i.revoked_at is null
        and i.expires_at > now()
        and i.email = p.email
    );
$$;

-- has_role — true if caller's effective rank in `ws` is >= min_role.
-- Owner is treated as max rank (4) regardless of workspace_members.
create or replace function public.has_role(ws uuid, min_role text) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select public.is_owner(ws)
    or exists (
      select 1 from public.workspace_members m
      where m.workspace_id = ws
        and m.user_id = auth.uid()
        and public.role_rank(m.role) >= public.role_rank(min_role)
    )
    or exists (
      select 1
      from public.invitations i
      join public.profiles p on p.id = auth.uid()
      where i.workspace_id = ws
        and i.revoked_at is null
        and i.expires_at > now()
        and i.email = p.email
        and public.role_rank(i.role) >= public.role_rank(min_role)
    );
$$;

-- Convenience: can_edit / can_comment so policies read clearly.
create or replace function public.can_edit(ws uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select public.has_role(ws, 'editor');
$$;

create or replace function public.can_comment(ws uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select public.has_role(ws, 'commenter');
$$;

-- shares_workspace_with — extend with the workspace_members path so
-- profiles of co-members render across the new "editor" / "viewer"
-- roles too, not just legacy invitees.
create or replace function public.shares_workspace_with(other_user uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select exists (
    -- Both are members of the same workspace.
    select 1
    from public.workspace_members m1
    join public.workspace_members m2 on m1.workspace_id = m2.workspace_id
    where m1.user_id = auth.uid() and m2.user_id = other_user
  )
  or exists (
    -- I'm owner, other is invited (legacy / pre-membership-row case).
    select 1
    from public.workspaces w
    join public.invitations i on i.workspace_id = w.id
    join public.profiles p on p.id = other_user and p.email = i.email
    where w.owner_id = auth.uid()
      and i.revoked_at is null
      and i.expires_at > now()
  )
  or exists (
    -- Other is owner, I'm invited.
    select 1
    from public.workspaces w
    join public.invitations i on i.workspace_id = w.id
    join public.profiles p on p.id = auth.uid() and p.email = i.email
    where w.owner_id = other_user
      and i.revoked_at is null
      and i.expires_at > now()
  );
$$;

-- ============================================================================
-- 6. RLS policy rewrites
--
-- Pages / tasks / preview_pins (writes) / workspace_snapshots:
--   is_owner → can_edit (so editors can edit content).
-- Comments / reactions / files (insert):
--   has_workspace_access → can_comment (so viewers can't post).
--
-- Owner-only stays:
--   workspaces (rename, staging URL, delete)
--   invitations (member management)
--   ai_messages private (owner's scratchpad)
--   files DELETE (owner-or-uploader, kept)
-- ============================================================================

-- pages -----------------------------------------------------------------------
drop policy if exists "pages: owner insert" on public.pages;
drop policy if exists "pages: owner update" on public.pages;
drop policy if exists "pages: owner delete" on public.pages;

create policy "pages: editor insert" on public.pages for insert
  with check (public.can_edit(workspace_id));
create policy "pages: editor update" on public.pages for update
  using (public.can_edit(workspace_id))
  with check (public.can_edit(workspace_id));
create policy "pages: editor delete" on public.pages for delete
  using (public.can_edit(workspace_id));

-- tasks -----------------------------------------------------------------------
drop policy if exists "tasks: owner insert" on public.tasks;
drop policy if exists "tasks: owner update" on public.tasks;
drop policy if exists "tasks: owner delete" on public.tasks;

create policy "tasks: editor insert" on public.tasks for insert
  with check (public.can_edit(workspace_id));
create policy "tasks: editor update" on public.tasks for update
  using (public.can_edit(workspace_id))
  with check (public.can_edit(workspace_id));
create policy "tasks: editor delete" on public.tasks for delete
  using (public.can_edit(workspace_id));

-- workspace_snapshots ---------------------------------------------------------
drop policy if exists "workspace_snapshots: insert by owner" on public.workspace_snapshots;
drop policy if exists "workspace_snapshots: update by owner" on public.workspace_snapshots;
drop policy if exists "workspace_snapshots: delete by owner" on public.workspace_snapshots;

create policy "workspace_snapshots: editor insert" on public.workspace_snapshots for insert
  with check (public.can_edit(workspace_id));
create policy "workspace_snapshots: editor update" on public.workspace_snapshots for update
  using (public.can_edit(workspace_id))
  with check (public.can_edit(workspace_id));
create policy "workspace_snapshots: editor delete" on public.workspace_snapshots for delete
  using (public.can_edit(workspace_id));

-- preview_pins ----------------------------------------------------------------
-- Pins are essentially comments-on-screenshots — keep INSERT permissive
-- (any commenter can pin). UPDATE/DELETE follow can_edit so only editors+
-- can resolve / delete pins. Author-or-owner update was the old rule; this
-- tightens slightly (commenters can't resolve their own pins) but that's
-- the right call — resolution is an editorial decision.
drop policy if exists "preview_pins: update self or owner" on public.preview_pins;
drop policy if exists "preview_pins: delete by owner" on public.preview_pins;

create policy "preview_pins: editor update" on public.preview_pins for update
  using (public.can_edit(workspace_id))
  with check (public.can_edit(workspace_id));
create policy "preview_pins: editor delete" on public.preview_pins for delete
  using (public.can_edit(workspace_id));

-- comments --------------------------------------------------------------------
drop policy if exists "comments: insert by access" on public.comments;
create policy "comments: insert by commenter" on public.comments for insert
  with check (
    public.can_comment(workspace_id)
    and author_id = auth.uid()
  );

-- reactions -------------------------------------------------------------------
-- The original policy joined to comments to gate by has_workspace_access.
-- Tighten the insert path to require can_comment so viewers can't add
-- reactions either.
drop policy if exists "reactions: insert as self" on public.reactions;
create policy "reactions: insert by commenter" on public.reactions for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.comments c
      where c.id = comment_id
        and public.can_comment(c.workspace_id)
    )
  );

-- files -----------------------------------------------------------------------
-- INSERT: was has_workspace_access — tighten to can_comment so viewers
-- can't drop files. UPDATE/DELETE rules stay (owner / owner-or-uploader).
drop policy if exists "files: insert by access" on public.files;
create policy "files: insert by commenter" on public.files for insert
  with check (
    public.can_comment(workspace_id)
    and uploaded_by = auth.uid()
  );

-- ============================================================================
-- 7. Extend the workspace_members(ws) RPC
--    Add `role` to the return shape so the @mention picker AND the
--    new perm computeds + Members table can read role from one source.
--    Source priority for each row:
--      a. workspace_members table (authoritative — has the explicit role)
--      b. Active invitations whose email isn't in workspace_members
--         (legacy invitees; role comes from invitations.role)
--    The old "owner row from workspaces.owner_id" branch is dropped
--    because the migration backfills owners into workspace_members
--    + the new trigger keeps that in sync.
--
--    DROP first because Postgres won't let CREATE OR REPLACE change a
--    function's return shape (we're adding the `role` column to the
--    return table). 42P13 if you skip this.
-- ============================================================================
drop function if exists public.workspace_members(uuid);

create or replace function public.workspace_members(ws uuid)
returns table (
  user_id      uuid,
  email        text,
  display_name text,
  is_owner     boolean,
  role         text
)
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if not public.has_workspace_access(ws) then
    return;
  end if;

  return query
  -- Members table (authoritative).
  select
    p.id           as user_id,
    p.email        as email,
    p.display_name as display_name,
    (m.role = 'owner') as is_owner,
    m.role         as role
  from public.workspace_members m
  join public.profiles p on p.id = m.user_id
  where m.workspace_id = ws

  union all

  -- Active invitees not yet in workspace_members.
  select
    p.id           as user_id,
    i.email        as email,
    p.display_name as display_name,
    false          as is_owner,
    i.role         as role
  from public.invitations i
  left join public.profiles p on p.email = i.email
  where i.workspace_id = ws
    and i.revoked_at is null
    and i.expires_at > now()
    and not exists (
      select 1 from public.workspace_members m2
      where m2.workspace_id = ws
        and m2.user_id = p.id
    );
end;
$$;
