<script setup lang="ts">
/**
 * Workspace shell — the canonical app layout post-§3 reshape.
 *
 * Three columns:
 *  1. WorkspacesRail (64px)  — switch between workspaces
 *  2. SectionsSidebar (220px) — Tasks / Pages / Files / Preview / Settings
 *  3. main panel              — the active section's content
 *
 * Routed via /w/:id/:section. Section is a string param (no enum) so we
 * can add new sections without router changes; unknown values fall back
 * to TasksSection.
 */
import { computed, onMounted, provide, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Menu } from 'lucide-vue-next'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { useMembersStore } from '@/stores/members'
import { useAuth } from '@/composables/useAuth'
import { useWorkspaceRealtime } from '@/composables/useWorkspaceRealtime'
import { useNotificationsRealtime } from '@/composables/useNotificationsRealtime'
import Sidebar from '@/components/workspace/Sidebar.vue'
import InvitationsModal from '@/components/workspace/InvitationsModal.vue'
import TaskDetail from '@/components/tasks/TaskDetail.vue'
import CommandPalette from '@/components/workspace/CommandPalette.vue'
import { useTasksStore } from '@/stores/tasks'
import { usePagesStore } from '@/stores/pages'
// shadcn-vue Breadcrumb — first component pulled in from the
// shadcn-vue setup. Drops into the top header so the user always
// has spatial orientation: Workspace > Section > (Task/Page if open).
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import TasksSection from '@/components/sections/TasksSection.vue'
import PagesSection from '@/components/sections/PagesSection.vue'
import PreviewSection from '@/components/sections/PreviewSection.vue'
import AISection from '@/components/sections/AISection.vue'
import SettingsSection from '@/components/sections/SettingsSection.vue'
import FilesSection from '@/components/sections/FilesSection.vue'

const route = useRoute()
const router = useRouter()
const workspaces = useWorkspacesStore()
const { user, signOut } = useAuth()

// `workspace` derives from the store list rather than caching its
// own copy. Earlier this was a plain ref<Workspace | null> populated
// in load(), but that snapshot got out of date the moment a store
// mutation (e.g. updateStagingUrl) replaced the row in list.value.
// Symptom: pasting a staging URL didn't update the iframe — the
// store updated fine, but our cached prop didn't see it.
const loading = ref(true)
const notFound = ref(false)

/** ID of the task currently open in the detail drawer, or null.
 * Driven by ?t=… in the URL so notification deep-links open the
 * right task automatically. Two-way: opening from a kanban card
 * sets the URL; closing clears it. */
const activeTaskId = computed<string | null>(() => {
  const t = route.query.t
  if (typeof t === 'string' && t) return t
  return null
})

/** Whether the "Invite client" modal is open. */
const invitationsOpen = ref(false)

// ----- permissions -----
// Multi-tier role model: owner > editor > commenter > viewer.
// `isOwner` is the admin flag — owner-only actions like Settings,
// invites, and workspace delete continue to gate on it. New
// per-action gates are derived from the user's role in
// workspace_members (with a fallback to the active invitation's
// role for legacy invitees).
const isOwner = computed(
  () => !!workspace.value && !!user.value && workspace.value.owner_id === user.value.id,
)

const members = useMembersStore()
const ROLE_RANK: Record<string, number> = {
  owner: 4,
  editor: 3,
  commenter: 2,
  viewer: 1,
}
const myRole = computed<string | null>(() => {
  const ws = workspace.value
  const u = user.value
  if (!ws || !u) return null
  if (ws.owner_id === u.id) return 'owner'
  const row = members.listFor(ws.id).find((m) => m.user_id === u.id)
  return row?.role ?? null
})
function hasRank(min: number): boolean {
  const r = myRole.value
  // Conservative default if we don't know the role yet: assume
  // commenter (matches the legacy invited-client default). The
  // server has the real say via RLS — this only gates UI affordances.
  const rank = r ? (ROLE_RANK[r] ?? 2) : 2
  return rank >= min
}
const canEdit = computed(() => hasRank(ROLE_RANK.editor))
// canComment is the gate for the comment composer + reactions +
// file uploads. Viewers (rank 1) fail this; everyone else passes.
// We pass it down to TaskDetail / PreviewSection / FilesSection
// so the UI hides the affordance instead of letting the user
// attempt a post that RLS will reject server-side.
const canComment = computed(() => hasRank(ROLE_RANK.commenter))
// readOnly stays as an alias for !canEdit so existing prop names
// keep working without a 18-file rename in this commit.
const readOnly = computed(() => !canEdit.value)

// Provide canComment to descendants so the comment composer +
// file uploads can hide for viewers without a 4-layer prop chain.
// Inject via the same string key in CommentThread / FileDropzone.
provide('asbCanComment', canComment)

