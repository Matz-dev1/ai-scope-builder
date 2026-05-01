<script setup lang="ts">
/**
 * Workspace shell — the canonical app layout post-§3 reshape.
 *
 * Three columns:
 *  1. WorkspacesRail (64px)  — switch between workspaces
 *  2. SectionsSidebar (220px) — Tasks / Pages / Files / Preview / Settings
 *  3. main panel              — the active section's content
 *
 * Routed via /w/:id/:section. Section is a string param (no enum) so we
 * can add new sections without router changes; unknown values fall back
 * to TasksSection.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWorkspacesStore, type Workspace } from '@/stores/workspaces'
import { useAuth } from '@/composables/useAuth'
import { useWorkspaceRealtime } from '@/composables/useWorkspaceRealtime'
import WorkspacesRail from '@/components/workspace/WorkspacesRail.vue'
import SectionsSidebar from '@/components/workspace/SectionsSidebar.vue'
import InvitationsModal from '@/components/workspace/InvitationsModal.vue'
import TaskDetail from '@/components/tasks/TaskDetail.vue'
import TasksSection from '@/components/sections/TasksSection.vue'
import PagesSection from '@/components/sections/PagesSection.vue'
import PreviewSection from '@/components/sections/PreviewSection.vue'
import ComingSoonSection from '@/components/sections/ComingSoonSection.vue'

const route = useRoute()
const router = useRouter()
const workspaces = useWorkspacesStore()
const { user, signOut } = useAuth()

// `workspace` derives from the store list rather than caching its
// own copy. Earlier this was a plain ref<Workspace | null> populated
// in load(), but that snapshot got out of date the moment a store
// mutation (e.g. updateStagingUrl) replaced the row in list.value.
// Symptom: pasting a staging URL didn't update the iframe — the
// store updated fine, but our cached prop didn't see it.
const loading = ref(true)
const notFound = ref(false)

/** ID of the task currently open in the detail drawer, or null. */
const activeTaskId = ref<string | null>(null)

/** Whether the "Invite client" modal is open. */
const invitationsOpen = ref(false)

const isOwner = computed(
  () => !!workspace.value && !!user.value && workspace.value.owner_id === user.value.id,
)
const readOnly = computed(() => !isOwner.value)

const id = computed(() => String(route.params.id))
const section = computed(() => (route.params.section as string | undefined) ?? 'tasks')

const workspace = computed<Workspace | null>(
  () => workspaces.list.find((w) => w.id === id.value) ?? null,
)

// Subscribe to realtime updates for this workspace. The composable
// manages its own teardown when workspaceId changes or this view
// unmounts.
const realtimeWorkspaceId = computed(() => workspace.value?.id ?? null)
useWorkspaceRealtime(realtimeWorkspaceId)

async function load() {
  loading.value = true
  notFound.value = false
  // getById populates the store cache; the workspace computed above
  // picks it up reactively.
  const found = await workspaces.getById(id.value)
  if (!found) notFound.value = true
  loading.value = false
}

function onOpenTask(taskId: string) {
  activeTaskId.value = taskId
}

function onCloseTask() {
  activeTaskId.value = null
}

const signingOut = ref(false)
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

onMounted(load)
watch(id, load)
</script>

<template>
  <div class="flex h-screen bg-slate-50">
    <!-- Workspaces rail (always visible, even during loading) -->
    <WorkspacesRail />

    <!-- Loading the active workspace -->
    <div v-if="loading" class="flex flex-1 items-center justify-center text-sm text-muted">
      Loading workspace…
    </div>

    <!-- Not found / no access -->
    <div
      v-else-if="notFound"
      class="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"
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
        Back to home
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
    <template v-else-if="workspace">
      <SectionsSidebar
        :workspace="workspace"
        :is-owner="isOwner"
        @open-invitations="invitationsOpen = true"
      />

      <main class="flex min-w-0 flex-1 flex-col">
        <!-- Top bar shows section title + guest indicator. The big
             workspace name lives in the SectionsSidebar header. -->
        <header
          class="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-5"
        >
          <h1 class="text-sm font-semibold capitalize text-ink">
            {{ section.replace('-', ' ') }}
          </h1>
          <div class="flex items-center gap-2">
            <span
              v-if="!isOwner"
              class="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
            >
              Guest · read + comment
            </span>
          </div>
        </header>

        <!-- Active section -->
        <div class="flex min-h-0 flex-1 flex-col">
          <TasksSection
            v-if="
              section === 'tasks' ||
              (section !== 'pages' &&
                section !== 'files' &&
                section !== 'preview' &&
                section !== 'ai' &&
                section !== 'settings')
            "
            :workspace-id="workspace.id"
            :read-only="readOnly"
            @open-task="onOpenTask"
          />
          <PagesSection
            v-else-if="section === 'pages'"
            :workspace-id="workspace.id"
            :read-only="readOnly"
          />
          <ComingSoonSection
            v-else-if="section === 'files'"
            title="Files"
            description="Workspace-level file library — everything uploaded to any task in one place, searchable and filterable."
            emoji="📁"
          />
          <PreviewSection
            v-else-if="section === 'preview'"
            :workspace="workspace"
            :is-owner="isOwner"
            :read-only="readOnly"
          />
          <ComingSoonSection
            v-else-if="section === 'ai'"
            title="AI co-pilot"
            description="Per-workspace AI thread with shared and private scopes. Wired up over the next two commits."
            emoji="🤖"
          />
          <ComingSoonSection
            v-else-if="section === 'settings'"
            title="Settings"
            description="Rename the workspace, set the staging URL, manage invitations from one place, and archive when you're done."
            emoji="⚙️"
          />
        </div>
      </main>
    </template>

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
