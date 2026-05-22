import { ref } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Database } from '@/lib/types'
import { track } from '@/lib/observability'

export type Workspace = Database['public']['Tables']['workspaces']['Row']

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

  /** Create a workspace owned by the current user.
   *
   * Routed through the create_workspace RPC (SECURITY DEFINER) so
   * the server reads the live JWT for owner_id authoritatively
   * instead of trusting a userId we cached client-side. The
   * direct-INSERT path was hitting RLS error 42501 when the local
   * session's user.id drifted from the JWT being sent (stale
   * token / refresh race / freshly-issued session). The RPC
   * sidesteps the entire class of issue. */
  async function create(input: { name: string; staging_url?: string | null }) {
    // create_workspace isn't in the generated Database types yet
    // (run `npm run db:types` after deploy to refresh). We must call
    // supabase.rpc directly on the client — extracting the method
    // breaks supabase-js's internal `this` binding (it reads
    // `this.rest` and throws "Cannot read properties of undefined
    // reading 'rest'"). Cast the client itself to a loose-typed
    // shape so the call site stays a single dotted invocation.
    type LooseClient = {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => {
        single: <T>() => Promise<{ data: T | null; error: { message: string } | null }>
      }
    }
    const { data, error: err } = await (supabase as unknown as LooseClient)
      .rpc('create_workspace', {
        p_name: input.name,
        p_staging_url: input.staging_url ?? null,
      })
      .single<Workspace>()

    if (err) throw new Error(err.message)
    if (!data) throw new Error('create_workspace returned no row')
    list.value = [data, ...list.value]
    track('workspace_created', {
      workspace_id: data.id,
      has_staging_url: !!input.staging_url,
    })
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

  /** Rename a workspace. Owner-only via RLS. Optimistic; revert on
   * failure. */
  async function updateName(id: string, name: string) {
    const trimmed = name.trim()
    if (!trimmed) throw new Error('Workspace name cannot be empty')
    const previous = list.value
    list.value = previous.map((w) => (w.id === id ? { ...w, name: trimmed } : w))

    const { data, error: err } = await supabase
      .from('workspaces')
      .update({ name: trimmed })
      .eq('id', id)
      .select()
      .single()

    if (err) {
      list.value = previous
      throw err
    }
    return data
  }

  /** Permanently delete a workspace. Owner-only. Goes through the
   * `delete-workspace` Edge Function which:
   *   1. Verifies the JWT and that the caller is the owner.
   *   2. Recursively deletes every object under <wsId>/ in the
   *      workspace-files bucket (snapshots + uploaded files).
   *   3. Deletes the workspaces row; FK ON DELETE CASCADE handles
   *      tasks, pages, comments, files metadata, snapshots, pins,
   *      invitations, AI messages.
   *
   * Centralizing storage cleanup server-side avoids the previous
   * orphan-bytes problem (the cascade only ever ran against rows). */
  async function remove(id: string) {
    const previous = list.value
    list.value = previous.filter((w) => w.id !== id)

    const { error: err } = await supabase.functions.invoke('delete-workspace', {
      body: { workspace_id: id },
    })
    if (err) {
      list.value = previous
      throw err
    }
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

  return {
    list,
    loading,
    error,
    loadList,
    create,
    getById,
    updateName,
    updateStagingUrl,
    remove,
    reset,
  }
})
