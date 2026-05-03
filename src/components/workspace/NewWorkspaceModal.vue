<script setup lang="ts">
import { ref, watch } from 'vue'
import { useWorkspacesStore } from '@/stores/workspaces'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  close: []
  created: [id: string]
}>()

const dialogEl = ref<HTMLDialogElement | null>(null)
const name = ref('')
const stagingUrl = ref('')
const submitting = ref(false)
const errorMsg = ref('')

const workspaces = useWorkspacesStore()

// Sync the native <dialog> open/close state with the prop.
watch(
  () => props.open,
  (open) => {
    if (!dialogEl.value) return
    if (open && !dialogEl.value.open) dialogEl.value.showModal()
    else if (!open && dialogEl.value.open) dialogEl.value.close()
  },
  { immediate: true },
)

function reset() {
  name.value = ''
  stagingUrl.value = ''
  errorMsg.value = ''
  submitting.value = false
}

/**
 * Esc fires `@cancel.prevent` → onClose → emit('close'). The
 * parent flips `open` to false → the prop watcher calls
 * `dialogEl.close()` → the native `@close` event fires → onClose
 * runs a SECOND time, double-emitting 'close' and double-resetting
 * fields. The dedupe flag below makes onClose a no-op when a close
 * is already in progress; cleared on next animation frame so a
 * subsequent open + close cycle works normally.
 */
let closing = false
function onClose() {
  if (closing) return
  closing = true
  reset()
  emit('close')
  // Clear on the next macrotask so the synchronous double-fire is
  // collapsed but a future genuine close is not blocked.
  setTimeout(() => {
    closing = false
  }, 0)
}

async function onSubmit() {
  if (!name.value.trim() || submitting.value) return
  submitting.value = true
  errorMsg.value = ''
  try {
    const created = await workspaces.create({
      name: name.value.trim(),
      staging_url: stagingUrl.value.trim() || null,
    })
    emit('created', created.id)
    reset()
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to create workspace'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <dialog
    ref="dialogEl"
    class="rounded-xl border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] p-0 text-ink shadow-2xl backdrop:bg-slate-900/60 backdrop:backdrop-blur-sm"
    @close="onClose"
    @cancel.prevent="onClose"
  >
    <form class="w-md max-w-[90vw] p-6" @submit.prevent="onSubmit">
      <h2 class="text-lg font-semibold text-ink">Create a new workspace</h2>
      <p class="mt-1 text-md text-muted">One workspace per client project.</p>

      <div class="mt-5 space-y-4">
        <label class="block">
          <span class="text-md font-medium text-ink">Workspace name</span>
          <input
            v-model="name"
            type="text"
            required
            maxlength="80"
            placeholder="Acme Corp marketing site"
            class="mt-1 w-full rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-3 py-2 text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </label>

        <label class="block">
          <span class="text-md font-medium text-ink">
            Staging URL <span class="font-normal text-muted">(optional)</span>
          </span>
          <input
            v-model="stagingUrl"
            type="url"
            placeholder="https://acme-staging.vercel.app"
            class="mt-1 w-full rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-3 py-2 text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
          <span class="mt-1 block text-sm text-muted">
            Used by the Live Preview pane. You can add it later.
          </span>
        </label>

        <p v-if="errorMsg" class="text-md text-red-600" role="alert">{{ errorMsg }}</p>
      </div>

      <div class="mt-6 flex justify-end gap-2">
        <button
          type="button"
          class="rounded-lg border border-[color:var(--color-rule)] px-4 py-2 text-md font-medium text-muted transition hover:bg-[color:var(--color-surface-2)]"
          @click="onClose"
        >
          Cancel
        </button>
        <button
          type="submit"
          :disabled="submitting || !name.trim()"
          class="btn-primary px-4 py-2 text-md"
        >
          {{ submitting ? 'Creating…' : 'Create workspace' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
