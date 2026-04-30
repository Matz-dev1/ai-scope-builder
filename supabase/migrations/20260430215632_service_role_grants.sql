-- 0009_service_role_grants.sql — Phase 3 §5.6 fix.
--
-- The `service_role` is what Edge Functions use when they call
-- createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY). It bypasses
-- RLS but, on this project (where "auto-expose new tables" is OFF),
-- still needs explicit table-level GRANTs.
--
-- We hadn't granted service_role any access yet, so the notify Edge
-- Function couldn't read profiles to resolve mention IDs to emails.
-- Adds privileges on every public.* table the function might read.
-- Idempotent — re-grants are no-ops.

grant select, insert, update, delete on table public.profiles    to service_role;
grant select, insert, update, delete on table public.workspaces  to service_role;
grant select, insert, update, delete on table public.pages       to service_role;
grant select, insert, update, delete on table public.tasks       to service_role;
grant select, insert, update, delete on table public.comments    to service_role;
grant select, insert, update, delete on table public.files       to service_role;
grant select, insert, update, delete on table public.invitations to service_role;
grant select, insert,         delete on table public.reactions   to service_role;

-- Default privileges for FUTURE public tables: any new table we create
-- will automatically have these grants applied to service_role. Saves
-- us from having to remember in every migration.
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
