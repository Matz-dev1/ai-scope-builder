import { ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { nanoid } from 'nanoid'
import { supabase } from '@/lib/supabase'
import { track } from '@/lib/observability'

/**
 * Active or revoked invitation row, mirroring public.invitations.
 * Same flat-interface pattern as the tasks store — avoids TS2589 from
 * the deeply-recursive Database type.
 */
/** Role granted to the invitee on acceptance. Default 'commenter'
 * matches the legacy 2-tier behavior where any invited user could
 * comment but couldn't edit pages/tasks. */
export type InvitationRole = 'editor' | 'commenter' | 'viewer'

export interface Invitation {
  id: string
  workspace_id: string
  email: string
  token: string
  role: InvitationRole
  expires_at: string
  revoked_at: string | null
  created_by: string | null
  created_at: string
}

export type InvitationStatus = 'active' | 'revoked' | 'expired'

/**
 * Computes the live status of an invitation. Tied to wall-clock time
 * via expires_at — the caller is responsible for re-rendering when
 * needed (statuses don't change on a hot path, so we don't bother
 * with a reactive timer).
 */
export function statusOf(invitation: Invitation): InvitationStatus {
  if (invitation.revoked_at) return 'revoked'
  if (new Date(invitation.expires_at) <= new Date()) return 'expired'
  return 'active'
}

/**
 * Build the shareable client URL for an invitation. The /c/:token route
 * itself is wired in §5.3 (next chunk).
 */
export function inviteUrl(token: string): string {
  return `${window.location.origin}/c/${token}`
}

export const useInvitationsStore = defineStore('invitations', () => {
  // Keyed by workspace_id. Same shallowRef + reassignment pattern as
  // the comments / files stores.
  const byWorkspace = shallowRef<Record<string, Invitation[]>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)

  function listFor(workspaceId: string): Invitation[] {
    return byWorkspace.value[workspaceId] ?? []
  }

  async function loadByWorkspace(workspaceId: string) {
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('invitations')
      .select('*')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })

    if (err) {
      error.value = err.message
    } else {
      byWorkspace.value = {
        ...byWorkspace.value,
        [workspaceId]: (data ?? []) as Invitation[],
      }
    }
    loading.value = false
  }

  async function create(input: {
    workspaceId: string
    email: string
    role?: InvitationRole
  }): Promise<Invitation> {
    const trimmedEmail = input.email.trim().toLowerCase()
    if (!trimmedEmail) throw new Error('Email is required')

    const { data: userResp } = await supabase.auth.getUser()
    const createdBy = userResp.user?.id ?? null

    // 32 chars of URL-safe alphabet — collision-resistant and short
    // enough for nice-looking URLs.
    const token = nanoid(32)

    const row = {
      workspace_id: input.workspaceId,
      email: trimmedEmail,
      token,
      role: input.role ?? 'commenter',
      created_by: createdBy,
      // expires_at defaults to now() + 30d in the DB.
    }

    const { data, error: err } = await supabase
      .from('invitations')
      .insert(row)
      .select()
      .single<Invitation>()

    if (err) throw err
    if (!data) throw new Error('Insert returned no row')

    const fresh: Invitation = data as Invitation
    const existing = byWorkspace.value[input.workspaceId] ?? []
    byWorkspace.value = {
      ...byWorkspace.value,
      [input.workspaceId]: [fresh, ...existing],
    }
    track('invitation_sent', {
      workspace_id: input.workspaceId,
      role: row.role,
    })
    return fresh
  }

  /** Soft-delete: set revoked_at = now(). The row stays so we have an
   * audit trail; has_workspace_access ignores it because revoked_at is
   * not null. */
  async function revoke(invitation: Invitation) {
    const now = new Date().toISOString()
    const previous = byWorkspace.value
    const wsList = previous[invitation.workspace_id] ?? []

    byWorkspace.value = {
      ...previous,
      [invitation.workspace_id]: wsList.map((i) =>
        i.id === invitation.id ? { ...i, revoked_at: now } : i,
      ),
    }

    const { error: err } = await supabase
      .from('invitations')
      .update({ revoked_at: now })
      .eq('id', invitation.id)

    if (err) {
      byWorkspace.value = previous
      throw err
    }
  }

  function reset() {
    byWorkspace.value = {}
    loading.value = false
    error.value = null
  }

  return {
    byWorkspace,
    loading,
    error,
    listFor,
    loadByWorkspace,
    create,
    revoke,
    reset,
  }
})
