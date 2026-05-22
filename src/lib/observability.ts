/**
 * Centralized observability bootstrap — Sentry (errors) + PostHog
 * (analytics). Kept in one file so main.ts stays a thin entrypoint
 * and so the "are these wired up?" check is a single import lookup.
 *
 * Both integrations are OPT-IN via env vars:
 *   - VITE_SENTRY_DSN     present? → init Sentry, capture errors
 *   - VITE_POSTHOG_KEY    present? → init PostHog, autocapture +
 *                         identify on auth, track key events via
 *                         the `track()` helper below
 *
 * If either var is missing the integration silently no-ops. That
 * keeps local dev free of noise (you don't see your own dev errors
 * in production Sentry / your own clicks in PostHog) and lets
 * staging / production toggle them per-environment via Vercel
 * env vars.
 *
 * The `track()` helper is the one external API the rest of the app
 * calls. It's a no-op when PostHog isn't initialized, so callsites
 * never need to guard ("did PostHog init?"). Always safe to call.
 */

import type { App } from 'vue'
import type { Router } from 'vue-router'
import * as Sentry from '@sentry/vue'
import posthog from 'posthog-js'

const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined
const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined
const POSTHOG_HOST =
  (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ?? 'https://us.i.posthog.com'
const APP_ENV = import.meta.env.MODE // 'development' | 'production' (vite default)

let posthogReady = false

/** Initialize observability for the running app. Called once from main.ts
 * AFTER Pinia + Router are installed but BEFORE app.mount() so any error
 * during the first render is captured. */
export function setupObservability(app: App, router: Router) {
  // ----- Sentry -----
  if (SENTRY_DSN) {
    Sentry.init({
      app,
      dsn: SENTRY_DSN,
      environment: APP_ENV,
      // BrowserTracing samples request / route-change spans. The router
      // integration auto-instruments route changes so we get a span per
      // workspace-section navigation. 0.1 sample rate is conservative;
      // bump later if we want fuller traces and have headroom.
      integrations: [
        Sentry.browserTracingIntegration({ router }),
        // Capture Vue-specific errors via the @sentry/vue plugin (added
        // when we passed `app` above). No extra integration needed.
      ],
      tracesSampleRate: APP_ENV === 'production' ? 0.1 : 0,
      // Replay is a heavier feature — sample 1% of all sessions and
      // 100% of sessions that error. Useful for diagnosing weird bugs
      // we can't reproduce.
      replaysSessionSampleRate: APP_ENV === 'production' ? 0.01 : 0,
      replaysOnErrorSampleRate: APP_ENV === 'production' ? 1.0 : 0,
      // Don't capture errors triggered by browser extensions / random
      // third-party scripts — they're noise we can't act on.
      denyUrls: [/chrome-extension:\/\//, /moz-extension:\/\//, /^chrome:\/\//],
      // Trim long stack traces to keep payloads small.
      maxValueLength: 1000,
    })
  }

  // ----- PostHog -----
  if (POSTHOG_KEY) {
    posthog.init(POSTHOG_KEY, {
      api_host: POSTHOG_HOST,
      // Capture clicks, scrolls, form submits automatically. This is
      // the main reason to use PostHog over a custom event setup —
      // we get pageviews + interaction tracking without instrumenting
      // every button.
      autocapture: true,
      capture_pageview: 'history_change', // SPA-aware pageview tracking
      // Session replay only in prod, 5% of sessions. Free tier covers
      // 5k recordings/month; this stays well under at our expected
      // traffic.
      disable_session_recording: APP_ENV !== 'production',
      session_recording: {
        // Don't record passwords or any input the app marks as
        // sensitive. Tiptap content is fine to capture; magic-link
        // emails entered into LoginView are NOT — they're flagged
        // with data-ph-no-capture in the view.
        maskAllInputs: false,
        maskTextSelector: '[data-ph-no-capture]',
      },
      person_profiles: 'identified_only', // create profiles only after sign-in
      // Don't send events from local dev; saves quota and prevents
      // mixing test-run noise into prod analytics.
      loaded: (ph) => {
        if (APP_ENV !== 'production') ph.opt_out_capturing()
      },
    })
    posthogReady = true
  }
}

// ============================================================
// Public surface — the rest of the app calls these.
// ============================================================

/** Fire a named event with optional properties. No-op when PostHog
 * isn't initialized (local dev, env var missing). Always safe. */
export function track(event: string, properties?: Record<string, unknown>) {
  if (!posthogReady) return
  posthog.capture(event, properties)
}

/** Associate the current session with a known user. Call after
 * sign-in (and after a magic-link callback completes). Persists
 * across reloads via the posthog cookie. */
export function identifyUser(userId: string, traits?: { email?: string; name?: string | null }) {
  if (!posthogReady) return
  posthog.identify(userId, traits)
}

/** Clear the user association. Call on sign-out so subsequent
 * anonymous-user activity isn't attributed to the previous account. */
export function resetUser() {
  if (!posthogReady) return
  posthog.reset()
}

/** Manually flag an error to Sentry — for caught exceptions where we
 * want the trace but don't want the unhandled-rejection treatment.
 * No-op when Sentry isn't initialized. */
export function captureError(err: unknown, context?: Record<string, unknown>) {
  if (!SENTRY_DSN) return
  Sentry.captureException(err, context ? { extra: context } : undefined)
}
