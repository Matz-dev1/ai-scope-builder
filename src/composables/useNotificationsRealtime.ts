import { onBeforeUnmount, watch } from 'vue'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { useNotificationsStore, type Notification } from '@/stores/notifications'

/**
 * User-scoped realtime channel for notifications.
 *
 * Notifications cross workspaces, so they don't fit the workspace
 * channel pattern in `useWorkspaceRealtime`. We open one channel
 * keyed off the signed-in user's id; RLS filters the rows so the
 * subscription only receives notifications meant for them.
 *
 * Mounted from a long-lived component that wraps the authed shell
 * (the workspaces rail). Subscribes when the user is known,
 * resubscribes on user change (sign out + sign in to a different
 * account in the same tab), tears down on unmount.
 */
export function useNotificationsRealtime() {
  const auth = useAuthStore()
  const notifications = useNotificationsStore()
  let channel: ReturnType<typeof supabase.channel> | null = null

  function teardown() {
    if (channel) {
      void supabase.removeChannel(channel)
      channel = null
    }
  }

  function setup(userId: string) {
    teardown()
    channel = supabase
      .channel(`notifications:${userId}`)
      .on(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        'postgres_changes' as any,
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload: { new: Notification }) => notifications.applyRealtimeInsert(payload.new),
      )
      .on(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        'postgres_changes' as any,
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload: { new: Notification }) => notifications.applyRealtimeUpdate(payload.new),
      )
      .on(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        'postgres_changes' as any,
        {
          event: 'DELETE',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload: { old: { id?: string } }) => {
          const id = payload.old?.id
          if (id) notifications.applyRealtimeDelete(id)
        },
      )
      .subscribe()
  }

  watch(
    () => auth.user?.id ?? null,
    (next, prev) => {
      if (prev && !next) {
        teardown()
        notifications.reset()
        return
      }
      if (next && next !== prev) {
        // Subscribe BEFORE the initial load so any notification
        // INSERT that lands during the load round-trip is captured.
        // Previous order (load → subscribe) had a race where a
        // notification arriving in that window was neither in the
        // load result (created after the SELECT) nor delivered to
        // the subscriber (subscriber didn't exist yet). Realtime
        // re-deliveries are best-effort, so a missed insert in
        // that window stays missed until a manual reload.
        // applyRealtimeInsert dedupes by id, so the load and
        // subscribe overlapping is safe in the other direction.
        setup(next)
        notifications.load().catch((e) => {
          console.error('[notifications] initial load failed', e)
        })
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(teardown)
}
