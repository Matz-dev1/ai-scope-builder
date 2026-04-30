-- 0005_client_layer.sql — Phase 3 §5.1
-- The foundation for client collaboration:
--   * invitations + reactions tables
--   * has_workspace_access() — gates client reads via active invitations
--   * shares_workspace_with() — gates profile reads so display names work
--     between owner ↔ client without exposing all profiles
--   * Rewrites all Phase 1-2 RLS policies from owner-only to access-aware
--   * Rewrites Storage policies so invited clients can also upload refs

-- ============================================================================
-- TABLE: invitations
-- One row per outstanding/active client invite.
--
-- email is required (NOT NULL) so RLS can match the redeeming user by
-- email after they sign in via magic link. Tokens are URL-safe random
-- strings generated client-side via nanoid; revoked_at = soft-delete.
-- ============================================================================
create table public.invitations (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email        text not null,
  token        text not null unique,
  expires_at   timestamptz not null default (now() + interval '30 days'),
  revoked_at   timestamptz,
  created_by   uuid references public.profiles (id),
  created_at   timestamptz not null default now()
);

create index invitations_workspace_email_idx on public.invitations (workspace_id, email);
create index invitations_token_idx           on public.invitations (token);

comment on table public.invitations is
  'Active client invitations. has_workspace_access(ws) treats anyone with an unrevoked, unexpired row whose email matches their auth email as a member of that workspace.';

-- ============================================================================
-- TABLE: reactions
-- Lightweight emoji reactions on comments. Composite PK enforces one
-- emoji per (comment, user, emoji) triple.
-- ============================================================================
create table public.reactions (
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  emoji      text not null,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id, emoji)
);

comment on table public.reactions is
  'Per-user emoji reactions on comments. Composite PK enforces one emoji per user per comment.';

-- ============================================================================
-- HELPER: has_workspace_access(ws)
-- True iff the current user owns the workspace OR has an unrevoked,
-- unexpired invitation by email. Used by every Phase 3+ RLS read policy.
--
-- security definer + stable: bypasses RLS while looking up invitations
-- (so policies that depend on this function don't recurse), and the
-- result is constant within a single statement.
-- ============================================================================
create or replace function public.has_workspace_access(ws uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select public.is_owner(ws)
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

-- ============================================================================
-- HELPER: shares_workspace_with(other_user)
-- True iff the current user shares at least one workspace with `other_user`
-- (one is owner, the other has an active invitation). Used by profile
-- RLS so display names render in comments between owner and client
-- without opening up all profiles to all authenticated users.
--
-- (Client ↔ client visibility is rare in our model; deferred to a
-- future migration if it becomes a real use case.)
-- ============================================================================
create or replace function public.shares_workspace_with(other_user uuid) returns boolean
  language sql security definer stable
  set search_path = public as $$
  select exists (
    -- I'm owner, other is invited
    select 1
    from public.workspaces w
    join public.invitations i on i.workspace_id = w.id
    join public.profiles p on p.id = other_user and p.email = i.email
    where w.owner_id = auth.uid()
      and i.revoked_at is null
      and i.expires_at > now()
  )
  or exists (
    -- Other is owner, I'm invited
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
-- RLS REWRITES — workspaces, pages, tasks, comments, files
-- Drop the owner-only policies introduced in 0001/0002 and replace each
-- with read-by-access + write-by-owner pairs.
-- ============================================================================

-- workspaces -----------------------------------------------------------------
drop policy "workspaces: owner CRUD" on public.workspaces;

create policy "workspaces: read by access" on public.workspaces for select
  using (public.has_workspace_access(id));
create policy "workspaces: owner insert" on public.workspaces for insert
  with check (auth.uid() = owner_id);
create policy "workspaces: owner update" on public.workspaces for update
  using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "workspaces: owner delete" on public.workspaces for delete
  using (auth.uid() = owner_id);

-- pages ----------------------------------------------------------------------
drop policy "pages: owner CRUD" on public.pages;

create policy "pages: read by access" on public.pages for select
  using (public.has_workspace_access(workspace_id));
create policy "pages: owner insert" on public.pages for insert
  with check (public.is_owner(workspace_id));
create policy "pages: owner update" on public.pages for update
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));
create policy "pages: owner delete" on public.pages for delete
  using (public.is_owner(workspace_id));

-- tasks (workspace_id reached via the page → workspace lookup) ---------------
drop policy "tasks: owner CRUD" on public.tasks;

create policy "tasks: read by access" on public.tasks for select
  using (public.has_workspace_access(
    (select p.workspace_id from public.pages p where p.id = page_id)
  ));
create policy "tasks: owner insert" on public.tasks for insert
  with check (public.is_owner(
    (select p.workspace_id from public.pages p where p.id = page_id)
  ));
create policy "tasks: owner update" on public.tasks for update
  using (public.is_owner(
    (select p.workspace_id from public.pages p where p.id = page_id)
  ))
  with check (public.is_owner(
    (select p.workspace_id from public.pages p where p.id = page_id)
  ));
create policy "tasks: owner delete" on public.tasks for delete
  using (public.is_owner(
    (select p.workspace_id from public.pages p where p.id = page_id)
  ));

-- comments -------------------------------------------------------------------
-- Read by anyone with workspace access. Insert by anyone with access AS
-- THEMSELVES (author_id = auth.uid()). Edit/delete by author only.
drop policy "comments: owner CRUD" on public.comments;

create policy "comments: read by access" on public.comments for select
  using (public.has_workspace_access(workspace_id));
create policy "comments: insert by access" on public.comments for insert
  with check (
    public.has_workspace_access(workspace_id)
    and author_id = auth.uid()
  );
create policy "comments: author update" on public.comments for update
  using (author_id = auth.uid())
  with check (author_id = auth.uid());
create policy "comments: author delete" on public.comments for delete
  using (author_id = auth.uid());

-- files ----------------------------------------------------------------------
-- Clients can upload reference materials. Only the workspace owner OR
-- the original uploader can delete (so a client can clean up their own
-- accidental uploads but can't delete the freelancer's deliverables).
drop policy "files: owner CRUD" on public.files;

create policy "files: read by access" on public.files for select
  using (public.has_workspace_access(workspace_id));
create policy "files: insert by access" on public.files for insert
  with check (
    public.has_workspace_access(workspace_id)
    and uploaded_by = auth.uid()
  );
create policy "files: owner update" on public.files for update
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));
create policy "files: owner or uploader delete" on public.files for delete
  using (
    public.is_owner(workspace_id)
    or uploaded_by = auth.uid()
  );

