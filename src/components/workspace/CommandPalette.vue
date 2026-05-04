<script setup lang="ts">
/**
 * Cmd/Ctrl+K command palette.
 *
 * Two-pane behavior in one input:
 *   - Empty query: shows section navigation commands for the
 *     active workspace (Tasks / Pages / Files / Preview / AI /
 *     Settings).
 *   - Non-empty query: filters commands AND searches tasks +
 *     pages by title. Hits navigate to the right URL on Enter
 *     or click.
 *
 * Mounted once from WorkspaceView; opens via global keyboard
 * shortcut. Escape closes. Arrow keys move selection. Enter
 * fires the highlighted item.
 *
 * Body-text search (tsvector across description / page body /
 * comments) is a follow-up — doing this in ILIKE on titles
 * only ships fast and covers the highest-value query.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { useRouter } from 'vue-router'
import {
  CheckSquare,
  FileText,
  Folder,
  Image as ImageIcon,
  MessageSquare,
  Search,
  Settings,
} from 'lucide-vue-next'
import { supabase } from '@/lib/supabase'

const props = defineProps<{
  workspaceId: string
  isOwner: boolean
}>()

const router = useRouter()

const open = ref(false)
const query = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
const selected = ref(0)

// ---------- search results ----------
interface SearchResult {
  kind: 'task' | 'page'
  id: string
  title: string
  /** Where to navigate. */
  to: { name: string; params: Record<string, string>; query?: Record<string, string> }
}
const results = ref<SearchResult[]>([])
const searching = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | null = null
const SEARCH_DEBOUNCE_MS = 150

watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer)
  if (!query.value.trim()) {
    results.value = []
    selected.value = 0
    return
  }
  searchTimer = setTimeout(runSearch, SEARCH_DEBOUNCE_MS)
})

