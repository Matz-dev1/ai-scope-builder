<script setup lang="ts">
/**
 * Combined left sidebar — replaces the previous WorkspacesRail +
 * SectionsSidebar pair. Single 12rem column with three stacked
 * regions:
 *
 *   1. Workspace switcher  (dropdown — current workspace shows
 *                           with a chevron, click expands an
 *                           inline list of all workspaces + a
 *                           "+ New workspace" row)
 *   2. Sections nav        (Tasks / Pages / Files / Live preview /
 *                           AI BOT / Settings)
 *   3. Footer              (Home link, notifications bell, user
 *                           identity, sign out)
 *
 * Why one sidebar instead of two: the rail + sidebar layout was
 * eating ~280px of horizontal space on every page even after we
 * narrowed each. Stacking workspaces into a collapsible dropdown
 * inside the sections sidebar gives back ~80px without losing any
 * functionality. No more sidebar-toggle buttons either — one
 * column, single source of nav truth.
 *
 * `mobile`: rendered inside WorkspaceView's drawer at <lg. Same
 * layout, slightly tighter chrome. (Bumped from <md to <lg so
 * tablets and small laptops use the drawer pattern instead of a
 * cramped 192px-of-sidebar + main pane in <1024px viewports.)
 */
import { computed, onBeforeUnmount, onMounted, ref, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ChevronDown,
  CheckSquare,
  FileText,
  Folder,
  Monitor,
  MessageSquare,
  Plus,
  Settings,
} from 'lucide-vue-next'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { useAuth } from '@/composables/useAuth'
import NewWorkspaceModal from '@/components/workspace/NewWorkspaceModal.vue'
import NotificationsBell from '@/components/workspace/NotificationsBell.vue'

const props = withDefaults(
  defineProps<{
    workspace: Workspace | null
    isOwner: boolean
    mobile?: boolean
  }>(),
  { mobile: false },
)

const emit = defineEmits<{
  'open-invitations': []
}>()

const router = useRouter()
const route = useRoute()
const workspaces = useWorkspacesStore()
const { user, signOut } = useAuth()

// ---------- workspace switcher ----------
const newOpen = ref(false)
const switcherOpen = ref(false)
// Trigger button + popover refs for outside-click detection. Same
// pattern as NotificationsBell — we identify the popover via a
// data-attribute on its wrapper element so a click anywhere inside
// (e.g. on a workspace row, the "+ New" row, or scroll bar) doesn't
// close the dropdown out from under the user.
const switcherTriggerEl = ref<HTMLButtonElement | null>(null)

function openSwitcher() {
  switcherOpen.value = true
  document.addEventListener('mousedown', onSwitcherOutside)
  document.addEventListener('keydown', onSwitcherKey)
}

function closeSwitcher() {
  if (!switcherOpen.value) return
  switcherOpen.value = false
  detachSwitcherListeners()
}

function toggleSwitcher() {
  if (switcherOpen.value) closeSwitcher()
  else openSwitcher()
}

function detachSwitcherListeners() {
  document.removeEventListener('mousedown', onSwitcherOutside)
  document.removeEventListener('keydown', onSwitcherKey)
}

function onSwitcherOutside(e: MouseEvent) {
  // composedPath() includes elements across shadow-dom boundaries;
  // safe even though we don't use shadow DOM here.
  const path = e.composedPath()
  for (const el of path) {
    if (el instanceof HTMLElement && el.dataset.workspaceSwitcher === 'true') return
  }
  if (switcherTriggerEl.value && path.includes(switcherTriggerEl.value)) return
  closeSwitcher()
}

function onSwitcherKey(e: KeyboardEvent) {
  if (e.key === 'Escape') closeSwitcher()
}

// Always detach on unmount — leaving listeners attached after the
// sidebar unmounts (e.g. mobile drawer close) would silently call
// closeSwitcher on a destroyed component and leak handlers across
// every drawer toggle.
onBeforeUnmount(detachSwitcherListeners)

