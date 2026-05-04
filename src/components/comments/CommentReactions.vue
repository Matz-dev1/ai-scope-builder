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

/**
 * The picker always renders to the RIGHT of the trigger button.
 * Originally rendered below — fine for most comments but the
 * latest one sits at the bottom of the scrolling thread container
 * (`max-h-[18rem] overflow-y-auto`) so the popup got clipped.
 * Threshold-based "flip up when tight" logic was unreliable at
 * the boundary; "always-up" worked but obscured the comment
 * itself. Sideways is the cleanest answer: the picker stays in
 * line with the trigger, doesn't cover comment text above OR
 * below, and there's always horizontal room (the comment row
 * extends to the right edge of the panel where padding leaves
 * plenty of clearance for the ~290px-wide picker).
 */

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
      class="flex items-center gap-1 rounded-full border px-2 py-0.5 text-sm transition"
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
        class="rounded-full border border-dashed border-[color:var(--color-rule)] px-2 py-0.5 text-sm text-muted transition hover:border-slate-400 hover:text-ink"
        :class="pickerOpen && 'opacity-40'"
        :title="pickerOpen ? 'Close reaction picker' : 'Add reaction'"
        @click.stop="pickerOpen = !pickerOpen"
      >
        + 😊
      </button>

      <!-- Render the picker to the RIGHT of the trigger so it
           doesn't get clipped by the scrolling thread container's
           bottom edge (an issue specifically on the latest
           comment). top-1/2 + -translate-y-1/2 keeps it visually
           centered with the trigger button. ml-1 leaves a small
           gap between trigger and picker. -->
      <div
        v-if="pickerOpen"
        class="absolute left-full top-1/2 z-10 ml-1 flex -translate-y-1/2 gap-0.5 rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] p-1 shadow-md"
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
