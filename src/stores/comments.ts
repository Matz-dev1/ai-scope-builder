import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'
import type { Json } from '@/lib/types'

/**
 * Comments are polymorphic — they hang off tasks, preview pins (Phase 4),
 * or AI messages (Phase 4). The migration enforces the union via a CHECK
 * constraint on parent_type.
 */
export type CommentParentType = 'task' | 'pin' | 'ai_message'

export interface Comment {
  id: string
  parent_type: CommentParentType
  parent_id: string
  workspace_id: string
  author_id: string | null
  body: Json
  created_at: string
}

interface CommentInsertInput {
  parent_type: CommentParentType
  parent_id: string
  workspace_id: string
  body: Json
}

/** Cache key — `${parent_type}:${parent_id}`. */
function parentKey(parent_type: CommentParentType, parent_id: string) {
  return `${parent_type}:${parent_id}`
}

/**
 * Comments cache, keyed by (parent_type, parent_id).
 *
 * Same shallowRef-with-reassignment pattern as the tasks store: we always
 * replace `byParent.value` with a new object, never mutate slots in place,
 * so consumers' computeds and watchers see the change. Realtime
 * subscriptions land in Phase 3.
 */
export const useCommentsStore = defineStore('comments', () => {
  const byParent = shallowRef<Record<string, Comment[]>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)

  /** Reactive list of comments for a (parent_type, parent_id) pair. */
  function listFor(parent_type: CommentParentType, parent_id: string): ComputedRef<Comment[]> {
    return computed(() => byParent.value[parentKey(parent_type, parent_id)] ?? [])
  }

  /** Load comments for a parent, oldest-first. Idempotent. */
  async function loadFor(parent_type: CommentParentType, parent_id: string) {
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('comments')
      .select('*')
      .eq('parent_type', parent_type)
      .eq('parent_id', parent_id)
      .order('created_at', { ascending: true })

    if (err) {
      error.value = err.message
    } else {
      byParent.value = {
        ...byParent.value,
        [parentKey(parent_type, parent_id)]: (data ?? []) as Comment[],
      }
    }
    loading.value = false
  }

  async function create(input: CommentInsertInput): Promise<Comment> {
    const { data: userResp } = await supabase.auth.getUser()
    const authorId = userResp.user?.id ?? null

    const row = {
      parent_type: input.parent_type,
      parent_id: input.parent_id,
      workspace_id: input.workspace_id,
      author_id: authorId,
      body: input.body,
    }

    // .single<Comment>() pins the return type — same trick as the tasks
    // store to avoid TS2589 deep-instantiation in `vue-tsc -b`.
    const { data, error: err } = await supabase
      .from('comments')
      .insert(row)
      .select()
      .single<Comment>()

    if (err) throw err
    if (!data) throw new Error('Insert returned no row')

    const fresh: Comment = data as Comment
    const k = parentKey(input.parent_type, input.parent_id)
    const existing = byParent.value[k] ?? []
    byParent.value = {
      ...byParent.value,
      [k]: existing.concat([fresh]),
    }
    return fresh
  }

  /** Delete a comment. Optimistic, with revert on Supabase error. */
  async function remove(id: string, parent_type: CommentParentType, parent_id: string) {
    const k = parentKey(parent_type, parent_id)
    const previous = byParent.value
    const list = previous[k] ?? []

    byParent.value = {
      ...previous,
      [k]: list.filter((c) => c.id !== id),
    }

    const { error: err } = await supabase.from('comments').delete().eq('id', id)
    if (err) {
      byParent.value = previous
      throw err
    }
  }

  function reset() {
    byParent.value = {}
    loading.value = false
    error.value = null
  }

  // ----- Realtime apply (called by useWorkspaceRealtime) -----
  // These merge server-broadcast events into the local cache. Idempotent
  // by id — applying the same event twice is a no-op. The local user's
  // own writes already updated the cache optimistically; realtime
  // events for those rows just confirm what's already there (or update
  // updated_at-like fields if any).

  function applyRealtimeInsert(row: Comment) {
    const k = parentKey(row.parent_type, row.parent_id)
    const existing = byParent.value[k] ?? []
    if (existing.some((c) => c.id === row.id)) return
    byParent.value = {
      ...byParent.value,
      [k]: existing.concat([row]),
    }
  }

  function applyRealtimeUpdate(row: Comment) {
    const k = parentKey(row.parent_type, row.parent_id)
    const existing = byParent.value[k]
    if (!existing) return
    byParent.value = {
      ...byParent.value,
      [k]: existing.map((c) => (c.id === row.id ? row : c)),
    }
  }

  function applyRealtimeDelete(id: string) {
    // We don't know the parent from a DELETE payload's `old` reliably
    // (sometimes Postgres only includes the PK). Walk all keys and drop
    // the row wherever it's found.
    const next: Record<string, Comment[]> = {}
    let changed = false
    for (const [k, list] of Object.entries(byParent.value)) {
      const filtered = list.filter((c) => c.id !== id)
      if (filtered.length !== list.length) changed = true
      next[k] = filtered
    }
    if (changed) byParent.value = next
  }

  return {
    byParent,
    loading,
    error,
    listFor,
    loadFor,
    create,
    remove,
    reset,
    applyRealtimeInsert,
    applyRealtimeUpdate,
    applyRealtimeDelete,
  }
})