-- profiles -------------------------------------------------------------------
-- Tightening from "self read" to "self read + workspace co-member read"
-- so display names render in comments without leaking all profiles to
-- every authenticated user.
drop policy "profiles: self read"   on public.profiles;
drop policy "profiles: self update" on public.profiles;

create policy "profiles: self or co-member read" on public.profiles for select
  using (
    auth.uid() = id
    or public.shares_workspace_with(id)
  );
create policy "profiles: self update" on public.profiles for update
  using (auth.uid() = id) with check (auth.uid() = id);

-- ============================================================================
-- RLS for new tables
-- ============================================================================

-- invitations: owner-only. Clients never list invitations directly —
-- token redemption goes through a future SECURITY DEFINER RPC.
alter table public.invitations enable row level security;

create policy "invitations: owner read"   on public.invitations for select
  using (public.is_owner(workspace_id));
create policy "invitations: owner insert" on public.invitations for insert
  with check (public.is_owner(workspace_id) and created_by = auth.uid());
create policy "invitations: owner update" on public.invitations for update
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));
create policy "invitations: owner delete" on public.invitations for delete
  using (public.is_owner(workspace_id));

-- reactions: read by anyone with access to the parent comment's workspace,
-- insert as self, delete own.
alter table public.reactions enable row level security;

create policy "reactions: read by access" on public.reactions for select
  using (public.has_workspace_access(
    (select c.workspace_id from public.comments c where c.id = comment_id)
  ));
create policy "reactions: insert as self" on public.reactions for insert
  with check (
    user_id = auth.uid()
    and public.has_workspace_access(
      (select c.workspace_id from public.comments c where c.id = comment_id)
    )
  );
create policy "reactions: delete own" on public.reactions for delete
  using (user_id = auth.uid());

-- ============================================================================
-- STORAGE: rewrite workspace-files policies for client access
-- Drop the owner-only versions from 0003 and replace with access-aware
-- versions. Read + insert open to anyone with workspace access; update +
-- delete restricted to the workspace owner OR the uploader (storage
-- objects record the uploading auth.uid() in storage.objects.owner).
-- ============================================================================
drop policy "workspace-files: owner read"   on storage.objects;
drop policy "workspace-files: owner insert" on storage.objects;
drop policy "workspace-files: owner update" on storage.objects;
drop policy "workspace-files: owner delete" on storage.objects;

create policy "workspace-files: read by access"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and public.has_workspace_access(((storage.foldername(name))[1])::uuid)
  );

create policy "workspace-files: insert by access"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'workspace-files'
    and public.has_workspace_access(((storage.foldername(name))[1])::uuid)
  );

create policy "workspace-files: owner or uploader update"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and (
      public.is_owner(((storage.foldername(name))[1])::uuid)
      or owner = auth.uid()
    )
  )
  with check (
    bucket_id = 'workspace-files'
    and (
      public.is_owner(((storage.foldername(name))[1])::uuid)
      or owner = auth.uid()
    )
  );

create policy "workspace-files: owner or uploader delete"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'workspace-files'
    and (
      public.is_owner(((storage.foldername(name))[1])::uuid)
      or owner = auth.uid()
    )
  );

-- ============================================================================
-- API GRANTS (auto-expose is OFF on this project)
-- ============================================================================
grant select, insert, update, delete on table public.invitations to authenticated;
grant select, insert,         delete on table public.reactions   to authenticated;
