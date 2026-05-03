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

  /**
   * Tombstone set populated by applyRealtimeDelete WHILE a load() is
   * in flight. Without it, the merge in load() would resurrect a row
   * that arrived in the SELECT result but was deleted via realtime
   * before the merge ran. Lifecycle:
   *  - load() begins → loadInFlight = true, deletedDuringLoad = new Set()
   *  - applyRealtimeDelete adds id to the set if loadInFlight
   *  - load() merge filters fetched rows by !deletedDuringLoad.has(id)
   *  - load() resolves → loadInFlight = false, set is dropped
   * Two concurrent loads are not supported (and not used in practice —
   * useNotificationsRealtime calls load() exactly once per user
   * change), but the loadInFlight flag also dedupes accidental
   * overlap.
   */
  let loadInFlight = false
  const deletedDuringLoad = new Set<string>()

  /** Load the most recent N notifications for the current user.
   * Limited to 50 to keep payloads small; older ones are still in
   * the DB and viewable via "show all" if we add it later.
   *
   * MERGES with any rows already in `list` rather than replacing.
   * Three races we have to handle, all caused by the realtime
   * channel being subscribed before load() runs (so events can
   * land during the SELECT round-trip):
   *  - INSERT during load: row arrives via realtime, prepended to
   *    list. SELECT response doesn't include it (created after
   *    SELECT cutoff). Merge: existing wins (no fetched key).
   *  - UPDATE during load: e.g. markRead fires, realtime echoes,
   *    list updated. SELECT returns the stale (pre-update) row.
   *    Merge: existing wins (overrides fetched).
   *  - DELETE during load: row dismissed/deleted, realtime fires,
   *    list filtered. SELECT returns the deleted row. Without the
   *    tombstone we'd resurrect it; the deletedDuringLoad set
   *    filters fetched before merging. */
  async function load() {
    loading.value = true
    error.value = null
    loadInFlight = true
    deletedDuringLoad.clear()
    const { data, error: err } = await supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50)
    loadInFlight = false
    if (err) {
      error.value = err.message
    } else {
      const fetched = (data ?? []) as Notification[]
      // Filter out anything realtime deleted during the round-trip.
      const survivors = fetched.filter((n) => !deletedDuringLoad.has(n.id))
      // Merge: fetched first, then existing overrides (preserving
      // realtime UPDATE state and brand-new INSERT rows).
      const existingById = new Map(list.value.map((n) => [n.id, n]))
      const mergedById = new Map<string, Notification>()
      for (const n of survivors) mergedById.set(n.id, n)
      for (const [id, n] of existingById) mergedById.set(id, n)
      list.value = Array.from(mergedById.values()).sort((a, b) =>
        a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
      )
    }
    deletedDuringLoad.clear()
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

  /** Mark all unread notifications read. Single round-trip.
   *
   * Defense-in-depth: filter explicitly by user_id even though RLS
   * already gates the table to auth.uid() = user_id. If RLS were
   * ever loosened (or the table swapped to a view that doesn't
   * inherit the policy), an unfiltered UPDATE would mark every
   * unread row in the table read across every user. The explicit
   * eq('user_id', ...) closes that fail-open path. */
  async function markAllRead() {
    const previous = list.value
    const now = new Date().toISOString()
    if (previous.every((n) => n.read_at)) return
    const { data: userResp } = await supabase.auth.getUser()
    const uid = userResp.user?.id
    if (!uid) {
      // No session → nothing to mark. Don't touch local state.
      return
    }
    list.value = previous.map((n) => (n.read_at ? n : { ...n, read_at: now }))
    const { error: err } = await supabase
      .from('notifications')
      .update({ read_at: now })
      .eq('user_id', uid)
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
    // If a load() is in flight, record this deletion in the
    // tombstone set so the upcoming merge doesn't resurrect the
    // row from the (now-stale) SELECT result.
    if (loadInFlight) deletedDuringLoad.add(id)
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
