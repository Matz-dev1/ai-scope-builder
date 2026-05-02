<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatDistanceToNow } from 'date-fns'
import {
  inviteUrl,
  statusOf,
  useInvitationsStore,
  type Invitation,
  type InvitationRole,
  type InvitationStatus,
} from '@/stores/invitations'

const props = defineProps<{ open: boolean; workspaceId: string }>()
const emit = defineEmits<{ close: [] }>()

const invitations = useInvitationsStore()

const dialogEl = ref<HTMLDialogElement | null>(null)
const email = ref('')
const role = ref<InvitationRole>('commenter')
const submitting = ref(false)
const formError = ref('')

const ROLE_OPTIONS: { value: InvitationRole; label: string; description: string }[] = [
  { value: 'editor', label: 'Editor', description: 'Edit pages, tasks, and snapshots' },
  { value: 'commenter', label: 'Commenter', description: 'Comment, react, upload (default)' },
  { value: 'viewer', label: 'Viewer', description: 'Read-only — cannot comment or edit' },
]

/** Last invite the user just created — shown with a Copy button at top
 * of the modal until they generate another or close the modal. */
const justCreated = ref<Invitation | null>(null)

// Inline-reactive read of the cache instead of the listFor getter so
// changing props.workspaceId immediately re-targets the computed,
// matching the documented stale-binding-safe pattern used elsewhere
// (CommentThread, FileDropzone).
const list = computed(() => invitations.byWorkspace[props.workspaceId] ?? [])

// Sync the native <dialog> open/close state with the prop, and load
// invitations when the modal opens.
watch(
  () => props.open,
  (open) => {
    if (!dialogEl.value) return
    if (open && !dialogEl.value.open) {
      dialogEl.value.showModal()
      invitations.loadByWorkspace(props.workspaceId)
    } else if (!open && dialogEl.value.open) {
      dialogEl.value.close()
    }
  },
  { immediate: true },
)

function reset() {
  email.value = ''
  formError.value = ''
  justCreated.value = null
}

function onClose() {
  reset()
  emit('close')
}

async function onSubmit() {
  if (submitting.value || !email.value.trim()) return
  submitting.value = true
  formError.value = ''
  try {
    const created = await invitations.create({
      workspaceId: props.workspaceId,
      email: email.value.trim(),
      role: role.value,
    })
    justCreated.value = created
    email.value = ''
    // Keep role selection across multiple invites — common case is
    // batch-inviting several users at the same role tier.
  } catch (err) {
    formError.value = err instanceof Error ? err.message : 'Failed to create invite'
  } finally {
    submitting.value = false
  }
}

async function onRevoke(invitation: Invitation) {
  if (!confirm(`Revoke invitation for ${invitation.email}?`)) return
  try {
    await invitations.revoke(invitation)
    if (justCreated.value?.id === invitation.id) justCreated.value = null
  } catch (err) {
    console.error('[invitations] revoke failed:', err)
  }
}

// ---------- copy-to-clipboard ----------
const copiedId = ref<string | null>(null)
async function copyLink(invitation: Invitation) {
  const url = inviteUrl(invitation.token)
  try {
    await navigator.clipboard.writeText(url)
    copiedId.value = invitation.id
    setTimeout(() => {
      if (copiedId.value === invitation.id) copiedId.value = null
    }, 2000)
  } catch (err) {
    // Fall back: select the text in a visible input. For now just log.
    console.error('[invitations] copy failed:', err)
  }
}

// ---------- display helpers ----------
const STATUS_BADGE: Record<
  InvitationStatus,
  { label: string; class: string; description: (i: Invitation) => string }
> = {
  active: {
    label: 'Active',
    class: 'bg-emerald-100 text-emerald-800',
    description: (i) =>
      `Expires ${formatDistanceToNow(new Date(i.expires_at), { addSuffix: true })}`,
  },
  expired: {
    label: 'Expired',
    class: 'bg-amber-100 text-amber-800',
    description: (i) =>
      `Expired ${formatDistanceToNow(new Date(i.expires_at), { addSuffix: true })}`,
  },
  revoked: {
    label: 'Revoked',
    class: 'bg-slate-200 text-muted',
    description: (i) =>
      i.revoked_at
        ? `Revoked ${formatDistanceToNow(new Date(i.revoked_at), { addSuffix: true })}`
        : 'Revoked',
  },
}
</script>

