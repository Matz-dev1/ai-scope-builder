import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'

/**
 * Notification row — one entry per "thing the user should look at".
 *
 * Scope is per-user (not per-workspace) since notifications cross
 * workspaces. RLS gates by auth.uid() = user_id; INSERTs come from
 * Postgres triggers (security definer), never from the browser.
 *
 * Flat interface (rather than Database['public']['Tables']['notifications']['Row'])
 * for the same TS2589 reason as the other stores in this codebase.
 */
export type NotificationType = 'comment_on_assigned_task' | 'task_assigned'

export interface Notification {
  id: string
  user_id: string
  workspace_id: string | null
  type: NotificationType
  payload: Record<string, unknown>
  read_at: string | null
  created_at: string
}

export const useNotificationsStore = defineStore('notifications', () => {
  // shallowRef + reassignment, same dance as the rest of the stores.
  const list = shallowRef<Notification[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Number of unread notifications — drives the bell badge. */
  const unreadCount = computed(() => list.value.filter((n) => n.read_at === null).length)

  /** Load the most recent N notifications for the current user.
   * Limited to 50 to keep payloads small; older ones are still in
   * the DB and viewable via "show all" if we add it later. */
  async function load() {
    loading.value = true
    error.value = null
    const { data, error: err } = await supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50)
    if (err) {
      error.value = err.message
    } else {
      list.value = (data ?? []) as Notification[]
    }
    loading.value = false
  }

  /** Mark a single notification read. Optimistic; revert on failure. */
  async function markRead(id: string) {
    const previous = list.value
    const now = new Date().toISOString()
    list.value = previous.map((n) => (n.id === id && !n.read_at ? { ...n, read_at: now } : n))
    const { error: err } = await supabase
      .from('notifications')
      .update({ read_at: now })
      .eq('id', id)
      .is('read_at', null)
    if (err) {
      list.value = previous
      throw err
    }
  }

  /** Mark all unread notifications read. Single round-trip. */
  async function markAllRead() {
    const previous = list.value
    const now = new Date().toISOString()
    if (previous.every((n) => n.read_at)) return
    list.value = previous.map((n) => (n.read_at ? n : { ...n, read_at: now }))
    const { error: err } = await supabase
      .from('notifications')
      .update({ read_at: now })
      .is('read_at', null)
    if (err) {
      list.value = previous
      throw err
    }
  }

  /** Drop one (e.g. user dismisses). Optimistic. */
  async function dismiss(id: string) {
    const previous = list.value
    list.value = previous.filter((n) => n.id !== id)
    const { error: err } = await supabase.from('notifications').delete().eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
  }

  function reset() {
    list.value = []
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by the user-scoped subscription) -----

  function applyRealtimeInsert(row: Notification) {
    if (list.value.some((n) => n.id === row.id)) return
    // Newest first.
    list.value = [row].concat(list.value).slice(0, 50)
  }

  function applyRealtimeUpdate(row: Notification) {
    if (!list.value.some((n) => n.id === row.id)) return
    list.value = list.value.map((n) => (n.id === row.id ? row : n))
  }

  function applyRealtimeDelete(id: string) {
    if (!list.value.some((n) => n.id === id)) return
    list.value = list.value.filter((n) => n.id !== id)
  }

  return {
    list,
    loading,
    error,
    unreadCount,
    load,
    markRead,
    markAllRead,
    dismiss,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
