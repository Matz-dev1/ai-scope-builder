<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { usePagesStore, type Page } from '@/stores/pages'

// withDefaults because boolean props default to `false` in Vue 3 — using
// it here for clarity (readOnly defaulting to false IS what we want, but
// we make it explicit so future-me doesn't go hunting for the default).
const props = withDefaults(
  defineProps<{
    workspaceId: string
    /** ID of the currently open page, or null when none is selected. */
    activePageId: string | null
    /** When true: hide '+ New page', drag handles, rename and delete.
     * Used for invited clients — they can navigate pages but not edit them. */
    readOnly?: boolean
  }>(),
  { readOnly: false },
)

const emit = defineEmits<{
  select: [pageId: string]
}>()

const pages = usePagesStore()

// Local copy bound to vue-draggable-plus. shallowRef avoids the
// UnwrapRef<Page[]> recursion that hits TS2589 (same fix as the
// tasks/pages stores). vue-draggable-plus mutates the array in place
// during drag — that's fine; we only call .reorder() after @end, and
// the next pages.list watcher tick reassigns from the canonical store
// list.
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
    emit('select', created.id)
    // Drop the user straight into rename mode.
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
  if (!confirm(`Delete "${page.title}"? Tasks on this page will also be deleted.`)) return
  try {
    await pages.remove(page.id)
    if (props.activePageId === page.id) emit('select', '')
  } catch (err) {
    console.error('[pages] delete failed:', err)
  }
}
</script>

<template>
  <nav class="flex flex-col gap-2 px-3 py-4">
    <div class="flex items-center justify-between px-2">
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
    </div>

    <p v-if="createError" class="px-2 text-xs text-red-600" role="alert">{{ createError }}</p>

    <p v-if="pages.loading" class="px-2 text-xs italic text-muted">Loading…</p>

    <p v-else-if="isEmpty" class="px-2 text-xs italic text-muted">
      {{ props.readOnly ? 'No pages yet.' : 'No pages yet. Click + to create one.' }}
    </p>

    <VueDraggable
      v-else
      v-model="localList"
      :animation="150"
      :disabled="props.readOnly"
      handle=".page-handle"
      class="flex flex-col gap-0.5"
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
  </nav>
</template>
