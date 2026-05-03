# AI Scope Builder — project memory

> Read this first. Everything below is load-bearing context for any
> future session working on this codebase. Conventions and pitfalls
> documented here have already cost real debugging time.

## What this is

A shared build workspace where freelancers and clients collaborate on
building a website/app together. Notion-style pages, kanban tasks,
snapshot-based live-preview pinning (BugHerd / Pastel style), and an
AI co-pilot per workspace. The workspace **is** the work — no
contracts, no approval gates.

- **Local dir:** `C:\Users\User\Desktop\ai-scope-builder`
- **GitHub:** https://github.com/Matz-dev1/ai-scope-builder (private)
- **Supabase project ref:** `nsjdowphtkloaqbrkaav`
  - URL: `https://nsjdowphtkloaqbrkaav.supabase.co`
  - Region: West EU (Ireland)
- **Dev:** `npm run dev` → http://localhost:5173 (`strictPort: true`)
- **User:** primary email `mzapolski0@gmail.com`, GitHub `Matz-dev1`
- **Hosting target:** Vercel (not yet deployed)

## Stack

- **Frontend:** Vue 3 + TypeScript + Vite + Tailwind v4 + Pinia +
  Vue Router + Tiptap 3 + CodeMirror 6 + @vuepic/vue-datepicker +
  shadcn-vue (Breadcrumb only so far) + markstream-vue (AI chat
  markdown rendering) + @nuxt/ui (installed, currently unused —
  the UEditor experiment was reverted; package stays in node_modules
  in case we want UTooltip / UDropdown later)
- **Backend:** Supabase (Postgres + Auth/magic link + Realtime +
  Storage + Edge Functions on Deno Deploy)
- **AI:** Google Gemini `gemini-2.5-flash` via the `ai` Edge Function.
  Free-tier (no billing). Three modes: `chat` (streaming via SSE),
  `summarize` (synchronous, thread + workspace context), `create-tasks`
  (synchronous JSON-only). Internal `ChatTurn` shape is provider-
  agnostic — swappable to OpenAI by replacing `callGemini` /
  `callGeminiStream` with the previous `callOpenAi` shape.
- **Screenshots:** microlink.io free tier by default, or any
  self-hosted Chromium HTTP service via `SELFHOSTED_SCREENSHOT_URL`.
