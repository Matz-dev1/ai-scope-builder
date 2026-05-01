<script setup lang="ts">
/**
 * Sidebar list of pages inside the Pages section.
 *
 * Mirrors the legacy PageSidebar (which was used when pages contained
 * tasks) but lives under the new section shell — its only job here is to
 * pick which Notion-style page is open in PageEditor. Parent owns the
 * active-page state via the `?p=<id>` query param.
 *
 * Drag-reorder uses vue-draggable-plus. The local copy is a shallowRef
 * + reassignment to dodge the same TS2589 trap the stores hit.
 */
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { usePagesStore, type Page } from '@/stores/pages'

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

// shallowRef + spread — vue-draggable-plus mutates in place during drag,
// which is fine because we only fire pages.reorder() on @end and the
// canonical store list re-syncs via the watcher below.
const localList = shallowRef<Page[]>([])

watch(
  () => pages.list,
  (next) => {
    localList.value = [...next]
  },
  { immediate: true },
)

const isEmpty = computed(() => !pages.loading && localList.value.length === 0)

onMounted(() => {
  pages.loadByWorkspace(props.workspaceId)
})

watch(
  () => props.workspaceId,
  (next, prev) => {
    if (next && next !== prev) pages.loadByWorkspace(next)
  },
)

// ---------- new page ----------
const creating = ref(false)
const createError = ref('')

async function onNewPage() {
  if (creating.value) return
  creating.value = true
  createError.value = ''
  try {
    const created = await pages.create(props.workspaceId, 'Untitled')
    emit('created', created.id)
    // Drop the user straight into rename mode after the route flips.
    await nextTick()
    startRename(created.id, created.title)
  } catch (err) {
    createError.value = err instanceof Error ? err.message : 'Failed to create page'
  } finally {
    creating.value = false
  }
}

// ---------- rename ----------
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)

function startRename(id: string, currentTitle: string) {
  renamingId.value = id
  renameDraft.value = currentTitle
  nextTick(() => {
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  })
}

async function commitRename() {
  if (!renamingId.value) return
  const id = renamingId.value
  const newTitle = renameDraft.value
  renamingId.value = null
  try {
    await pages.rename(id, newTitle)
  } catch (err) {
    console.error('[pages] rename failed:', err)
  }
}

function cancelRename() {
  renamingId.value = null
  renameDraft.value = ''
}

// ---------- drag-drop reorder ----------
async function onDragEnd() {
  const orderedIds = localList.value.map((p) => p.id)
  try {
    await pages.reorder(orderedIds)
  } catch (err) {
    console.error('[pages] reorder failed:', err)
  }
}

// ---------- delete ----------
async function onDelete(page: Page) {
  if (!confirm(`Delete "${page.title}"? This cannot be undone.`)) return
  try {
    await pages.remove(page.id)
    if (props.activePageId === page.id) emit('select', '')
  } catch (err) {
    console.error('[pages] delete failed:', err)
  }
}
</script>

<template>
  <aside class="flex h-full w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
    <header class="flex shrink-0 items-center justify-between border-b border-slate-200 px-3 py-2">
      <p class="text-xs font-semibold uppercase tracking-wider text-muted">Pages</p>
      <button
        v-if="!props.readOnly"
        type="button"
        class="rounded p-1 text-muted transition hover:bg-slate-100 hover:text-ink disabled:opacity-50"
        title="New page"
        :disabled="creating"
        @click="onNewPage"
      >
        <span aria-hidden="true">+</span>
        <span class="sr-only">New page</span>
      </button>
    </header>

    <p v-if="createError" class="px-3 py-2 text-xs text-red-600" role="alert">
      {{ createError }}
    </p>

    <p v-if="pages.loading" class="px-3 py-2 text-xs italic text-muted">Loading…</p>

    <p v-else-if="isEmpty" class="px-3 py-2 text-xs italic text-muted">
      {{ props.readOnly ? 'No pages yet.' : 'No pages yet. Click + to create one.' }}
    </p>

    <VueDraggable
      v-else
      v-model="localList"
      :animation="150"
      :disabled="props.readOnly"
      handle=".page-handle"
      class="flex flex-col gap-0.5 overflow-y-auto px-2 py-2"
      @end="onDragEnd"
    >
      <div
        v-for="page in localList"
        :key="page.id"
        class="group flex items-center gap-1 rounded-md px-1 py-1 text-sm transition"
        :class="page.id === activePageId ? 'bg-brand/10 text-brand' : 'text-ink hover:bg-slate-100'"
      >
        <span
          v-if="!props.readOnly"
          class="page-handle cursor-grab select-none px-1 text-muted opacity-0 transition group-hover:opacity-100 active:cursor-grabbing"
          aria-hidden="true"
          title="Drag to reorder"
        >
          ⋮⋮
        </span>

        <input
          v-if="!props.readOnly && renamingId === page.id"
          ref="renameInputRef"
          v-model="renameDraft"
          type="text"
          class="min-w-0 flex-1 rounded border border-brand/40 bg-white px-1 py-0.5 text-sm outline-none focus:ring-2 focus:ring-brand/20"
          @blur="commitRename"
          @keydown.enter.prevent="commitRename"
          @keydown.escape.prevent="cancelRename"
        />

        <button
          v-else
          type="button"
          class="min-w-0 flex-1 truncate text-left"
          :title="props.readOnly ? page.title : `${page.title} (double-click to rename)`"
          @click="emit('select', page.id)"
          @dblclick="!props.readOnly && startRename(page.id, page.title)"
        >
          {{ page.title }}
        </button>

        <button
          v-if="!props.readOnly"
          type="button"
          class="rounded p-0.5 text-muted opacity-0 transition hover:bg-slate-200 hover:text-red-600 group-hover:opacity-100"
          aria-label="Delete page"
          title="Delete page"
          @click.stop="onDelete(page)"
        >
          ×
        </button>
      </div>
    </VueDraggable>
  </aside>
</template>
