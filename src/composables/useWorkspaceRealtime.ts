import { onUnmounted, watch, type Ref } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { useTasksStore, type Task } from '@/stores/tasks'
import { useCommentsStore, type Comment } from '@/stores/comments'
import { usePagesStore, type Page } from '@/stores/pages'
import { useFilesStore, type FileRecord } from '@/stores/files'
import { useReactionsStore, type Reaction } from '@/stores/reactions'
import { usePinsStore, type PreviewPin } from '@/stores/pins'
import { useSnapshotsStore, type Snapshot } from '@/stores/snapshots'
import { useAiMessagesStore, type AiMessage } from '@/stores/aiMessages'

/**
 * Subscribe to realtime updates on a workspace's content tables.
 *
 * Handles tasks / comments / pages / files. Events are dispatched into
 * the corresponding Pinia stores via their applyRealtime{Insert,Update,
 * Delete} methods, which are idempotent — applying our own writes
 * (which already updated optimistically) is a no-op.
 *
 * Tear-down:
 *  - Channel removed when workspaceId changes (followed by re-subscribe
 *    if the new id is non-null).
 *  - Channel removed on component unmount.
 *
 * RLS still gates which broadcasts each subscriber receives, so a
 * client only sees events for workspaces they have access to.
 */
export function useWorkspaceRealtime(workspaceId: Ref<string | null>) {
  const tasks = useTasksStore()
  const comments = useCommentsStore()
  const pages = usePagesStore()
  const files = useFilesStore()
  const reactions = useReactionsStore()
  const pins = usePinsStore()
  const snapshots = useSnapshotsStore()
  const aiMessages = useAiMessagesStore()

  let channel: RealtimeChannel | null = null

  function teardown() {
    if (channel) {
      supabase.removeChannel(channel)
      channel = null
    }
  }

  function subscribe(id: string) {
    teardown()

    channel = supabase
      .channel(`workspace:${id}`)
      // Comments — filtered to this workspace (denormalized workspace_id).
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'comments',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => comments.applyRealtimeInsert(payload.new as Comment),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'comments',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => comments.applyRealtimeUpdate(payload.new as Comment),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'comments',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<Comment>
          if (old.id) comments.applyRealtimeDelete(old.id)
        },
      )
      // Pages — filtered to this workspace.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'pages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => pages.applyRealtimeInsert(payload.new as Page),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'pages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => pages.applyRealtimeUpdate(payload.new as Page),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'pages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<Page>
          if (old.id) pages.applyRealtimeDelete(old.id)
        },
      )
      // Tasks — filtered to this workspace. The 0010 reshape moved
      // tasks from page-scoped to workspace-scoped, so we can
      // (and should) filter at the channel level. Without this,
      // every authenticated user gets broadcasts for every task
      // in every workspace they have RLS access to and the store
      // throws away most of them — wasted bandwidth + occasional
      // payload-size limits on noisy workspaces.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'tasks',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => tasks.applyRealtimeInsert(payload.new as Task),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'tasks',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => tasks.applyRealtimeUpdate(payload.new as Task),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'tasks',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<Task>
          if (old.id) tasks.applyRealtimeDelete(old.id)
        },
      )
      // Files — filtered to this workspace.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'files',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => files.applyRealtimeInsert(payload.new as FileRecord),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'files',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => files.applyRealtimeUpdate(payload.new as FileRecord),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'files',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<FileRecord>
          if (old.id) files.applyRealtimeDelete(old.id)
        },
      )
      // Reactions — no workspace filter (table doesn't carry workspace_id).
      // RLS gates events to comments the user can see.
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'reactions' },
        (payload) => reactions.applyRealtimeInsert(payload.new as Reaction),
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'reactions' },
        (payload) => reactions.applyRealtimeDelete(payload.old as Partial<Reaction>),
      )
      // Preview pins — filtered to this workspace. Lets owner ↔ client
      // tabs sync pins in <2s while the live preview is open.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'preview_pins',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => pins.applyRealtimeInsert(payload.new as PreviewPin),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'preview_pins',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => pins.applyRealtimeUpdate(payload.new as PreviewPin),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'preview_pins',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<PreviewPin>
          if (old.id) pins.applyRealtimeDelete(old.id)
        },
      )
      // Snapshots — capture status flips from 'pending' to 'ready'/
      // 'failed' as the Edge Function makes progress, plus inserts
      // when a new snapshot is captured and deletes when one is
      // removed. Filtered to this workspace.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'workspace_snapshots',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => snapshots.applyRealtimeInsert(payload.new as Snapshot),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'workspace_snapshots',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => snapshots.applyRealtimeUpdate(payload.new as Snapshot),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'workspace_snapshots',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<Snapshot>
          if (old.id) snapshots.applyRealtimeDelete(old.id)
        },
      )
      // AI messages — INSERT for user/assistant rows; UPDATE for the
      // pending → complete transition once OpenAI responds. RLS
      // gates which messages each subscriber sees: clients receive
      // shared but not private; the owner receives both.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ai_messages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => aiMessages.applyRealtimeInsert(payload.new as AiMessage),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'ai_messages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => aiMessages.applyRealtimeUpdate(payload.new as AiMessage),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'ai_messages',
          filter: `workspace_id=eq.${id}`,
        },
        (payload) => {
          const old = payload.old as Partial<AiMessage>
          if (old.id) aiMessages.applyRealtimeDelete(old.id)
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          console.info(`[realtime] subscribed to workspace:${id}`)
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[realtime] ${status} on workspace:${id}`)
        }
      })
  }

  watch(
    workspaceId,
    (id) => {
      if (id) subscribe(id)
      else teardown()
    },
    { immediate: true },
  )

  onUnmounted(teardown)
}
