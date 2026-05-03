<script setup lang="ts">
/**
 * Notion-style page editor.
 *
 * Two fields, both autosaved with debouncing:
 *  - Title: single-line input → pages.rename
 *  - Body:  Tiptap rich doc   → pages.updateBody
 *
 * The store mutations are optimistic, so users get instant feedback;
 * we only show a transient "Saving…" indicator while the network round-
 * trip is in flight.
 *
 * Page lookup is by ID against the in-memory pages.list. The parent
 * (PagesSection) has already called pages.loadByWorkspace so that's
 * always populated; if the ID points to nothing we render a soft empty
 * state rather than throwing.
 *
 * Realtime + draft model: bodyDraft re-seeds ONLY when the page id
 * changes, NOT when its body changes. That guards against the
 * realtime-echo clobber bug — if the watcher re-seeds on every
 * page-row update, the user's own debounced save echoes back through
 * realtime → page ref changes → bodyDraft resets to the echoed body
 * → editor setContent → keystrokes typed between save and echo
 * disappear. Same fix applied to the title watcher (only reset on
 * id change). The body watcher's existing comment promised this
 * behaviour but the implementation didn't enforce it.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { usePagesStore } from '@/stores/pages'
import type { Json } from '@/lib/types'
import RichEditor from '@/components/ui/RichEditor.vue'

// Imperative ref to the body editor so the title-Enter handler can
// drop focus into the editor at the start of the doc, and the
// canvas-click handler can drop the caret at the end on click-past.
const bodyRef = ref<InstanceType<typeof RichEditor> | null>(null)

const props = defineProps<{
  pageId: string
  workspaceId: string
  readOnly: boolean
}>()

const pages = usePagesStore()

// The page we're editing — derived from the store cache so realtime
// updates from other clients flow through automatically.
const page = computed(() => pages.list.find((p) => p.id === props.pageId) ?? null)

// ---------- title ----------
// Local draft so the input stays responsive while debouncing the write.
const titleDraft = ref('')
let titleTimer: ReturnType<typeof setTimeout> | null = null
const TITLE_DEBOUNCE_MS = 600

// `lastSeenPageId` tracks which page id we last seeded our drafts
// from. Re-seed only when page.id differs from the last seen id —
// that's an ACTUAL page switch (or first load). Same-id reactions
// (realtime echo of our own save, store list re-sort, etc.) leave
// our in-flight typing intact.
//
// The previous implementation watched only `props.pageId`, which
// fired correctly on switches but missed the initial-load case:
// on reload, pageId is set immediately but `page` is null until
// pages.loadByWorkspace finishes — by then the watcher has
// already fired with bodyDraft=null and won't re-fire because
// pageId hasn't changed. Result: blank editor.
//
// Title and body MUST be seeded inside the same watcher callback.
// Two separate watchers fire in registration order: the first one
// (title) sets lastSeenPageId, then the second one (body) sees the
// id has already been claimed and skips seeding — leaving the
// editor empty on cold load. Symptom: refresh page → DB still has
// content, editor shows empty → first keystroke overwrites the
// real body with a near-empty doc → "content didn't save".
const lastSeenPageId = ref<string | null>(null)

function onTitleInput() {
  if (titleTimer) clearTimeout(titleTimer)
  titleTimer = setTimeout(commitTitle, TITLE_DEBOUNCE_MS)
}

async function commitTitle() {
  titleTimer = null
  if (!page.value) return
  const next = titleDraft.value.trim() || 'Untitled'
  if (next === page.value.title) return
  try {
    saving.value = true
    await pages.rename(page.value.id, next)
  } catch (err) {
    console.error('[pages] title save failed:', err)
  } finally {
    saving.value = false
  }
}

// ---------- body ----------
// Tiptap doc. RichEditor exposes v-model:modelValue, so we keep a local
// draft and push it to the store after a debounce.
//
// Using a separate `bodyDraft` (vs binding store directly) means typing
// stays smooth even if the network is slow, and lets us debounce writes
// at the keystroke level.
const bodyDraft = ref<object | null>(null)
let bodyTimer: ReturnType<typeof setTimeout> | null = null
const BODY_DEBOUNCE_MS = 800

// Single watcher seeds BOTH title and body together, then claims
// lastSeenPageId at the end. Re-seed only on a real page switch
// (or first load), not on every realtime echo of the same page's
// row. Without this guard the user's in-flight typing gets stomped
// when their own debounced save echoes back.
watch(
  page,
  (next) => {
    if (!next) {
      lastSeenPageId.value = null
      titleDraft.value = ''
      bodyDraft.value = null
      return
    }
    if (next.id !== lastSeenPageId.value) {
      titleDraft.value = next.title
      bodyDraft.value = (next.body as object | null) ?? null
      lastSeenPageId.value = next.id
    }
  },
  { immediate: true },
)

function onBodyUpdate(next: object) {
  bodyDraft.value = next
  if (bodyTimer) clearTimeout(bodyTimer)
  bodyTimer = setTimeout(commitBody, BODY_DEBOUNCE_MS)
}

async function commitBody() {
  bodyTimer = null
  if (!page.value) return
  // bodyDraft is a Tiptap JSONContent which is a Json subset.
  const value = bodyDraft.value as Json | null
  try {
    saving.value = true
    await pages.updateBody(page.value.id, value)
  } catch (err) {
    console.error('[pages] body save failed:', err)
  } finally {
    saving.value = false
  }
}

// Flush any pending debounce on unmount or when the page id changes
// out from under us — otherwise edits typed right before navigation
// would be lost.
function flushPending() {
  if (titleTimer) {
    clearTimeout(titleTimer)
    commitTitle()
  }
  if (bodyTimer) {
    clearTimeout(bodyTimer)
    commitBody()
  }
}

watch(
  () => props.pageId,
  (_next, prev) => {
    if (prev) flushPending()
  },
)

onBeforeUnmount(flushPending)

// ---------- saving indicator ----------
const saving = ref(false)

/**
 * Title Enter handler. Commits the title and moves focus into the
 * body editor at the first writable paragraph (RichEditor's
 * focusEditableStart inserts a leading paragraph if the first block
 * is atomic, so the caret never lands inside a code block / image).
 */
