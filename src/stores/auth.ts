import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { Session, Subscription, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { identifyUser, resetUser, track } from '@/lib/observability'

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
    const { data: subData } = supabase.auth.onAuthStateChange((event, newSession) => {
      const previousUserId = user.value?.id ?? null
      session.value = newSession
      user.value = newSession?.user ?? null
      // A successful sign-in / refresh clears any prior init error.
      if (newSession) initError.value = null
      // PostHog identification — call identify on sign-in (so events
      // get a person profile), reset on sign-out (so the next
      // anonymous session doesn't inherit the previous identity).
      // We watch the EVENT type because the same handler fires on
      // SIGNED_IN, TOKEN_REFRESHED, SIGNED_OUT, USER_UPDATED — we
      // only want to identify on the first two and reset on the third.
      if (event === 'SIGNED_IN' && newSession?.user) {
        const u = newSession.user
        identifyUser(u.id, {
          email: u.email,
          name: (u.user_metadata?.display_name as string | undefined) ?? null,
        })
        // First-ever sign-in for a user (we use the auth.users.created_at
        // proxy of "session.user matches but we had no prior id locally")
        // fires a `signed_up` event; subsequent sign-ins fire `signed_in`.
        // PostHog can dedupe via the funnel, but a separate event makes
        // the activation funnel easier to read.
        if (!previousUserId) track('signed_up_or_in', { user_id: u.id })
      } else if (event === 'SIGNED_OUT') {
        resetUser()
      }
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
      // Returning user — session exists from a previous run.
      // onAuthStateChange's SIGNED_IN doesn't fire for an
      // already-restored session (only TOKEN_REFRESHED does), so
      // identify here too. Idempotent if PostHog already has the id.
      if (data.session?.user) {
        const u = data.session.user
        identifyUser(u.id, {
          email: u.email,
          name: (u.user_metadata?.display_name as string | undefined) ?? null,
        })
      }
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
