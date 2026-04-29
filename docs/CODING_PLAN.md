# AI Scope Builder — Coding Plan

A step-by-step build plan derived from `AI_Scope_Builder_Plan_v2.pdf`. Follow top to bottom — each section is independently shippable.

**Stack:** Vue 3 + TypeScript + Vite + Tailwind v4 + Pinia + Vue Router + Tiptap + Supabase (Postgres / Auth / Realtime / Storage / Edge Functions) + OpenAI gpt-4o-mini + Vercel.

**Working name:** AI Scope Builder (rename later).

---

## 0 · Prerequisites

Install / sign up before starting:

| Tool | Why | Notes |
|------|-----|-------|
| Node.js LTS (≥ 20) | Vite, Vue, dev server | `nvm use --lts` |
| Git + GitHub account | Source control, CI, Vercel hooks | Use SSH keys |
| Supabase account | DB, auth, realtime, storage | Free tier is fine |
| Supabase CLI | Local dev + migrations | Use `npx supabase ...` — do **not** `npm i -g` (deprecated on Windows) |
| Vercel account | Frontend hosting + preview URLs | Connect to GitHub |
| OpenAI API key | AI features (Phase 4) | Set hard spend cap on the account |
| Resend account (Phase 3+) | Transactional email | Free tier covers dev |
| VS Code + Volar extension | Vue 3 + TS DX | Disable Vetur if installed |

---

## 1 · GitHub Setup

### 1.1 Create the repo
```bash
gh repo create ai-scope-builder --private --clone
cd ai-scope-builder
```

### 1.2 `.gitignore`
```gitignore
# Dependencies
node_modules
.pnpm-store

# Build outputs
dist
dist-ssr
*.local

# Env
.env
.env.*.local

# IDE
.vscode/*
!.vscode/extensions.json
.idea
.DS_Store

# Supabase
.supabase
supabase/.branches
supabase/.temp
```

### 1.3 README skeleton
Minimal `README.md` — title, one-line pitch, dev quickstart (`npm i && npm run dev`), link to `CODING_PLAN.md` and `AI_Scope_Builder_Plan_v2.pdf`. Expand at the end of each phase.

### 1.4 Branch strategy
- `main` — protected, always deployable.
- `feature/<short-name>` — one per phase or sub-segment.
- PRs squash-merge to `main`. No long-lived `dev` branch — keeps scope honest.

### 1.5 Branch protection (Settings → Branches → main)
- Require PR before merge.
- Require status checks: `lint`, `typecheck`, `test` (set up in 1.7).
- Disallow force-push.

### 1.6 PR + Issue templates

`.github/pull_request_template.md`:
```markdown
## What
<!-- one-line summary -->

## Why
<!-- which phase/section in CODING_PLAN.md -->

## How to test
- [ ] step 1
- [ ] step 2

## Screenshots
```

`.github/ISSUE_TEMPLATE/bug.md` and `feature.md` — keep these short.

### 1.7 GitHub Actions — `.github/workflows/ci.yml`
```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]

jobs:
  ci:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: lts/*
          cache: npm
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm run test -- --run
      - run: npm run build
```

### 1.8 Vercel integration
- Connect the GitHub repo in Vercel dashboard.
- Framework preset: **Vite**.
- Environment variables (set per environment):
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
- Auto-deploys: `main` → production, every PR → preview URL.

### 1.9 GitHub secrets (Settings → Secrets → Actions)
Only what CI needs. Application secrets (`OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE`) live on Supabase, **not** in GitHub.

### 1.10 First commit
```bash
git checkout -b chore/init
git add .gitignore README.md .github/ CODING_PLAN.md
git commit -m "chore: bootstrap repo"
gh pr create --fill && gh pr merge --squash
```

---

## 2 · Project Setup

### 2.1 Scaffold
```bash
npm create vite@latest . -- --template vue-ts
npm i
```

