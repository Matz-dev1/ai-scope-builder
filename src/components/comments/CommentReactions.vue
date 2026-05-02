<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useReactionsStore } from '@/stores/reactions'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{ commentId: string }>()

const reactions = useReactionsStore()
const { user } = useAuth()

/** Quick-add palette. Same emojis as Slack/Linear/etc. for muscle memory. */
const QUICK_EMOJIS = ['👍', '❤️', '😄', '🎉', '👀', '🚀', '🤔', '✅']

const summaries = computed(
  () => reactions.summaryFor(props.commentId, user.value?.id ?? null).value,
)

const pickerOpen = ref(false)
const pickerRef = ref<HTMLElement | null>(null)

// Click outside the picker → close. Listener attached only while open.
function onDocumentMousedown(e: MouseEvent) {
  if (!pickerRef.value) return
  if (!pickerRef.value.contains(e.target as Node)) {
    pickerOpen.value = false
  }
}

watch(pickerOpen, (open) => {
  if (open) {
    document.addEventListener('mousedown', onDocumentMousedown)
  } else {
    document.removeEventListener('mousedown', onDocumentMousedown)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('mousedown', onDocumentMousedown)
})

async function onToggle(emoji: string) {
  pickerOpen.value = false
  try {
    await reactions.toggle(props.commentId, emoji)
  } catch (err) {
    console.error('[reactions] toggle failed:', err)
  }
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-1">
    <!-- Existing reactions -->
    <button
      v-for="r in summaries"
      :key="r.emoji"
      type="button"
      class="flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition"
      :class="
        r.byMe
          ? 'border-brand bg-brand/10 text-brand'
          : 'border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] text-muted hover:border-[color:var(--color-rule)] hover:bg-[color:var(--color-surface-2)]'
      "
      :title="
        r.byMe
          ? `You and ${r.count - 1} other${r.count > 2 ? 's' : ''}`
          : `${r.count} reaction${r.count > 1 ? 's' : ''}`
      "
      @click="onToggle(r.emoji)"
    >
      <span aria-hidden="true">{{ r.emoji }}</span>
      <span>{{ r.count }}</span>
    </button>

    <!-- Add picker -->
    <div ref="pickerRef" class="relative">
      <button
        type="button"
        class="rounded-full border border-dashed border-[color:var(--color-rule)] px-2 py-0.5 text-xs text-muted transition hover:border-slate-400 hover:text-ink"
        title="Add reaction"
        @click.stop="pickerOpen = !pickerOpen"
      >
        + 😊
      </button>

      <div
        v-if="pickerOpen"
        class="absolute left-0 top-full z-10 mt-1 flex gap-0.5 rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] p-1 shadow-md"
      >
        <button
          v-for="emoji in QUICK_EMOJIS"
          :key="emoji"
          type="button"
          class="rounded p-1 text-base transition hover:bg-[color:var(--color-surface-2)]"
          @click="onToggle(emoji)"
        >
          {{ emoji }}
        </button>
      </div>
    </div>
  </div>
</template>
