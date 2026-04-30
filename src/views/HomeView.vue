<script setup lang="ts">
/**
 * Auth-landed home. Three states:
 *  - loading: still fetching workspaces
 *  - empty:   user has zero workspaces; show CTA to create one
 *  - has:     user has at least one; redirect to /w/<first>/tasks so
 *             the rail-and-sections shell takes over
 *
 * The legacy card-grid dashboard is gone; the rail (in WorkspaceView)
 * is now the canonical workspace switcher.
 */
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useAuth } from '@/composables/useAuth'
import NewWorkspaceModal from '@/components/workspace/NewWorkspaceModal.vue'

const router = useRouter()
const workspaces = useWorkspacesStore()
const { user, signOut } = useAuth()

const newOpen = ref(false)
const signingOut = ref(false)

onMounted(async () => {
  await workspaces.loadList()
  // If we have any workspaces, drop straight into the most recent one.
  // The rail handles switching from there.
  const first = workspaces.list[0]
  if (first) {
    router.replace({ name: 'workspace-section', params: { id: first.id, section: 'tasks' } })
  }
})

function onCreated(id: string) {
  router.replace({ name: 'workspace-section', params: { id, section: 'tasks' } })
}

async function onSignOut() {
  if (signingOut.value) return
  signingOut.value = true
  try {
    await signOut()
    workspaces.reset()
    await router.replace('/login')
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
  <div class="flex min-h-screen items-center justify-center bg-slate-50 px-6">
    <div
      class="w-full max-w-lg rounded-xl bg-white p-10 text-center shadow-sm ring-1 ring-slate-200"
    >
      <span class="size-3 rounded-full bg-brand" aria-hidden="true" />
      <h1 class="mt-3 text-2xl font-bold text-ink">Welcome to AI Scope Builder</h1>
      <p class="mt-2 text-sm text-muted">
        <template v-if="user?.email">Signed in as {{ user.email }}.</template>
        <span v-if="workspaces.loading"> Loading your workspaces…</span>
        <span v-else-if="workspaces.list.length === 0">
          You don't have any workspaces yet — create one to start a project with a client.
        </span>
        <span v-else> Redirecting to your workspace…</span>
      </p>

      <div class="mt-6 flex flex-col items-center gap-3">
        <button
          type="button"
          class="rounded-lg bg-brand px-4 py-2 font-medium text-white transition hover:bg-brand/90"
          @click="newOpen = true"
        >
          + Create a workspace
        </button>
        <button
          type="button"
          class="text-xs text-muted transition hover:text-ink disabled:opacity-50"
          :disabled="signingOut"
          @click="onSignOut"
        >
          {{ signingOut ? 'Signing out…' : 'Sign out' }}
        </button>
      </div>
    </div>

    <NewWorkspaceModal :open="newOpen" @close="newOpen = false" @created="onCreated" />
  </div>
</template>