### 2.2 Core dependencies
```bash
# State + routing
npm i pinia vue-router

# Supabase client (CLI is invoked via npx, not installed globally)
npm i @supabase/supabase-js
npm i -D supabase

# Tailwind v4
npm i -D tailwindcss @tailwindcss/vite

# Tiptap (rich text editor)
npm i @tiptap/vue-3 @tiptap/pm @tiptap/starter-kit \
      @tiptap/extension-placeholder @tiptap/extension-mention

# Drag-drop for tasks
npm i vue-draggable-plus

# Utility
npm i clsx date-fns nanoid

# Dev tooling
npm i -D eslint @vue/eslint-config-typescript eslint-plugin-vue \
        prettier eslint-config-prettier \
        vitest @vue/test-utils jsdom \
        @types/node \
        husky lint-staged
```

### 2.3 Tailwind v4 setup
`vite.config.ts`:
```ts
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
})
```

`src/assets/main.css`:
```css
@import "tailwindcss";

/* Design tokens */
@theme {
  --color-brand: #7c3aed;
  --color-ink: #0f172a;
  --color-muted: #64748b;
}
```

### 2.4 ESLint + Prettier
`.eslintrc.cjs`:
```js
module.exports = {
  root: true,
  extends: [
    'plugin:vue/vue3-recommended',
    '@vue/eslint-config-typescript',
    'prettier',
  ],
  rules: {
    'vue/multi-word-component-names': 'off',
  },
}
```

`.prettierrc`:
```json
{ "semi": false, "singleQuote": true, "printWidth": 100 }
```

### 2.5 Husky + lint-staged
```bash
npx husky init
echo "npx lint-staged" > .husky/pre-commit
```

`package.json`:
```json
{
  "lint-staged": {
    "*.{ts,vue}": ["eslint --fix", "prettier --write"],
    "*.{md,json,css}": ["prettier --write"]
  },
  "scripts": {
    "lint": "eslint . --ext .ts,.vue",
    "typecheck": "vue-tsc --noEmit",
    "test": "vitest"
  }
}
```

### 2.6 Folder structure
```
src/
  assets/           # css, static
  components/
    ui/             # primitives: Button, Input, Modal
    workspace/      # WorkspaceShell, Sidebar, PageNav
    tasks/          # TaskList, TaskCard, TaskDetail
    comments/       # CommentThread, CommentInput
    preview/        # LivePreview, PinOverlay, PinSidebar
    ai/             # ChatPanel, MessageBubble
  composables/      # useAuth, useWorkspace, useRealtime, useAi
  stores/           # auth, workspace, ui (Pinia)
  lib/
    supabase.ts     # client singleton
    types.ts        # generated DB types
    pins.ts         # selector capture / restore logic
  router/
    index.ts
    guards.ts       # auth + role checks
  views/
    auth/           # LoginView, AuthCallbackView
    dashboard/      # DashboardView
    workspace/      # WorkspaceView (router outlet for pages)
    client/         # ClientWorkspaceView
  App.vue
  main.ts
supabase/
  migrations/       # SQL files
  functions/        # Edge Functions (Deno)
  seed.sql
```

### 2.7 Environment files
`.env.example` (commit this):
```
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

`.env.local` (gitignored): real values from Supabase dashboard.

### 2.8 Supabase client — `src/lib/supabase.ts`
```ts
import { createClient } from '@supabase/supabase-js'
import type { Database } from './types'

export const supabase = createClient<Database>(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
)
```

### 2.9 Supabase CLI init
The CLI is in `devDependencies` (from §2.2), so invoke it via `npx`:
```bash
npx supabase init                       # creates supabase/ folder
npx supabase link --project-ref <REF>   # REF is in your Supabase dashboard URL
npx supabase db pull                    # only if you've already created tables in the dashboard
```

### 2.10 Type generation script
`package.json`:
```json
{
  "scripts": {
    "db:types": "supabase gen types typescript --linked > src/lib/types.ts"
  }
}
```
Run after every migration.

### 2.11 Pinia + Router wiring — `src/main.ts`
```ts
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './assets/main.css'

