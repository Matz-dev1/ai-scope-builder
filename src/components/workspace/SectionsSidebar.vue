<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { Workspace } from '@/stores/workspaces'

const props = defineProps<{
  workspace: Workspace
  isOwner: boolean
}>()
const emit = defineEmits<{
  'open-invitations': []
}>()

const router = useRouter()
const route = useRoute()

interface Section {
  key: string
  label: string
  icon: string
  ownerOnly?: boolean
  /** Marker for sections that exist but aren't fully built yet — shows a "Soon" badge. */
  soon?: boolean
}

const SECTIONS: Section[] = [
  { key: 'tasks', label: 'Tasks', icon: '✓' },
  { key: 'pages', label: 'Pages', icon: '📄' },
  { key: 'files', label: 'Files', icon: '📁', soon: true },
  { key: 'preview', label: 'Live preview', icon: '🖥️' },
  { key: 'ai', label: 'AI co-pilot', icon: '🤖' },
  { key: 'settings', label: 'Settings', icon: '⚙️', ownerOnly: true, soon: true },
]

const visibleSections = computed(() => SECTIONS.filter((s) => !s.ownerOnly || props.isOwner))

const activeSection = computed(() => (route.params.section as string | undefined) ?? 'tasks')

function selectSection(key: string) {
  router.push({
    name: 'workspace-section',
    params: { id: props.workspace.id, section: key },
  })
}
</script>

<template>
  <aside class="flex h-full w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
    <!-- Workspace header -->
    <header class="flex shrink-0 flex-col gap-1 border-b border-slate-200 px-4 py-3">
      <p class="truncate text-sm font-semibold text-ink" :title="workspace.name">
        {{ workspace.name }}
      </p>
      <p
        v-if="workspace.staging_url"
        class="truncate text-xs text-muted"
        :title="workspace.staging_url"
      >
        {{ workspace.staging_url }}
      </p>
      <p v-else-if="!isOwner" class="text-xs italic text-muted">Guest workspace</p>
    </header>

    <!-- Section nav -->
    <nav class="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-3">
      <button
        v-for="s in visibleSections"
        :key="s.key"
        type="button"
        class="group flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition"
        :class="activeSection === s.key ? 'bg-brand/10 text-brand' : 'text-ink hover:bg-slate-100'"
        @click="selectSection(s.key)"
      >
        <span aria-hidden="true" class="text-base leading-none">{{ s.icon }}</span>
        <span class="min-w-0 flex-1 truncate">{{ s.label }}</span>
        <span
          v-if="s.soon"
          class="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-800"
        >
          Soon
        </span>
      </button>
    </nav>

    <!-- Footer: invite client (owner only) -->
    <div v-if="isOwner" class="shrink-0 border-t border-slate-200 px-2 py-2">
      <button
        type="button"
        class="flex w-full items-center justify-center gap-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-ink transition hover:border-brand hover:text-brand"
        @click="emit('open-invitations')"
      >
        + Invite client
      </button>
    </div>
  </aside>
</template>
