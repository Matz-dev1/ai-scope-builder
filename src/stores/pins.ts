import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import { track } from '@/lib/observability'

/**
 * Concrete shape of public.preview_pins, kept aligned with
 * src/lib/types.ts manually (same TS2589 reasons as the other
 * stores).
 */
export interface PreviewPin {
  id: string
  workspace_id: string
  created_by: string | null
  /** URL the pin was anchored to. For snapshot pins this is the
   * captured-page URL; for legacy live-iframe pins it's the
   * staging URL the user had set when they clicked. */
  url: string
  /** Snapshot the pin is anchored to. NULL = legacy live-iframe pin
   * (pre-snapshot pivot). New pins should always set this so the
   * coordinates remain stable when the live URL changes. */
  snapshot_id: string | null
  /** Horizontal position as a percentage of the snapshot/iframe width (0-100). */
  x_pct: number
  /** Vertical position as a percentage of the snapshot/iframe height (0-100). */
  y_pct: number
  /** Width as a percentage of the snapshot/iframe width. NULL for
   * point pins; non-null for rectangle (region) pins. Paired with
   * height_pct via DB CHECK — either both set or both null. */
  width_pct: number | null
  height_pct: number | null
  /** Optional user-supplied name shown in the workspace pins panel
   * and pin thread header. Capped at 80 chars by a DB CHECK; the
   * UI further trims for display. */
  label: string | null
  resolved: boolean
  created_at: string
}

interface PinInsert {
  workspace_id: string
  created_by?: string | null
  url: string
  snapshot_id?: string | null
  x_pct: number
  y_pct: number
  width_pct?: number | null
  height_pct?: number | null
  label?: string | null
  resolved?: boolean
}

/** True when the pin defines a rectangle. Use this to render region
 * vs point variants without re-checking both dimension fields each
 * time. */
export function isRegionPin(pin: PreviewPin): boolean {
  return pin.width_pct !== null && pin.height_pct !== null
}

interface PinUpdate {
  resolved?: boolean
}

/**
 * Cache of preview pins for a single workspace at a time.
 * Realtime keeps the list in sync between owner and client tabs.
 */
export const usePinsStore = defineStore('pins', () => {
  // shallowRef + reassignment pattern to dodge TS2589.
  const list = shallowRef<PreviewPin[]>([])
  const workspaceId = ref<string | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Load pins for a workspace, oldest first. Idempotent. */
  async function loadByWorkspace(wsId: string) {
    if (workspaceId.value !== wsId) {
      list.value = []
    }
    workspaceId.value = wsId
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('preview_pins')
      .select('*')
      .eq('workspace_id', wsId)
      .order('created_at', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      list.value = (data ?? []) as PreviewPin[]
    }
    loading.value = false
  }

  /** Drop a new pin. Returns the inserted row so the caller can
   * immediately open its comment thread. Set widthPct + heightPct
   * (both required together) to create a region/rectangle pin
   * anchored at (xPct, yPct) as the top-left corner. Omit them for
   * a point pin. */
  async function create(args: {
    workspaceId: string
    url: string
    snapshotId?: string | null
    xPct: number
    yPct: number
    widthPct?: number | null
    heightPct?: number | null
    label?: string | null
  }): Promise<PreviewPin> {
    const { data: userResp } = await supabase.auth.getUser()
    const createdBy = userResp.user?.id ?? null
    const row: PinInsert = {
      workspace_id: args.workspaceId,
      created_by: createdBy,
      url: args.url,
      snapshot_id: args.snapshotId ?? null,
      x_pct: args.xPct,
      y_pct: args.yPct,
      width_pct: args.widthPct ?? null,
      height_pct: args.heightPct ?? null,
      label: args.label?.trim() ? args.label.trim() : null,
    }
    const { data, error: err } = await supabase
      .from('preview_pins')
      .insert(row)
      .select()
      .single<PreviewPin>()
    if (err) throw err
    if (!data) throw new Error('Insert returned no row')
    list.value = list.value.concat([data])
    track('pin_created', {
      workspace_id: args.workspaceId,
      pin_id: data.id,
      kind: args.widthPct != null && args.heightPct != null ? 'region' : 'point',
      has_label: !!args.label?.trim(),
    })
    return data
  }

  /** Toggle resolved. Optimistic, revert on error. */
  async function setResolved(id: string, resolved: boolean) {
    const previous = list.value
    list.value = previous.map((p) => (p.id === id ? { ...p, resolved } : p))
    const update: PinUpdate = { resolved }
    const { error: err } = await supabase.from('preview_pins').update(update).eq('id', id)
    if (err) {
      list.value = previous
      throw err
    }
  }

  /** Owner-only delete (RLS-enforced). Optimistic. */
  async function remove(id: string) {
    const previous = list.value
    list.value = previous.filter((p) => p.id !== id)
    const { error: err } = await supabase.from('preview_pins').delete().eq('id', id)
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

  function applyRealtimeInsert(row: PreviewPin) {
    if (workspaceId.value !== row.workspace_id) return
    if (list.value.some((p) => p.id === row.id)) return
    list.value = list.value.concat([row])
  }

  function applyRealtimeUpdate(row: PreviewPin) {
    if (workspaceId.value !== row.workspace_id) return
    if (!list.value.some((p) => p.id === row.id)) return
    list.value = list.value.map((p) => (p.id === row.id ? row : p))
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
    setResolved,
    remove,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