createApp(App).use(createPinia()).use(router).mount('#app')
```

**Acceptance for Phase 0/1/2:**
- `npm run dev` shows a styled Vue page on `localhost:5173`.
- `npm run build && npm run preview` works.
- ESLint and TypeScript pass with zero errors.
- A push to a feature branch opens a Vercel preview URL.

---

## 3 · Phase 1 — Foundation

**Goal:** Authenticated freelancers can create empty workspaces and see them in a dashboard.

**Estimate:** ~3–5 days solo.

### 3.1 Supabase project setup
- Create a new Supabase project (region close to you).
- Auth → Providers → enable **Email** with **Magic Link** flow only.
- Auth → URL Configuration → add `http://localhost:5173` and your Vercel preview/prod domains.

### 3.2 First migration — `supabase/migrations/0001_init.sql`
```sql
-- users mirror table (Supabase auth.users is read-only via RLS)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  created_at timestamptz default now()
);

-- workspaces
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  staging_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- auto-create profile on signup
create or replace function public.handle_new_user() returns trigger as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end; $$ language plpgsql security definer;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- RLS
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;

create policy "profiles: self read" on public.profiles
  for select using (auth.uid() = id);

create policy "workspaces: owner CRUD" on public.workspaces
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
```

Apply: `supabase db push` (or `supabase migration up` locally first).

### 3.3 Auth flow

**`src/composables/useAuth.ts`**
- `signInWithMagicLink(email)` → `supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: '/auth/callback' } })`
- `signOut()`
- `onAuthChange()` — Pinia store reflects current user.

**`src/stores/auth.ts`** (Pinia)
- `user: User | null`, `loading: boolean`
- Initialize on app mount: `supabase.auth.getSession()` then `onAuthStateChange`.

### 3.4 Auth views
- `views/auth/LoginView.vue` — email input + "Send link" button. Show "check your inbox" state.
- `views/auth/AuthCallbackView.vue` — `supabase.auth.exchangeCodeForSession(code)` then redirect to `/`.

### 3.5 Router with guards — `src/router/index.ts`
```ts
const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: LoginView, meta: { public: true } },
    { path: '/auth/callback', component: AuthCallbackView, meta: { public: true } },
    { path: '/', component: DashboardView, meta: { requiresAuth: true } },
    { path: '/w/:id', component: WorkspaceView, meta: { requiresAuth: true } },
    { path: '/c/:token', component: ClientWorkspaceView, meta: { public: true } }, // Phase 3
  ],
})

router.beforeEach((to) => {
  const auth = useAuthStore()
  if (to.meta.requiresAuth && !auth.user) return '/login'
})
```

### 3.6 Dashboard
**`views/dashboard/DashboardView.vue`**
- Lists workspaces owned by current user (`select * from workspaces order by updated_at desc`).
- "New workspace" modal: name + optional staging URL → `insert`.
- Each card links to `/w/:id`.

### 3.7 Workspace shell
**`views/workspace/WorkspaceView.vue`**
- Loads workspace by `:id`. 404 if not found / not owned.
- Layout: sidebar (left, 220px) + main (flex). Sidebar empty for now (filled in Phase 2).
- Header: workspace name (editable), staging URL input, settings cog.

### 3.8 Acceptance criteria
- Sign up via magic link → land on empty dashboard.
- Create a workspace → see it on the dashboard.
- Click it → workspace shell renders with header + empty sidebar.
- Refresh page → still authenticated.
- RLS verified: paste another user's workspace ID into the URL → 404, not data.

---

## 4 · Phase 2 — Notion Core

**Goal:** Workspace feels like a Notion page: pages in the sidebar, draggable tasks with rich descriptions and threaded comments. File uploads work.

**Estimate:** ~7–10 days solo.