const id = computed(() => String(route.params.id))
const section = computed(() => (route.params.section as string | undefined) ?? 'tasks')

// Read ?p=<page_id> at the shell level so the breadcrumb can show
// the open page's title. PagesSection still owns the actual editor
// state; this is just an observer for naming.
const activePageId = computed<string | null>(() => {
  const p = route.query.p
  return typeof p === 'string' && p ? p : null
})

// Section labels for the breadcrumb. Mirrors SectionsSidebar's
// SECTIONS array — kept inline because the sidebar's `Section`
// type isn't exported and crumb only needs the label here. Keep
// this in sync if SectionsSidebar grows a new section.
const SECTION_LABELS: Record<string, string> = {
  tasks: 'Tasks',
  pages: 'Pages',
  files: 'Files',
  preview: 'Live preview',
  ai: 'AI BOT',
  settings: 'Settings',
}
const sectionLabel = computed(() => SECTION_LABELS[section.value] ?? 'Tasks')

// Look up titles for the deep-link crumb. Stores expose reactive
// lists; if the row hasn't loaded yet (e.g. cold deep-link before
// loadByWorkspace finishes) we just don't show the third level.
const tasks = useTasksStore()
const pages = usePagesStore()
const activeTaskTitle = computed<string | null>(() => {
  if (!activeTaskId.value) return null
  return tasks.list.find((t) => t.id === activeTaskId.value)?.title ?? null
})
/**
 * Walk parent_page_id from the active page up to the root, returning
 * the chain in root → leaf order. Used by the breadcrumb so a deeply-
 * nested subpage shows its full ancestry (Workspace > Pages > Parent
 * > Child > Grandchild) and every ancestor is clickable.
 *
 * Defensive: capped at 64 hops to avoid an infinite loop if the data
 * ever ends up with a parent cycle (shouldn't happen, but the cost
 * of being wrong is a frozen tab).
 */
const activePageChain = computed<{ id: string; title: string }[]>(() => {
  if (section.value !== 'pages' || !activePageId.value) return []
  const byId = new Map(pages.list.map((p) => [p.id, p]))
  const chain: { id: string; title: string }[] = []
  let cur = byId.get(activePageId.value) ?? null
  let safety = 0
  while (cur && safety < 64) {
    chain.unshift({ id: cur.id, title: cur.title })
    cur = cur.parent_page_id ? (byId.get(cur.parent_page_id) ?? null) : null
    safety += 1
  }
  return chain
})

const workspace = computed<Workspace | null>(
  () => workspaces.list.find((w) => w.id === id.value) ?? null,
)

// Subscribe to realtime updates for this workspace. The composable
// manages its own teardown when workspaceId changes or this view
// unmounts.
const realtimeWorkspaceId = computed(() => workspace.value?.id ?? null)
useWorkspaceRealtime(realtimeWorkspaceId)

// User-scoped notifications channel. Mounted here (not in
// WorkspacesRail) so the drawer/desktop dual-render of the rail
// doesn't create duplicate subscriptions.
useNotificationsRealtime()

async function load() {
  loading.value = true
  notFound.value = false
  // getById populates the store cache; the workspace computed above
  // picks it up reactively.
  const found = await workspaces.getById(id.value)
  if (!found) notFound.value = true
  // Pre-load members so the perm computeds (myRole / canEdit) are
  // accurate before any child component renders. SectionsSidebar
  // and TaskDetail also load members on their own mount; the cache
  // dedupes so the extra call is essentially free.
  members.loadByWorkspace(id.value).catch((e) => {
    console.error('[WorkspaceView] members load failed', e)
  })
  loading.value = false
}

function onOpenTask(taskId: string) {
  // Drive activeTaskId via ?t= so deep-links from notifications
  // (and shareable URLs) open the same drawer. Replace rather
  // than push so the back button doesn't end up with one stack
  // entry per task open.
  router.replace({
    name: 'workspace-section',
    params: { id: id.value, section: section.value },
    query: { ...route.query, t: taskId },
  })
}

function onCloseTask() {
  // Strip ?t= to close — keeps URL clean for sharing.
  const next = { ...route.query }
  delete next.t
  router.replace({
    name: 'workspace-section',
    params: { id: id.value, section: section.value },
    query: next,
  })
}

// ----- mobile drawer -----
// At <lg the rail + sidebar are hidden by default; the hamburger
// in the top header opens an overlay drawer containing both.
// Auto-closes on section switch (watching `section`) so the user
// doesn't have to manually dismiss it after picking a section.
const drawerOpen = ref(false)
function openDrawer() {
  drawerOpen.value = true
}
function closeDrawer() {
  drawerOpen.value = false
}
watch(section, () => {
  drawerOpen.value = false
})
watch(id, () => {
  drawerOpen.value = false
})

