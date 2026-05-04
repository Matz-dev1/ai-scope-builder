<script setup lang="ts">
/**
 * Global confirmation host. Mounted once at the App.vue level —
 * useConfirm() pushes a request into a module-level ref and this
 * component renders the modal whenever the ref is non-null.
 *
 * Using a native <dialog> for free focus-trap, Esc-to-cancel, and
 * focus restore on close. The backdrop blur and glass-card panel
 * styling pull from main.css design tokens so the modal reads as
 * part of the workspace, not a bolted-on browser primitive.
 *
 * Keyboard:
 *   - Esc           → cancel (resolves false)
 *   - Enter         → confirm (resolves true) — only when the
 *                     confirm button has focus, which it does on
 *                     mount via autofocus.
 *   - Click backdrop → cancel
 */
import { computed, ref, watch, nextTick } from 'vue'
import { _useConfirmRequest, _resolveConfirm } from '@/composables/useConfirm'

const request = _useConfirmRequest()

// Native <dialog> ref — we drive open/close via showModal()/close()
// instead of a v-if, so the browser's focus-trap + ::backdrop
// pseudo-element work as designed.
const dialogEl = ref<HTMLDialogElement | null>(null)
// Focus target on open. We auto-focus the confirm button so Enter
// commits the action (matching native confirm() on most platforms),
// while Esc cancels.
const confirmBtnRef = ref<HTMLButtonElement | null>(null)

// Open / close the dialog in lockstep with the request slot.
watch(
  request,
  async (next) => {
    const el = dialogEl.value
    if (!el) return
    if (next && !el.open) {
      el.showModal()
      // Focus the confirm button after the dialog mounts. nextTick
      // alone isn't enough on Firefox — wait one paint via raf.
      await nextTick()
      requestAnimationFrame(() => confirmBtnRef.value?.focus())
    } else if (!next && el.open) {
      el.close()
    }
  },
  { immediate: true },
)

const computedConfirmLabel = computed(
  () => request.value?.confirmLabel ?? (request.value?.danger ? 'Delete' : 'Confirm'),
)
const computedCancelLabel = computed(() => request.value?.cancelLabel ?? 'Cancel')

function onConfirm() {
  _resolveConfirm(true)
}

function onCancel() {
  _resolveConfirm(false)
}

// Native <dialog> fires `cancel` on Esc and `close` after either
// .close() or after `cancel` (which we don't preventDefault). We
// resolve as cancel only on the `cancel` event so an explicit
// onConfirm() → showModal-already-resolved path doesn't double-fire.
function onDialogCancel(e: Event) {
  e.preventDefault()
  onCancel()
}

// Click on the dialog element itself = backdrop click (clicks on
// inner content stop propagation). Treat as cancel.
function onDialogClick(e: MouseEvent) {
  if (e.target === dialogEl.value) onCancel()
}
</script>

<template>
  <dialog
    ref="dialogEl"
    class="glass-card max-w-md rounded-2xl p-0 text-ink backdrop:bg-black/50 backdrop:backdrop-blur-sm"
    @cancel="onDialogCancel"
    @click="onDialogClick"
  >
    <div v-if="request" class="flex flex-col gap-4 p-6">
      <div>
        <h2 class="text-lg font-semibold text-ink">{{ request.title }}</h2>
        <p v-if="request.body" class="mt-1.5 text-md text-muted">{{ request.body }}</p>
      </div>

      <div class="flex justify-end gap-2">
        <button type="button" class="btn-secondary px-4 py-2 text-md" @click="onCancel">
          {{ computedCancelLabel }}
        </button>
        <!-- Danger variant uses the same red treatment as the
             FilesSection delete button so destructive actions look
             consistent across the app. -->
        <button
          ref="confirmBtnRef"
          type="button"
          :class="
            request.danger
              ? 'rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-md font-medium text-red-300 transition hover:bg-red-500/20 hover:text-red-200'
              : 'btn-primary px-4 py-2 text-md'
          "
          @click="onConfirm"
        >
          {{ computedConfirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