const PALETTE = [
  'bg-violet-500/20 text-violet-300',
  'bg-emerald-500/20 text-emerald-300',
  'bg-amber-500/20 text-amber-300',
  'bg-rose-500/20 text-rose-300',
  'bg-sky-500/20 text-sky-300',
  'bg-indigo-500/20 text-indigo-300',
  'bg-teal-500/20 text-teal-300',
  'bg-fuchsia-500/20 text-fuchsia-300',
]

function chipFor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length] as string
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('')
}

function pickWorkspace(id: string) {
  closeSwitcher()
  router.push({ name: 'workspace-section', params: { id, section: 'tasks' } })
}

function onCreated(id: string) {
  newOpen.value = false
  closeSwitcher()
  router.push({ name: 'workspace-section', params: { id, section: 'tasks' } })
}

onMounted(() => {
  if (workspaces.list.length === 0) {
    workspaces.loadList().catch((e) => {
      console.error('[Sidebar] loadList failed', e)
    })
  }
})

// ---------- sections nav ----------
interface Section {
  key: string
  label: string
  icon: Component
  ownerOnly?: boolean
}
const SECTIONS: Section[] = [
  { key: 'tasks', label: 'Tasks', icon: CheckSquare },
  { key: 'pages', label: 'Pages', icon: FileText },
  { key: 'files', label: 'Files', icon: Folder },
  { key: 'preview', label: 'Live preview', icon: Monitor },
  { key: 'ai', label: 'AI BOT', icon: MessageSquare },
  { key: 'settings', label: 'Settings', icon: Settings, ownerOnly: true },
]
const visibleSections = computed(() => SECTIONS.filter((s) => !s.ownerOnly || props.isOwner))
const activeSection = computed(() => (route.params.section as string | undefined) ?? 'tasks')
function selectSection(key: string) {
  if (!props.workspace) return
  router.push({
    name: 'workspace-section',
    params: { id: props.workspace.id, section: key },
  })
}

// ---------- footer ----------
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
</script>

