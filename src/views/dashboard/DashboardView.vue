<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { formatDistanceToNow } from 'date-fns'
import { useAuth } from '@/composables/useAuth'
import { useWorkspacesStore } from '@/stores/workspaces'
import NewWorkspaceModal from '@/components/workspace/NewWorkspaceModal.vue'

const router = useRouter()
const { user, signOut } = useAuth()
const workspaces = useWorkspacesStore()

const modalOpen = ref(false)
const signingOut = ref(false)

onMounted(() => {
  workspaces.loadList()
})

function openWorkspace(id: string) {
  router.push(`/w/${id}`)
}

function relativeTime(iso: string) {
  return formatDistanceToNow(new Date(iso), { addSuffix: true })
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
  <div class="min-h-screen bg-slate-50">
    <!-- Header -->
    <header class="border-b border-slate-200 bg-white">
      <div class="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <div class="flex items-center gap-2">
          <span class="size-2 rounded-full bg-brand" />
          <span class="font-semibold text-ink">AI Scope Builder</span>
        </div>
        <div class="flex items-center gap-4">
          <span class="hidden text-sm text-muted sm:inline">{{ user?.email }}</span>
          <button
            type="button"
            :disabled="signingOut"
            class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-muted transition hover:bg-slate-50 disabled:opacity-60"
            @click="onSignOut"
          >
            {{ signingOut ? 'Signing out…' : 'Sign out' }}
          </button>
        </div>
      </div>
    </header>

    <!-- Body -->
    <main class="mx-auto max-w-5xl px-6 py-10">
      <div class="flex items-center justify-between">
        <div>
          <h1 class="text-2xl font-bold text-ink">Workspaces</h1>
          <p class="mt-1 text-sm text-muted">One per client project.</p>
        </div>
        <button
          type="button"
          class="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90"
          @click="modalOpen = true"
        >
          + New workspace
        </button>
      </div>

      <!-- Loading -->
      <div v-if="workspaces.loading" class="mt-8 text-sm text-muted">Loading…</div>

      <!-- Error -->
      <div
        v-else-if="workspaces.error"
        class="mt-8 rounded-lg bg-red-50 p-4 text-sm text-red-700 ring-1 ring-red-200"
        role="alert"
      >
        {{ workspaces.error }}
      </div>

      <!-- Empty -->
      <div
        v-else-if="workspaces.list.length === 0"
        class="mt-8 rounded-xl border-2 border-dashed border-slate-300 bg-white p-10 text-center"
      >
        <p class="font-medium text-ink">No workspaces yet</p>
        <p class="mt-1 text-sm text-muted">
          Create your first workspace to start a project with a client.
        </p>
        <button
          type="button"
          class="mt-4 rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90"
          @click="modalOpen = true"
        >
          + New workspace
        </button>
      </div>

      <!-- List -->
      <ul v-else class="mt-8 grid gap-3 sm:grid-cols-2">
        <li v-for="ws in workspaces.list" :key="ws.id">
          <button
            type="button"
            class="group block w-full rounded-xl bg-white p-5 text-left shadow-sm ring-1 ring-slate-200 transition hover:ring-brand"
            @click="openWorkspace(ws.id)"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="truncate font-medium text-ink group-hover:text-brand">{{ ws.name }}</p>
                <p v-if="ws.staging_url" class="mt-0.5 truncate text-xs text-muted">
                  {{ ws.staging_url }}
                </p>
              </div>
              <span aria-hidden="true" class="text-muted group-hover:text-brand">→</span>
            </div>
            <p class="mt-3 text-xs text-muted">Updated {{ relativeTime(ws.updated_at) }}</p>
          </button>
        </li>
      </ul>
    </main>

    <NewWorkspaceModal
      :open="modalOpen"
      @close="modalOpen = false"
      @created="(id) => openWorkspace(id)"
    />
  </div>
</template>
