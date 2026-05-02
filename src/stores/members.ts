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

  /** Owner-only: change a member's role. Direct UPDATE on
   * workspace_members; RLS enforces is_owner on writes. After the
   * row updates, re-call loadByWorkspace so the local cache picks
   * up the new role + the canEdit/canComment computeds in
   * WorkspaceView re-evaluate. */
  async function changeRole(
    workspaceId: string,
    userId: string,
    role: 'editor' | 'commenter' | 'viewer',
  ): Promise<void> {
    const { error: err } = await supabase
      .from('workspace_members')
      .update({ role })
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
    if (err) throw err
    await loadByWorkspace(workspaceId)
  }

  /** Owner-only: remove a member from the workspace. Drops their
   * workspace_members row + (if they were invited) revokes the
   * matching active invitation so they can't silently re-accept. */
  async function remove(workspaceId: string, userId: string): Promise<void> {
    // 1. Drop the membership row.
    const { error: memErr } = await supabase
      .from('workspace_members')
      .delete()
      .eq('workspace_id', workspaceId)
      .eq('user_id', userId)
    if (memErr) throw memErr
    // 2. Look up the user's email so we can revoke any active
    //    invitation (otherwise the link would still work + auto-grant
    //    access on next click via has_workspace_access fallback).
    const { data: prof } = await supabase
      .from('profiles')
      .select('email')
      .eq('id', userId)
      .maybeSingle()
    if (prof?.email) {
      await supabase
        .from('invitations')
        .update({ revoked_at: new Date().toISOString() })
        .eq('workspace_id', workspaceId)
        .eq('email', prof.email)
        .is('revoked_at', null)
    }
    await loadByWorkspace(workspaceId)
  }

  function reset() {
    byWorkspace.value = {}
    loading.value = false
  }

  return {
    byWorkspace,
    loading,
    listFor,
    loadByWorkspace,
    search,
    changeRole,
    remove,
    reset,
  }
})
