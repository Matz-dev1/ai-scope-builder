<script setup lang="ts">
/**
 * Settings — owner-only workspace admin. Three groups:
 *
 *  Workspace      — rename + staging URL (rename is the primary
 *                   reason this section exists; staging URL also
 *                   appears in the PreviewSection toolbar but
 *                   showing it here too makes Settings the
 *                   one-stop place for workspace knobs).
 *  Invitations    — list active client invitations with copy-link
 *                   + revoke. New invitations still come from the
 *                   "+ Invite client" button at the bottom of the
 *                   sidebar (existing InvitationsModal flow).
 *  Danger zone    — delete the workspace permanently. Cascades all
 *                   data via FK ON DELETE CASCADE; double-confirm
 *                   to make accidental clicks loud.
 *
 * SectionsSidebar already gates this entry on `ownerOnly: true`,
 * so non-owners shouldn't even land here. We still gate the
 * mutation buttons on `isOwner` defensively in case someone deep-
 * links straight to /w/<id>/settings.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { useInvitationsStore, inviteUrl, statusOf, type Invitation } from '@/stores/invitations'
import { formatRelTime } from '@/lib/time'

const props = defineProps<{
  workspace: Workspace
  isOwner: boolean
}>()

const router = useRouter()
const workspaces = useWorkspacesStore()
const invitations = useInvitationsStore()

// ---------- name ----------
const nameDraft = ref(props.workspace.name)
const savingName = ref(false)
const nameError = ref<string | null>(null)

watch(
  () => props.workspace.name,
  (next) => {
    nameDraft.value = next
  },
)

async function commitName() {
  if (!props.isOwner) return
  const next = nameDraft.value.trim()
  if (!next) {
    nameError.value = 'Name cannot be empty.'
    nameDraft.value = props.workspace.name
    return
  }
  if (next === props.workspace.name) return
  savingName.value = true
  nameError.value = null
  try {
    await workspaces.updateName(props.workspace.id, next)
  } catch (err) {
    nameError.value = err instanceof Error ? err.message : 'Failed to rename'
    nameDraft.value = props.workspace.name
  } finally {
    savingName.value = false
  }
}

// ---------- staging URL ----------
const urlDraft = ref(props.workspace.staging_url ?? '')
const savingUrl = ref(false)
const urlError = ref<string | null>(null)

watch(
  () => props.workspace.staging_url,
  (next) => {
    urlDraft.value = next ?? ''
  },
)

async function commitUrl() {
  if (!props.isOwner) return
  const next = urlDraft.value.trim() || null
  if (next === props.workspace.staging_url) return
  savingUrl.value = true
  urlError.value = null
  try {
    await workspaces.updateStagingUrl(props.workspace.id, next)
  } catch (err) {
    urlError.value = err instanceof Error ? err.message : 'Failed to save URL'
  } finally {
    savingUrl.value = false
  }
}

// ---------- invitations ----------
onMounted(() => {
  invitations.loadByWorkspace(props.workspace.id).catch((e) => {
    console.error('[SettingsSection] loadByWorkspace failed', e)
  })
})
watch(
  () => props.workspace.id,
  (next, prev) => {
    if (next && next !== prev) {
      invitations.loadByWorkspace(next).catch((e) => {
        console.error('[SettingsSection] loadByWorkspace failed', e)
      })
    }
  },
)

const invitationList = computed<Invitation[]>(
  () => invitations.byWorkspace[props.workspace.id] ?? [],
)

const activeInvites = computed(() => invitationList.value.filter((i) => statusOf(i) === 'active'))
const pastInvites = computed(() => invitationList.value.filter((i) => statusOf(i) !== 'active'))

const copiedToken = ref<string | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

async function copyLink(invitation: Invitation) {
  const url = inviteUrl(invitation.token)
  try {
    await navigator.clipboard.writeText(url)
    copiedToken.value = invitation.token
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => (copiedToken.value = null), 2000)
  } catch (err) {
    console.error('[settings] copy failed:', err)
  }
}

async function revokeInvite(invitation: Invitation) {
  if (!confirm(`Revoke the invite for ${invitation.email}? They'll lose access immediately.`)) {
    return
  }
  try {
    await invitations.revoke(invitation)
  } catch (err) {
    console.error('[settings] revoke failed:', err)
  }
}

function statusLabel(invitation: Invitation): string {
  switch (statusOf(invitation)) {
    case 'active':
      return 'Active'
    case 'revoked':
      return 'Revoked'
    case 'expired':
      return 'Expired'
  }
}

function statusClass(invitation: Invitation): string {
  switch (statusOf(invitation)) {
    case 'active':
      return 'bg-emerald-100 text-emerald-800'
    case 'revoked':
      return 'bg-red-100 text-red-700'
    case 'expired':
      return 'bg-slate-200 text-slate-700'
  }
}

// ---------- danger zone ----------
const confirmName = ref('')
const deleting = ref(false)
const deleteError = ref<string | null>(null)
const confirmsMatch = computed(() => confirmName.value === props.workspace.name)

async function deleteWorkspace() {
  if (!props.isOwner) return
  if (!confirmsMatch.value) return
  if (
    !confirm(
      `This deletes "${props.workspace.name}" and ALL of its data — tasks, pages, comments, files, snapshots, AI threads. There's no undo.`,
    )
  ) {
    return
  }
  deleting.value = true
  deleteError.value = null
  try {
    await workspaces.remove(props.workspace.id)
    await router.replace('/')
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : 'Failed to delete'
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="flex h-full min-w-0 flex-1 flex-col overflow-y-auto bg-slate-50">
    <div class="mx-auto w-full max-w-2xl px-6 py-8">
      <h1 class="text-xl font-semibold text-ink">Settings</h1>
      <p class="mt-1 text-sm text-muted">
        Workspace name, client invitations, and the danger zone.
      </p>

      <!-- ===== Workspace ===== -->
      <section class="mt-8 rounded-lg bg-white p-5 ring-1 ring-slate-200">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-muted">Workspace</h2>

        <div class="mt-4 flex flex-col gap-1">
          <label for="ws-name" class="text-xs text-muted">Name</label>
          <input
            id="ws-name"
            v-model="nameDraft"
            type="text"
            class="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
            :disabled="!isOwner || savingName"
            @blur="commitName"
            @keydown.enter.prevent="commitName"
          />
          <p v-if="nameError" class="text-xs text-red-600" role="alert">{{ nameError }}</p>
          <p v-else-if="savingName" class="text-xs text-muted">Saving…</p>
        </div>

        <div class="mt-4 flex flex-col gap-1">
          <label for="ws-staging-url" class="text-xs text-muted">
            Staging URL
            <span class="ml-1 text-slate-400">(used by Live preview captures)</span>
          </label>
          <input
            id="ws-staging-url"
            v-model="urlDraft"
            type="url"
            placeholder="https://staging.example.com"
            class="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
            :disabled="!isOwner || savingUrl"
            @blur="commitUrl"
            @keydown.enter.prevent="commitUrl"
          />
          <p v-if="urlError" class="text-xs text-red-600" role="alert">{{ urlError }}</p>
        </div>
      </section>

      <!-- ===== Invitations ===== -->
      <section class="mt-6 rounded-lg bg-white p-5 ring-1 ring-slate-200">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-muted">
          Client invitations
        </h2>

        <p v-if="invitations.loading" class="mt-3 text-xs italic text-muted">Loading…</p>

        <template v-else>
          <div v-if="activeInvites.length > 0" class="mt-4 flex flex-col gap-2">
            <div
              v-for="inv in activeInvites"
              :key="inv.id"
              class="flex flex-wrap items-center gap-2 rounded-md border border-slate-200 px-3 py-2"
            >
              <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                {{ inv.email }}
              </span>
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide"
                :class="statusClass(inv)"
              >
                {{ statusLabel(inv) }}
              </span>
              <span class="text-xs text-muted">
                expires
                {{ new Date(inv.expires_at).toLocaleDateString() }}
              </span>
              <button
                type="button"
                class="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-ink transition hover:border-brand hover:text-brand"
                @click="copyLink(inv)"
              >
                {{ copiedToken === inv.token ? 'Copied!' : 'Copy link' }}
              </button>
              <button
                v-if="isOwner"
                type="button"
                class="rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50"
                @click="revokeInvite(inv)"
              >
                Revoke
              </button>
            </div>
          </div>
          <p v-else class="mt-3 text-xs italic text-muted">No active invitations.</p>

          <details v-if="pastInvites.length > 0" class="mt-4">
            <summary class="cursor-pointer text-xs text-muted hover:text-ink">
              {{ pastInvites.length }} past
            </summary>
            <div class="mt-2 flex flex-col gap-1">
              <div
                v-for="inv in pastInvites"
                :key="inv.id"
                class="flex items-center gap-2 rounded-md px-3 py-1.5 text-xs"
              >
                <span class="min-w-0 flex-1 truncate text-muted">{{ inv.email }}</span>
                <span
                  class="rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide"
                  :class="statusClass(inv)"
                >
                  {{ statusLabel(inv) }}
                </span>
                <span class="text-[10px] text-slate-400">
                  {{ formatRelTime(inv.created_at) }}
                </span>
              </div>
            </div>
          </details>

          <p class="mt-4 text-xs text-muted">
            New invites: use the
            <strong class="text-ink">+ Invite client</strong>
            button at the bottom of the sidebar.
          </p>
        </template>
      </section>

      <!-- ===== Danger zone ===== -->
      <section v-if="isOwner" class="mt-6 rounded-lg border border-red-200 bg-red-50 p-5">
        <h2 class="text-sm font-semibold uppercase tracking-wider text-red-700">Danger zone</h2>
        <p class="mt-2 text-sm text-red-800">
          Delete this workspace and everything inside it. This cannot be undone.
        </p>
        <p class="mt-2 text-xs text-red-700">
          Type <strong>{{ workspace.name }}</strong> to confirm:
        </p>
        <input
          v-model="confirmName"
          type="text"
          class="mt-1 w-full rounded-md border border-red-300 bg-white px-3 py-2 text-sm outline-none focus:border-red-600 focus:ring-2 focus:ring-red-300 disabled:cursor-default disabled:opacity-60"
          :placeholder="workspace.name"
          :disabled="deleting"
        />
        <p v-if="deleteError" class="mt-2 text-xs text-red-700" role="alert">{{ deleteError }}</p>
        <button
          type="button"
          class="mt-3 rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          :disabled="!confirmsMatch || deleting"
          @click="deleteWorkspace"
        >
          {{ deleting ? 'Deleting…' : 'Delete workspace' }}
        </button>
      </section>
    </div>
  </div>
</template>
