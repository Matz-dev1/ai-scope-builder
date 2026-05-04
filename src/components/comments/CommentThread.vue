<script setup lang="ts">
import { computed, inject, onMounted, ref, watch, type ComputedRef } from 'vue'
import { useCommentsStore, type CommentParentType } from '@/stores/comments'
import { useReactionsStore } from '@/stores/reactions'
import type { Json } from '@/lib/types'
import CommentItem from './CommentItem.vue'
import { polished } from '@/lib/animate'
import { useConfirm } from '@/composables/useConfirm'

const confirm = useConfirm()
import RichEditor from '@/components/ui/RichEditor.vue'

// Provided by WorkspaceView. Hides the composer for viewers (rank 1)
// so they don't fill out a post that RLS would reject. Default true
// when there's no provider (e.g. CommentThread mounted in a future
// non-workspace context) so we don't accidentally lock everyone out.
const canComment = inject<ComputedRef<boolean> | undefined>('asbCanComment', undefined)
const allowPost = computed(() => canComment?.value ?? true)

const props = defineProps<{
  parentType: CommentParentType
  parentId: string
  workspaceId: string
}>()

const comments = useCommentsStore()
const reactions = useReactionsStore()

// list is a fresh computed that reads props.parentType / .parentId
// on every access. The previous version used comments.listFor(),
// which captures the values at setup time — when the parent
// switched (e.g. clicking between preview pins) the computed kept
// returning the FIRST parent's comments. Reading props.* inside the
// computed body fixes the binding to the current props.
const list = computed(() => comments.byParent[`${props.parentType}:${props.parentId}`] ?? [])

async function loadAll() {
  try {
    await comments.loadFor(props.parentType, props.parentId)
    // Bulk-load reactions for all comments now visible — saves N
    // round-trips and keeps the bar usable immediately.
    const ids = list.value.map((c) => c.id)
    if (ids.length > 0) await reactions.loadForComments(ids)
  } catch (e) {
    console.error('[CommentThread] loadAll failed', e)
  }
}

onMounted(loadAll)

// Reload when navigating between parents (e.g. opening a different task).
watch(
  () => [props.parentType, props.parentId],
  ([nextType, nextId], [prevType, prevId]) => {
    if (nextType !== prevType || nextId !== prevId) {
      loadAll()
    }
  },
)

// When new comments arrive (via realtime or our own create), pull
// their reactions in. Only fetches missing IDs — already-loaded
// comments are skipped.
watch(
  list,
  (next) => {
    const missing = next.map((c) => c.id).filter((id) => !(id in reactions.byComment))
    if (missing.length > 0) reactions.loadForComments(missing)
  },
  { flush: 'post' },
)

// ---------- composer ----------
//
// We bypass v-model for the composer and drive RichEditor imperatively
// via a template ref. Reasons:
//   - Reading `editor.getJSON()` at submit time avoids any chance of
//     reading a stale draft caused by the parent↔editor watcher.
//   - `editor.commands.clearContent()` resets cleanly without bouncing
//     through the prop-watcher (which would set with emitUpdate:false
//     and leave Tiptap's internal state out of sync with the parent
//     ref, causing the next typed comment to silently land empty).
//
// We still need *some* reactive state to enable/disable the Post button.
// `composerEmpty` mirrors editor.isEmpty via the editor's update events
// (RichEditor still emits update:modelValue on every change).
const draft = ref<object | null>(null)
const submitting = ref(false)
const errorMsg = ref('')
const editorRef = ref<{
  getJSON: () => object | null
  isEmpty: () => boolean
  clear: () => void
  focus: () => void
} | null>(null)

/** True iff the editor has no meaningful content. Recomputed on every
 * v-model emit (Tiptap fires onUpdate on every keystroke). */
const composerEmpty = computed(() => {
  // If the v-model has emitted nothing yet, the editor is still empty.
  if (!draft.value) return true
  type Doc = { content?: { type?: string; content?: unknown[] }[] }
  const d = draft.value as Doc
  if (!d.content || d.content.length === 0) return true
  if (d.content.length === 1) {
    const only = d.content[0]
    if (only?.type === 'paragraph' && (!only.content || only.content.length === 0)) {
      return true
    }
  }
  return false
})

async function submit() {
  if (submitting.value) return
  // Read fresh JSON straight from the editor — never trust the prop
  // round-trip for the submit value.
  const body = editorRef.value?.getJSON() ?? null
  if (editorRef.value?.isEmpty() ?? true) return
  if (!body) return

  submitting.value = true
  errorMsg.value = ''
  try {
    await comments.create({
      parent_type: props.parentType,
      parent_id: props.parentId,
      workspace_id: props.workspaceId,
      body: body as Json,
    })
    // Imperative reset — keeps Tiptap's internal state aligned with the
    // parent ref. Updating draft.value too so composerEmpty flips back
    // to true immediately (won't wait for the next onUpdate).
    editorRef.value?.clear()
    draft.value = null
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to post comment'
  } finally {
    submitting.value = false
  }
}

async function onRemove(id: string) {
  const ok = await confirm({ title: 'Delete this comment?', danger: true })
  if (!ok) return
  try {
    await comments.remove(id, props.parentType, props.parentId)
  } catch (err) {
    console.error('[comments] remove failed:', err)
  }
}
</script>

<template>
  <section class="flex flex-col gap-4">
    <header class="flex items-baseline justify-between">
      <p class="text-sm font-semibold uppercase tracking-wider text-muted">Comments</p>
      <p v-if="list.length > 0" class="text-sm text-muted">
        {{ list.length }} comment<span v-if="list.length !== 1">s</span>
      </p>
    </header>

    <!-- Existing comments, oldest -> newest. The list has its own scroll
         region with a max-height so the composer stays in view no matter
         how many comments accumulate. pr-1 keeps the scrollbar from
         clipping reaction pills. -->
    <div
      v-if="list.length > 0"
      v-auto-animate="polished"
      class="flex max-h-[18rem] flex-col gap-4 overflow-y-auto pr-1"
    >
      <CommentItem
        v-for="comment in list"
        :key="comment.id"
        :comment="comment"
        @remove="onRemove"
      />
    </div>

    <p v-else-if="allowPost" class="text-sm italic text-muted">
      No comments yet. Start the thread below.
    </p>
    <p v-else-if="list.length === 0" class="text-sm italic text-muted">No comments yet.</p>

    <!-- Composer — hidden for viewers (canComment === false). They
         see the thread + reactions but no post UI. -->
    <div v-if="allowPost" class="flex flex-col gap-2">
      <RichEditor
        ref="editorRef"
        v-model="draft"
        placeholder="Leave a comment… (type @ to mention)"
        :workspace-id="props.workspaceId"
      />
      <p v-if="errorMsg" class="text-md text-red-600" role="alert">{{ errorMsg }}</p>
      <div class="flex justify-end">
        <button
          type="button"
          :disabled="submitting || composerEmpty"
          class="btn-primary px-3 py-1.5 text-md"
          @click="submit"
        >
          {{ submitting ? 'Posting…' : 'Post comment' }}
        </button>
      </div>
    </div>
    <p
      v-else
      class="rounded-md bg-[color:var(--color-surface-2)] px-3 py-2 text-sm italic text-muted ring-1 ring-[color:var(--color-rule)]"
    >
      You have read-only access to this workspace. Ask the owner for commenter access to post.
    </p>
  </section>
</template>
