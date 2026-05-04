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
  try {
    await workspaces.loadList()
    // If we have any workspaces, drop straight into the most recent one.
    // The rail handles switching from there.
    const first = workspaces.list[0]
    if (first) {
      router.replace({ name: 'workspace-section', params: { id: first.id, section: 'tasks' } })
    }
  } catch (e) {
    console.error('[HomeView] mount failed', e)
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
  <div class="mesh-gradient noise-overlay flex min-h-screen items-center justify-center px-6">
    <div class="glass-card w-full max-w-lg rounded-2xl p-10 text-center">
      <!-- Brand mark -->
      <span
        class="gradient-brand mx-auto flex size-12 items-center justify-center rounded-2xl shadow-lg shadow-brand/25"
        aria-hidden="true"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="white"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
        >
          <path
            d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"
          />
          <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
          <line x1="12" y1="22.08" x2="12" y2="12" />
        </svg>
      </span>
      <h1 class="mt-4 text-2xl font-bold tracking-tight text-ink">Welcome back</h1>
      <p class="mt-2 text-md text-muted">
        <template v-if="user?.email">
          <span class="text-sm text-muted">Signed in as</span>
          <span class="ml-1 text-sm font-medium text-ink">{{ user.email }}</span>
        </template>
      </p>
      <p class="mt-1 text-sm text-muted">
        <span v-if="workspaces.loading">Loading your workspaces…</span>
        <span v-else-if="workspaces.list.length === 0">
          You don't have any workspaces yet — create one to start collaborating with a client.
        </span>
        <span v-else>Redirecting to your workspace…</span>
      </p>

      <div class="mt-8 flex flex-col items-center gap-3">
        <button type="button" class="btn-primary px-6 py-2.5 text-md" @click="newOpen = true">
          Create a workspace
        </button>
        <button
          type="button"
          class="text-sm text-muted transition hover:text-ink disabled:opacity-50"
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