async function runSearch() {
  searchTimer = null
  const q = query.value.trim()
  if (!q) {
    results.value = []
    return
  }
  searching.value = true
  try {
    // ILIKE with leading + trailing % for substring match. Escape
    // the % and _ wildcards in the user's query so a literal
    // search for "50%" doesn't blow up.
    const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`)
    const pattern = `%${escaped}%`

    // Two cheap reads in parallel. Limit each to 8 so the palette
    // doesn't get crowded; user can refine the query for more.
    const [tasksResp, pagesResp] = await Promise.all([
      supabase
        .from('tasks')
        .select('id, title, workspace_id')
        .eq('workspace_id', props.workspaceId)
        .ilike('title', pattern)
        .order('updated_at', { ascending: false })
        .limit(8),
      supabase
        .from('pages')
        .select('id, title, workspace_id')
        .eq('workspace_id', props.workspaceId)
        .ilike('title', pattern)
        .order('updated_at', { ascending: false })
        .limit(8),
    ])

    const out: SearchResult[] = []
    for (const t of tasksResp.data ?? []) {
      out.push({
        kind: 'task',
        id: t.id,
        title: t.title,
        to: {
          name: 'workspace-section',
          params: { id: props.workspaceId, section: 'tasks' },
          query: { t: t.id },
        },
      })
    }
    for (const p of pagesResp.data ?? []) {
      out.push({
        kind: 'page',
        id: p.id,
        title: p.title || 'Untitled',
        to: {
          name: 'workspace-section',
          params: { id: props.workspaceId, section: 'pages' },
          query: { p: p.id },
        },
      })
    }
    results.value = out
    selected.value = 0
  } catch (err) {
    console.error('[command-palette] search failed', err)
    results.value = []
  } finally {
    searching.value = false
  }
}

// ---------- navigation commands (section shortcuts) ----------
interface NavCommand {
  kind: 'nav'
  label: string
  description: string
  icon: Component
  to: { name: string; params: Record<string, string> }
}
const allNavCommands = computed<NavCommand[]>(() => {
  const list: NavCommand[] = [
    {
      kind: 'nav',
      label: 'Tasks',
      description: 'Kanban board',
      icon: CheckSquare,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'tasks' } },
    },
    {
      kind: 'nav',
      label: 'Pages',
      description: 'Notion-style docs',
      icon: FileText,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'pages' } },
    },
    {
      kind: 'nav',
      label: 'Files',
      description: 'Workspace uploads',
      icon: Folder,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'files' } },
    },
    {
      kind: 'nav',
      label: 'Preview',
      description: 'Snapshots + pin feedback',
      icon: ImageIcon,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'preview' } },
    },
    {
      kind: 'nav',
      label: 'AI BOT',
      description: 'Workspace chat assistant',
      icon: MessageSquare,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'ai' } },
    },
  ]
  if (props.isOwner) {
    list.push({
      kind: 'nav',
      label: 'Settings',
      description: 'Rename, invitations, danger zone',
      icon: Settings,
      to: { name: 'workspace-section', params: { id: props.workspaceId, section: 'settings' } },
    })
  }
  return list
})

const filteredNav = computed<NavCommand[]>(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return allNavCommands.value
  return allNavCommands.value.filter(
    (c) => c.label.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
  )
})

// ---------- combined item list (commands first, then search hits) ----------
type Item = NavCommand | SearchResult
const items = computed<Item[]>(() => [...filteredNav.value, ...results.value])

/**
 * Clamp `selected` whenever the items list shrinks. Without this,
 * pressing Enter in the brief window between a query change (which
 * shrinks `filteredNav`) and the search debounce resolving (which
 * grows `results` again) would dispatch on the wrong item — the
 * cached `selected` index could point past `items.length` and
 * `items[selected]` returns undefined, OR worse, point at a
 * different item than what's visually highlighted.
 *
 * Run after every items recompute. The watch is cheap (just a
 * length check) and cannot loop because the inner write only
 * fires when `selected` is genuinely out of range.
 */
watch(items, (next) => {
  if (selected.value >= next.length) {
    selected.value = next.length === 0 ? 0 : next.length - 1
  }
})

// ---------- open / close ----------
function openPalette() {
  open.value = true
  query.value = ''
  results.value = []
  selected.value = 0
  void nextTick(() => inputRef.value?.focus())
}

function close() {
  open.value = false
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
}

// ---------- keyboard ----------
function onGlobalKeydown(e: KeyboardEvent) {
  // Cmd/Ctrl+K to open. Don't intercept if a contentEditable / input
  // is active and uses Cmd+K for something else (rare); Tiptap doesn't.
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    if (open.value) close()
    else openPalette()
    return
  }
  if (e.key === 'Escape' && open.value) {
    e.preventDefault()
    close()
  }
}

function onInputKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (items.value.length === 0) return
    selected.value = (selected.value + 1) % items.value.length
    return
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (items.value.length === 0) return
    selected.value = (selected.value - 1 + items.value.length) % items.value.length
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    const item = items.value[selected.value]
    if (item) execute(item)
  }
}

function execute(item: Item) {
  void router.push(item.to)
  close()
}

onMounted(() => {
  document.addEventListener('keydown', onGlobalKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onGlobalKeydown)
})

function isSelected(idx: number): boolean {
  return idx === selected.value
}

function isNav(item: Item): item is NavCommand {
  return (item as NavCommand).kind === 'nav'
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/40 px-4 pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      @click.self="close"
    >
      <div
        class="w-full max-w-xl overflow-hidden rounded-xl bg-[color:var(--color-surface)] shadow-2xl ring-1 ring-[color:var(--color-rule)]"
      >
        <!-- Search input -->
        <div class="flex items-center gap-2 border-b border-[color:var(--color-rule)] px-4 py-3">
          <Search aria-hidden="true" :size="16" :stroke-width="1.75" class="text-muted" />
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            placeholder="Type a command or search tasks + pages…"
            class="min-w-0 flex-1 bg-transparent text-md text-ink outline-none placeholder:text-slate-400"
            @keydown="onInputKey"
          />
          <kbd
            class="rounded border border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-1.5 py-0.5 font-mono text-[10px] text-muted"
            aria-hidden="true"
          >
            esc
          </kbd>
        </div>

        <!-- Results -->
        <div class="max-h-[60vh] overflow-y-auto">
          <div
            v-if="items.length === 0 && !searching"
            class="px-4 py-8 text-center text-sm italic text-muted"
          >
            <template v-if="query.trim()">No matches for "{{ query }}".</template>
            <template v-else>Start typing to search, or use ↑↓ to pick a section.</template>
          </div>

          <ul v-else>
            <li
              v-for="(item, idx) in items"
              :key="isNav(item) ? 'nav-' + item.label : item.kind + '-' + item.id"
              class="flex cursor-pointer items-center gap-3 px-4 py-2 transition"
              :class="isSelected(idx) ? 'bg-violet-50' : 'hover:bg-[color:var(--color-surface-2)]'"
              role="option"
              :aria-selected="isSelected(idx)"
              @mouseenter="selected = idx"
              @click="execute(item)"
            >
              <template v-if="isNav(item)">
                <component
                  :is="item.icon"
                  aria-hidden="true"
                  :size="16"
                  :stroke-width="1.75"
                  class="w-5 shrink-0"
                />
                <div class="min-w-0 flex-1">
                  <p class="text-md font-medium text-ink">{{ item.label }}</p>
                  <p class="truncate text-[11px] text-muted">{{ item.description }}</p>
                </div>
                <span class="text-[10px] uppercase tracking-wider text-muted/70">Section</span>
              </template>
              <template v-else>
                <component
                  :is="item.kind === 'task' ? CheckSquare : FileText"
                  aria-hidden="true"
                  :size="16"
                  :stroke-width="1.75"
                  class="w-5 shrink-0"
                />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-md text-ink">{{ item.title }}</p>
                  <p class="text-[11px] text-muted">
                    {{ item.kind === 'task' ? 'Task' : 'Page' }}
                  </p>
                </div>
              </template>
            </li>
          </ul>
        </div>

        <!-- Footer hint row -->
        <div
          class="flex items-center justify-between border-t border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-4 py-1.5 text-[10px] text-muted"
        >
          <div class="flex items-center gap-3">
            <span><kbd class="font-mono">↑↓</kbd> navigate</span>
            <span><kbd class="font-mono">↵</kbd> open</span>
            <span><kbd class="font-mono">esc</kbd> close</span>
          </div>
          <span v-if="searching">Searching…</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>
