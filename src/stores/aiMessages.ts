import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import { track } from '@/lib/observability'

/**
 * Concrete shape of public.ai_messages, manually aligned with
 * src/lib/types.ts (same TS2589 reasons as the rest of the stores).
 */
export type AiScope = 'shared' | 'private'
export type AiRole = 'user' | 'assistant'
export type AiMessageStatus = 'pending' | 'streaming' | 'complete' | 'failed'

export interface AiMessage {
  id: string
  workspace_id: string
  scope: AiScope
  role: AiRole
  author_id: string | null
  content: string
  status: AiMessageStatus
  error: string | null
  created_at: string
}

/**
 * Cache of AI thread messages, keyed by (workspace_id, scope).
 * Only one scope's worth is loaded at a time per call to loadFor —
 * the section UI calls it again whenever the user flips the
 * scope tab.
 *
 * Inserts/updates always go through the `ai` Edge Function. The
 * frontend never writes to ai_messages directly (RLS denies it).
 * realtime carries the function's writes back here via the
 * applyRealtime methods.
 */
export const useAiMessagesStore = defineStore('aiMessages', () => {
  // shallowRef + reassignment — same TS2589 dance as the other stores.
  const byThread = shallowRef<Record<string, AiMessage[]>>({})
  const workspaceId = ref<string | null>(null)
  const loading = ref<Record<string, boolean>>({})
  const error = ref<string | null>(null)

  function threadKey(wsId: string, scope: AiScope) {
    return `${wsId}:${scope}`
  }

  function listFor(wsId: string, scope: AiScope): ComputedRef<AiMessage[]> {
    return computed(() => byThread.value[threadKey(wsId, scope)] ?? [])
  }

  /** Load (or refresh) messages for one (workspace, scope) pair,
   * oldest-first. Idempotent — calling twice for the same pair
   * just re-fetches. */
  async function loadFor(wsId: string, scope: AiScope) {
    if (workspaceId.value !== wsId) {
      // Hopping workspaces clears stale thread caches; otherwise
      // a different workspace's messages would briefly flash.
      byThread.value = {}
    }
    workspaceId.value = wsId
    const k = threadKey(wsId, scope)
    loading.value = { ...loading.value, [k]: true }
    error.value = null

    const { data, error: err } = await supabase
      .from('ai_messages')
      .select('*')
      .eq('workspace_id', wsId)
      .eq('scope', scope)
      .order('created_at', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      byThread.value = { ...byThread.value, [k]: (data ?? []) as AiMessage[] }
    }
    loading.value = { ...loading.value, [k]: false }
  }

  /**
   * Send a user message + run the AI. Calls the `ai` Edge Function
   * which inserts both rows; realtime echoes the user message and
   * then the (initially-pending) assistant message back here. We
   * don't apply optimistically because the function's auth + scope
   * checks happen server-side; if they fail we want the failure
   * to show up before any "your message went out" UI bias.
   */
  async function send(args: {
    workspaceId: string
    scope: AiScope
    content: string
  }): Promise<void> {
    const trimmed = args.content.trim()
    if (!trimmed) return
    const { error: err } = await supabase.functions.invoke('ai', {
      body: {
        workspaceId: args.workspaceId,
        scope: args.scope,
        content: trimmed,
        mode: 'chat',
      },
    })
    if (err) throw err
    track('ai_message_sent', {
      workspace_id: args.workspaceId,
      scope: args.scope,
    })
  }

  /**
   * Ask the AI to summarize the current thread. Inserts a single
   * pending assistant row server-side, streams the result back via
   * realtime — same lifecycle as a normal chat reply, just without
   * a paired user message. Used by the "Summarize thread" button.
   */
  async function summarize(workspaceId: string, scope: AiScope): Promise<void> {
    const { error: err } = await supabase.functions.invoke('ai', {
      body: { workspaceId, scope, mode: 'summarize' },
    })
    if (err) throw err
  }

  /**
   * Ask the AI to propose tasks based on a specific assistant
   * message in the thread. Synchronous (non-streaming) — returns
   * the parsed task list to the caller for review. No DB writes
   * happen until the user confirms in the modal and the Tasks
   * store creates them. Used by the "Create tasks" chip on each
   * assistant message.
   */
  async function proposeTasks(
    workspaceId: string,
    scope: AiScope,
    sourceMessageId: string,
  ): Promise<{ tasks: { title: string; description: string }[] }> {
    const { data, error: err } = await supabase.functions.invoke('ai', {
      body: { workspaceId, scope, mode: 'create-tasks', sourceMessageId },
    })
    if (err) throw err
    const result = data as { tasks?: { title: string; description: string }[] } | null
    if (!result || !Array.isArray(result.tasks)) {
      throw new Error('AI did not return a task list')
    }
    return { tasks: result.tasks }
  }

  function reset() {
    byThread.value = {}
    workspaceId.value = null
    loading.value = {}
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----

  function applyRealtimeInsert(row: AiMessage) {
    if (workspaceId.value !== row.workspace_id) return
    const k = threadKey(row.workspace_id, row.scope)
    const existing = byThread.value[k] ?? []
    if (existing.some((m) => m.id === row.id)) return
    byThread.value = { ...byThread.value, [k]: existing.concat([row]) }
  }

  function applyRealtimeUpdate(row: AiMessage) {
    if (workspaceId.value !== row.workspace_id) return
    const k = threadKey(row.workspace_id, row.scope)
    const existing = byThread.value[k]
    if (!existing) return
    byThread.value = {
      ...byThread.value,
      [k]: existing.map((m) => (m.id === row.id ? row : m)),
    }
  }

  function applyRealtimeDelete(id: string) {
    let changed = false
    const next: Record<string, AiMessage[]> = {}
    for (const [k, list] of Object.entries(byThread.value)) {
      const filtered = list.filter((m) => m.id !== id)
      if (filtered.length !== list.length) changed = true
      next[k] = filtered
    }
    if (changed) byThread.value = next
  }

  return {
    byThread,
    workspaceId,
    loading,
    error,
    listFor,
    loadFor,
    send,
    summarize,
    proposeTasks,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
