<script setup lang="ts">
import { computed } from 'vue'
import { formatDistanceToNow } from 'date-fns'
import type { Comment } from '@/stores/comments'
import { useAuth } from '@/composables/useAuth'
import RichEditor from '@/components/ui/RichEditor.vue'
import CommentReactions from './CommentReactions.vue'

const props = defineProps<{ comment: Comment }>()
const emit = defineEmits<{ remove: [id: string] }>()

const { user } = useAuth()

const isAuthor = computed(() => user.value?.id === props.comment.author_id)

/** Until we add a profiles join, show the current user's email on their
 * own comments and a placeholder for everyone else. Phase 3 introduces
 * client invitations and a profiles fetch — at that point we'll replace
 * "Someone" with the actual author's display name. */
const authorLabel = computed(() => {
  if (isAuthor.value) return user.value?.email ?? 'You'
  if (!props.comment.author_id) return 'System'
  return 'Someone'
})

const initials = computed(() => {
  const source = authorLabel.value
  return source
    .split(/[@\s.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('')
})

const timeRel = computed(() =>
  formatDistanceToNow(new Date(props.comment.created_at), { addSuffix: true }),
)

/** Pass-through model for read-only RichEditor: no v-model two-way bind. */
const body = computed(() => (props.comment.body ?? null) as object | null)
</script>

<template>
  <article class="group flex gap-3">
    <span
      class="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/10 text-xs font-semibold text-brand"
      :title="authorLabel"
      aria-hidden="true"
    >
      {{ initials || '?' }}
    </span>

    <div class="min-w-0 flex-1">
      <header class="mb-1 flex items-baseline gap-2">
        <span class="text-sm font-medium text-ink">{{ authorLabel }}</span>
        <span class="text-xs text-muted">{{ timeRel }}</span>
        <button
          v-if="isAuthor"
          type="button"
          class="ml-auto rounded p-0.5 text-xs text-muted opacity-0 transition hover:bg-[color:var(--color-surface-2)] hover:text-red-600 group-hover:opacity-100"
          aria-label="Delete comment"
          title="Delete comment"
          @click="emit('remove', comment.id)"
        >
          ×
        </button>
      </header>

      <RichEditor :model-value="body" :editable="false" :minimal="true" />

      <div class="mt-1.5">
        <CommentReactions :comment-id="comment.id" />
      </div>
    </div>
  </article>
</template>
