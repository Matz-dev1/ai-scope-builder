import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import { track } from '@/lib/observability'

/**
 * Concrete shape of public.workspace_snapshots, manually aligned
 * with src/lib/types.ts (same TS2589 reasons as the other stores).
 */
export type SnapshotStatus = 'pending' | 'ready' | 'failed'

export interface Snapshot {
  id: string
  workspace_id: string
  url: string
  title: string | null
  storage_path: string
  viewport_width: number
  viewport_height: number
  image_width: number | null
  image_height: number | null
  status: SnapshotStatus
  error: string | null
  created_by: string | null
  created_at: string
}

/**
 * Cache of snapshots for a single workspace at a time.
 *
 * Captures are kicked off via the `capture` Edge Function — the
 * frontend never INSERTs directly. When the function returns the
 * pending snapshot row we apply it via applyRealtimeInsert so the
 * UI shows a loading card immediately; subsequent realtime UPDATEs
 * flip status to 'ready' or 'failed'.
 */
export const useSnapshotsStore = defineStore('snapshots', () => {
  const list = shallowRef<Snapshot[]>([])
  const workspaceId = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Load snapshots for a workspace, newest-first. Idempotent. */
  async function loadByWorkspace(wsId: string) {
    if (workspaceId.value !== wsId) {
      list.value = []
    }
    workspaceId.value = wsId
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('workspace_snapshots')
      .select('*')
      .eq('workspace_id', wsId)
      .order('created_at', { ascending: false })

    if (err) {
      error.value = err.message
    } else {
      list.value = (data ?? []) as Snapshot[]
    }
    loading.value = false
  }

  /**
   * Trigger a capture via the Edge Function. The function inserts
   * a pending row, runs the browser, uploads the image, and flips
   * status to 'ready' (or 'failed'). We don't wait for the
   * full pipeline here — the function returns the pending row
   * promptly, the realtime UPDATE later flips status. Returns the
   * pending snapshot so callers can route to it / show a spinner.
   */
  async function capture(args: {
    workspaceId: string
    url: string
    title?: string | null
  }): Promise<Snapshot> {
    const { data, error: err } = await supabase.functions.invoke<Snapshot>('capture', {
      body: {
        workspaceId: args.workspaceId,
        url: args.url,
        title: args.title ?? null,
      },
    })
    if (err) throw err
    if (!data) throw new Error('capture returned no row')
    // Optimistic insert — realtime echoes the same row but our
    // applyRealtimeInsert dedupes by id.
    if (!list.value.some((s) => s.id === data.id)) {
      list.value = [data].concat(list.value)
    }
    track('snapshot_captured', {
      workspace_id: args.workspaceId,
      snapshot_id: data.id,
    })
    return data
  }

  /** Owner-only delete (RLS-enforced). Optimistic; revert on error. */
  async function remove(id: string) {
    const target = list.value.find((s) => s.id === id)
    const previous = list.value
    list.value = previous.filter((s) => s.id !== id)
    const { error: err } = await supabase.from('workspace_snapshots').delete().eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
    // Best-effort: remove the storage object too. If it fails, the
    // row is already gone and the file is just an orphan.
    if (target?.storage_path) {
      await supabase.storage.from('workspace-files').remove([target.storage_path])
    }
  }

  /** Resolve a Storage signed URL for the snapshot's image. Default
   * 1h expiry — long enough to view a page, short enough to limit
   * leakage if a URL gets shared. */
  async function signedUrl(storagePath: string, expiresIn = 3600): Promise<string | null> {
    const { data, error: err } = await supabase.storage
      .from('workspace-files')
      .createSignedUrl(storagePath, expiresIn)
    if (err) {
      console.error('[snapshots] signedUrl failed:', err)
      return null
    }
    return data?.signedUrl ?? null
  }

  /** Update title (owner-only). Optimistic. */
  async function rename(id: string, title: string | null) {
    const previous = list.value
    list.value = previous.map((s) => (s.id === id ? { ...s, title } : s))
    const { error: err } = await supabase.from('workspace_snapshots').update({ title }).eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
  }

  function reset() {
    list.value = []
    workspaceId.value = null
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----

  function applyRealtimeInsert(row: Snapshot) {
    if (workspaceId.value !== row.workspace_id) return
    if (list.value.some((s) => s.id === row.id)) return
    list.value = [row].concat(list.value)
  }

  function applyRealtimeUpdate(row: Snapshot) {
    if (workspaceId.value !== row.workspace_id) return
    if (!list.value.some((s) => s.id === row.id)) return
    list.value = list.value.map((s) => (s.id === row.id ? row : s))
  }

  function applyRealtimeDelete(id: string) {
    if (!list.value.some((s) => s.id === id)) return
    list.value = list.value.filter((s) => s.id !== id)
  }

  return {
    list,
    workspaceId,
    loading,
    error,
    loadByWorkspace,
    capture,
    remove,
    rename,
    signedUrl,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
