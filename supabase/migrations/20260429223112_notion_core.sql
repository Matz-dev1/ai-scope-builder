-- 0002_notion_core.sql — Phase 2: Notion-style content
-- Creates: pages, tasks, comments, files
-- Helper:  is_owner(workspace_id) — used by RLS in this migration and Phase 3.

-- ============================================================================
-- HELPER: is_owner(workspace_id)
-- Returns true if the current auth user owns the given workspace.
-- SECURITY DEFINER: bypasses RLS while doing the lookup so it doesn't
-- recurse into a policy that calls is_owner() on the same row.
-- STABLE: the result doesn't change within a single statement, letting
-- Postgres cache the call.
-- ============================================================================
create or replace function public.is_owner(ws uuid) returns boolean
  language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from public.workspaces
    where id = ws and owner_id = auth.uid()
  );
$$;

-- ============================================================================
-- ENUMS
-- Used by tasks. Adding values later is safe (alter type ... add value).
-- ============================================================================
create type public.task_status   as enum ('idea','agreed','in_progress','review','done');
create type public.task_priority as enum ('low','medium','high');

-- ============================================================================
-- TABLE: pages
-- Notion-style sections inside a workspace (e.g. "Overview", "Tasks",
-- "References"). Drag-drop ordering by `position`.
-- ============================================================================
create table public.pages (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title        text not null default 'Untitled',
  position     integer not null default 0,
  created_at   timestamptz not null default now()
);

create index pages_workspace_id_position_idx on public.pages (workspace_id, position);

comment on table public.pages is
  'Notion-style sections inside a workspace. Reorderable by position.';

-- ============================================================================
-- TABLE: tasks
-- Editable blocks on a page. Description is Tiptap JSON. updated_at is
-- maintained by the set_updated_at trigger created in 0001_init.sql.
-- ============================================================================
create table public.tasks (
  id          uuid primary key default gen_random_uuid(),
  page_id     uuid not null references public.pages (id) on delete cascade,
  title       text not null,
  description jsonb,
  status      public.task_status   not null default 'idea',
  priority    public.task_priority not null default 'medium',
  position    integer not null default 0,
  created_by  uuid references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index tasks_page_id_position_idx on public.tasks (page_id, position);
create index tasks_page_id_status_idx   on public.tasks (page_id, status);

comment on table public.tasks is
  'Editable blocks on a page. Description is Tiptap JSON. Status drives the kanban view.';

create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.set_updated_at();

-- ============================================================================
-- TABLE: comments
-- Polymorphic: a comment hangs off a task, a preview pin, or an AI message.
-- We keep workspace_id denormalized for fast RLS gating without joins.
-- ============================================================================
create table public.comments (
  id           uuid primary key default gen_random_uuid(),
  parent_type  text not null check (parent_type in ('task','pin','ai_message')),
  parent_id    uuid not null,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  author_id    uuid references public.profiles (id),
  body         jsonb not null,
  created_at   timestamptz not null default now()
);

create index comments_parent_idx       on public.comments (parent_type, parent_id, created_at);
create index comments_workspace_id_idx on public.comments (workspace_id);

comment on table public.comments is
  'Threaded comments on tasks, preview pins, or AI messages. Body is Tiptap JSON.';

-- ============================================================================
-- TABLE: files
-- Metadata for files stored in the workspace-files bucket. The actual bytes
-- live in Supabase Storage at <workspace_id>/<file_id>.<ext>.
-- ============================================================================
create table public.files (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  uploaded_by  uuid references public.profiles (id),
  storage_path text not null,
  mime         text,
  size_bytes   bigint,
  created_at   timestamptz not null default now()
);

create index files_workspace_id_idx on public.files (workspace_id);

comment on table public.files is
  'Metadata for uploads in the workspace-files Storage bucket.';

-- ============================================================================
-- ROW-LEVEL SECURITY
-- All four tables: only the workspace owner can see or change anything.
-- Phase 3 will widen these policies to let invited clients read most rows
-- and write comments/pins.
-- ============================================================================
alter table public.pages    enable row level security;
alter table public.tasks    enable row level security;
alter table public.comments enable row level security;
alter table public.files    enable row level security;

-- pages: owner full CRUD, gated by direct workspace_id reference.
create policy "pages: owner CRUD" on public.pages for all
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));

-- tasks: owner full CRUD, joined through pages -> workspaces.
create policy "tasks: owner CRUD" on public.tasks for all
  using (public.is_owner((select p.workspace_id from public.pages p where p.id = page_id)))
  with check (public.is_owner((select p.workspace_id from public.pages p where p.id = page_id)));

-- comments: owner full CRUD; widened in Phase 3.
create policy "comments: owner CRUD" on public.comments for all
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));

-- files: owner full CRUD; widened in Phase 3.
create policy "files: owner CRUD" on public.files for all
  using (public.is_owner(workspace_id))
  with check (public.is_owner(workspace_id));

-- ============================================================================
-- API GRANTS
-- Auto-expose is OFF on this project, so the API roles need explicit grants.
-- RLS gates each request — these grants only allow it to be considered.
-- ============================================================================
grant select, insert, update, delete on table public.pages    to authenticated;
grant select, insert, update, delete on table public.tasks    to authenticated;
grant select, insert, update, delete on table public.comments to authenticated;
grant select, insert, update, delete on table public.files    to authenticated;

-- usage on enums needed by the API to validate input values.
grant usage on type public.task_status   to authenticated;
grant usage on type public.task_priority to authenticated;