<template>
  <aside
    class="flex flex-col border-r border-white/[0.06] bg-[color:var(--color-surface-dark)] text-[color:var(--color-ink-on-dark)]"
    :class="mobile ? 'w-full border-r-0 px-2.5 py-3' : 'h-full w-52 shrink-0 px-2.5 py-3'"
  >
    <!-- ===== Workspace switcher ===== -->
    <div class="mb-3">
      <button
        ref="switcherTriggerEl"
        type="button"
        class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-all hover:bg-white/[0.04]"
        :class="switcherOpen && 'bg-white/[0.04]'"
        :title="workspace?.name ?? 'Pick a workspace'"
        :aria-expanded="switcherOpen"
        aria-haspopup="listbox"
        @click="toggleSwitcher"
      >
        <span
          v-if="workspace"
          class="flex size-7 shrink-0 items-center justify-center rounded-lg text-[10px] font-bold shadow-sm"
          :class="chipFor(workspace.id)"
          aria-hidden="true"
        >
          {{ initialsOf(workspace.name) || '?' }}
        </span>
        <span
          v-else
          class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.06] text-[10px] font-bold text-white/60"
          aria-hidden="true"
        >
          ?
        </span>
        <span class="min-w-0 flex-1 truncate text-sm font-semibold text-white">
          {{ workspace?.name ?? 'Pick a workspace' }}
        </span>
        <ChevronDown
          aria-hidden="true"
          :size="14"
          :stroke-width="2"
          class="text-white/30 transition-transform duration-200"
          :class="{ 'rotate-180': switcherOpen }"
        />
      </button>

      <!-- Inline workspace list — click toggles. Keeps everything in
           the same column instead of opening a separate popover.
           Small list so inline expansion stays compact. -->
      <ul
        v-if="switcherOpen"
        data-workspace-switcher="true"
        role="listbox"
        class="mt-1 flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-md bg-[color:var(--color-surface)]/5 p-1"
      >
        <li v-for="ws in workspaces.list" :key="ws.id">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            :class="
              workspace?.id === ws.id
                ? 'bg-[color:var(--color-surface)]/8 text-white'
                : 'text-white/75 hover:bg-[color:var(--color-surface)]/8 hover:text-white'
            "
            :title="ws.name"
            @click="pickWorkspace(ws.id)"
          >
            <span
              class="flex size-5 shrink-0 items-center justify-center rounded text-[9px] font-bold"
              :class="chipFor(ws.id)"
              aria-hidden="true"
            >
              {{ initialsOf(ws.name) || '?' }}
            </span>
            <span class="min-w-0 flex-1 truncate">{{ ws.name }}</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm text-white/60 transition hover:bg-[color:var(--color-surface)]/8 hover:text-white"
            @click="newOpen = true"
          >
            <span
              aria-hidden="true"
              class="flex size-5 shrink-0 items-center justify-center rounded border border-dashed border-white/20"
            >
              <Plus :size="12" :stroke-width="2" />
            </span>
            <span class="min-w-0 flex-1 truncate">New workspace</span>
          </button>
        </li>
      </ul>
    </div>

    <!-- ===== Sections nav ===== -->
    <nav v-if="workspace" class="flex flex-1 flex-col gap-0.5 overflow-y-auto pt-1">
      <button
        v-for="s in visibleSections"
        :key="s.key"
        type="button"
        class="group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-all"
        :class="
          activeSection === s.key
            ? 'bg-white/[0.07] text-white font-medium'
            : 'text-white/50 hover:bg-white/[0.04] hover:text-white/80'
        "
        @click="selectSection(s.key)"
      >
        <span
          v-if="activeSection === s.key"
          aria-hidden="true"
          class="gradient-brand absolute inset-y-1.5 left-0 w-[3px] rounded-r-full"
        />
        <component
          :is="s.icon"
          aria-hidden="true"
          :size="16"
          :stroke-width="activeSection === s.key ? 2 : 1.5"
          class="shrink-0 transition-all"
          :class="
            activeSection === s.key ? 'text-brand' : 'text-white/40 group-hover:text-white/60'
          "
        />
        <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
      </button>

      <!-- Owner-only invite client button right under the sections list. -->
      <button
        v-if="isOwner"
        type="button"
        class="mt-3 flex items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/10 px-2.5 py-2 text-sm font-medium text-white/40 transition-all hover:border-brand/30 hover:bg-brand/5 hover:text-white/70"
        @click="emit('open-invitations')"
      >
        <Plus :size="14" :stroke-width="2" aria-hidden="true" />
        Invite client
      </button>
    </nav>

    <!-- Empty state when no workspace is loaded yet (e.g. cold load
         on a deep-link before the row arrives). -->
    <p v-else class="flex-1 px-2 py-3 text-sm italic text-white/40">No workspace selected</p>

    <!-- ===== Footer ===== -->
    <div class="mt-3 flex flex-col gap-1 border-t border-white/[0.06] pt-3">
      <div class="flex items-center gap-2 px-2">
        <NotificationsBell />
        <span class="min-w-0 flex-1 truncate text-[11px] text-white/40" :title="user?.email ?? ''">
          {{ user?.email ?? '' }}
        </span>
      </div>
      <button
        type="button"
        class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-white/30 transition-all hover:bg-white/[0.04] hover:text-white/60 disabled:opacity-40"
        :disabled="signingOut"
        @click="onSignOut"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-3.5"
          aria-hidden="true"
        >
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
        <span>{{ signingOut ? 'Signing out…' : 'Sign out' }}</span>
      </button>
    </div>

    <NewWorkspaceModal :open="newOpen" @close="newOpen = false" @created="onCreated" />
  </aside>
</template>