function onTitleEnter() {
  commitTitle()
  bodyRef.value?.focusEditableStart()
}

/**
 * Click anywhere on the page-canvas wrapper that ISN'T the title or
 * the editor itself: drop the caret at the end of the doc. Notion's
 * "click past the doc to keep writing" gesture. Narrow scope —
 * fires only when the click Y is below the editor's bounding rect
 * so clicks beside the column don't teleport the caret.
 */
function onCanvasClick(e: MouseEvent) {
  if (props.readOnly) return
  const target = e.target as HTMLElement | null
  if (!target) return
  if (target.closest('.ProseMirror') || target.closest('input')) return
  const editorEl = (e.currentTarget as HTMLElement).querySelector(
    '.ProseMirror',
  ) as HTMLElement | null
  if (!editorEl) return
  const editorRect = editorEl.getBoundingClientRect()
  if (e.clientY <= editorRect.bottom) return
  bodyRef.value?.focus('end')
}
</script>

<template>
  <div v-if="!page" class="flex flex-1 items-center justify-center text-md italic text-muted">
    Select a page from the list, or create a new one.
  </div>

  <!--
    Notion-style page canvas. The whole right pane is one continuous
    surface — no header bar, no card chrome around the editor. The
    title flows directly into the body, both centered inside a
    book-width column with generous padding.
  -->
  <div
    v-else
    class="relative flex min-w-0 flex-1 flex-col overflow-y-auto bg-[color:var(--color-surface)]"
    @click="onCanvasClick"
  >
    <span
      v-if="saving"
      class="pointer-events-none absolute right-6 top-4 z-10 rounded-full bg-[color:var(--color-surface-2)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted"
    >
      Saving…
    </span>

    <!-- pb-40 = ~10rem of breathing room at the bottom so the last
         line of text never sits flush against the viewport edge. -->
    <div class="mx-auto flex w-full max-w-3xl flex-1 flex-col px-12 pb-40 pt-16">
      <input
        v-model="titleDraft"
        type="text"
        class="mb-6 min-w-0 bg-transparent text-4xl font-bold leading-tight text-ink outline-none placeholder:text-slate-300 disabled:cursor-default"
        placeholder="Untitled"
        :disabled="readOnly"
        @input="onTitleInput"
        @blur="commitTitle"
        @keydown.enter.prevent="onTitleEnter"
      />

      <RichEditor
        :key="page.id"
        ref="bodyRef"
        :model-value="bodyDraft"
        :editable="!readOnly"
        :workspace-id="workspaceId"
        :parent-page-id="page.id"
        upload-parent-type="page"
        :upload-parent-id="page.id"
        bare
        placeholder="Start writing — use @ to mention a teammate, or / to insert a block."
        @update:model-value="onBodyUpdate"
      />
    </div>
  </div>
</template>