### 4.1 Migration — `supabase/migrations/0002_notion_core.sql`
```sql
create table public.pages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null default 'Untitled',
  position integer not null default 0,
  created_at timestamptz default now()
);

create type task_status as enum ('idea','agreed','in_progress','review','done');
create type task_priority as enum ('low','medium','high');

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  page_id uuid not null references public.pages(id) on delete cascade,
  title text not null,
  description jsonb,                 -- Tiptap JSON
  status task_status default 'idea',
  priority task_priority default 'medium',
  position integer not null default 0,
  created_by uuid references public.profiles(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  parent_type text not null check (parent_type in ('task','pin','ai_message')),
  parent_id uuid not null,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  author_id uuid references public.profiles(id),
  body jsonb not null,               -- Tiptap JSON
  created_at timestamptz default now()
);
create index on public.comments (parent_type, parent_id);

create table public.files (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  uploaded_by uuid references public.profiles(id),
  storage_path text not null,
  mime text,
  size_bytes bigint,
  created_at timestamptz default now()
);

-- RLS
alter table public.pages enable row level security;
alter table public.tasks enable row level security;
alter table public.comments enable row level security;
alter table public.files enable row level security;

-- Helper: is the user the workspace owner?
create or replace function public.is_owner(ws uuid) returns boolean
  language sql security definer stable as $$
  select exists(select 1 from public.workspaces where id = ws and owner_id = auth.uid());
$$;

create policy "pages: owner CRUD" on public.pages for all
  using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

create policy "tasks: owner CRUD" on public.tasks for all
  using (public.is_owner((select workspace_id from public.pages p where p.id = page_id)))
  with check (public.is_owner((select workspace_id from public.pages p where p.id = page_id)));

create policy "comments: owner CRUD" on public.comments for all
  using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

create policy "files: owner CRUD" on public.files for all
  using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));
```

Run `npm run db:types` to regenerate TS types.

### 4.2 Storage bucket
Supabase dashboard → Storage → create bucket `workspace-files` (private). Policy:
```sql
create policy "files: owner read/write"
on storage.objects for all
using (bucket_id = 'workspace-files'
   and public.is_owner((storage.foldername(name))[1]::uuid));
```
Convention: store under `<workspace_id>/<file_id>.<ext>`.

### 4.3 Pages sidebar
**`components/workspace/PageSidebar.vue`**
- Subscribes to `pages` for current workspace.
- Drag-drop reorder via `vue-draggable-plus` → optimistic update + `update pages set position = ...`.
- "+ New page" button.
- Inline rename on double-click.

### 4.4 Task list
**`components/tasks/TaskList.vue`**
- Group by status (kanban-style columns) **or** flat list (toggle).
- Drag tasks between status columns or to reorder.
- Each `TaskCard.vue` shows title, status pill, priority dot, comment count.

### 4.5 Task detail panel
**`components/tasks/TaskDetail.vue`** (right drawer or full page)
- Title (input)
- Tiptap editor for description (configured below)
- Status / priority dropdowns
- Comments thread
- Attached files

### 4.6 Tiptap editor — `components/ui/RichEditor.vue`
```vue
<script setup lang="ts">
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'

const props = defineProps<{ modelValue: object | null; placeholder?: string }>()
const emit = defineEmits<{ 'update:modelValue': [v: object] }>()

const editor = useEditor({
  content: props.modelValue ?? undefined,
  extensions: [StarterKit, Placeholder.configure({ placeholder: props.placeholder })],
  onUpdate: ({ editor }) => emit('update:modelValue', editor.getJSON()),
})
</script>
<template><EditorContent :editor="editor" class="prose max-w-none" /></template>
```

Persist `description` as JSONB; render same JSON for read-only views.

### 4.7 Comments component
**`components/comments/CommentThread.vue`**
- Props: `parent_type`, `parent_id`, `workspace_id`.
- Lists comments oldest-first.
- Composer at the bottom (Tiptap, single-line variant).
- Submit → `insert into comments`.

### 4.8 File uploads
**`components/ui/FileDropzone.vue`**
- Drag-drop or click → `supabase.storage.from('workspace-files').upload(path, file)`.
- After upload: `insert into files` with the path.
- Display: image preview / video player / generic file pill with download link (signed URL).

### 4.9 Acceptance criteria
- Create a page, rename it, reorder pages.
- Create tasks, drag between status columns and to reorder.
- Open a task → write rich description (bold, lists, headings) → reload → content persists.
- Post a comment on a task → see it appear.
- Drop an image into a task → preview renders.
- All RLS verified: another user can't see your pages/tasks.

---

## 5 · Phase 3 — Client Layer

**Goal:** Freelancer issues an invite link; client lands in the workspace with read+comment access. Comments sync in realtime.

