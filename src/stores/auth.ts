import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

/**
 * Single source of truth for the authenticated user.
 *
 * Lifecycle:
 * 1. main.ts calls `init()` once before mounting the app.
 * 2. `init()` reads the existing session (if any) and subscribes to
 *    onAuthStateChange so future SIGNED_IN / SIGNED_OUT / TOKEN_REFRESHED
 *    events keep the store in sync.
 * 3. Components read `user`, `session`, `loading`, `isAuthenticated`
 *    via `useAuth()` (in @/composables/useAuth.ts).
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const session = ref<Session | null>(null)
  const loading = ref(true)
  const initialized = ref(false)
  // In-flight init promise. Multiple callers (main.ts pre-mount and
  // the router guard) hit init() in parallel; without dedupe each
  // would run getSession() and subscribe its own onAuthStateChange.
  let initPromise: Promise<void> | null = null

  const isAuthenticated = computed(() => user.value !== null)

  /** Read existing session and start listening for auth events. Idempotent
   * AND deduped — concurrent callers all await the same in-flight promise. */
  function init(): Promise<void> {
    if (initialized.value) return Promise.resolve()
    if (initPromise) return initPromise
    initPromise = (async () => {
      const { data, error } = await supabase.auth.getSession()
      if (error) {
        console.error('[auth] getSession failed:', error)
      }

      session.value = data.session
      user.value = data.session?.user ?? null
      loading.value = false

      supabase.auth.onAuthStateChange((_event, newSession) => {
        session.value = newSession
        user.value = newSession?.user ?? null
      })

      initialized.value = true
    })()
    return initPromise
  }

  /**
   * Send a magic-link email to the given address. Same flow handles signup
   * and login — Supabase creates an auth.users row on first use, returning
   * users just get a fresh link.
   */
  async function signInWithMagicLink(email: string) {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: {
        // Magic-link click lands here; AuthCallbackView exchanges the
        // ?code= for a session and redirects home.
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    })
    if (error) throw error
  }

  async function signOut() {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
  }

  return {
    user,
    session,
    loading,
    initialized,
    isAuthenticated,
    init,
    signInWithMagicLink,
    signOut,
  }
})
