<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { usePagesStore } from '@/stores/pages'
import { useAuth } from '@/composables/useAuth'
import { useWorkspaceRealtime } from '@/composables/useWorkspaceRealtime'
import PageSidebar from '@/components/workspace/PageSidebar.vue'
import InvitationsModal from '@/components/workspace/InvitationsModal.vue'
import TaskList from '@/components/tasks/TaskList.vue'
import TaskDetail from '@/components/tasks/TaskDetail.vue'

const route = useRoute()
const router = useRouter()
const workspaces = useWorkspacesStore()
const pages = usePagesStore()
const { user, signOut } = useAuth()

const workspace = ref<Workspace | null>(null)
const loading = ref(true)
const notFound = ref(false)

/** Active page within this workspace. URL-driven routing comes in Phase 3. */
const activePageId = ref<string | null>(null)

/** ID of the task currently open in the detail drawer, or null. */
const activeTaskId = ref<string | null>(null)

/** Whether the "Invite client" modal is open. */
const invitationsOpen = ref(false)

/** Whether the dashboard should be reachable from this view. Owners get
 * a "← Workspaces" back button + the dashboard route; clients (who
 * don't own anything) just get a sign-out option. */
const isOwner = computed(
  () => !!workspace.value && !!user.value && workspace.value.owner_id === user.value.id,
)
const readOnly = computed(() => !isOwner.value)

function onOpenTask(taskId: string) {
  activeTaskId.value = taskId
}

function onCloseTask() {
  activeTaskId.value = null
}

const id = computed(() => String(route.params.id))

// Subscribe to realtime updates for this workspace. The composable
// manages its own teardown when workspaceId changes or this view
// unmounts.
const realtimeWorkspaceId = computed(() => workspace.value?.id ?? null)
useWorkspaceRealtime(realtimeWorkspaceId)

const activePage = computed(() => pages.list.find((p) => p.id === activePageId.value) ?? null)

async function load() {
  loading.value = true
  notFound.value = false
  workspace.value = null
  activePageId.value = null
  const found = await workspaces.getById(id.value)
  if (!found) {
    notFound.value = true
  } else {
    workspace.value = found
  }
  loading.value = false
}

function onSelectPage(pageId: string) {
  activePageId.value = pageId || null
}

const signingOut = ref(false)
async function onSignOut() {
  if (signingOut.value) return
  signingOut.value = true
  try {
    await signOut()
    await router.replace('/login')
  } finally {
    signingOut.value = false
  }
}

onMounted(load)
watch(id, load)
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <!-- Loading -->
    <div v-if="loading" class="flex h-screen items-center justify-center text-sm text-muted">
      Loading workspace…
    </div>

    <!-- Not found / no access -->
    <div
      v-else-if="notFound"
      class="flex h-screen flex-col items-center justify-center gap-3 text-center"
    >
      <p class="text-lg font-medium text-ink">Workspace not found</p>
      <p class="max-w-sm text-sm text-muted">
        It may have been deleted, or you don't have access to it.
      </p>
      <button
        v-if="isOwner"
        type="button"
        class="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white transition hover:bg-brand/90"
        @click="router.replace('/')"
      >
        Back to dashboard
      </button>
      <button
        v-else
        type="button"
        class="rounded-lg border border-slate-300 px-4 py-2 text-sm text-muted transition hover:bg-slate-50"
        @click="onSignOut"
      >
        Sign out
      </button>
    </div>

    <!-- Shell -->
    <div v-else-if="workspace" class="flex h-screen">
      <!-- Sidebar -->
      <aside class="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div class="flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 px-4">
          <button
            v-if="isOwner"
            type="button"
            class="text-sm text-muted transition hover:text-ink"
            aria-label="Back to dashboard"
            @click="router.push('/')"
          >
            ← Workspaces
          </button>
          <span v-else class="text-xs font-medium text-muted">Guest workspace</span>
        </div>
        <PageSidebar
          :workspace-id="workspace.id"
          :active-page-id="activePageId"
          :read-only="readOnly"
          @select="onSelectPage"
        />
      </aside>

      <!-- Main -->
      <div class="flex min-w-0 flex-1 flex-col">
        <header
          class="flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-6"
        >
          <div class="min-w-0">
            <h1 class="truncate font-semibold text-ink">{{ workspace.name }}</h1>
            <p v-if="workspace.staging_url" class="truncate text-xs text-muted">
              {{ workspace.staging_url }}
            </p>
          </div>
          <div class="flex items-center gap-3">
            <span v-if="!isOwner" class="hidden text-xs text-muted sm:inline">
              {{ user?.email }}
            </span>
            <button
              v-if="isOwner"
              type="button"
              class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-ink transition hover:border-brand hover:text-brand"
              @click="invitationsOpen = true"
            >
              + Invite client
            </button>
            <button
              v-else
              type="button"
              :disabled="signingOut"
              class="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-muted transition hover:bg-slate-50 disabled:opacity-60"
              @click="onSignOut"
            >
              {{ signingOut ? 'Signing out…' : 'Sign out' }}
            </button>
            <span
              v-if="!isOwner"
              class="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800"
            >
              Guest · read + comment
            </span>
          </div>
        </header>

        <section class="flex min-h-0 flex-1 flex-col">
          <TaskList
            v-if="activePage"
            :key="activePage.id"
            :page-id="activePage.id"
            :read-only="readOnly"
            @open="onOpenTask"
          />
          <div v-else class="flex flex-1 items-center justify-center px-6">
            <div class="max-w-md text-center">
              <p class="text-sm font-medium text-ink">No page selected</p>
              <p class="mt-1 text-sm text-muted">
                {{
                  isOwner
                    ? 'Create or select a page in the sidebar to manage tasks.'
                    : 'Pick a page in the sidebar to see its tasks and add comments.'
                }}
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- Task detail drawer (teleports to body) -->
    <TaskDetail
      v-if="activeTaskId && workspace"
      :task-id="activeTaskId"
      :workspace-id="workspace.id"
      :read-only="readOnly"
      @close="onCloseTask"
    />

    <!-- Invitations modal — owner only -->
    <InvitationsModal
      v-if="workspace && isOwner"
      :open="invitationsOpen"
      :workspace-id="workspace.id"
      @close="invitationsOpen = false"
    />
  </div>
</template>
