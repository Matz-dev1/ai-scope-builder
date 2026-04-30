import { ref } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Database } from '@/lib/types'

export type Page = Database['public']['Tables']['pages']['Row']

/**
 * Cache of pages for a single workspace at a time.
 *
 * The store assumes the active workspace is the one most recently passed
 * to `loadByWorkspace` — calling it with a different ID resets the cache.
 * Realtime subscriptions land in Phase 3.
 */
export const usePagesStore = defineStore('pages', () => {
  const list = ref<Page[]>([])
  const workspaceId = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Load pages for a workspace, ordered by position. Idempotent. */
  async function loadByWorkspace(wsId: string) {
    if (workspaceId.value !== wsId) {
      list.value = []
    }
    workspaceId.value = wsId
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('pages')
      .select('*')
      .eq('workspace_id', wsId)
      .order('position', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      list.value = data ?? []
    }
    loading.value = false
  }

  /** Create a new page at the end of the list. */
  async function create(wsId: string, title = 'Untitled') {
    const nextPos = list.value.length ? Math.max(...list.value.map((p) => p.position)) + 1 : 0

    const { data, error: err } = await supabase
      .from('pages')
      .insert({ workspace_id: wsId, title, position: nextPos })
      .select()
      .single()

    if (err) throw err
    list.value = [...list.value, data]
    return data
  }

  /** Rename a page in place. Optimistic — local state updates first. */
  async function rename(id: string, title: string) {
    const trimmed = title.trim() || 'Untitled'
    const idx = list.value.findIndex((p) => p.id === id)
    const previous = idx >= 0 ? list.value[idx].title : ''

    if (idx >= 0) list.value[idx] = { ...list.value[idx], title: trimmed }

    const { error: err } = await supabase.from('pages').update({ title: trimmed }).eq('id', id)

    if (err) {
      // Revert optimistic write
      if (idx >= 0) list.value[idx] = { ...list.value[idx], title: previous }
      throw err
    }
  }

  /**
   * Persist a new ordering. Receives the post-drop array of page IDs.
   * Optimistically reorders the local list, then sends one UPDATE per
   * row whose position changed.
   */
  async function reorder(orderedIds: string[]) {
    const byId = new Map(list.value.map((p) => [p.id, p]))
    const reordered = orderedIds
      .map((id, position) => {
        const page = byId.get(id)
        return page ? { ...page, position } : null
      })
      .filter((p): p is Page => p !== null)

    const previous = list.value
    list.value = reordered

    const changed = reordered.filter((p) => {
      const prev = previous.find((x) => x.id === p.id)
      return prev?.position !== p.position
    })

    if (changed.length === 0) return

    const updates = changed.map((p) =>
      supabase.from('pages').update({ position: p.position }).eq('id', p.id),
    )

    const results = await Promise.all(updates)
    const firstError = results.find((r) => r.error)?.error
    if (firstError) {
      // Revert on failure. Realtime in Phase 3 will keep us honest.
      list.value = previous
      throw firstError
    }
  }

  /** Delete a page (cascades to its tasks via FK). Optimistic. */
  async function remove(id: string) {
    const previous = list.value
    list.value = list.value.filter((p) => p.id !== id)

    const { error: err } = await supabase.from('pages').delete().eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
  }

  /** Drop the in-memory cache. Called on sign-out. */
  function reset() {
    list.value = []
    workspaceId.value = null
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----
  // Pages list is scoped to one workspace at a time. Ignore events for
  // other workspaces. Maintain position-sorted order on insert.

  function applyRealtimeInsert(row: Page) {
    if (workspaceId.value !== row.workspace_id) return
    if (list.value.some((p) => p.id === row.id)) return
    const next = list.value.concat([row]).sort((a, b) => a.position - b.position)
    list.value = next
  }

  function applyRealtimeUpdate(row: Page) {
    if (workspaceId.value !== row.workspace_id) return
    if (!list.value.some((p) => p.id === row.id)) return
    list.value = list.value
      .map((p) => (p.id === row.id ? row : p))
      .sort((a, b) => a.position - b.position)
  }

  function applyRealtimeDelete(id: string) {
    if (!list.value.some((p) => p.id === id)) return
    list.value = list.value.filter((p) => p.id !== id)
  }

  return {
    list,
    workspaceId,
    loading,
    error,
    loadByWorkspace,
    create,
    rename,
    reorder,
    remove,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
