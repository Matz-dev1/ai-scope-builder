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
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { usePagesStore } from '@/stores/pages'
import type { Json } from '@/lib/types'
import RichEditor from '@/components/ui/RichEditor.vue'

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

watch(
  page,
  (next) => {
    // Reset draft whenever the underlying page changes (switch pages,
    // realtime update from another tab, etc.). Skip if the draft
    // already matches to avoid clobbering an in-flight edit.
    if (!next) {
      titleDraft.value = ''
      return
    }
    if (titleDraft.value !== next.title) {
      titleDraft.value = next.title
    }
  },
  { immediate: true },
)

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

watch(
  page,
  (next) => {
    if (!next) {
      bodyDraft.value = null
      return
    }
    // Only reseed from store when the ID changes — otherwise the
    // user's in-flight edits would get stomped by their own committed
    // doc bouncing back through the watcher.
    bodyDraft.value = (next.body as object | null) ?? null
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
</script>

<template>
  <div v-if="!page" class="flex flex-1 items-center justify-center text-sm italic text-muted">
    Select a page from the list, or create a new one.
  </div>

  <div v-else class="flex min-w-0 flex-1 flex-col">
    <!-- Title bar -->
    <header class="flex shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-6 py-3">
      <input
        v-model="titleDraft"
        type="text"
        class="min-w-0 flex-1 bg-transparent text-2xl font-semibold text-ink outline-none placeholder:text-slate-300 disabled:cursor-default"
        placeholder="Untitled"
        :disabled="readOnly"
        @input="onTitleInput"
        @blur="commitTitle"
        @keydown.enter.prevent="commitTitle"
      />
      <span
        v-if="saving"
        class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted"
      >
        Saving…
      </span>
    </header>

    <!-- Body -->
    <div class="flex min-h-0 flex-1 overflow-y-auto bg-slate-50 px-6 py-6">
      <div class="mx-auto w-full max-w-3xl">
        <RichEditor
          :key="page.id"
          :model-value="bodyDraft"
          :editable="!readOnly"
          :workspace-id="workspaceId"
          placeholder="Start writing — use @ to mention a teammate."
          @update:model-value="onBodyUpdate"
        />
      </div>
    </div>
  </div>
</template>