- **Email:** Resend (sender `onboarding@resend.dev` for dev — sender
  domain not yet verified, so emails only deliver to the Resend
  account owner's address).
- **Tests:** Vitest, RLS boundary suite at `tests/rls/boundaries.spec.ts`.
- **CI:** GitHub Actions at `.github/workflows/ci.yml` (lint + build
  - RLS tests). Secrets configured in repo settings.

Versions of note:

- TypeScript **6.x** (strict, hits TS2589 easily — see Conventions)
- ESLint **10** (flat config in `eslint.config.js`)
- Vite **8**, Vue **3.5**
- Supabase JS **^2.105**, Tiptap **3.22**, Vitest **^4.1**

## Repo layout

```
src/
  components/
    comments/              CommentItem, CommentReactions, CommentThread (canComment-aware), MentionList
    pages/                 PagesList (drag w/ spill guard), PageTreeNode (recursive subpage tree), PageEditor
    sections/              TasksSection, PagesSection (list-or-editor swap on <md),
                           PreviewSection (snapshots + pins panel),
                           AISection (streaming + Summarize button + Create-tasks chip),
                           SettingsSection (Members table + Invitations + Danger),
                           FilesSection, CreateTasksModal
    tasks/                 TaskCard (uniform dark surface w/ per-status colored border,
                           assignee chip + due pill w/ silent placeholders),
                           TaskList (5-column kanban → vertical at <md),
                           TaskDetail (drawer w/ bare RichEditor + VueDatePicker)
    ui/                    FileDropzone (canComment-aware), RichEditor (Tiptap shell w/
                           DragHandle hidden on touch — gutter handle only, no 3-dot
                           menu; actions reachable via slash: /move-up, /move-down,
                           /dup, /del),
                           SlashMenu (max-h-[60vh] overflow scroll, compact items),
                           SlashCommand (static SLASH_ITEMS),
                           PageLink + PageLinkChip, TaskEmbed + TaskEmbedView,
                           ImageNode + ImageView, ImageLightbox (always-center zoom),
                           CodeBlockView (CodeMirror 6 NodeView, slate-950 surface,
                             hasFocus guard for realtime-clobber),
                           TodoItem + TodoItemView (custom checkbox node — Vue-controlled
                             button, NOT native input; data-checked on wrapper),
                           TouchHint,
                           breadcrumb/* (shadcn-vue Breadcrumb primitives; vendored)
    workspace/             InvitationsModal (role picker, dark-themed dialog),
                           NewWorkspaceModal (dark-themed dialog),
                           Sidebar (mobile-aware, single combined sidebar that
                             replaced the old WorkspacesRail + SectionsSidebar
                             pair — workspace switcher dropdown at top, sections
                             nav, footer with bell + user + sign out),
                           NotificationsBell (popover, mobile-repositioned),
                           CommandPalette (Cmd+K)
  composables/             useAuth, useWorkspaceRealtime, useNotificationsRealtime
  lib/                     supabase.ts, types.ts (regenerated by `npm run db:types`,
                           manually patched for tasks.assignee_id/due_at +
                           notifications + workspace_members + invitations.role),
                           time.ts (formatRelTime util)
  router/index.ts          /, /login, /auth/callback, /c/:token,
                           /w/:id (redirect), /w/:id/:section. Guard awaits auth.init().
  stores/                  auth (in-flight init promise dedupe),
                           comments, files (byParent + byWorkspace),
                           invitations (role-aware), members (role-aware,
                           changeRole + remove), notifications,
                           pages, pins, reactions, snapshots,
                           tasks (assignee_id + due_at), workspaces, aiMessages
  views/
    auth/                  LoginView (mesh-gradient hero), AuthCallbackView
    client/                ClientLandingView (/c/:token)
    workspace/             WorkspaceView (single-sidebar shell, mobile drawer at <md,
                           provides asbCanComment via inject, breadcrumb header
                           with subpage chain walk)
    HomeView.vue           landing — redirects to first workspace or empty state
                           (mesh-gradient backdrop)
  components/ErrorBoundary.vue   top-level onErrorCaptured fallback UI
  assets/main.css          design tokens + .btn-primary + .gradient-brand +
                           .rule-on-dark + .mesh-gradient + .noise-overlay +
                           .glow-brand + Inter font + cursor rules + dark scrollbars
                           + VueDatePicker dark theme overrides
supabase/
  migrations/              22 files, in chronological order. Latest:
                           20260502210000_preview_pins_label,
                           20260502220000_fix_start_ai_turn_invitation_check,
                           20260503120000_create_workspace_rpc
  functions/notify/        emails on @mention via Resend (Postgres webhook)
  functions/capture/       screenshots URL → workspace-files bucket → snapshot row
  functions/ai/            Gemini call w/ chat (streaming) / summarize / create-tasks modes
  functions/delete-workspace/  owner-only workspace deletion + storage cleanup
tests/
  setup.ts                 env-var preflight
  helpers/fixtures.ts      two-user/two-workspace fixture + teardown
  rls/boundaries.spec.ts   12 RLS cross-workspace assertions
.github/workflows/ci.yml   lint + build + RLS tests on push/PR
docs/                      planning artifacts (PDFs, mermaid, CODING_PLAN.md)
scripts/gen-db-types.mjs   wraps the local supabase CLI for type generation
```

## Phase scoreboard

| Phase                       | What                                                                                                                                                                                                | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| **1**                       | Auth (magic link) + workspaces + dashboard scaffold                                                                                                                                                 | ✅     |
| **2**                       | Tasks (kanban) + Tiptap descriptions + comments + file uploads                                                                                                                                      | ✅     |
| **3 §5.1–5.6**              | Client invitations + RLS + realtime + reactions + @mentions + email                                                                                                                                 | ✅     |
| **3.5**                     | Pages section (tree, Notion editor, subpages, slash command, code blocks, drag handles)                                                                                                             | ✅     |
| **3.5 §7**                  | Live preview pivoted to snapshots + region pins                                                                                                                                                     | ✅     |
| **4**                       | AI co-pilot — Gemini chat + streaming + Summarize + Create-tasks modal                                                                                                                              | ✅     |
| **Settings**                | Rename + staging URL + invitations + Members table (role-change + remove) + Danger zone                                                                                                             | ✅     |
| **Files**                   | Workspace-wide flat browse view                                                                                                                                                                     | ✅     |
| **Notifications**           | Per-user inbox + bell + Postgres triggers (comment-on-assigned-task, task-assigned)                                                                                                                 | ✅     |
| **Cmd+K palette**           | Section nav + ILIKE search across tasks + pages                                                                                                                                                     | ✅     |
| **RLS test harness**        | Vitest + 12 boundary tests against hosted Supabase                                                                                                                                                  | ✅     |
| **Multi-tier permissions**  | owner / editor / commenter / viewer roles via `workspace_members` + helper-function rewrite + UI affordance gating via provide/inject (`asbCanComment`)                                             | ✅     |
| **Tablet/phone responsive** | Drawer-pattern shell, vertical kanban, list-or-editor swap on Pages, touch-aware drag handle hide                                                                                                   | ✅     |
| **CI**                      | GitHub Actions (lint + build + tests) on push/PR                                                                                                                                                    | ✅     |
| **Theme**                   | Always-dark + atmospheric gradient + vanilla body text + per-column task borders + vue-datepicker dark theme                                                                                        | ✅     |
| **Error boundary**          | Top-level `onErrorCaptured` w/ recovery UI                                                                                                                                                          | ✅     |
| **Combined sidebar**        | Single 192px sidebar replaces 56+220px rail+sidebar pair. Workspace switcher dropdown at top, sections below, footer with bell+user+sign-out                                                        | ✅     |
| **Subpage breadcrumb**      | Walks parent_page_id from active page up; every ancestor a clickable RouterLink                                                                                                                     | ✅     |
| **shadcn-vue scaffold**     | components.json + lib/utils.ts + Breadcrumb primitives. Token-bridge in main.css maps shadcn semantic tokens to our --color-\* (skipping --color-muted/accent/primary collisions documented inline) | ✅     |
| **Pin labels**              | Nameable preview pins (DB column + name-pin modal + truncated display in panel). Migration 20260502210000                                                                                           | ✅     |
| **markstream-vue**          | AI bot replies render as markdown (headings, lists, code blocks). Custom .ai-markdown CSS in main.css                                                                                               | ✅     |
| **Custom TodoItem**         | Single-block checkbox node (no list+item nesting). Vue-controlled button instead of native input. Slash menu insert via setNode; Enter splits into new unchecked todo                               | ✅     |
| **create_workspace RPC**    | SECURITY DEFINER bypasses 42501 RLS races on owner_id. Migration 20260503120000                                                                                                                     | ✅     |
| **AI chat fallback**        | Streaming-first with sync fallback for Gemini's intermittent empty-SSE bug                                                                                                                          | ✅     |
| Vue 3 → 3.5+ keep current   | Sustaining Tiptap 3 + reka-ui peer compat                                                                                                                                                           | 🟢     |
| Vercel deploy               | Not yet deployed; CI is ready, just needs `vercel.json` + project link                                                                                                                              | ⏳     |
| Self-hosted Chromium        | Plug-in point exists (`SELFHOSTED_SCREENSHOT_URL`); deployment is TODO                                                                                                                              | ⏳     |
| Workspace bundle code-split | ~393 kB gzip; CodeMirror lazy-load reverted because ProseMirror NodeView lifecycle dislikes async components. Future try at extension-level instead.                                                | ⏳     |
| Image perf                  | FilesSection signs N URLs sequentially + no cache; spec'd batch + TTL cache fix but reverted pre-commit. Pending.                                                                                   | ⏳     |
| Resend domain verification  | Stays on `onboarding@resend.dev` until prod deploy.                                                                                                                                                 | ⏳     |

## Architecture quick reference

### Routes

- `/login` `/auth/callback` `/c/:token` — public
- `/` — `HomeView`, redirects to first workspace if any (mesh-gradient hero)
- `/w/:id` — redirects to `/w/:id/tasks`
- `/w/:id/:section` — `WorkspaceView` shell. Section is a free-form
  string; unknown values fall back to `tasks`. Known: `tasks`,
  `pages`, `files`, `preview`, `ai`, `settings` (owner-only)
- Deep-link query params: `?t=<task_id>` opens TaskDetail drawer,
  `?p=<page_id>` opens that page in the Pages editor.

### URL = state

Bookmark any `/w/<id>/<section>?t=...&p=...` and you land directly
there post-auth. Deep-link plumbing is centralized — TaskDetail is
opened/closed via `?t=`, Pages editor follows `?p=`, NotificationsBell

- CommandPalette + Cmd+K all navigate via the same params.

The shell never unmounts when switching sections inside a workspace
— `route.params.section` flips a `v-if` chain. Switching workspaces
keeps the same `WorkspaceView` mounted; `route.params.id` change
triggers `load()` and `useWorkspaceRealtime` re-subscribe.

### Permissions (multi-tier role model)

- 4 roles: **owner** (rank 4) > **editor** (3) > **commenter** (2) > **viewer** (1).
- `workspaces.owner_id` — single creator-of-record (kept for FK + 14
  existing RLS policies). Owner is also implicitly a `workspace_members`
  row with `role='owner'` (auto-created via trigger on insert + backfilled).
- `workspace_members(workspace_id, user_id, role, created_at)` — every
  non-owner participant with their explicit role.
- `invitations.role` — what role the invitee gets on acceptance
  (default 'commenter' for legacy compat).
- Helpers (single source of truth):
  - `is_owner(ws)` — owner_id check (unchanged from earlier model)
  - `role_rank(role text)` — ordinal (owner=4..viewer=1)
  - `has_role(ws, min_role)` — owner OR member-with-rank≥min OR
    active-invitation-with-rank≥min (legacy invitee fallback)
  - `has_workspace_access(ws)` — owner OR membership OR active invite
  - `can_edit(ws)` = has_role(ws, 'editor')
  - `can_comment(ws)` = has_role(ws, 'commenter')
  - `shares_workspace_with(other_user)` — for profile-read RLS
- RLS gating:
  - Pages / tasks / snapshots / preview_pins (write): `can_edit`
  - Comments / reactions / files (insert): `can_comment`
  - Workspaces (rename, delete) + invitations CRUD + ai_messages
    private + files DELETE: `is_owner` (owner-or-uploader for files)
- Client side: `WorkspaceView` computes `myRole` from members store
  - provides `asbCanComment` via `provide()`. CommentThread + FileDropzone
    inject and hide their composer/dropzone for viewers (default true if no
    provider). Header pill renders `Editor` / `Commenter` / `Viewer ·
read-only` (owner has no pill). `readOnly` prop kept as alias for
    `!canEdit` so existing prop names still work.
- Members table in Settings: owner-only. Lists every member with role
  select + Remove button. Remove also revokes any matching active
  invitation so the link can't silently re-grant access.

### Realtime

Two channels:

`useWorkspaceRealtime(refToWorkspaceId)` — workspace-scoped. Routes
`postgres_changes` to: tasks, comments, pages, files (filter
`workspace_id`), reactions (no filter, RLS gates), preview_pins,
workspace_snapshots, ai_messages.

`useNotificationsRealtime()` — user-scoped, mounted ONCE in
WorkspaceView (NOT in WorkspacesRail because the rail is rendered
twice in mobile mode and would double-subscribe). Channel
`notifications:<userId>` filtered by `user_id`.

RLS still gates which broadcasts each subscriber receives.

### Auth

- `auth` store has an in-flight `initPromise` so concurrent callers
  share one execution.
- **`router.beforeEach` is async and awaits `auth.init()`**. This is
  the canonical fix for the refresh→login bounce — main.ts pre-init
  no longer reliably blocks the initial navigation, the guard does.
  main.ts still kicks off init eagerly so the in-flight promise is
  hot by the time the guard awaits it; mount happens immediately.
- Magic-link only. **No password.** `signInWithOtp` handles both
  signup and login. OTP expiry default 1 hour.
- Sessions persist via Supabase JS client's localStorage adapter +
  refresh token rotation. Refresh tokens never expire by default —
  signing out is the only clean way to end a session.
- Client onboarding: `/c/:token` → `invitation_by_token` RPC →
  pre-filled email → `signInWithOtp` with `emailRedirectTo` back to
  `/c/:token` → `exchangeCodeForSession` → redirect to `/w/<id>/tasks`

### Edge Functions

#### `notify` — email on @mention

- Postgres webhook on `comments INSERT`, auth via `NOTIFY_SECRET`.
- Walks Tiptap body for mention nodes, dedupes by email, emails via Resend.
- Deployed with `--no-verify-jwt`.

#### `capture` — URL → snapshot PNG

- Browser-invoked, JWT verified, owner-only.
- Captures via `SELFHOSTED_SCREENSHOT_URL` if set, else microlink.io.
- Reads PNG dimensions from IHDR (no decode), uploads to bucket,
  flips snapshot row to `ready`.
- Self-hosted contract: `POST { url, viewport: {w, h} }` → raw PNG.

#### `ai` — Gemini chat / summarize / create-tasks

Browser-invoked. Body: `{ workspaceId, scope, content?, mode?,
sourceMessageId? }`. Mode discriminator:

- **`chat`** (default): atomic insert of (user, pending assistant)
  via `start_ai_turn(p_workspace_id, p_scope, p_user_content,
  p_author_id)` RPC. Streams Gemini response via `:streamGenerateContent
?alt=sse`, throttled DB UPDATEs (150 ms / 80 chars) flip the
  assistant row through `pending → streaming → complete`. **Streaming-
  first w/ sync fallback**: tries the stream, catches the specific
  `'no content'` / `'no events received'` errors AND the "stream 200
  but 0 tokens" case, falls back to synchronous `callGemini`. Real
  errors (network, auth) still propagate. Migration
  20260502220000 fixed `start_ai_turn` referencing a non-existent
  `i.is_active` column (was a leftover from another RPC).
- **`summarize`**: inserts a single pending assistant row (no user
  message). Uses synchronous `:generateContent` (NOT streaming —
  some prompt+thread shapes returned an empty SSE stream from
  Gemini). Includes workspace context as a safety net so thin
  threads still produce content. Synthetic trailing user-turn
  directive: "Summarize the conversation above now. Reply with the
  summary directly — no preamble."
- **`create-tasks`**: NO DB writes. Takes `sourceMessageId`, builds
  context from that message + 6 preceding turns + workspace
  context, JSON-only system prompt forbidding prose/code-fences/
  comments, returns `{ tasks: [{title, description}] }`. Synthetic
  trailing user turn: "Output the task list as JSON now." Tolerant
  parser handles minor LLM quirks (code fences, prose).

For both Summarize and Create-tasks, the synthetic trailing user-turn
directive matters — without it Gemini treats the next slot as
"continue chatting" and produces no content. Default model
`gemini-2.5-flash`; override via `GOOGLE_MODEL`.

#### `delete-workspace` — owner-only delete + storage cleanup

- Browser-invoked, JWT verified, owner-only.
- Recursively lists every object under `<wsId>/` in `workspace-files`
  (Storage's list() is shallow — descend folder placeholders manually),
  removes in batches of 100, then deletes the workspaces row (cascade
  handles all child rows).

### Notifications

- `notifications(id, user_id, workspace_id, type, payload jsonb,
read_at, created_at)`. User-scoped (RLS: `user_id = auth.uid()`).
- INSERT is service-role only. Three Postgres triggers:
  1. `comment_on_assigned_task` — AFTER INSERT on comments, when the
     parent task has an assignee that isn't the comment author.
  2. `task_assigned` — AFTER UPDATE on tasks, when assignee_id changes.
  3. `task_assigned_on_insert` — same for INSERT.
- Bell in WorkspacesRail footer, popover with last 50, unread badge.
  At <md the popover repositions to bottom-of-viewport (full-width)
  since the rail lives in an overlay drawer.
- Click → `router.push` with `?t=<task_id>` deep-link.

## Conventions and pitfalls (please read before changing things)

### TypeScript / Vue type traps

**TS2589 — "type instantiation is excessively deep"** —
TS 6 + Supabase's recursive `Database` type + Vue's `Ref<UnwrapRef<T>>`
hits depth limits in `vue-tsc -b`, even when `vue-tsc --noEmit` is happy.

1. **Flat interfaces, not `Database['...']` lookups** — `Task`, `Page`,
   `Comment`, `FileRecord`, `Invitation`, `PreviewPin`, `Snapshot`,
   `AiMessage`, `Notification`, `WorkspaceMember` are all written as
   plain interfaces. Drift surfaces as type errors.
2. **`shallowRef<T[]>` instead of `ref<T[]>`** for list refs. Mutations
   must always be reassignments (`list.value = [...]` / `.map(...)`);
   index mutations are silent.
3. **`.single<Task>()` generic** to pin Supabase return types.
4. **`.concat([newRow])` instead of `[...spread, newRow]`** — spread
   re-triggers depth limits in some spots.
5. **Avoid `Record<EnumType, Ref<X[]>>`** explicit annotations —
   omit and let TS infer.
6. **Cast pluggable APIs that take generics deeply** —
   `useDraggable as unknown as (...) => void`, `VueNodeViewRenderer
(Component as unknown as Component<NodeViewProps>)`.

**Vue 3 boolean prop coercion** — A missing boolean prop is `false`,
NOT `undefined`. **Always use `withDefaults`**.

**Stale-binding bug class** — `const list = store.listFor(props.x,
props.y)` at component setup captures props. Fix is inline computed:
`computed(() => store.byParent[\`${props.x}:${props.y}\`] ?? [])`.

**Lib types out of sync after migration** — `npm run db:types`
regenerates `src/lib/types.ts` from the live schema. Until that runs
post-deploy, manually patch the new tables/columns in `types.ts`.
We've done this for: `tasks.assignee_id` + `tasks.due_at`,
`notifications`, `workspace_members`, `invitations.role`.

**Async in router guard** — `router.beforeEach(async (to) => { await
auth.init(); ... })`. Don't trust `main.ts` pre-init alone — the
`.finally(() => app.mount())` pattern doesn't reliably block the
initial navigation. Caused refresh→login bounce.

### Tailwind v4 specifics

- **No `@apply` in scoped `<style>` blocks** without a `@reference`
  directive. Use Tailwind utilities directly.
- **Type scale renamed + walked back** in `@theme`. Originally
  bumped a step up from Tailwind defaults but the chrome read too
  heavy after shadcn-vue components landed. Pulled back to roughly
  Tailwind defaults but kept the rename so callsites still resolve:
  - `--text-sm: 12px` (smallest — meta/captions/badges)
  - `--text-md: 14px` (chrome default — sidebar, breadcrumb, buttons)
  - `--text-base: 16px` (long-form body — page editor, AI replies)
  - When adding new components: `text-sm` for fine print
    (timestamps, hints), `text-md` for chrome body, `text-base`
    for prose / large text.
- **Theme is always-dark.** No light mode, no toggle.
- Design tokens in `src/assets/main.css` under `@theme`:
  - Brand: `--color-brand: #a78bfa` (violet-400, boosted for dark),
    `--color-brand-strong: #8b5cf6`, `--color-accent: #e879f9`
    (fuchsia-400)
  - Surfaces: `--color-bg: #0a0e1a`, `--color-surface: #0f1424`,
    `--color-surface-2: #161c30`, `--color-surface-3: #1f2742`
  - Text: `--color-ink: #f5ecd6` (vanilla off-white — warm/cool
    contrast with cool-blue surfaces makes type pop on dark),
    `--color-muted: #a39a87` (warm grey),
    `--color-rule: rgba(245, 236, 214, 0.14)` (ink-alpha hairline)
  - Legacy `--color-*-on-dark` aliases re-pointed at the unified
    palette so existing `bg-[color:var(--color-surface-dark)]`
    callsites keep working.
  - `--font-sans: 'Inter'`, `--font-mono: ui-monospace, ...`
- Custom utilities in main.css:
  - `.btn-primary` — gradient brand→fuchsia + hover lift +
    brand-tinted glow shadow.
  - `.gradient-brand` — same gradient for non-button surfaces.
  - `.mesh-gradient` — hero / empty-state backdrop (two soft
    radial blobs at low alpha).
  - `.noise-overlay` — paper-grain texture via SVG fractal noise
    at 6% opacity blend-mode overlay.
  - `.glow-brand` — focus halos (1px brand ring + 24px glow).
  - `.rule-on-dark` — hairline border-color.
- `body` has an atmospheric mesh-gradient backdrop fixed-attached;
  `font-size: 16px`, `letter-spacing: +0.015em` (dark mode swallows
  glyph shapes when set tight; looser tracking keeps them distinct).
- `color-scheme: dark` on `<html>` so native chrome (scrollbars, form
  controls, autofill) renders against the dark palette.
- Global `cursor: pointer` rule on `<button>`, `[role="button"]`,
  `<input type="checkbox|radio|...">`, `<select>`, `<summary>`,
  `<label for="...">`. Disabled state explicitly forbidden.
- Custom dark scrollbars for WebKit + Firefox.
- VueDatePicker dark-themed via ~30 `--dp-*` CSS variable overrides
  (in main.css under `:root`).

### Tiptap surface area

- **`bare` mode on `RichEditor`** — page-canvas mode. Drops bordered
  card chrome, hides inline toolbar, applies `page-prose` styles,
  mounts: DragHandle (hidden on `pointer: coarse`, vertically
  centered via `:compute-position-config="{ placement: 'left' }"`),
  SlashCommand, CodeBlock with CodeMirror 6 NodeView.
- **3-dot block menu DROPPED.** Drag handle is grip-only now.
  Block actions (Move up, Move down, Duplicate, Delete) live in the
  slash menu as `/move-up`, `/move-down`, `/dup`, `/del`. Each uses
  a `swapSibling()` helper that does parent-content reorder via raw
  ProseMirror transactions. Format marks reachable via Ctrl/Cmd
  shortcuts. Turn-into is implicit — slash items like `/h1`, `/quote`,
  `/code` use `setNode`/`toggleX` which transforms the current block.
- Bare contentClass uses `text-sm` (12px after rename) for body —
  comfortable docs-app reading at the wide page-canvas measure.
- **`SLASH_ITEMS` static block list** in `SlashCommand.ts`. Dynamic
  items (`Subpage`, `Tasks`, `Image`, `Link to page`, plus action
  items) appended at use time inside `RichEditor`.
- **Slash menu sized down** — `w-60` + tighter padding + smaller
  icon chip + `max-h-[60vh] overflow-y-auto` so a long item list
  never runs off-screen on small viewports.
- Custom Tiptap nodes: `PageLink`, `TaskEmbed`, `ImageNode`,
  `TodoItem` (single-block checkbox). Mention extension registered
  ALWAYS so saved docs round-trip.
- **TodoItem custom node** instead of `@tiptap/extension-task-list` +
  `task-item`. Single-block (no list/item nesting). `defining: false`
  (the `defining: true` in TaskItem caused "new todo replaces
  previous" via ProseMirror's split/insert algorithm). Vue-controlled
  `<button role="checkbox">` (NOT native `<input>`) so toggle is
  single-source-of-truth via `node.attrs.checked`. `keepOnSplit: false`
  on the checked attr; explicit Enter handler splits + setNode so
  every new line is another empty unchecked todo (Notion list
  behaviour). Empty + Enter exits to a paragraph. CSS targets
  `.ProseMirror .todo-item` in main.css (NOT scoped `:deep(.page-prose ...)`
  which only applied in bare mode and left inline editors unstyled).
- **StarterKit configure must disable bundled link + underline** —
  Tiptap 3 ships them in StarterKit; we re-register w/ custom config.
  Otherwise: "Duplicate extension names found".
- **CodeMirror lazy-load (defineAsyncComponent) is REVERTED** —
  ProseMirror's NodeView lifecycle and DragHandle plugin can't
  tolerate the placeholder→real component swap. Editor went
  weird (drag-drop dead, navigation jittery). Workspace bundle
  is back to ~393 kB gzip. Future code-split should happen at the
  Tiptap-extension level, not the NodeView component level.
- **CodeBlockView wrapper uses `bg-slate-950`** (not surface) so the
  block reads as a stepped-deeper zone. Brand-tinted ring-1 on top.
- `.asb-mention` chip is brand-violet-tinted on dark
  (rgba(167,139,250,0.15) bg + `#c4b5fd` text).

### Realtime-clobber bug class (lastSeenPageId pattern)

Editor-with-debounced-save + Supabase realtime hits a recurring
class of bug where the user's typing gets clobbered by their own
debounced commit echoing back through realtime.

Flow:

1. User types — local draft updates
2. Debounced save fires → server commits the row
3. Realtime echoes the UPDATE back → store's `page` ref reference
   changes (same ID, new body)
4. If a watcher re-seeds `bodyDraft` from the new page row, the
   typing buffer (which moved on past the saved snapshot) gets
   stomped → letters disappear mid-word

**The pattern**: track `lastSeenPageId`, a ref that records which
page id the editor last seeded its draft from. Re-seed only when
`page.id !== lastSeenPageId.value` (= actual page switch / first
load). Same-id reactions (realtime echo of our own save, store
list re-sort, etc.) skip the seed.

```ts
const lastSeenPageId = ref<string | null>(null)
watch(
  page,
  (next) => {
    if (!next) {
      lastSeenPageId.value = null
      bodyDraft.value = null
      return
    }
    if (next.id !== lastSeenPageId.value) {
      bodyDraft.value = next.body ?? null
      lastSeenPageId.value = next.id
    }
  },
  { immediate: true },
)
```

`PageEditor.vue` uses this for both title and body. **Earlier "fix"
of `watch(() => props.pageId)` was wrong** — pageId is set
immediately on route change but `page` row arrives later via
`pages.loadByWorkspace`; the pageId watcher never re-fires when
the row arrives. Symptom: blank editor on reload.

`CodeBlockView.vue` has the same problem differently. Its
`node.textContent` watcher used to clobber CM's content with stale
echoes during typing. Fix: skip the external sync when CM has
focus (`if (cmView.hasFocus) return`).

### SECURITY DEFINER RPC for INSERT-with-RLS races

The workspaces INSERT policy is `with check (auth.uid() = owner_id)`.
The client INSERT path was hitting RLS error 42501 in two cases:

- session JWT stale at request time (refresh token race)
- `auth.getUser()` returns the locally-cached user but the JWT
  being sent server-side resolves auth.uid() to NULL

Fix: route the INSERT through a SECURITY DEFINER function that
reads `auth.uid()` server-side and uses it for owner_id directly.
Bypasses the policy because SECURITY DEFINER runs as the function
owner (postgres) which is exempt from RLS.

```sql
create function public.create_workspace(p_name text, p_staging_url text default null)
returns workspaces
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid();
declare v_row workspaces;
begin
  if v_user is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  insert into workspaces (name, staging_url, owner_id)
  values (p_name, p_staging_url, v_user) returning * into v_row;
  return v_row;
end; $$;
```

Apply the same pattern any time a client-supplied owner_id has to
match `auth.uid()` and the client + server tokens can drift.

**Calling from supabase-js**: use `supabase.rpc(...)` as a method
on the client. Do NOT extract it to a free variable — supabase-js
internals read `this.rest` and throw "Cannot read properties of
undefined (reading 'rest')". For RPCs not yet in the generated
Database types, cast the entire client through a `LooseClient`
shape rather than the rpc method itself:

```ts
type LooseClient = { rpc: (fn: string, args: Record<string, unknown>) => { single: <T>() => Promise<...> } }
const { data, error } = await (supabase as unknown as LooseClient)
  .rpc('create_workspace', { p_name, p_staging_url }).single<Workspace>()
```

### Pages drag-drop (vue-draggable-plus)

- **Drop-outside guard pattern** — vue-draggable-plus mutates the
  local v-model array as the drag begins. Dropping outside the
  sortable container (or any spill case) leaves `localRoots` /
  `localChildren` short, AND the lib leaves SortableJS CSS classes
  on individual `<li>`s that hide them.
- Fix in `onRootsDragEnd` / `onChildrenDragEnd`:
  1. Capture orderedIds the user dragged TO.
  2. Reset localList = [...canonicalSource] (forces v-for rebuild,
     wipes SortableJS DOM residue).
  3. Compare orderedIds vs canonical; commit reorder only if they
     differ in content (not just length).
- Tasks drag-drop is still REMOVED (3 attempts couldn't stabilize);
  status changes via TaskDetail pills.

### Tasks card layout

- Uniform dark surface for every status (was previously hued
  backgrounds — text read different across columns).
- Per-status colored border (cyan / blue / amber / purple / emerald
  500-tone at 50% alpha) carries column identity. Hover ring uses
  saturated 500 for tactile feel. **Done is not dimmed** — every
  task title reads same brightness.
- Idea column uses **cyan** as its identity (was previously
  unstyled).
- Meta row (due pill + assignee chip) is ALWAYS rendered with
  invisible spacer placeholders for missing values, so every card
  in a column has uniform height.
- Due-date input is **@vuepic/vue-datepicker** (calendar-only,
  `auto-apply`, `enable-time-picker=false`), `min-date` clamped
  to today's local-midnight (computed so it rolls forward across
  day boundaries). Native `<input type="datetime-local">` was
  unworkable — mid-typing an incomplete year reset to "" and the
  change handler ate keystrokes.

### Live preview = snapshots, not iframe

- `workspace_snapshots` table holds id, url, title, storage_path,
  viewport dims, image dims, status (`pending`/`ready`/`failed`).
- `preview_pins.snapshot_id` is the canonical anchor.
- Pin variants: point (single click) or region (drag-rectangle).
- Pin thread side panel is absolute-positioned on the body row.
- Workspace-wide Pins panel in the left sidebar — every pin grouped
  by snapshot, click to switch snapshot + open thread.
- Region mode shows a `TouchHint` ("Best on desktop") on `pointer:
coarse` since the drag handlers are mouse-event-based.

### Supabase

- **`auto-expose new tables` is OFF** on this project. Every new
  table needs explicit `GRANT ... TO authenticated, service_role`
  in its migration.
- **`auto RLS` is ON** — new tables get RLS enabled automatically.
- **CLI on Windows** — use the locally-installed binary:
  `cmd //c "node_modules\\supabase\\bin\\supabase.exe db push"`.
- **Migrations applied to live**: every migration through
  `20260502190000_workspace_members_roles.sql` is in production.
- **Edge Functions deployed**: ai (with all three modes), capture,
  notify (`--no-verify-jwt`), delete-workspace.
- **DROP FUNCTION before CREATE OR REPLACE** when changing return
  shape (42P13). Tripped on `workspace_members(uuid)` — fixed
  inline in the perms migration.

### Edge Function secrets

| Secret                                                           | Purpose                                                     |
| ---------------------------------------------------------------- | ----------------------------------------------------------- |
| `RESEND_API_KEY`                                                 | `re_...` — Resend send (notify)                             |
| `NOTIFY_SECRET`                                                  | 64-char hex — webhook auth (notify)                         |
| `APP_URL`                                                        | `http://localhost:5173` — link in emails (update at deploy) |
| `GOOGLE_API_KEY`                                                 | `AIza...` — Gemini, no billing required (`ai`)              |
| `GOOGLE_MODEL`                                                   | optional override; default `gemini-2.5-flash`               |
| `SELFHOSTED_SCREENSHOT_URL`                                      | optional; if unset, capture falls back to microlink.io      |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | auto-populated                                              |

### RLS test harness

- `tests/rls/boundaries.spec.ts` — single file w/ `beforeAll`
  fixture. Creates two `vitest+<rand>@example.com` users, two
  workspaces, one cross-invite. 12 boundary assertions across
  tasks / pages / comments / files / notifications / ai_messages /
  preview_pins / workspace_snapshots / invitations.
- `tests/helpers/fixtures.ts` exposes `createTestUser`,
  `setupTwoUsersTwoWorkspaces`, `teardown`. Service-role client
  for setup/cleanup; per-user anon clients for assertions.
- Run: `npm run test:run`. Requires `.env.test.local` with
  `SUPABASE_SERVICE_ROLE_KEY` + `TEST_USER_PASSWORD`.
- `vitest.config.ts` — Node env, `fileParallelism: false`,
  loads env via Vite `loadEnv('test', ...)`.

### CI

- `.github/workflows/ci.yml` — three jobs (lint / build / test) on
  every push to main and every PR.
- Concurrency group cancels in-progress runs on rapid pushes.
- Required GitHub secrets: `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
  `TEST_USER_PASSWORD`. Lint + build don't depend on secrets so
  they pass on fork PRs.

### Known unresolved issues

- **AI summarize "no events received" failure mode** — diagnostic
  added to `callGeminiStream` logs `lastFinishReason` + buffer tail.
  Sidestepped by having summarize use the synchronous `callGemini`
  path. If chat hits the same issue, switch chat too or investigate
  Gemini's streamGenerateContent quirks.
- **Image perf** — FilesSection and ImageView re-sign URLs on every
  visit. Spec'd a fix (batch `createSignedUrls` + 55-min in-memory
  TTL cache) but reverted before commit. Pick up by adding
  `signedUrls(paths)` plus a `Map<path, {url, expiresAt}>` cache to
  the files store.
- **Workspace bundle is 1.4 MB / 449 kB gzip** with VueDatePicker.
  CodeMirror lazy-load reverted; future try at extension level.

## User preferences observed

- **Concise commit messages** with rich body explaining the why,
  including TS / Vue gotchas encountered. User reads commit messages.
- **No emoji in code** — only in user-facing UI strings.
- **"Just fix it" mode** — user is decisive, often interrupts mid-
  edit to redirect. When they reject a commit, often it's because
  they have a simpler / different approach in mind. Wait for
  redirection before re-committing.
- **Step-by-step builds with verification** — typecheck, build,
  lint green before commit.
- **Don't over-explain trivial fixes**; explain non-trivial ones.
- **Use AskUserQuestion** for forking decisions (multi-tier perms
  scope, dark-mode commitment, etc.). User picks one and we go.
- **Auto-grants pending** — no allowlist in
  `.claude/settings.local.json` yet.

## Useful commands

```bash
# Dev / quality
npm run dev                                # vite dev server
npm run build                              # vue-tsc -b && vite build
npm run typecheck                          # vue-tsc --noEmit (looser than -b)
npm run lint                               # eslint .
npm run format                             # prettier --write .
npm run test:run                           # vitest --run (RLS suite)
npm run db:types                           # regenerate src/lib/types.ts from live schema

# Supabase (local CLI binary)
cmd //c "node_modules\\supabase\\bin\\supabase.exe db push"
cmd //c "node_modules\\supabase\\bin\\supabase.exe migration list --linked"
cmd //c "node_modules\\supabase\\bin\\supabase.exe migration new <name>"
cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy notify --no-verify-jwt"
cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy capture"
cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy ai"
cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy delete-workspace"
cmd //c "node_modules\\supabase\\bin\\supabase.exe secrets set GOOGLE_API_KEY=AIza..."
```

## Recent commits (most recent first)

- `89c9c49` feat(editor+sidebar+rpc): consolidate sidebar, polish editor, fix realtime + RLS bugs
- `4407c5e` feat(ai+ui): AI BOT polish, nameable pins, markstream-vue, shadcn-vue scaffold
- `a5a9560` docs(claude.md): refresh project memory after dark-theme + perms session
- `7161d3f` style(theme): rename type scale (sm 14 / md 16 / base 18) + Pages body to sm
- `ecf34da` style(theme): bump type scale + drop hard-coded 1rem in page-prose
- `26055ee` fix(pages): force list rebuild on drag-end to clear SortableJS DOM residue
- `9dec190` fix(pages): drop-outside guard on tree drag + code block bg contrast
- `45cf134` fix(theme): vanilla text + per-column borders + uniform card height
- `1554bc4` feat(theme): always-dark + subtle gradient accents
- `e46063d` ci: GitHub Actions workflow + README setup docs
- `70a368c` fix(ai+editor): summarize bypasses streaming + workspace context + drag handle off touch
- `fc1680c` fix(ai): force directive user-turn at end of summarize + create-tasks
- `2fe0299` feat(perms): hide composer + uploads for viewers via canComment
- `84b4669` feat(settings): Members table — owner can change roles + remove members
- `2f7e49f` feat(tasks): clamp due-date picker to today onward
- `3eef30b` fix(tasks): swap native datetime input for @vuepic/vue-datepicker
- `5f5d845` fix(perms migration): drop workspace_members(uuid) before recreating
- `81ec54c` feat(responsive): tablet/phone tolerable layout
- `4205da0` feat(perms): editor / commenter / viewer roles via workspace_members
- `77f5a80` test(rls): vitest harness + cross-workspace boundary tests
- `5c42a32` feat(palette): Cmd+K command palette + workspace search
- `92d5ac0` feat(notifications): per-user inbox + bell + Postgres triggers
- `2ff29ea` feat(tasks): assignee + due date
- `bfd94cd` feat(error-boundary): catch render errors instead of blanking the app
- `5afdd4b` fix(editor): disable StarterKit's bundled link + underline (Tiptap 3)
- `2939c37` feat(preview): workspace-wide pins panel in the sidebar
- `13a0cfb` revert: drop lazy-load of CodeBlockView; ProseMirror NodeView lifecycle dislikes async components
- `49a4ae4` fix(auth): block router guard on auth init to prevent refresh→login bounce
- `8a9b2fb` feat(ai): summarize-thread + create-tasks-from-discussion actions
- `94135c0` feat(ai): stream Gemini responses token-by-token
- `bce3b4c` fix(ui): surface cold-load errors instead of swallowing them
- `427fa75` perf: lazy-load CodeMirror behind defineAsyncComponent (later reverted)
- `a3d4a58` feat(workspaces): cleanup storage on workspace delete
- `f4da54b` fix(ai): atomic turn insert via start_ai_turn RPC

## Where to resume

Project is at a deep-feature plateau — phases 1-4 plus Settings,
Files, Notifications, Multi-tier perms, Cmd+K, RLS tests, Theme
overhaul (always-dark + gradient), responsive, error boundary, CI,
combined sidebar, breadcrumb hierarchy, AI markdown rendering,
custom TodoItem, create_workspace RPC, AI streaming fallback —
all shipped. Migrations through 20260503120000 deployed live.

Lessons learned this session that should NOT be repeated:

- **UEditor swap was a mistake.** We adopted @nuxt/ui's UEditor for
  the page editor, fought 8 hours of integration bugs, then reverted
  back to RichEditor. The package is still installed (in case we
  want UTooltip etc later) but the editor wrappers are gone. If
  someone proposes adopting another "polished editor library" — read
  this paragraph first.
- **Custom Tiptap nodes win over @tiptap/extension-\* when behavior
  matters.** TaskList + TaskItem from the official package had
  schema quirks (`defining: true` causing "new todo replaces
  previous") + native checkbox / Vue :checked race conditions that
  we couldn't solve through the public API. The TodoItem custom node
  - Vue button NodeView is what worked.
- **Don't extract supabase methods.** `supabase.rpc(...)` must be
  called as a method ON the client; extracting it to a free
  variable breaks `this.rest`.

Reasonable next moves:

- **Deploy to Vercel** + wire production env. App runs locally and
  CI is green; just needs `vercel.json` + project link. The single
  biggest unlock since nothing else compounds without users.
- **`npm run db:types`** — regenerate src/lib/types.ts so the
  newly-added create_workspace RPC + preview_pins.label etc. don't
  need `as unknown as` casts.
- **Image perf** — pick up the spec'd `signedUrls(paths)` batch +
  TTL cache fix. Reverted pre-commit; logic is documented in
  earlier session notes.
- **Self-hosted Chromium service** — ~30-line Express + Playwright
  on Fly.io + swap `SELFHOSTED_SCREENSHOT_URL` to it. Removes
  microlink rate limit.
- **Workspace chunk code-split** — try at the Tiptap-extension
  level (lazy-load the CodeBlockWithEditor extension only when a
  doc has a code block) instead of the NodeView component level.
- **Resend domain verification** — when prod-deploying.
- **Bug shake-out** — real-use sessions to surface what's broken.
