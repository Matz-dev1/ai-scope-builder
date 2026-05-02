<script setup lang="ts">
/**
 * NodeView for the `pageLink` Tiptap node. Three states:
 *
 *  1. Linked + bound — a real pageId is set. Renders the linked
 *     page's live title (reactive on the pages store, so renames
 *     update every chip). Click navigates to ?p=<id>.
 *  2. Empty + editable — no pageId yet (e.g. inserted via /link).
 *     Renders a "Pick page…" button; clicking opens a Teleported
 *     popup with the workspace's pages, filterable by typing.
 *     Selecting a page sets attrs.pageId.
 *  3. Empty + read-only — fallback muted "Untitled page" so guests
 *     don't see the picker.
 */
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NodeViewWrapper } from '@tiptap/vue-3'
import { usePagesStore, type Page } from '@/stores/pages'

const props = defineProps<{
  node: { attrs: { pageId: string | null } }
  updateAttributes: (attrs: { pageId: string | null }) => void
  editor: { isEditable: boolean }
}>()

const route = useRoute()
const router = useRouter()
const pages = usePagesStore()

const editable = computed(() => props.editor.isEditable)
const linked = computed(() => {
  if (!props.node.attrs.pageId) return null
  return pages.list.find((p) => p.id === props.node.attrs.pageId) ?? null
})
const title = computed(() => linked.value?.title || 'Untitled page')

function open() {
  const pageId = props.node.attrs.pageId
  if (!pageId) return
  const wsId = String(route.params.id ?? '')
  if (!wsId) return
  router.replace({
    name: 'workspace-section',
    params: { id: wsId, section: 'pages' },
    query: { p: pageId },
  })
}

// ---------- empty-state picker ----------
const buttonRef = ref<HTMLButtonElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const pickerOpen = ref(false)
const pickerPos = ref<{ top: number; left: number }>({ top: 0, left: 0 })
const pickerQuery = ref('')

const pickerItems = computed(() => {
  const q = pickerQuery.value.trim().toLowerCase()
  const all = pages.list.slice().sort((a, b) => a.title.localeCompare(b.title))
  if (!q) return all.slice(0, 10)
  return all.filter((p) => p.title.toLowerCase().includes(q)).slice(0, 10)
})

function positionPicker() {
  const r = buttonRef.value?.getBoundingClientRect()
  if (!r) return
  pickerPos.value = { top: r.bottom + 4, left: r.left }
}

function openPicker() {
  if (!editable.value) return
  positionPicker()
  pickerOpen.value = true
  pickerQuery.value = ''
  nextTick(() => inputRef.value?.focus())
  window.addEventListener('scroll', positionPicker, true)
  window.addEventListener('resize', positionPicker)
  document.addEventListener('mousedown', onOutsideClick)
}

function closePicker() {
  pickerOpen.value = false
  window.removeEventListener('scroll', positionPicker, true)
  window.removeEventListener('resize', positionPicker)
  document.removeEventListener('mousedown', onOutsideClick)
}

function onOutsideClick(e: MouseEvent) {
  // Closing on outside-click means picking the only-other-thing-on-
  // the-page (the button) reopens it via @click — handled fine.
  const path = e.composedPath()
  if (buttonRef.value && path.includes(buttonRef.value)) return
  // The popup itself is teleported; check by data-attr.
  for (const el of path) {
    if (el instanceof HTMLElement && el.dataset.pageLinkPicker === 'true') return
  }
  closePicker()
}

function pick(p: Page) {
  props.updateAttributes({ pageId: p.id })
  closePicker()
}

onBeforeUnmount(closePicker)
</script>

<template>
  <NodeViewWrapper as="span" class="inline-block">
    <!-- State 1: linked -->
    <button
      v-if="linked"
      type="button"
      class="inline-flex items-center gap-1 rounded-md bg-[color:var(--color-surface-2)] px-2 py-0.5 text-md font-medium text-ink transition hover:bg-slate-200"
      @click="open"
    >
      <span aria-hidden="true">📄</span>
      <span class="underline decoration-slate-300 decoration-1 underline-offset-2">
        {{ title }}
      </span>
    </button>

    <!-- State 2: empty + editable picker -->
    <button
      v-else-if="editable"
      ref="buttonRef"
      type="button"
      class="inline-flex items-center gap-1 rounded-md border border-dashed border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-2 py-0.5 text-md font-medium text-muted transition hover:border-brand hover:text-brand"
      @click="openPicker"
    >
      <span aria-hidden="true">📄</span>
      <span>Pick page…</span>
    </button>

    <!-- State 3: empty + read-only -->
    <span
      v-else
      class="inline-flex items-center gap-1 rounded-md bg-[color:var(--color-surface-2)] px-2 py-0.5 text-md italic text-muted"
    >
      <span aria-hidden="true">📄</span>
      <span>Untitled page</span>
    </span>

    <Teleport to="body">
      <div
        v-if="pickerOpen"
        data-page-link-picker="true"
        class="fixed z-50 flex w-72 flex-col overflow-hidden rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] shadow-lg"
        :style="{ top: `${pickerPos.top}px`, left: `${pickerPos.left}px` }"
      >
        <input
          ref="inputRef"
          v-model="pickerQuery"
          type="text"
          placeholder="Search pages…"
          class="border-b border-[color:var(--color-rule)] px-3 py-2 text-md outline-none placeholder:text-slate-400"
          @keydown.escape.prevent="closePicker"
          @keydown.enter.prevent="pickerItems[0] && pick(pickerItems[0])"
        />
        <div class="max-h-60 overflow-y-auto">
          <p v-if="pickerItems.length === 0" class="px-3 py-2 text-sm italic text-muted">
            No pages match.
          </p>
          <button
            v-for="p in pickerItems"
            :key="p.id"
            type="button"
            class="flex w-full items-center gap-2 px-3 py-2 text-left text-md text-ink transition hover:bg-[color:var(--color-surface-2)]"
            @click="pick(p)"
          >
            <span aria-hidden="true">📄</span>
            <span class="min-w-0 flex-1 truncate">{{ p.title }}</span>
          </button>
        </div>
      </div>
    </Teleport>
  </NodeViewWrapper>
</template>
