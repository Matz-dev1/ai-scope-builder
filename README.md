# AI Scope Builder

A shared build workspace for freelancers and clients — Notion-style tasks, Word-style comments, a live preview of the work, and an AI co-pilot. All in one link.

> **Status:** Planning complete · Phase 1 (Foundation) starting.

## What it is

One workspace per project. The freelancer organizes the build with Notion-style tasks and rich descriptions. The client gets a permanent link to comment, react, and pin Word-style feedback directly onto a live preview of the page being built. AI sits inside the workspace to help shape ideas — shared with both, plus a private sidekick for the freelancer.

No contracts, no approval gates. The workspace _is_ the work.

## Stack

- **Frontend:** Vue 3 + TypeScript + Vite + Tailwind v4 + Pinia + Vue Router + Tiptap
- **Backend:** Supabase (Postgres + Auth + Realtime + Storage + Edge Functions)
- **AI:** OpenAI gpt-4o-mini
- **Hosting:** Vercel (frontend) + Supabase (backend)

## Documentation

- [Project plan (PDF)](docs/AI_Scope_Builder_Plan_v2.pdf) — vision, MVP, architecture, roadmap
- [Coding plan](docs/CODING_PLAN.md) — step-by-step build guide

## Local development

```bash
npm install
cp .env.example .env.local   # then fill in VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm run dev
```

Dev server pinned to `http://localhost:5173` (`strictPort: true`) so a zombie process on the port fails loudly instead of drifting to `:5174` and quietly orphaning your auth session — see CLAUDE.md.

## Tests (RLS boundaries)

Vitest harness at `tests/rls/boundaries.spec.ts` provisions two real users + two workspaces against the live Supabase project, runs ~12 cross-workspace boundary assertions, and tears the users down. Catches future migrations that accidentally leak data.

```bash
# In .env.test.local (gitignored — *.local covers it):
SUPABASE_SERVICE_ROLE_KEY=<service_role secret from Supabase dashboard>
TEST_USER_PASSWORD=<any strong string>

npm run test:run
```

The service-role key bypasses ALL RLS — treat it like a root password. Never commit. Never paste into screenshots / Discord / shared environments.

## CI

`.github/workflows/ci.yml` runs three jobs on every push to main and every PR:

- `lint` — ESLint + Prettier check
- `build` — `vue-tsc` + Vite production build
- `test` — the RLS suite above

Required GitHub repo secrets (Settings → Secrets and variables → Actions):

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `TEST_USER_PASSWORD`

## License

Private — all rights reserved (until v1 ships).
