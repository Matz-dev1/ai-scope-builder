<script setup lang="ts">
/**
 * Privacy Policy — boilerplate starting point matching the actual
 * data flow of the app (Supabase + Sentry + PostHog + Resend +
 * Gemini + screenshot service). Replace [...] placeholders with
 * your details before launch, and run past a lawyer once you have
 * paying customers or EU traffic.
 *
 * The data we actually process — kept honest below — so this can
 * serve as a basis for GDPR records-of-processing if you ever need
 * them.
 */
import LegalLayout from '@/views/legal/LegalLayout.vue'
</script>

<template>
  <LegalLayout title="Privacy Policy" effective-date="May 4, 2026">
    <p>
      This Privacy Policy explains what personal data we collect when you use AI Scope Builder (the
      "<strong>Service</strong>"), why we collect it, how we use it, and what choices you have.
    </p>

    <h2>1. Controller</h2>
    <p>
      <strong>[YOUR LEGAL ENTITY / FULL NAME]</strong>, reachable at
      <a href="mailto:[PRIVACY EMAIL]">[PRIVACY EMAIL]</a>, is the controller of personal data
      processed in connection with the Service.
    </p>

    <h2>2. What we collect</h2>
    <h3>Account data</h3>
    <ul>
      <li>
        <strong>Email address</strong> — required to create an account and send sign-in links.
      </li>
      <li>
        <strong>Display name</strong> — optional, surfaced to collaborators inside your workspaces.
      </li>
    </ul>

    <h3>Workspace data</h3>
    <ul>
      <li>
        Tasks, pages, comments, files, screenshots, AI conversation history, member roles and
        invitations — everything you create in the Service. Stored encrypted at rest by our
        infrastructure provider.
      </li>
    </ul>

    <h3>Technical data</h3>
    <ul>
      <li>
        <strong
          >IP address, browser type, OS, device type, page URLs, click and scroll events.</strong
        >
        Used for analytics, security, and abuse prevention.
      </li>
      <li>
        <strong>Error reports</strong> — when the app encounters an exception, we capture a stack
        trace and the URL where it happened. We try not to include personal data in error reports
        but stack traces may incidentally contain it.
      </li>
      <li>
        <strong>Session replays</strong> — a small sample of sessions (and all sessions where an
        error occurred) are recorded as DOM-level replays for debugging. Passwords and any input
        explicitly marked as sensitive are masked.
      </li>
    </ul>

    <h2>3. How we use it</h2>
    <ul>
      <li>
        To provide the Service — authenticate you, deliver workspace content, run the AI co-pilot.
      </li>
      <li>
        To send transactional emails — sign-in links, @mention notifications, account updates.
      </li>
      <li>To improve the Service — understand which features are used, fix bugs.</li>
      <li>To prevent abuse — rate-limit, detect suspicious sign-in attempts.</li>
    </ul>
    <p>
      Legal bases under GDPR: <strong>contract</strong> (providing the Service you signed up for),
      <strong>legitimate interest</strong> (security, abuse prevention, product improvement), and
      <strong>consent</strong> (analytics cookies, marketing emails — opt-in only).
    </p>

    <h2>4. Who we share it with</h2>
    <p>We use the following sub-processors:</p>
    <ul>
      <li>
        <strong>Supabase</strong> (database, authentication, file storage) — workspace data, account
        credentials. Region: EU (Ireland).
      </li>
      <li><strong>Vercel</strong> (hosting) — request logs, IP addresses. Region: global edge.</li>
      <li>
        <strong>Google Gemini</strong> (AI co-pilot) — content you submit to AI features, plus
        workspace context the AI needs to respond. Subject to Google's
        <a href="https://ai.google.dev/terms" rel="noopener" target="_blank">terms</a>.
      </li>
      <li>
        <strong>Resend</strong> (transactional email) — recipient email and message contents for
        @mention notifications.
      </li>
      <li>
        <strong>Microlink</strong> or our self-hosted screenshot service — only the URL you ask to
        capture is sent.
      </li>
      <li>
        <strong>Sentry</strong> (error tracking) — error stack traces, request URLs, browser
        details.
      </li>
      <li>
        <strong>PostHog</strong> (product analytics) — events you trigger in-app, IP address,
        pageviews, optional session replays.
      </li>
    </ul>
    <p>
      We do not sell personal data. We share it only with the sub-processors listed above, with
      legal authorities when required by law, or with your explicit consent.
    </p>

    <h2>5. How long we keep it</h2>
    <ul>
      <li>Workspace content — for the life of your account, plus 30 days after deletion.</li>
      <li>Account email and metadata — for the life of your account, plus 30 days.</li>
      <li>Error reports — 90 days.</li>
      <li>Analytics events — 7 years (PostHog's default; can be shortened on request).</li>
      <li>Session replays — 30 days.</li>
    </ul>

    <h2>6. Your rights</h2>
    <p>Depending on your jurisdiction, you have the right to:</p>
    <ul>
      <li>access the personal data we hold about you;</li>
      <li>correct or update it;</li>
      <li>delete your account and associated data;</li>
      <li>export your workspace content in a portable format;</li>
      <li>object to certain processing, including analytics;</li>
      <li>lodge a complaint with your local data protection authority.</li>
    </ul>
    <p>
      To exercise any of these rights, email
      <a href="mailto:[PRIVACY EMAIL]">[PRIVACY EMAIL]</a>. We aim to respond within 30 days.
    </p>

    <h2>7. International transfers</h2>
    <p>
      Some of our sub-processors are based outside your country. Where applicable, we rely on
      Standard Contractual Clauses or equivalent legal mechanisms to ensure your data receives an
      equivalent level of protection.
    </p>

    <h2>8. Security</h2>
    <p>
      We use industry-standard security measures including encrypted connections (HTTPS), encrypted
      database storage, row-level access control, and one-time sign-in links rather than passwords.
      No system is perfectly secure, but we work to reduce risk.
    </p>

    <h2>9. Children</h2>
    <p>
      The Service is not directed at children under 16. We don't knowingly collect their data. If
      you believe we have, email us and we'll delete it.
    </p>

    <h2>10. Changes</h2>
    <p>
      We may update this policy occasionally. The effective date at the top reflects the last
      change. For material updates we'll notify you in-app or by email.
    </p>

    <h2>11. Contact</h2>
    <p>
      Questions about this policy or how we handle your data: email
      <a href="mailto:[PRIVACY EMAIL]">[PRIVACY EMAIL]</a>.
    </p>
  </LegalLayout>
</template>