**Estimate:** ~5–7 days solo.

### 5.1 Migration — `supabase/migrations/0003_client_layer.sql`
```sql
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text,                           -- optional pre-bind
  token text unique not null,           -- random url-safe
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz default now()
);

-- Reactions (lightweight; one row per (user, comment, emoji))
create table public.reactions (
  comment_id uuid references public.comments(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  emoji text not null,
  primary key (comment_id, user_id, emoji)
);

alter table public.invitations enable row level security;
alter table public.reactions enable row level security;

create policy "invitations: owner CRUD" on public.invitations
  for all using (public.is_owner(workspace_id)) with check (public.is_owner(workspace_id));

-- The big one: client read access
create or replace function public.has_workspace_access(ws uuid) returns boolean
  language sql security definer stable as $$
  select public.is_owner(ws)
      or exists (
        select 1 from public.invitations i
         where i.workspace_id = ws
           and i.revoked_at is null
           and i.expires_at > now()
           and (i.email is null or i.email = (select email from public.profiles where id = auth.uid()))
      );
$$;

-- Replace owner-only read policies with access-aware ones
drop policy "pages: owner CRUD" on public.pages;
create policy "pages: read by access" on public.pages for select
  using (public.has_workspace_access(workspace_id));
create policy "pages: owner write" on public.pages for insert
  with check (public.is_owner(workspace_id));
create policy "pages: owner update" on public.pages for update
  using (public.is_owner(workspace_id));
create policy "pages: owner delete" on public.pages for delete
  using (public.is_owner(workspace_id));

-- Same pattern for tasks, files (read by access; write by owner only).
-- Comments: read by access, INSERT by anyone with access.
drop policy "comments: owner CRUD" on public.comments;
create policy "comments: read by access" on public.comments for select
  using (public.has_workspace_access(workspace_id));
create policy "comments: write by access" on public.comments for insert
  with check (public.has_workspace_access(workspace_id) and author_id = auth.uid());
create policy "comments: author update/delete" on public.comments for update
  using (author_id = auth.uid());
create policy "comments: author delete" on public.comments for delete
  using (author_id = auth.uid());

create policy "reactions: by access" on public.reactions for all
  using (true)  -- check via comment FK
  with check (user_id = auth.uid());
```

### 5.2 Invite generation
**`composables/useInvite.ts`**
- `createInvite(workspaceId, email?)` → generates `nanoid(32)`, inserts row, returns full URL: `https://<host>/c/<token>`.
- `revokeInvite(id)` → set `revoked_at = now()`.

### 5.3 Client landing — `views/client/ClientWorkspaceView.vue`
Route: `/c/:token`.
1. On mount, fetch `invitations` by token (public read via a dedicated RPC `accept_invite(token)` that returns the workspace_id and triggers magic-link signup if needed).
2. If user not authed: show "enter email" → `signInWithOtp({ email, options: { emailRedirectTo: '/c/<token>' } })`.
3. After auth: render the workspace, but in a **client UI shell** — read-only on tasks, write only on comments and pin replies.

### 5.4 Client UI shell
- Reuse `WorkspaceView` components but wrap them in a `<ClientLayout>` that:
  - Hides edit affordances (no "+ task", no drag handles).
  - Shows comments composers everywhere.
  - Adds a "You're commenting as a guest" banner with the freelancer's name.

### 5.5 Realtime — `composables/useRealtime.ts`
```ts
export function useWorkspaceChannel(workspaceId: string) {
  const channel = supabase.channel(`ws:${workspaceId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks',
        filter: `page_id=in.(${pageIds.join(',')})` }, onTaskChange)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'comments',
        filter: `workspace_id=eq.${workspaceId}` }, onComment)
    .subscribe()
  onUnmounted(() => channel.unsubscribe())
}
```
Pinia store mutations on each event → reactive UI updates.

### 5.6 Reactions + @mentions
- Reactions: row in `reactions`, simple emoji bar under each comment.
- @mentions: Tiptap `Mention` extension. On submit, parse mentions and trigger a notification (5.7).

### 5.7 Email notifications (Edge Function)

`supabase/functions/notify/index.ts`:
```ts
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { Resend } from 'npm:resend'

