<script setup lang="ts">
/**
 * Shared chrome for /terms, /privacy, /cookies. A single column of
 * prose on the dark surface with a "back to app" link in the header.
 * Slot in the policy content from the per-page views.
 *
 * Why a layout component rather than three near-identical view files:
 * the legal text changes occasionally (lawyer review, jurisdiction
 * tweaks, new sub-processors), but the chrome around it is stable.
 * One layout = one place to fix typography, header links, and the
 * "Effective date" pattern.
 */
import { RouterLink } from 'vue-router'

defineProps<{
  title: string
  /** Plain ISO date string — rendered as a human-readable line under
   * the title so visitors know how recent the policy is. */
  effectiveDate: string
}>()
</script>

<template>
  <div class="min-h-screen bg-[color:var(--color-bg)] text-ink">
    <header
      class="sticky top-0 z-10 flex items-center justify-between border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)]/80 px-4 py-3 backdrop-blur"
    >
      <RouterLink
        :to="{ name: 'home' }"
        class="text-md font-semibold text-ink transition hover:text-brand"
      >
        AI Scope Builder
      </RouterLink>
      <RouterLink
        :to="{ name: 'home' }"
        class="text-sm font-medium text-muted transition hover:text-ink"
      >
        Back to app →
      </RouterLink>
    </header>

    <main class="mx-auto max-w-3xl px-6 py-12">
      <h1 class="text-3xl font-bold text-ink">{{ title }}</h1>
      <p class="mt-1 text-sm text-muted">Effective {{ effectiveDate }}</p>

      <!-- Legal-prose typography. Slightly wider line-height + a
           hairline rule between top-level sections so a long policy
           stays readable. -->
      <article class="legal-prose mt-8">
        <slot />
      </article>
    </main>

    <footer
      class="border-t border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-6 py-6 text-center text-sm text-muted"
    >
      <nav class="flex justify-center gap-4">
        <RouterLink :to="{ name: 'legal-terms' }" class="transition hover:text-ink">
          Terms
        </RouterLink>
        <RouterLink :to="{ name: 'legal-privacy' }" class="transition hover:text-ink">
          Privacy
        </RouterLink>
        <RouterLink :to="{ name: 'legal-cookies' }" class="transition hover:text-ink">
          Cookies
        </RouterLink>
      </nav>
    </footer>
  </div>
</template>

<style scoped>
/* Locally-scoped legal-prose styles so the rest of the app isn't
   affected. Inherits the project's Inter + dark palette but with
   wider line-height + section dividers for long-form readability. */
.legal-prose {
  line-height: 1.7;
}
.legal-prose :deep(h2) {
  margin-top: 2.5rem;
  margin-bottom: 0.75rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--color-rule);
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--color-ink);
}
.legal-prose :deep(h2:first-of-type) {
  margin-top: 0;
  padding-top: 0;
  border-top: none;
}
.legal-prose :deep(h3) {
  margin-top: 1.5rem;
  margin-bottom: 0.5rem;
  font-size: 1rem;
  font-weight: 600;
  color: var(--color-ink);
}
.legal-prose :deep(p) {
  margin: 0.75rem 0;
  color: var(--color-ink);
}
.legal-prose :deep(ul) {
  list-style: disc;
  padding-left: 1.5rem;
  margin: 0.75rem 0;
}
.legal-prose :deep(li) {
  margin: 0.25rem 0;
}
.legal-prose :deep(a) {
  color: var(--color-brand);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.legal-prose :deep(strong) {
  color: var(--color-ink);
  font-weight: 600;
}
</style>
