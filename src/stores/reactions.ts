import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import { defineStore } from 'pinia'
import { supabase } from '@/lib/supabase'

/**
 * One row per (comment, user, emoji) triple. Composite primary key in
 * the DB enforces "at most one of each emoji per user per comment".
 */
export interface Reaction {
  comment_id: string
  user_id: string
  emoji: string
  created_at: string
}

/** A summarized reaction shown in the UI: emoji, who reacted, did I? */
export interface ReactionSummary {
  emoji: string
  count: number
  reactors: string[] // user IDs
  byMe: boolean
}

/**
 * Reactions cached by comment_id. Same shallowRef + reassignment
 * pattern as the rest of the stores.
 */
export const useReactionsStore = defineStore('reactions', () => {
  const byComment = shallowRef<Record<string, Reaction[]>>({})
  const loading = ref(false)
  const error = ref<string | null>(null)

  /**
   * Reactive grouping for a single comment. Returns ReactionSummary[]
   * sorted by count desc, then emoji asc, so the UI is stable.
   */
  function summaryFor(
    commentId: string,
    currentUserId: string | null,
  ): ComputedRef<ReactionSummary[]> {
    return computed(() => {
      const list = byComment.value[commentId] ?? []
      const groups = new Map<string, ReactionSummary>()
      for (const r of list) {
        let g = groups.get(r.emoji)
        if (!g) {
          g = { emoji: r.emoji, count: 0, reactors: [], byMe: false }
          groups.set(r.emoji, g)
        }
        g.count++
        g.reactors.push(r.user_id)
        if (r.user_id === currentUserId) g.byMe = true
      }
      return Array.from(groups.values()).sort(
        (a, b) => b.count - a.count || a.emoji.localeCompare(b.emoji),
      )
    })
  }

  /**
   * Bulk-load reactions for many comments at once. Called from
   * CommentThread after comments load. We pull every row for the
   * given comment IDs so the cache is stable; subsequent realtime
   * events incrementally update it.
   */
  async function loadForComments(commentIds: string[]) {
    if (commentIds.length === 0) return
    loading.value = true
    error.value = null

    const { data, error: err } = await supabase
      .from('reactions')
      .select('*')
      .in('comment_id', commentIds)

    if (err) {
      error.value = err.message
      loading.value = false
      return
    }

    // Group fresh data by comment, replacing whatever was cached.
    const next: Record<string, Reaction[]> = { ...byComment.value }
    for (const id of commentIds) next[id] = []
    for (const row of (data ?? []) as Reaction[]) {
      next[row.comment_id] = (next[row.comment_id] ?? []).concat([row])
    }
    byComment.value = next
    loading.value = false
  }

  /**
   * Toggle the current user's reaction for (commentId, emoji). If they
   * already have it, delete; otherwise insert. Optimistic — local
   * mutation first, revert on Supabase error.
   */
  async function toggle(commentId: string, emoji: string) {
    const { data: userResp } = await supabase.auth.getUser()
    const userId = userResp.user?.id
    if (!userId) throw new Error('Not signed in')

    const previous = byComment.value
    const list = previous[commentId] ?? []
    const existing = list.find((r) => r.user_id === userId && r.emoji === emoji)

    if (existing) {
      // Remove
      byComment.value = {
        ...previous,
        [commentId]: list.filter((r) => !(r.user_id === userId && r.emoji === emoji)),
      }
      const { error: err } = await supabase
        .from('reactions')
        .delete()
        .eq('comment_id', commentId)
        .eq('user_id', userId)
        .eq('emoji', emoji)
      if (err) {
        byComment.value = previous
        throw err
      }
    } else {
      // Add
      const optimistic: Reaction = {
        comment_id: commentId,
        user_id: userId,
        emoji,
        created_at: new Date().toISOString(),
      }
      byComment.value = {
        ...previous,
        [commentId]: list.concat([optimistic]),
      }
      const { error: err } = await supabase
        .from('reactions')
        .insert({ comment_id: commentId, user_id: userId, emoji })
      if (err) {
        byComment.value = previous
        throw err
      }
    }
  }

  // ----- Realtime apply -----
  function applyRealtimeInsert(row: Reaction) {
    const list = byComment.value[row.comment_id] ?? []
    if (list.some((r) => r.user_id === row.user_id && r.emoji === row.emoji)) {
      return
    }
    byComment.value = {
      ...byComment.value,
      [row.comment_id]: list.concat([row]),
    }
  }

  function applyRealtimeDelete(row: Partial<Reaction>) {
    if (!row.comment_id) return
    const list = byComment.value[row.comment_id]
    if (!list) return
    byComment.value = {
      ...byComment.value,
      [row.comment_id]: list.filter((r) => !(r.user_id === row.user_id && r.emoji === row.emoji)),
    }
  }

  function reset() {
    byComment.value = {}
    loading.value = false
    error.value = null
  }

  return {
    byComment,
    loading,
    error,
    summaryFor,
    loadForComments,
    toggle,
    reset,
    applyRealtimeInsert,
    applyRealtimeDelete,
  }
})
