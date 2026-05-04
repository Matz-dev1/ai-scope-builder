<script setup lang="ts">
/**
 * Bell icon + dropdown for the per-user notifications inbox.
 *
 * Mounted in the WorkspacesRail footer. Shows an unread count
 * badge driven by notificationsStore.unreadCount; clicking the
 * bell opens a popover anchored to the rail's right edge with the
 * 50 most recent notifications. Per-row click marks read and
 * navigates to the source task; per-row dismiss button removes
 * the entry.
 *
 * Realtime is wired up in useNotificationsRealtime (called once
 * from the rail itself); this component is purely presentational
 * and reads from the store.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useNotificationsStore, type Notification } from '@/stores/notifications'
import { formatRelTime } from '@/lib/time'
import { polished } from '@/lib/animate'

const router = useRouter()
const notifications = useNotificationsStore()

const open = ref(false)
const triggerEl = ref<HTMLButtonElement | null>(null)

function toggle() {
  open.value = !open.value
  if (open.value) {
    document.addEventListener('mousedown', onOutside)
    document.addEventListener('keydown', onKey)
  } else {
    detach()
  }
}

function close() {
  if (!open.value) return
  open.value = false
  detach()
}

function detach() {
  document.removeEventListener('mousedown', onOutside)
  document.removeEventListener('keydown', onKey)
}

function onOutside(e: MouseEvent) {
  const path = e.composedPath()
  for (const el of path) {
    if (el instanceof HTMLElement && el.dataset.notificationsPopover === 'true') return
  }
  if (triggerEl.value && path.includes(triggerEl.value)) return
  close()
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

onBeforeUnmount(detach)

// ---------- per-type rendering ----------
function summary(n: Notification): string {
  const p = n.payload as Record<string, unknown>
  switch (n.type) {
    case 'comment_on_assigned_task':
      return `New comment on "${p.task_title ?? 'a task'}"`
    case 'task_assigned':
      return `Assigned to "${p.task_title ?? 'a task'}"`
    default:
      return 'Update'
  }
}

function icon(n: Notification): string {
  switch (n.type) {
    case 'comment_on_assigned_task':
      return '💬'
    case 'task_assigned':
      return '📌'
    default:
      return '🔔'
  }
}

// ---------- per-row actions ----------
async function onClickNotification(n: Notification) {
  // Optimistic: mark read regardless of navigation result.
  if (!n.read_at) {
    void notifications.markRead(n.id).catch((e) => console.error('[bell] markRead failed', e))
  }
  const p = n.payload as Record<string, unknown>
  const wsId = (p.workspace_id as string) ?? n.workspace_id
  if (!wsId) return
  const taskId = p.task_id as string | undefined
  // The task drawer is opened via ?t=… on the workspace tasks
  // route. TaskDetail watches activeTaskId — we navigate by URL
  // so a direct deep-link from a notification works the same.
  await router.push({
    name: 'workspace-section',
    params: { id: wsId, section: 'tasks' },
    query: taskId ? { t: taskId } : undefined,
  })
  close()
}

async function onDismiss(n: Notification, e: MouseEvent) {
  e.stopPropagation()
  try {
    await notifications.dismiss(n.id)
  } catch (err) {
    console.error('[bell] dismiss failed', err)
  }
}

async function onMarkAllRead() {
  try {
    await notifications.markAllRead()
  } catch (err) {
    console.error('[bell] markAllRead failed', err)
  }
}

const visible = computed(() => notifications.list)
</script>

<template>
  <div class="relative">
    <button
      ref="triggerEl"
      type="button"
      class="relative flex size-7 items-center justify-center rounded-full text-base text-white/60 transition hover:bg-[color:var(--color-surface)]/8 hover:text-white"
      :class="open && 'bg-[color:var(--color-surface)]/8 text-white'"
      :title="
        notifications.unreadCount > 0
          ? `${notifications.unreadCount} unread notification${notifications.unreadCount === 1 ? '' : 's'}`
          : 'Notifications'
      "
      :aria-label="`Notifications${
        notifications.unreadCount > 0 ? ` (${notifications.unreadCount} unread)` : ''
      }`"
      @click="toggle"
    >
      🔔
      <span
        v-if="notifications.unreadCount > 0"
        class="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-bold text-white ring-2 ring-[color:var(--color-surface-dark)]"
        aria-hidden="true"
      >
        {{ notifications.unreadCount > 99 ? '99+' : notifications.unreadCount }}
      </span>
    </button>

    <!-- Popover. Two layouts depending on screen size:
         - Desktop (lg+): floats next to the rail's right edge.
         - Mobile: pinned to the bottom of the viewport, full-width
           minus a small inset, since the rail lives inside an
           overlay drawer and absolute-relative positioning to it
           would clip. -->
    <div
      v-if="open"
      data-notifications-popover="true"
      class="fixed inset-x-2 bottom-2 z-50 max-w-[96vw] rounded-lg bg-[color:var(--color-surface)] text-ink shadow-2xl ring-1 ring-[color:var(--color-rule)] lg:inset-x-auto lg:bottom-12 lg:left-14 lg:w-80 lg:max-w-[90vw]"
      role="menu"
    >
      <header
        class="flex items-center justify-between border-b border-[color:var(--color-rule)] px-3 py-2"
      >
        <p class="text-sm font-semibold uppercase tracking-wider text-muted">Notifications</p>
        <button
          v-if="notifications.unreadCount > 0"
          type="button"
          class="text-[11px] text-muted underline-offset-2 hover:text-ink hover:underline"
          @click="onMarkAllRead"
        >
          Mark all read
        </button>
      </header>

      <div
        v-if="notifications.loading && visible.length === 0"
        class="px-3 py-6 text-center text-sm italic text-muted"
      >
        Loading…
      </div>
      <div v-else-if="visible.length === 0" class="px-3 py-6 text-center text-sm italic text-muted">
        You're all caught up.
      </div>
      <ul v-else v-auto-animate="polished" class="max-h-96 overflow-y-auto">
        <li
          v-for="n in visible"
          :key="n.id"
          class="group flex cursor-pointer items-start gap-2 border-b border-slate-100 px-3 py-2 last:border-b-0 hover:bg-[color:var(--color-surface-2)]"
          :class="!n.read_at && 'bg-violet-50/40'"
          role="menuitem"
          @click="onClickNotification(n)"
        >
          <span class="text-base leading-tight" aria-hidden="true">{{ icon(n) }}</span>
          <div class="min-w-0 flex-1">
            <p class="text-sm leading-tight text-ink">{{ summary(n) }}</p>
            <p class="mt-0.5 text-[10px] text-muted">{{ formatRelTime(n.created_at) }}</p>
          </div>
          <span
            v-if="!n.read_at"
            class="mt-1 size-2 shrink-0 rounded-full bg-brand"
            aria-hidden="true"
            title="Unread"
          />
          <button
            type="button"
            class="ml-1 mt-0.5 rounded p-0.5 text-muted opacity-0 transition hover:bg-[color:var(--color-surface-2)] hover:text-red-600 group-hover:opacity-100"
            :aria-label="`Dismiss notification`"
            @click="onDismiss(n, $event)"
          >
            ×
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>
