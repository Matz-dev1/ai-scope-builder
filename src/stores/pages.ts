import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Json } from '@/lib/types'
import { track } from '@/lib/observability'

/**
 * Concrete shape of public.pages. Defined as a flat interface for the
 * same TS2589 reasons as the tasks store — kept aligned manually with
 * src/lib/types.ts.
 *
 * After the 0010 reshape, body is the Notion-style rich content.
 */
export interface Page {
  id: string
  workspace_id: string
  /** Null for top-level (root) pages; otherwise the parent page's id. */
  parent_page_id: string | null
  title: string
  position: number
  body: Json | null
  created_at: string
}

interface PageInsert {
  workspace_id: string
  parent_page_id?: string | null
  title?: string
  position?: number
  body?: Json | null
}

/**
 * Cache of pages for a single workspace at a time.
 *
 * Pages are now Notion-style rich docs (each has a body). Calling
 * `loadByWorkspace` with a different ID resets the cache. Realtime is
 * wired via useWorkspaceRealtime.
 */
export const usePagesStore = defineStore('pages', () => {
  // shallowRef to avoid the UnwrapRef<Page[]> recursion that hits TS2589.
  // Mutations always reassign list.value (never mutate slots in place).
  const list = shallowRef<Page[]>([])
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

  /**
   * Create a new page at the end of its sibling list.
   *
   * `parentPageId` is null for top-level (root) pages. Position is
   * computed per-parent so siblings under each parent maintain their
   * own ordering — the global pages list is a flat array but the tree
   * derives its order by grouping on parent_page_id and sorting by
   * position within each group.
   */
  async function create(wsId: string, title = 'Untitled', parentPageId: string | null = null) {
    let maxPos = -1
    for (const p of list.value) {
      if (p.parent_page_id !== parentPageId) continue
      if (p.position > maxPos) maxPos = p.position
    }
    const nextPos = maxPos + 1

    const row: PageInsert = {
      workspace_id: wsId,
      parent_page_id: parentPageId,
      title,
      position: nextPos,
    }
    const { data, error: err } = await supabase.from('pages').insert(row).select().single<Page>()

    if (err) throw err
    if (!data) throw new Error('Insert returned no row')
    const newPage: Page = data as Page
    list.value = list.value.concat([newPage])
    track('page_created', {
      workspace_id: wsId,
      page_id: newPage.id,
      is_subpage: parentPageId !== null,
    })
    return newPage
  }

  /** Rename a page in place. Optimistic — local state updates first. */
  async function rename(id: string, title: string) {
    const trimmed = title.trim() || 'Untitled'
    const previous = list.value
    list.value = previous.map((p) => (p.id === id ? { ...p, title: trimmed } : p))

    const { error: err } = await supabase.from('pages').update({ title: trimmed }).eq('id', id)

    if (err) {
      list.value = previous
      throw err
    }
  }

  /**
   * Persist a page's rich body (Tiptap JSON). Optimistic — local state
   * updates first, then writes to the row, reverting on failure.
   *
   * The editor debounces calls before invoking this; we don't add
   * additional throttling here.
   */
  async function updateBody(id: string, body: Json | null) {
    const previous = list.value
    list.value = previous.map((p) => (p.id === id ? { ...p, body } : p))

    const { error: err } = await supabase.from('pages').update({ body }).eq('id', id)

    if (err) {
      list.value = previous
      throw err
    }
  }

  /**
   * Persist a new ordering. Receives the post-drop array of page IDs.
   * Optimistically reorders the local list, then sends one UPDATE per
   * row whose position changed.
   */
  /**
   * Reorder a sibling group atomically via the reorder_pages RPC.
   *
   * Previous implementation issued N parallel `UPDATE pages SET
   * position = ?` and committed each independently. If any one
   * failed mid-batch (network blip, RLS race), the others had
   * already landed → DB ended in a half-reordered state and the
   * inconsistent positions broadcast over realtime to every other
   * client. The RPC wraps the whole batch in a single transaction
   * so it's all-or-nothing.
   *
   * orderedIds may include only top-level pages, only one parent's
   * children, or a mix — caller is responsible for passing a
   * consistent group. The RPC verifies every id belongs to the
   * named workspace and that the caller has edit access.
   *
   * RPC signature isn't in the generated Database types yet (run
   * `npm run db:types` after deploying the migration to drop the
   * cast).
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

    // Resolve the workspace from the first changed page (guaranteed
    // to exist since we filtered by byId membership above) — same
    // workspace for the whole sibling group.
    const wsId = workspaceId.value ?? changed[0]?.workspace_id
    if (!wsId) {
      list.value = previous
      throw new Error('reorder: no workspace context')
    }

    type LooseClient = {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>
    }
    const { error: rpcErr } = await (supabase as unknown as LooseClient).rpc('reorder_pages', {
      p_workspace_id: wsId,
      p_ids: orderedIds,
    })
    if (rpcErr) {
      // All-or-nothing on the server side; revert local cache to
      // match. Realtime will re-broadcast the (unchanged) positions
      // shortly to keep us honest.
      list.value = previous
      throw new Error(rpcErr.message)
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
    updateBody,
    reorder,
    remove,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
