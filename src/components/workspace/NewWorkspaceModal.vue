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

function onClose() {
  reset()
  emit('close')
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
    class="rounded-xl p-0 backdrop:bg-slate-900/40 backdrop:backdrop-blur-sm"
    @close="onClose"
    @cancel.prevent="onClose"
  >
    <form class="w-[28rem] max-w-[90vw] p-6" @submit.prevent="onSubmit">
      <h2 class="text-lg font-semibold text-ink">Create a new workspace</h2>
      <p class="mt-1 text-sm text-muted">One workspace per client project.</p>

      <div class="mt-5 space-y-4">
        <label class="block">
          <span class="text-sm font-medium text-ink">Workspace name</span>
          <input
            v-model="name"
            type="text"
            required
            maxlength="80"
            placeholder="Acme Corp marketing site"
            class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </label>

        <label class="block">
          <span class="text-sm font-medium text-ink">
            Staging URL <span class="font-normal text-muted">(optional)</span>
          </span>
          <input
            v-model="stagingUrl"
            type="url"
            placeholder="https://acme-staging.vercel.app"
            class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
          <span class="mt-1 block text-xs text-muted">
            Used by the Live Preview pane. You can add it later.
          </span>
        </label>

        <p v-if="errorMsg" class="text-sm text-red-600" role="alert">{{ errorMsg }}</p>
      </div>

      <div class="mt-6 flex justify-end gap-2">
        <button
          type="button"
          class="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-muted transition hover:bg-slate-50"
          @click="onClose"
        >
          Cancel
        </button>
        <button
          type="submit"
          :disabled="submitting || !name.trim()"
          class="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {{ submitting ? 'Creating…' : 'Create workspace' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