// ----- desktop sidebar -----
// Single combined sidebar (workspace switcher + sections + footer)
// — the previous two-rail layout was eating too much horizontal
// space; the toggles + shortcuts that came with it are no longer
// needed.

const signingOut = ref(false)
async function onSignOut() {
  if (signingOut.value) return
  signingOut.value = true
  try {
    await signOut()
    workspaces.reset()
    await router.replace('/login')
  } finally {
    signingOut.value = false
  }
}

onMounted(load)
watch(id, load)
</script>

<template>
  <div class="flex h-screen bg-[color:var(--color-surface-2)]">
    <!-- Mobile-only top bar with hamburger. Hidden at lg+ (desktop).
         The breakpoint was bumped from md (768px) to lg (1024px) so
         tablets and small laptops get the cleaner mobile drawer
         pattern instead of cramming the desktop sidebar + a too-
         narrow main pane into ~768-1023px viewports. -->
    <div
      class="fixed inset-x-0 top-0 z-30 flex h-12 items-center justify-between border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface-dark)] px-3 text-white lg:hidden"
    >
      <button
        type="button"
        class="flex size-8 items-center justify-center rounded-md hover:bg-[color:var(--color-surface)]/10"
        aria-label="Open navigation"
        @click="openDrawer"
      >
        <Menu aria-hidden="true" :size="18" :stroke-width="2" />
      </button>
      <p class="truncate text-md font-semibold">
        {{ workspace?.name ?? 'AI Scope Builder' }}
      </p>
      <span class="size-8" aria-hidden="true" />
    </div>

    <!-- Mobile drawer overlay — rail + sidebar stacked. Renders the
         same components, just inside a different shell. -->
    <div
      v-if="drawerOpen"
      class="fixed inset-0 z-40 flex lg:hidden"
      role="dialog"
      aria-modal="true"
      @click.self="closeDrawer"
    >
      <div class="absolute inset-0 bg-slate-900/50" @click="closeDrawer" />
      <div
        class="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-[color:var(--color-surface-dark)] text-white shadow-xl"
        @click.stop
      >
        <button
          type="button"
          class="absolute right-2 top-2 z-10 flex size-7 items-center justify-center rounded-md text-white/70 hover:bg-[color:var(--color-surface)]/10 hover:text-white"
          aria-label="Close navigation"
          @click="closeDrawer"
        >
          ×
        </button>
        <Sidebar
          :workspace="workspace"
          :is-owner="isOwner"
          mobile
          @open-invitations="invitationsOpen = true"
        />
      </div>
    </div>

    <!-- Combined sidebar (desktop only — mobile uses the drawer
         pattern above). Single column carries workspace switcher,
         section nav, and footer. -->
    <Sidebar
      v-if="workspace"
      :workspace="workspace"
      :is-owner="isOwner"
      class="hidden lg:flex"
      @open-invitations="invitationsOpen = true"
    />

    <!-- Loading the active workspace -->
    <div v-if="loading" class="flex flex-1 items-center justify-center text-md text-muted">
      Loading workspace…
    </div>

    <!-- Not found / no access -->
    <div
      v-else-if="notFound"
      class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
    >
      <p class="text-lg font-medium text-ink">Workspace not found</p>
      <p class="max-w-sm text-md text-muted">
        It may have been deleted, or you don't have access to it.
      </p>
      <button
        v-if="isOwner"
        type="button"
        class="btn-primary px-4 py-2 text-md"
        @click="router.replace('/')"
      >
        Back to home
      </button>
      <button
        v-else
        type="button"
        class="rounded-lg border border-[color:var(--color-rule)] px-4 py-2 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
        @click="onSignOut"
      >
        Sign out
      </button>
    </div>

    <!-- Shell -->
    <template v-else-if="workspace">
      <!-- (Sidebar is rendered above outside the loading branch so
           it's visible during workspace transitions too.) -->

      <!-- Main panel. pt-12 reserves space for the mobile top bar; on lg+
           the top bar is hidden so the padding is harmless (the rail and
           sidebar take over the left side). -->
      <main class="flex min-w-0 flex-1 flex-col pt-12 lg:pt-0">
        <!-- Top bar shows section title + guest indicator. The big
             workspace name lives in the SectionsSidebar header. -->
        <header
          class="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-4"
        >
          <!-- Breadcrumb: Workspace > Section > (Task or Page name).
               Workspace + section levels are clickable. The deep
               level (task/page) is BreadcrumbPage = current location,
               not a link. Hidden gracefully when titles haven't loaded
               yet so cold deep-links don't show "Untitled" placeholders.

               We inline RouterLink directly inside BreadcrumbItem instead
               of going through BreadcrumbLink (reka-ui Primitive +
               as-child swallows RouterLink's click handler in this
               version, navigation never fires). The hover:text-ink
               styling is the only thing BreadcrumbLink added, so
               replicating it inline costs nothing. -->
          <Breadcrumb class="min-w-0 flex-1">
            <BreadcrumbList class="text-md">
              <BreadcrumbItem>
                <RouterLink
                  :to="{
                    name: 'workspace-section',
                    params: { id: workspace.id, section: 'tasks' },
                  }"
                  class="truncate text-muted transition-colors hover:text-ink"
                >
                  {{ workspace.name }}
                </RouterLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage
                  v-if="!activeTaskTitle && activePageChain.length === 0"
                  class="text-ink"
                >
                  {{ sectionLabel }}
                </BreadcrumbPage>
                <RouterLink
                  v-else
                  :to="{ name: 'workspace-section', params: { id: workspace.id, section } }"
                  class="text-muted transition-colors hover:text-ink"
                >
                  {{ sectionLabel }}
                </RouterLink>
              </BreadcrumbItem>
              <!-- Task drawer open: deep crumb is the task title (always
                   the current location, no further descent in the URL). -->
              <template v-if="activeTaskTitle">
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbPage class="truncate text-ink">
                    {{ activeTaskTitle }}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </template>
              <!-- Pages section with a page open: walk the parent_page_id
                   chain so subpages get full ancestry. Every ancestor is
                   a clickable RouterLink to that page (?p=<id>); the
                   active leaf is BreadcrumbPage = current location. -->
              <template v-else-if="activePageChain.length > 0">
                <template v-for="(crumb, i) in activePageChain" :key="crumb.id">
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage
                      v-if="i === activePageChain.length - 1"
                      class="truncate text-ink"
                      :title="crumb.title"
                    >
                      {{ crumb.title || 'Untitled' }}
                    </BreadcrumbPage>
                    <RouterLink
                      v-else
                      :to="{
                        name: 'workspace-section',
                        params: { id: workspace.id, section: 'pages' },
                        query: { p: crumb.id },
                      }"
                      class="truncate text-muted transition-colors hover:text-ink"
                      :title="crumb.title"
                    >
                      {{ crumb.title || 'Untitled' }}
                    </RouterLink>
                  </BreadcrumbItem>
                </template>
              </template>
            </BreadcrumbList>
          </Breadcrumb>
          <div class="flex items-center gap-2">
            <span
              v-if="!isOwner && myRole"
              class="rounded-full px-2.5 py-0.5 text-sm font-medium"
              :class="
                myRole === 'editor'
                  ? 'bg-violet-50 text-violet-800'
                  : myRole === 'commenter'
                    ? 'bg-emerald-50 text-emerald-800'
                    : 'bg-[color:var(--color-surface-2)] text-[color:var(--color-ink)]'
              "
            >
              {{
                myRole === 'editor'
                  ? 'Editor'
                  : myRole === 'commenter'
                    ? 'Commenter'
                    : 'Viewer · read-only'
              }}
            </span>
          </div>
        </header>

        <!-- Active section -->
        <div class="flex min-h-0 flex-1 flex-col">
          <TasksSection
            v-if="
              section === 'tasks' ||
              (section !== 'pages' &&
                section !== 'files' &&
                section !== 'preview' &&
                section !== 'ai' &&
                section !== 'settings')
            "
            :workspace-id="workspace.id"
            :read-only="readOnly"
            @open-task="onOpenTask"
          />
          <PagesSection
            v-else-if="section === 'pages'"
            :workspace-id="workspace.id"
            :read-only="readOnly"
          />
          <FilesSection
            v-else-if="section === 'files'"
            :workspace-id="workspace.id"
            :is-owner="isOwner"
            :read-only="readOnly"
          />
          <PreviewSection
            v-else-if="section === 'preview'"
            :workspace="workspace"
            :is-owner="isOwner"
            :read-only="readOnly"
          />
          <AISection
            v-else-if="section === 'ai'"
            :workspace-id="workspace.id"
            :is-owner="isOwner"
            :read-only="readOnly"
          />
          <SettingsSection
            v-else-if="section === 'settings'"
            :workspace="workspace"
            :is-owner="isOwner"
          />
        </div>
      </main>
    </template>

    <!-- Cmd/Ctrl+K command palette. Mounted unconditionally; opens
         on shortcut press. Only mounted when we have a workspace
         resolved so the palette has a workspaceId to scope its
         search to. -->
    <CommandPalette v-if="workspace" :workspace-id="workspace.id" :is-owner="isOwner" />

    <!-- Task detail drawer (teleports to body) -->
    <TaskDetail
      v-if="activeTaskId && workspace"
      :task-id="activeTaskId"
      :workspace-id="workspace.id"
      :read-only="readOnly"
      @close="onCloseTask"
    />

    <!-- Invitations modal — owner only -->
    <InvitationsModal
      v-if="workspace && isOwner"
      :open="invitationsOpen"
      :workspace-id="workspace.id"
      @close="invitationsOpen = false"
    />
  </div>
</template>