Deno.serve(async (req) => {
  const { event, comment_id } = await req.json()
  const supa = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  // fetch comment + recipients
  // resend.emails.send({...})
  return new Response('ok')
})
```

Trigger via Postgres webhook on `comments.INSERT` (Supabase dashboard → Database → Webhooks).

Set env vars on the function: `RESEND_API_KEY`.

### 5.8 Acceptance criteria
- Freelancer creates an invite → copies link.
- Open link in incognito → enter email → click magic link → land in workspace.
- Client can read tasks/pages, post comments, react. **Cannot** edit tasks (UI hidden + RLS confirmed).
- Comment posted by client appears on freelancer screen in <2s without refresh.
- Email arrives when @mentioned.
- Invite revoke → client immediately loses access on next request.

---

## 6 · Phase 4 — AI + Live Preview (the differentiator)

**Goal:** Both AI threads work; freelancer can drop a staging URL into a page and the client can pin Word-style comments onto regions of the live page.

**Estimate:** ~8–12 days solo.

### 6.1 Migration — `supabase/migrations/0004_ai_preview.sql`
```sql
create type ai_scope as enum ('shared','private');

create table public.ai_threads (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  scope ai_scope not null,
  owner_id uuid references public.profiles(id),  -- only set for private threads
  created_at timestamptz default now(),
  unique (workspace_id, scope, owner_id)
);

create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.ai_threads(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  author_id uuid references public.profiles(id),
  content text not null,
  created_at timestamptz default now()
);

create table public.preview_pins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  page_id uuid references public.pages(id) on delete set null,
  selector text,                  -- CSS selector when capturable
  x_pct numeric,                  -- fallback: % of viewport
  y_pct numeric,
  status text default 'open' check (status in ('open','resolved')),
  created_by uuid references public.profiles(id),
  created_at timestamptz default now()
);

alter table public.ai_threads enable row level security;
alter table public.ai_messages enable row level security;
alter table public.preview_pins enable row level security;

create policy "ai_threads: shared by access, private by owner"
  on public.ai_threads for all
  using (
    case scope
      when 'shared'  then public.has_workspace_access(workspace_id)
      when 'private' then owner_id = auth.uid() and public.is_owner(workspace_id)
    end
  );

create policy "ai_messages: via thread" on public.ai_messages for all
  using (exists (
    select 1 from public.ai_threads t
     where t.id = thread_id
       and (
         (t.scope = 'shared' and public.has_workspace_access(t.workspace_id)) or
         (t.scope = 'private' and t.owner_id = auth.uid())
       )
  ));

create policy "preview_pins: read by access, write by access"
  on public.preview_pins for all
  using (public.has_workspace_access(workspace_id))
  with check (public.has_workspace_access(workspace_id));
```

### 6.2 Edge Function — `supabase/functions/ai-chat/index.ts`
```ts
import { createClient } from 'jsr:@supabase/supabase-js@2'

