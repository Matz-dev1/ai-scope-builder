<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useAuth } from '@/composables/useAuth'
import { useNotificationsRealtime } from '@/composables/useNotificationsRealtime'
import NewWorkspaceModal from '@/components/workspace/NewWorkspaceModal.vue'
import NotificationsBell from '@/components/workspace/NotificationsBell.vue'

// User-scoped notifications channel — opens once when the rail
// mounts, tears down on unmount, resubscribes if the signed-in
// user changes. The bell itself reads from the store, no props.
useNotificationsRealtime()

const router = useRouter()
const route = useRoute()
const workspaces = useWorkspacesStore()
const { user, signOut } = useAuth()

const newOpen = ref(false)
const signingOut = ref(false)

const activeId = computed(() => (route.params.id as string | undefined) ?? null)

onMounted(() => {
  if (workspaces.list.length === 0) {
    workspaces.loadList().catch((e) => {
      console.error('[WorkspacesRail] loadList failed', e)
    })
  }
})

/** Color-stable initials chip per workspace. Hash the id to one of a
 * small palette so each workspace gets a distinct, repeatable color. */
const PALETTE = [
  'bg-purple-100 text-purple-800',
  'bg-emerald-100 text-emerald-800',
  'bg-amber-100 text-amber-800',
  'bg-rose-100 text-rose-800',
  'bg-sky-100 text-sky-800',
  'bg-indigo-100 text-indigo-800',
  'bg-teal-100 text-teal-800',
  'bg-pink-100 text-pink-800',
]

function chipFor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return PALETTE[Math.abs(h) % PALETTE.length]
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('')
}

function openWorkspace(id: string) {
  router.push({ name: 'workspace-section', params: { id, section: 'tasks' } })
}

function onCreated(id: string) {
  newOpen.value = false
  openWorkspace(id)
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
  <!-- Workspaces rail. Same dark surface as the SectionsSidebar so
       the entire left strip reads as one cohesive dev-tool panel. -->
  <aside
    class="flex h-full w-14 shrink-0 flex-col items-center bg-[color:var(--color-surface-dark)] py-2.5 text-white"
  >
    <!-- Brand mark + Home link. The dot is a brand→accent gradient
         when the user is on the home view, just a flat brand chip
         otherwise. -->
    <RouterLink
      to="/"
      class="mb-2.5 flex size-9 items-center justify-center rounded-md transition hover:bg-white/5"
      :class="{ 'bg-white/8': !activeId }"
      title="Home"
    >
      <span
        class="size-3 rounded-full"
        :class="!activeId ? 'gradient-brand shadow-[0_0_8px_rgba(217,70,239,0.5)]' : 'bg-brand'"
        aria-hidden="true"
      />
    </RouterLink>

    <hr class="mb-2.5 w-6 border-white/10" aria-hidden="true" />

    <!-- Workspace chips -->
    <ul class="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto">
      <li v-for="ws in workspaces.list" :key="ws.id">
        <button
          type="button"
          class="flex size-9 items-center justify-center rounded-md text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          :class="[
            chipFor(ws.id),
            activeId === ws.id
              ? 'ring-2 ring-white/80 ring-offset-2 ring-offset-[color:var(--color-surface-dark)]'
              : 'hover:opacity-80',
          ]"
          :title="ws.name"
          @click="openWorkspace(ws.id)"
        >
          {{ initialsOf(ws.name) || '?' }}
        </button>
      </li>

      <li>
        <button
          type="button"
          class="flex size-9 items-center justify-center rounded-md text-base text-white/60 transition hover:bg-white/5 hover:text-white"
          title="New workspace"
          @click="newOpen = true"
        >
          +
        </button>
      </li>
    </ul>

    <!-- Footer: notifications bell + user + sign out -->
    <div class="mt-2 flex flex-col items-center gap-1.5">
      <NotificationsBell />
      <span
        class="flex size-7 items-center justify-center rounded-full bg-white/8 text-[10px] font-semibold"
        :title="user?.email ?? ''"
      >
        {{ user?.email?.charAt(0).toUpperCase() ?? '?' }}
      </span>
      <button
        type="button"
        class="text-[10px] uppercase tracking-wider text-white/50 transition hover:text-white disabled:opacity-50"
        :disabled="signingOut"
        @click="onSignOut"
      >
        {{ signingOut ? '…' : 'Out' }}
      </button>
    </div>

    <NewWorkspaceModal :open="newOpen" @close="newOpen = false" @created="onCreated" />
  </aside>
</template>
