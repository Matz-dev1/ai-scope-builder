import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'

/**
 * Workspace member row, returned by the workspace_members(ws) RPC.
 * Used to populate the @mention picker in the comment composer
 * AND to drive the perm computeds (canEdit / canComment) in
 * WorkspaceView once the multi-tier role model is in.
 *
 * `role` is one of 'owner' | 'editor' | 'commenter' | 'viewer'.
 * For legacy invitees that pre-date the role model, the RPC
 * returns 'commenter' (matching the old default behavior).
 * is_owner is kept as a derived boolean for clarity.
 */
export interface WorkspaceMember {
  user_id: string | null
  email: string
  display_name: string | null
  is_owner: boolean
  role: 'owner' | 'editor' | 'commenter' | 'viewer'
}

export const useMembersStore = defineStore('members', () => {
  const byWorkspace = shallowRef<Record<string, WorkspaceMember[]>>({})
  const loading = ref(false)

  function listFor(workspaceId: string): WorkspaceMember[] {
    return byWorkspace.value[workspaceId] ?? []
  }

  async function loadByWorkspace(workspaceId: string) {
    loading.value = true
    const { data, error } = await supabase.rpc('workspace_members', { ws: workspaceId })
    if (!error && data) {
      byWorkspace.value = {
        ...byWorkspace.value,
        [workspaceId]: data as WorkspaceMember[],
      }
    } else if (error) {
      console.error('[members] load failed:', error)
    }
    loading.value = false
  }

  /**
   * Synchronous filter for the mention popup. Falls through to whatever
   * was last loaded for this workspace; callers should call
   * loadByWorkspace at least once before mounting RichEditor.
   */
  function search(workspaceId: string, query: string, limit = 5): WorkspaceMember[] {
    const list = byWorkspace.value[workspaceId] ?? []
    if (!query) return list.slice(0, limit)
    const q = query.toLowerCase()
    return list
      .filter((m) => {
        const name = (m.display_name ?? '').toLowerCase()
        const email = m.email.toLowerCase()
        return name.includes(q) || email.includes(q)
      })
      .slice(0, limit)
  }

  function reset() {
    byWorkspace.value = {}
    loading.value = false
  }

  return { byWorkspace, loading, listFor, loadByWorkspace, search, reset }
})
