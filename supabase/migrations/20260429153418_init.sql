-- 0001_init.sql — Phase 1 Foundation
-- Creates: profiles (mirror of auth.users), workspaces (one per project)
-- Sets up: RLS, owner policies, auto-profile-on-signup trigger, API grants

-- ============================================================================
-- TABLE: profiles
-- One row per authenticated user. Mirrors auth.users (which is read-only).
-- Auto-populated by the on_auth_user_created trigger below.
-- ============================================================================
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  email        text not null,
  display_name text,
  created_at   timestamptz not null default now()
);

comment on table public.profiles is
  'Per-user profile mirroring auth.users. One row per user, created automatically on signup.';

-- ============================================================================
-- TABLE: workspaces
-- One container per project. Owned by exactly one user (the freelancer).
-- Clients gain access in a later migration via invitations.
-- ============================================================================
create table public.workspaces (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  name        text not null,
  staging_url text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index workspaces_owner_id_idx on public.workspaces (owner_id);

comment on table public.workspaces is
  'One workspace per client engagement. Owned by a single freelancer (profiles.id).';

-- Keep updated_at fresh on every UPDATE
create or replace function public.set_updated_at() returns trigger
  language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger workspaces_set_updated_at
  before update on public.workspaces
  for each row execute function public.set_updated_at();

-- ============================================================================
-- TRIGGER: auto-create profile on signup
-- When auth.users gets a new row (magic-link sign-in for an unknown email),
-- mirror it into public.profiles so we can FK against it.
-- ============================================================================
create or replace function public.handle_new_user() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================================
-- ROW-LEVEL SECURITY
-- "Auto RLS" is enabled on the project, so new tables get RLS on by default.
-- We make it explicit here for self-documenting migrations.
-- ============================================================================
alter table public.profiles   enable row level security;
alter table public.workspaces enable row level security;

-- profiles: a user may read and update only their own row.
create policy "profiles: self read"
  on public.profiles for select
  using (auth.uid() = id);

create policy "profiles: self update"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- workspaces: full CRUD by the owner only. Client read access added in 0003.
create policy "workspaces: owner CRUD"
  on public.workspaces for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

-- ============================================================================
-- API GRANTS
-- "Auto-expose new tables" is OFF on this project, so we explicitly grant the
-- API roles access. RLS still gates each request — these grants only allow
-- the request to be considered.
-- ============================================================================
grant select, insert, update, delete on table public.profiles   to authenticated;
grant select, insert, update, delete on table public.workspaces to authenticated;

-- The `anon` role represents unauthenticated requests. Nothing here is anon-readable
-- in MVP (clients gain access only after they auth via magic link), so no grants.
