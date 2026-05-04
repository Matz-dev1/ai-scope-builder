<script setup lang="ts">
/**
 * Tree-rendered sidebar list of pages inside the Pages section.
 *
 * Subpages live under their parent in PagesList; this component owns
 * the actions table (select / remove / createSubpage / reorder) and
 * the shared expansion state, and hands them down through PageTreeNode.
 *
 * The pages.list store is a flat array of all pages in the workspace;
 * we group them on parent_page_id into a `byParent` map so each subtree
 * can be rendered in its own draggable container.
 */
import { computed, onMounted, reactive, shallowRef, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { usePagesStore, type Page } from '@/stores/pages'
import PageTreeNode from '@/components/pages/PageTreeNode.vue'
import { useConfirm } from '@/composables/useConfirm'

const confirm = useConfirm()

const props = withDefaults(
  defineProps<{
    workspaceId: string
    /** Currently open page, or null when none is selected. */
    activePageId: string | null
    /** Hide +New / drag handles / rename / delete for invited clients. */
    readOnly?: boolean
  }>(),
  { readOnly: false },
)

const emit = defineEmits<{
  select: [pageId: string]
  /** Fired after a brand-new page is created so the parent can route to it. */
  created: [pageId: string]
}>()

const pages = usePagesStore()

// ---------- tree shape ----------
// Group pages by parent_page_id and pre-sort each bucket by position so
// the tree render order is deterministic. Keys are parent ids; null
// holds top-level (root) pages.
const byParent = computed(() => {
  const map = new Map<string | null, Page[]>()
  for (const p of pages.list) {
    const key = p.parent_page_id
    const existing = map.get(key) ?? []
    existing.push(p)
    map.set(key, existing)
  }
  for (const arr of map.values()) {
    arr.sort((a, b) => a.position - b.position)
  }
  return map
})

const roots = computed(() => byParent.value.get(null) ?? [])

const isEmpty = computed(() => !pages.loading && pages.list.length === 0)

// Shared expansion state — keyed by page id, default expanded. A
// reactive Map so toggles in PageTreeNode propagate without re-render
// fights.
const expanded = reactive(new Map<string, boolean>())

// ---------- top-level draggable ----------
const localRoots = shallowRef<Page[]>([])
watch(
  roots,
  (next) => {
    localRoots.value = [...next]
  },
  { immediate: true },
)

async function onRootsDragEnd() {
  // Capture what the user dragged the order TO, then immediately
  // reset localRoots from the canonical store list. Two reasons:
  //
  //   1. Spill case (dropped outside the sortable container): the
  //      lib has removed the dragged item from `localRoots` but
  //      never committed it to the store. Reset restores the item.
  //
  //   2. SortableJS DOM residue: even on a reorder that doesn't
  //      change the array length, the lib can leave CSS classes
  //      (.sortable-fallback, .sortable-ghost, display:none on
  //      the dragged element) on individual <li>s. A length-only
  //      length-only guard didn't catch this — the element stayed
  //      visually hidden until the next workspace remount.
  //
  // Forcing localRoots to a fresh array reference makes Vue rebuild
  // the v-for, which destroys + re-creates the <li> elements with
  // no stale classes. Then we compare the captured order to the
  // canonical one — if it differs (real reorder), commit; if it
  // matches (no-op or spill), do nothing.
  const orderedIds = localRoots.value.map((p) => p.id)
  localRoots.value = [...roots.value]

  const canonicalIds = roots.value.map((p) => p.id)
  if (orderedIds.length !== canonicalIds.length) return
  if (orderedIds.every((id, i) => id === canonicalIds[i])) return

  await reorder(null, orderedIds)
}

// ---------- shared actions ----------
function selectPage(id: string) {
  emit('select', id)
}

async function reorder(_parentId: string | null, orderedIds: string[]) {
  try {
    await pages.reorder(orderedIds)
  } catch (err) {
    console.error('[pages] reorder failed:', err)
  }
}

async function remove(page: Page) {
  const ok = await confirm({
    title: `Delete "${page.title}"?`,
    body: 'Subpages and their tasks will also be deleted. This cannot be undone.',
    danger: true,
  })
  if (!ok) return
  try {
    await pages.remove(page.id)
    if (props.activePageId === page.id) emit('select', '')
  } catch (err) {
    console.error('[pages] delete failed:', err)
  }
}

async function createSubpage(parentId: string) {
  try {
    const created = await pages.create(props.workspaceId, 'Untitled', parentId)
    expanded.set(parentId, true)
    emit('created', created.id)
  } catch (err) {
    console.error('[pages] create subpage failed:', err)
  }
}

const actions = {
  select: selectPage,
  remove,
  createSubpage,
  reorder,
}

// ---------- new top-level page ----------
const creating = shallowRef(false)
const createError = shallowRef('')

async function onNewRootPage() {
  if (creating.value) return
  creating.value = true
  createError.value = ''
  try {
    const created = await pages.create(props.workspaceId, 'Untitled', null)
    emit('created', created.id)
  } catch (err) {
    createError.value = err instanceof Error ? err.message : 'Failed to create page'
  } finally {
    creating.value = false
  }
}

onMounted(() => {
  pages.loadByWorkspace(props.workspaceId).catch((e) => {
    console.error('[PagesList] loadByWorkspace failed', e)
  })
})

watch(
  () => props.workspaceId,
  (next, prev) => {
    if (next && next !== prev) pages.loadByWorkspace(next)
  },
)
</script>

<template>
  <aside
    class="flex h-full w-60 shrink-0 flex-col border-r border-[color:var(--color-rule)] bg-[color:var(--color-surface)]"
  >
    <header
      class="flex shrink-0 items-center justify-between border-b border-[color:var(--color-rule)] px-3 py-2"
    >
      <p class="text-sm font-semibold uppercase tracking-wider text-muted">Pages</p>
      <button
        v-if="!props.readOnly"
        type="button"
        class="rounded p-1 text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink disabled:opacity-50"
        title="New page"
        :disabled="creating"
        @click="onNewRootPage"
      >
        <span aria-hidden="true">+</span>
        <span class="sr-only">New page</span>
      </button>
    </header>

    <p v-if="createError" class="px-3 py-2 text-sm text-red-600" role="alert">
      {{ createError }}
    </p>

    <p v-if="pages.loading" class="px-3 py-2 text-sm italic text-muted">Loading…</p>

    <p v-else-if="isEmpty" class="px-3 py-2 text-sm italic text-muted">
      {{ props.readOnly ? 'No pages yet.' : 'No pages yet. Click + to create one.' }}
    </p>

    <VueDraggable
      v-else
      v-model="localRoots"
      :animation="150"
      :disabled="props.readOnly"
      handle=".page-handle"
      class="flex flex-col gap-0.5 overflow-y-auto px-2 py-2"
      @end="onRootsDragEnd"
    >
      <PageTreeNode
        v-for="root in localRoots"
        :key="root.id"
        :page="root"
        :by-parent="byParent"
        :expanded="expanded"
        :depth="0"
        :active-page-id="activePageId"
        :read-only="readOnly"
        :actions="actions"
      />
    </VueDraggable>
  </aside>
</template>