Deno.serve(async (req) => {
  const { thread_id, prompt } = await req.json()
  const auth = req.headers.get('Authorization')!
  const supa = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: auth } } })

  // 1. Load thread + recent messages (RLS-scoped to user via auth header)
  const { data: thread } = await supa.from('ai_threads').select('*').eq('id', thread_id).single()
  if (!thread) return new Response('not found', { status: 404 })

  const { data: history } = await supa.from('ai_messages')
    .select('role,content').eq('thread_id', thread_id)
    .order('created_at').limit(20)

  // 2. Build workspace context digest (titles + open tasks summary)
  const ctx = await buildContextDigest(supa, thread.workspace_id)

  // 3. Different system prompt per scope
  const systemPrompt = thread.scope === 'shared'
    ? 'You are a friendly project assistant talking to BOTH a freelancer and their client...'
    : 'You are a private strategy assistant for the freelancer only...'

  // 4. Persist user message
  await supa.from('ai_messages').insert({ thread_id, role: 'user', content: prompt,
                                          author_id: (await supa.auth.getUser()).data.user!.id })

  // 5. Call OpenAI (streaming)
  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      stream: true,
      max_tokens: 800,
      messages: [
        { role: 'system', content: systemPrompt + '\n\nWORKSPACE:\n' + ctx },
        ...(history ?? []),
        { role: 'user', content: prompt },
      ],
    }),
  })

  // 6. Stream back to client; persist final assistant message at end
  return new Response(resp.body, { headers: { 'Content-Type': 'text/event-stream' } })
})
```

Set Edge Function secrets: `OPENAI_API_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`.

### 6.3 Chat UI — `components/ai/ChatPanel.vue`
- Tabs: **Shared** | **Private** (private hidden for clients).
- Loads / creates thread on mount.
- `sendMessage(text)` → fetch the Edge Function → consume SSE stream → append tokens to a draft assistant message.
- On stream end, persist via `insert into ai_messages` (or have the Edge Function do it).

### 6.4 Live Preview — `components/preview/LivePreview.vue`
```vue
<template>
  <div class="relative" ref="container">
    <iframe
      :src="stagingUrl"
      class="w-full h-full border-0"
      sandbox="allow-scripts allow-same-origin allow-forms"
      ref="iframe"
    />
    <PinOverlay :pins="pins" @add="addPin" @open="openPin" />
  </div>
</template>
```

### 6.5 Pin overlay — `components/preview/PinOverlay.vue`
Two coordinate strategies:

**A. Same-origin (freelancer's site cooperates):**
The freelancer adds a tiny snippet to the staging site:
```html
<script>
  window.addEventListener('click', (e) => {
    if (!window.parent || window.parent === window) return
    const sel = cssPath(e.target) // helper
    window.parent.postMessage({ type:'asb-click', sel, x: e.clientX, y: e.clientY }, '*')
  })
</script>
```
Overlay listens for `message`, captures `sel` + viewport-relative %, opens pin composer.

**B. Cross-origin fallback:**
Iframe is opaque to clicks. The overlay captures clicks on a transparent layer over the iframe and stores `(x_pct, y_pct)` only — no DOM selector. Pins jiggle a bit on layout change but still work.

Detect at runtime which mode is available; document Mode A in onboarding (it's a 1-line snippet for the freelancer's site).

`src/lib/pins.ts` exposes `cssPath(el)`, `tryRestore(sel)`, `placeAtPercent({x,y})`.

### 6.6 Pin sidebar — `components/preview/PinSidebar.vue`
- List of pins (numbered, status, author, last comment preview).
- Click pin → scroll iframe (via postMessage) and open composer.
- Resolve / reopen.

### 6.7 Pin comment threading
Each pin has an associated `comments` row chain (`parent_type='pin'`, `parent_id=pin.id`). Reuse `CommentThread.vue`.

### 6.8 Acceptance criteria
- Freelancer asks the **shared** AI a question; client sees the same Q&A.
- Freelancer asks the **private** AI a question; client cannot see it (UI hidden + RLS verified).
- Freelancer pastes a staging URL → page loads in iframe.
- Client clicks a button on the live page → pin appears with composer → posts comment.
- Pin survives reload (selector or coordinate persists).
- Resolving a pin moves it to "resolved" filter.

---

## 7 · Phase 5 — Polish & Wow

**Goal:** Snapshot exports + smart templates + voice notes. Ship-and-forget features.

**Estimate:** ~5–7 days solo.

### 7.1 PDF phase exports
**Edge Function** `supabase/functions/export-page/index.ts`:
- Render an HTML page server-side from page + tasks + comments.
- Use Puppeteer (via `puppeteer-core` + `@sparticuz/chromium`) **or** stick with Node-side rendering on Vercel (move this function to Vercel API routes if Edge Function size is a problem).
- Upload PDF to Storage; return signed URL.

### 7.2 Workspace templates
- Hard-code 3 JSON templates (`landing-page.json`, `saas-mvp.json`, `ecommerce.json`): pages + seed tasks.
- "New from template" option in the dashboard.

### 7.3 AI suggests tasks
- Cron via Supabase scheduled trigger (or manual button) → Edge Function reads workspace digest → asks AI "what's missing?" → returns task suggestions as JSON → inserted as draft tasks (status='idea'), tagged `created_by_ai = true`.

### 7.4 Voice notes
- `MediaRecorder` API → record `audio/webm`.
- Upload to Storage like any other file.
- Inline `<audio>` player in the comment.

### 7.5 Acceptance criteria
- Click "Export page as PDF" → PDF appears in browser within 10s.
- "New from template: SaaS MVP" → workspace prefilled with 3 pages and ~12 tasks.
- "Suggest tasks" button proposes 3–5 tasks, freelancer accepts/rejects.
- Record a 10s voice note from the comment composer → plays back inline.

---

## 8 · Testing

| Layer | Tool | What to cover |
|-------|------|---------------|
| Unit | Vitest | Pure utilities (`pins.ts`, formatters, RLS helpers) |
| Component | Vue Test Utils + Vitest | Critical components: `TaskCard`, `CommentThread`, `PinOverlay` |
| Integration | Vitest + Supabase test instance | Auth flow, invite acceptance, RLS boundaries |
| E2E | Playwright (Phase 3+) | Login → create workspace → invite → client comments |

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
export default defineConfig({
  plugins: [vue()],
  test: { environment: 'jsdom', globals: true },
})
```

