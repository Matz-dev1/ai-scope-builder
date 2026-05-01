import { ref } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Database } from '@/lib/types'

export type Workspace = Database['public']['Tables']['workspaces']['Row']
type WorkspaceInsert = Database['public']['Tables']['workspaces']['Insert']

/**
 * Cache of workspaces visible to the current user.
 *
 * RLS does the real authorization on Supabase — this store is just a
 * client-side cache that lets us share the list across views without
 * re-fetching on every navigation. Realtime subscriptions land in Phase 3.
 */
export const useWorkspacesStore = defineStore('workspaces', () => {
  const list = ref<Workspace[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Fetch workspaces owned by (or shared with) the current user. */
  async function loadList() {
    loading.value = true
    error.value = null
    const { data, error: err } = await supabase
      .from('workspaces')
      .select('*')
      .order('updated_at', { ascending: false })

    if (err) {
      error.value = err.message
    } else {
      list.value = data ?? []
    }
    loading.value = false
  }

  /** Create a workspace owned by the current user. */
  async function create(input: { name: string; staging_url?: string | null }) {
    const { data: userResp } = await supabase.auth.getUser()
    const userId = userResp.user?.id
    if (!userId) throw new Error('Not signed in')

    const row: WorkspaceInsert = {
      owner_id: userId,
      name: input.name,
      staging_url: input.staging_url || null,
    }

    const { data, error: err } = await supabase.from('workspaces').insert(row).select().single()

    if (err) throw err
    list.value = [data, ...list.value]
    return data
  }

  /**
   * Find a workspace by ID. Tries the cache first; falls back to a single-row
   * fetch (and inserts into the cache so subsequent reads are instant).
   * Returns null if the row doesn't exist or RLS blocks it.
   */
  async function getById(id: string): Promise<Workspace | null> {
    const cached = list.value.find((w) => w.id === id)
    if (cached) return cached

    const { data, error: err } = await supabase
      .from('workspaces')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    if (err) {
      console.error('[workspaces] getById failed:', err)
      return null
    }
    if (data && !list.value.some((w) => w.id === data.id)) {
      list.value = [...list.value, data]
    }
    return data
  }

  /** Update the workspace's staging_url. Owner-only via RLS. Optimistic;
   * revert on failure. Returns the updated row. */
  async function updateStagingUrl(id: string, stagingUrl: string | null) {
    const trimmed = stagingUrl?.trim() || null
    const previous = list.value
    list.value = previous.map((w) => (w.id === id ? { ...w, staging_url: trimmed } : w))

    const { data, error: err } = await supabase
      .from('workspaces')
      .update({ staging_url: trimmed })
      .eq('id', id)
      .select()
      .single()

    if (err) {
      list.value = previous
      throw err
    }
    return data
  }

  /** Drop the in-memory cache. Called on sign-out so the next user starts clean. */
  function reset() {
    list.value = []
    loading.value = false
    error.value = null
  }

  return { list, loading, error, loadList, create, getById, updateStagingUrl, reset }
})
