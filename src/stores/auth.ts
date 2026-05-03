import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { Session, Subscription, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

/**
 * Single source of truth for the authenticated user.
 *
 * Lifecycle:
 * 1. main.ts calls `init()` once before mounting the app.
 * 2. `init()` subscribes to onAuthStateChange BEFORE reading the
 *    existing session so events arriving during the read aren't lost,
 *    then reads the existing session (if any).
 * 3. Components read `user`, `session`, `loading`, `isAuthenticated`,
 *    and `initError` via `useAuth()` (in @/composables/useAuth.ts).
 *
 * Error model: a getSession() failure (network blip, Supabase outage)
 * doesn't throw — that would 500 the router guard and leave the app
 * stuck. Instead `initError` is populated and `user` stays null, so
 * the guard treats the user as logged-out and bounces them to /login.
 * LoginView can read `initError` to show "couldn't reach the server"
 * and a retry button (calls retryInit()).
 */
export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const session = ref<Session | null>(null)
  const loading = ref(true)
  const initialized = ref(false)
  /** Surfaced to the UI so transient Supabase faults don't masquerade
   * as "you're logged out". null on success, error message on failure. */
  const initError = ref<string | null>(null)
  // In-flight init promise. Multiple callers (main.ts pre-mount and
  // the router guard) hit init() in parallel; without dedupe each
  // would run getSession() and subscribe its own onAuthStateChange.
  let initPromise: Promise<void> | null = null
  // Subscription handle from onAuthStateChange. Captured so we can
  // unsubscribe on retryInit() — otherwise each retry would stack
  // another listener and every auth event would fire N times.
  let authSubscription: Subscription | null = null

  const isAuthenticated = computed(() => user.value !== null)

  /** Read existing session and start listening for auth events. Idempotent
   * AND deduped — concurrent callers all await the same in-flight promise. */
  function init(): Promise<void> {
    if (initialized.value) return Promise.resolve()
    if (initPromise) return initPromise
    initPromise = runInit()
    return initPromise
  }

  async function runInit(): Promise<void> {
    // Subscribe FIRST so an auth event landing during the getSession
    // round-trip (refresh token rotation, sign-in from another tab)
    // is captured rather than dropped. Defensive: tear down any prior
    // listener so retryInit() doesn't double-subscribe.
    if (authSubscription) {
      authSubscription.unsubscribe()
      authSubscription = null
    }
    const { data: subData } = supabase.auth.onAuthStateChange((_event, newSession) => {
      session.value = newSession
      user.value = newSession?.user ?? null
      // A successful sign-in / refresh clears any prior init error.
      if (newSession) initError.value = null
    })
    authSubscription = subData.subscription

    const { data, error } = await supabase.auth.getSession()
    if (error) {
      // Don't throw — keep the guard usable. Surface to UI via initError.
      // session/user stay null (no false-positive "logged in" state).
      console.error('[auth] getSession failed:', error)
      initError.value = error.message
      session.value = null
      user.value = null
    } else {
      initError.value = null
      session.value = data.session
      user.value = data.session?.user ?? null
    }
    loading.value = false
    initialized.value = true
  }

  /** Re-run init after a transient failure. UI calls this from a "Retry"
   * button when initError is set. Tears down the previous auth listener
   * (captured above) before re-subscribing to avoid duplicate handlers.
   *
   * Concurrency-safe: if two callers retry in parallel, both share the
   * same in-flight promise. After the promise resolves we clear
   * initPromise so a SUBSEQUENT retry attempt actually triggers a new
   * runInit — without that clear, retryInit would return the already-
   * resolved promise from the first retry and never actually re-run. */
  async function retryInit(): Promise<void> {
    if (initPromise) return initPromise
    initialized.value = false
    initPromise = runInit().finally(() => {
      initPromise = null
    })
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
    initError,
    isAuthenticated,
    init,
    retryInit,
    signInWithMagicLink,
    signOut,
  }
})