**Don't aim for 100% coverage.** Pick the 5–10 highest-leverage tests per phase.

---

## 9 · Deployment

### 9.1 Vercel
- `main` → production. PRs → preview URLs.
- Set environment variables for **Production**, **Preview**, and **Development** separately.
- `vercel.json`:
```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```
(SPA fallback for Vue Router.)

### 9.2 Supabase production
- Same migrations apply (`supabase db push --linked`).
- Set production Edge Function secrets:
  - `OPENAI_API_KEY`
  - `RESEND_API_KEY`
  - `SUPABASE_SERVICE_ROLE_KEY`
- Enable Postgres webhook for `comments.INSERT` → `notify` function.

### 9.3 Domain
- Buy a domain when you're proud of v1 (don't block on it).
- Add to Vercel + update Supabase Auth redirect URLs.

---

## 10 · Appendix

### 10.1 Common commands
```bash
npm run dev              # local dev server
npm run build            # production build
npm run lint             # eslint
npm run typecheck        # tsc + vue-tsc
npm run test             # vitest
npm run db:types         # regenerate src/lib/types.ts

npx supabase start           # local Supabase (Docker)
npx supabase db push         # apply migrations to linked project
npx supabase functions deploy ai-chat
npx supabase functions deploy notify
npx supabase functions deploy export-page
```

### 10.2 Useful env vars (full list)
| Var | Where | Purpose |
|-----|-------|---------|
| `VITE_SUPABASE_URL` | Vercel + .env.local | Client SDK |
| `VITE_SUPABASE_ANON_KEY` | Vercel + .env.local | Client SDK |
| `OPENAI_API_KEY` | Supabase Edge Functions | AI proxy |
| `RESEND_API_KEY` | Supabase Edge Functions | Email |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Edge Functions | Admin tasks (cron, etc.) |

### 10.3 Resources
- Vue 3 docs · `https://vuejs.org/`
- Supabase docs · `https://supabase.com/docs`
- Tiptap docs · `https://tiptap.dev/`
- Tailwind v4 · `https://tailwindcss.com/docs/v4-beta`
- Tools that inspired the Live Preview: Pastel.so, BugHerd, Markup.io.

---

## 11 · Order of work (TL;DR)

1. **Repo + scaffold + Vercel preview URL working** (you can show progress on day 1).
2. **Phase 1** — auth + workspaces. Stop. Demo to yourself.
3. **Phase 2** — Notion-like editing. Stop. Use it for a real (fake) project.
4. **Phase 3** — invite a friend, have them comment. Realtime is the magic moment.
5. **Phase 4** — AI + Live Preview. **This is the portfolio shot.** Polish this hard.
6. **Phase 5** — only after 4 ships. Pick the 1–2 most impressive features for your demo.

Don't start Phase N+1 until Phase N is acceptance-tested and merged to `main`.
