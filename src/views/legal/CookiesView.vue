<script setup lang="ts">
/**
 * Cookie Policy — covers what's actually set by the running app:
 *   - Supabase auth (functional, required)
 *   - PostHog (analytics, opt-in)
 *   - Sentry (error tracking, no cookies — uses sessionStorage)
 *   - No third-party advertising / marketing cookies
 *
 * Keep this honest as we add integrations. If we add a chat widget
 * (Crisp / Intercom) or marketing email tracking later, add their
 * cookies here.
 */
import LegalLayout from '@/views/legal/LegalLayout.vue'
</script>

<template>
  <LegalLayout title="Cookie Policy" effective-date="May 4, 2026">
    <p>
      This Cookie Policy explains what cookies and similar technologies we use on AI Scope Builder
      (the "<strong>Service</strong>"), what they do, and how you can control them.
    </p>

    <h2>What is a cookie?</h2>
    <p>
      A cookie is a small text file a website stores on your device. Cookies let us recognize you
      across page loads, keep you signed in, and understand how the Service is used. We also use
      similar technologies like <em>localStorage</em> and <em>sessionStorage</em> — which work
      similarly but are not technically "cookies."
    </p>

    <h2>Cookies we use</h2>
    <h3>Strictly necessary (always on)</h3>
    <p>These keep the Service working. You can't opt out and still use the app.</p>
    <ul>
      <li>
        <strong>Supabase session</strong> — stored in <em>localStorage</em>, this is your sign-in
        token. Without it you'd be logged out every page reload.
      </li>
      <li>
        <strong>CSRF / cookie security tokens</strong> set by Supabase Auth to prevent
        cross-site-request attacks.
      </li>
    </ul>

    <h3>Analytics (opt-out available)</h3>
    <p>These help us understand how the Service is used so we can prioritize improvements.</p>
    <ul>
      <li>
        <strong>PostHog</strong> — <em>ph_*</em> cookies, used to track pageviews, clicks, and
        feature usage. Includes a 1-2% sample of session replays.
      </li>
    </ul>

    <h3>Error tracking (always on)</h3>
    <ul>
      <li>
        <strong>Sentry</strong> — uses <em>sessionStorage</em>, not cookies. Stores a session ID so
        a stack trace can be grouped with the user actions that led up to it. Cleared when you close
        the tab.
      </li>
    </ul>

    <h2>What we don't use</h2>
    <ul>
      <li>No advertising cookies.</li>
      <li>No third-party tracking pixels.</li>
      <li>No social-media share-tracking cookies.</li>
      <li>We don't sell or rent your data to anyone.</li>
    </ul>

    <h2>Managing cookies</h2>
    <p>
      You can disable cookies in your browser settings, but some functionality (sign-in, in
      particular) will break. To opt out of analytics specifically without touching browser
      settings, contact us at
      <a href="mailto:[PRIVACY EMAIL]">[PRIVACY EMAIL]</a> and we'll exclude your account from
      PostHog ingestion.
    </p>

    <h2>Changes</h2>
    <p>
      If we add or remove cookies we'll update this page. The effective date at the top reflects the
      last change.
    </p>

    <h2>Contact</h2>
    <p>Questions: <a href="mailto:[PRIVACY EMAIL]">[PRIVACY EMAIL]</a>.</p>
  </LegalLayout>
</template>