<template>
  <dialog
    ref="dialogEl"
    class="rounded-xl p-0 backdrop:bg-slate-900/40 backdrop:backdrop-blur-sm"
    @close="onClose"
    @cancel.prevent="onClose"
  >
    <div class="flex w-[36rem] max-w-[90vw] flex-col gap-5 p-6">
      <header class="flex items-center justify-between">
        <div>
          <h2 class="text-lg font-semibold text-ink">Invite a client</h2>
          <p class="mt-1 text-sm text-muted">
            Send a link to give a client read+comment access to this workspace.
          </p>
        </div>
        <button
          type="button"
          class="rounded-md p-1.5 text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink"
          aria-label="Close"
          @click="onClose"
        >
          ×
        </button>
      </header>

      <!-- Generate form -->
      <form class="flex flex-col gap-2" @submit.prevent="onSubmit">
        <label class="block">
          <span class="text-sm font-medium text-ink">Client's email</span>
          <input
            v-model="email"
            type="email"
            required
            placeholder="client@example.com"
            class="mt-1 w-full rounded-lg border border-[color:var(--color-rule)] px-3 py-2 text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
          <span class="mt-1 block text-xs text-muted">
            They must sign in with this exact email to accept.
          </span>
        </label>

        <label class="block">
          <span class="text-sm font-medium text-ink">Role</span>
          <select
            v-model="role"
            class="mt-1 w-full rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2 text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          >
            <option v-for="opt in ROLE_OPTIONS" :key="opt.value" :value="opt.value">
              {{ opt.label }} — {{ opt.description }}
            </option>
          </select>
          <span class="mt-1 block text-xs text-muted">
            Only the owner can manage workspace settings + members regardless of role.
          </span>
        </label>

        <p v-if="formError" class="text-sm text-red-600" role="alert">{{ formError }}</p>

        <div class="flex justify-end">
          <button
            type="submit"
            :disabled="submitting || !email.trim()"
            class="btn-primary px-4 py-2 text-sm"
          >
            {{ submitting ? 'Generating…' : 'Generate invite link' }}
          </button>
        </div>
      </form>

      <!-- Just-created banner -->
      <div
        v-if="justCreated"
        class="flex flex-col gap-2 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-900 ring-1 ring-emerald-200"
        role="status"
      >
        <p class="font-medium">Invite ready for {{ justCreated.email }}</p>
        <div class="flex items-center gap-2">
          <input
            :value="inviteUrl(justCreated.token)"
            readonly
            class="min-w-0 flex-1 truncate rounded border border-emerald-300 bg-[color:var(--color-surface)] px-2 py-1 text-xs text-ink"
          />
          <button
            type="button"
            class="shrink-0 rounded bg-emerald-600 px-3 py-1 text-xs font-medium text-white transition hover:bg-emerald-700"
            @click="copyLink(justCreated)"
          >
            {{ copiedId === justCreated.id ? 'Copied ✓' : 'Copy' }}
          </button>
        </div>
        <p class="text-xs text-emerald-800/80">
          Send this link directly to the client. They'll enter their email and click the magic link.
        </p>
      </div>

      <!-- Existing invitations -->
      <section class="flex flex-col gap-2">
        <header class="flex items-baseline justify-between">
          <p class="text-xs font-semibold uppercase tracking-wider text-muted">All invitations</p>
          <p v-if="list.length > 0" class="text-xs text-muted">{{ list.length }} total</p>
        </header>

        <p v-if="invitations.loading && list.length === 0" class="text-sm italic text-muted">
          Loading…
        </p>
        <p v-else-if="list.length === 0" class="text-sm italic text-muted">No invitations yet.</p>

        <ul v-else class="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
          <li
            v-for="invitation in list"
            :key="invitation.id"
            class="flex flex-col gap-1 rounded-lg ring-1 ring-[color:var(--color-rule)] p-3"
          >
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                {{ invitation.email }}
              </span>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase"
                :class="STATUS_BADGE[statusOf(invitation)].class"
              >
                {{ STATUS_BADGE[statusOf(invitation)].label }}
              </span>
            </div>
            <p class="text-xs text-muted">
              {{ STATUS_BADGE[statusOf(invitation)].description(invitation) }}
            </p>
            <div v-if="statusOf(invitation) === 'active'" class="mt-1 flex justify-end gap-1">
              <button
                type="button"
                class="rounded border border-[color:var(--color-rule)] px-2 py-1 text-xs text-muted transition hover:bg-[color:var(--color-surface-2)]"
                @click="copyLink(invitation)"
              >
                {{ copiedId === invitation.id ? 'Copied ✓' : 'Copy link' }}
              </button>
              <button
                type="button"
                class="rounded border border-red-200 px-2 py-1 text-xs text-red-600 transition hover:bg-red-50"
                @click="onRevoke(invitation)"
              >
                Revoke
              </button>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </dialog>
</template>
