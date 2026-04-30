<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useCommentsStore, type CommentParentType } from '@/stores/comments'
import { useReactionsStore } from '@/stores/reactions'
import type { Json } from '@/lib/types'
import CommentItem from './CommentItem.vue'
import RichEditor from '@/components/ui/RichEditor.vue'

const props = defineProps<{
  parentType: CommentParentType
  parentId: string
  workspaceId: string
}>()

const comments = useCommentsStore()
const reactions = useReactionsStore()

const list = comments.listFor(props.parentType, props.parentId)

async function loadAll() {
  await comments.loadFor(props.parentType, props.parentId)
  // Bulk-load reactions for all comments now visible — saves N
  // round-trips and keeps the bar usable immediately.
  const ids = list.value.map((c) => c.id)
  if (ids.length > 0) await reactions.loadForComments(ids)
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
const draft = ref<object | null>(null)
const submitting = ref(false)
const errorMsg = ref('')

/** Tiptap returns an empty doc as { type:'doc', content:[{type:'paragraph'}] }
 * — i.e. `null` is rare; users typically delete to leave an empty paragraph.
 * We treat any of: null, no doc.content, single empty paragraph as "empty". */
function isEmpty(doc: object | null): boolean {
  if (!doc) return true
  type DocNode = { type?: string; content?: DocNode[]; text?: string }
  const root = doc as DocNode
  if (!root.content || root.content.length === 0) return true
  if (root.content.length === 1) {
    const only = root.content[0]
    if (only?.type === 'paragraph' && (!only.content || only.content.length === 0)) return true
  }
  return false
}

async function submit() {
  if (submitting.value || isEmpty(draft.value)) return
  submitting.value = true
  errorMsg.value = ''
  try {
    await comments.create({
      parent_type: props.parentType,
      parent_id: props.parentId,
      workspace_id: props.workspaceId,
      body: draft.value as Json,
    })
    // Clear the composer for the next comment.
    draft.value = null
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to post comment'
  } finally {
    submitting.value = false
  }
}

async function onRemove(id: string) {
  if (!confirm('Delete this comment?')) return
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
      <p class="text-xs font-semibold uppercase tracking-wider text-muted">Comments</p>
      <p v-if="list.length > 0" class="text-xs text-muted">
        {{ list.length }} comment<span v-if="list.length !== 1">s</span>
      </p>
    </header>

    <!-- Existing comments, oldest -> newest -->
    <div v-if="list.length > 0" class="flex flex-col gap-4">
      <CommentItem
        v-for="comment in list"
        :key="comment.id"
        :comment="comment"
        @remove="onRemove"
      />
    </div>

    <p v-else class="text-xs italic text-muted">No comments yet. Start the thread below.</p>

    <!-- Composer -->
    <div class="flex flex-col gap-2">
      <RichEditor
        v-model="draft"
        placeholder="Leave a comment… (type @ to mention)"
        :workspace-id="props.workspaceId"
      />
      <p v-if="errorMsg" class="text-sm text-red-600" role="alert">{{ errorMsg }}</p>
      <div class="flex justify-end">
        <button
          type="button"
          :disabled="submitting || isEmpty(draft)"
          class="rounded-lg bg-brand px-3 py-1.5 text-sm font-medium text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
          @click="submit"
        >
          {{ submitting ? 'Posting…' : 'Post comment' }}
        </button>
      </div>
    </div>
  </section>
</template>
