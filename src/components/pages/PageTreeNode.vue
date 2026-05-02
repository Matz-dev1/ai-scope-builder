<script setup lang="ts">
/**
 * One row in the pages tree, plus (when expanded) the draggable
 * sub-list of its children rendered via the same component.
 *
 * Selection / rename / delete / "+ subpage" / reorder all bubble back
 * up to PagesList through the action callbacks rather than emits —
 * recursive components with bubbled emits get noisy quickly, and the
 * action object is a stable shape pages.ts already exports the
 * primitives for.
 *
 * Expansion state is held by the parent (PagesList) in a shared Map
 * so collapse/expand is preserved when the tree re-renders due to a
 * drag or realtime event.
 */
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { VueDraggable } from 'vue-draggable-plus'
import { usePagesStore, type Page } from '@/stores/pages'

interface Actions {
  select: (id: string) => void
  remove: (page: Page) => void
  createSubpage: (parentId: string) => void
  reorder: (parentId: string | null, orderedIds: string[]) => void
}

const props = defineProps<{
  page: Page
  byParent: Map<string | null, Page[]>
  expanded: Map<string, boolean>
  depth: number
  activePageId: string | null
  readOnly: boolean
  actions: Actions
}>()

const pages = usePagesStore()

const children = computed(() => props.byParent.get(props.page.id) ?? [])
const hasChildren = computed(() => children.value.length > 0)
const isExpanded = computed(() => props.expanded.get(props.page.id) ?? true)

function toggle() {
  props.expanded.set(props.page.id, !isExpanded.value)
}

// Local mutable copy bound to vue-draggable-plus — same shallowRef +
// reassignment pattern used elsewhere in the codebase to dodge TS2589.
// Draggable mutates the array in place during drag, then we commit via
// onReorder on @end and the canonical store list re-syncs the tree on
// the next tick.
const localChildren = shallowRef<Page[]>([])

watch(
  children,
  (next) => {
    localChildren.value = [...next]
  },
  { immediate: true },
)

function onChildrenDragEnd() {
  // Same approach as PagesList.onRootsDragEnd — capture the user's
  // intended order, force localChildren back to canonical so the
  // v-for rebuilds (clearing any stale SortableJS CSS classes that
  // would otherwise hide the dragged element), then commit the
  // reorder only if the order actually changed.
  const orderedIds = localChildren.value.map((p) => p.id)
  localChildren.value = [...children.value]

  const canonicalIds = children.value.map((p) => p.id)
  if (orderedIds.length !== canonicalIds.length) return
  if (orderedIds.every((id, i) => id === canonicalIds[i])) return

  props.actions.reorder(props.page.id, orderedIds)
}

// ---------- rename ----------
const renaming = ref(false)
const renameDraft = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)

function startRename() {
  if (props.readOnly) return
  renameDraft.value = props.page.title
  renaming.value = true
  nextTick(() => {
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  })
}

async function commitRename() {
  if (!renaming.value) return
  const next = renameDraft.value
  renaming.value = false
  try {
    await pages.rename(props.page.id, next)
  } catch (err) {
    console.error('[pages] rename failed:', err)
  }
}

function cancelRename() {
  renaming.value = false
  renameDraft.value = ''
}
</script>

<template>
  <div class="flex flex-col">
    <div
      class="group flex items-center gap-0.5 rounded-md py-1 pr-1 text-sm transition"
      :class="[
        page.id === activePageId
          ? 'bg-brand/10 text-brand'
          : 'text-ink hover:bg-[color:var(--color-surface-2)]',
      ]"
      :style="{ paddingLeft: `${depth * 12 + 4}px` }"
    >
      <!-- Chevron (only when children exist) -->
      <button
        v-if="hasChildren"
        type="button"
        class="rounded p-0.5 text-muted transition hover:bg-slate-200 hover:text-ink"
        :aria-label="isExpanded ? 'Collapse' : 'Expand'"
        @click.stop="toggle"
      >
        <span
          aria-hidden="true"
          class="inline-block size-3 leading-none transition"
          :class="isExpanded ? 'rotate-90' : ''"
        >
          ▸
        </span>
      </button>
      <span v-else class="inline-block w-4" aria-hidden="true" />

      <!-- Drag handle -->
      <span
        v-if="!readOnly"
        class="page-handle cursor-grab select-none px-0.5 text-muted opacity-0 transition group-hover:opacity-100 active:cursor-grabbing"
        aria-hidden="true"
        title="Drag to reorder"
      >
        ⋮⋮
      </span>

      <!-- Title (or rename input) -->
      <input
        v-if="renaming"
        ref="renameInputRef"
        v-model="renameDraft"
        type="text"
        class="min-w-0 flex-1 rounded border border-brand/40 bg-[color:var(--color-surface)] px-1 py-0.5 text-sm outline-none focus:ring-2 focus:ring-brand/20"
        @blur="commitRename"
        @keydown.enter.prevent="commitRename"
        @keydown.escape.prevent="cancelRename"
      />
      <button
        v-else
        type="button"
        class="min-w-0 flex-1 truncate text-left"
        :title="readOnly ? page.title : `${page.title} (double-click to rename)`"
        @click="actions.select(page.id)"
        @dblclick="startRename"
      >
        {{ page.title }}
      </button>

      <!-- + subpage -->
      <button
        v-if="!readOnly"
        type="button"
        class="rounded p-0.5 text-muted opacity-0 transition hover:bg-slate-200 hover:text-ink group-hover:opacity-100"
        title="New subpage"
        @click.stop="actions.createSubpage(page.id)"
      >
        +
      </button>

      <!-- delete -->
      <button
        v-if="!readOnly"
        type="button"
        class="rounded p-0.5 text-muted opacity-0 transition hover:bg-slate-200 hover:text-red-600 group-hover:opacity-100"
        aria-label="Delete page"
        title="Delete page"
        @click.stop="actions.remove(page)"
      >
        ×
      </button>
    </div>

    <!-- Children (expanded) -->
    <VueDraggable
      v-if="isExpanded && hasChildren"
      v-model="localChildren"
      :animation="150"
      :disabled="readOnly"
      handle=".page-handle"
      class="flex flex-col"
      @end="onChildrenDragEnd"
    >
      <PageTreeNode
        v-for="child in localChildren"
        :key="child.id"
        :page="child"
        :by-parent="byParent"
        :expanded="expanded"
        :depth="depth + 1"
        :active-page-id="activePageId"
        :read-only="readOnly"
        :actions="actions"
      />
    </VueDraggable>
  </div>
</template>
