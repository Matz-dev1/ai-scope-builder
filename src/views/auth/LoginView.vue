<script setup lang="ts">
import { ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useAuth } from '@/composables/useAuth'

const { signInWithMagicLink } = useAuth()

const email = ref('')
const submitting = ref(false)
const sent = ref(false)
const errorMsg = ref('')

async function onSubmit() {
  if (!email.value.trim() || submitting.value) return
  submitting.value = true
  errorMsg.value = ''
  try {
    await signInWithMagicLink(email.value.trim())
    sent.value = true
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to send link'
  } finally {
    submitting.value = false
  }
}

function tryAgain() {
  sent.value = false
  email.value = ''
  errorMsg.value = ''
}
</script>

<template>
  <main class="mesh-gradient noise-overlay flex min-h-screen items-center justify-center px-6">
    <!-- Decorative orbs -->
    <div
      class="pointer-events-none fixed left-1/4 top-1/3 size-96 -translate-x-1/2 -translate-y-1/2 rounded-full opacity-30 blur-[120px]"
      style="background: radial-gradient(circle, rgba(167, 139, 250, 0.4), transparent 70%)"
      aria-hidden="true"
    />
    <div
      class="pointer-events-none fixed right-1/4 bottom-1/3 size-80 translate-x-1/2 translate-y-1/2 rounded-full opacity-20 blur-[100px]"
      style="background: radial-gradient(circle, rgba(232, 121, 249, 0.4), transparent 70%)"
      aria-hidden="true"
    />

    <div class="glass-card relative z-10 w-full max-w-md rounded-2xl p-8">
      <!-- Brand mark -->
      <div class="mb-6 flex items-center gap-3">
        <span
          class="gradient-brand flex size-9 items-center justify-center rounded-xl shadow-lg shadow-brand/20"
          aria-hidden="true"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="white"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-5"
          >
            <path
              d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"
            />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
            <line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
        </span>
        <div>
          <h1 class="text-xl font-bold tracking-tight text-ink">AI Scope Builder</h1>
          <p class="text-sm text-muted">Sign in to your workspace</p>
        </div>
      </div>

      <!-- Email form -->
      <form v-if="!sent" class="space-y-5" @submit.prevent="onSubmit">
        <label class="block">
          <span class="mb-1.5 block text-sm font-medium text-ink">Email address</span>
          <input
            v-model="email"
            type="email"
            required
            autocomplete="email"
            placeholder="you@example.com"
            class="input-base w-full px-3.5 py-2.5 text-md"
            data-ph-no-capture
          />
        </label>

        <button type="submit" :disabled="submitting" class="btn-primary w-full px-4 py-2.5 text-md">
          {{ submitting ? 'Sending…' : 'Send magic link' }}
        </button>

        <p class="text-center text-sm text-muted">
          No password needed. We'll email you a sign-in link.
        </p>

        <p v-if="errorMsg" class="badge-danger rounded-lg px-3 py-2 text-sm" role="alert">
          {{ errorMsg }}
        </p>
      </form>

      <!-- Success state -->
      <div v-else class="space-y-4">
        <div class="rounded-xl bg-emerald-500/10 p-5 ring-1 ring-emerald-500/20">
          <div class="flex items-start gap-3">
            <span
              class="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15"
              aria-hidden="true"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#6ee7b7"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-4"
              >
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </span>
            <div>
              <p class="font-semibold text-emerald-200">Check your inbox</p>
              <p class="mt-1 text-sm text-emerald-300/80">
                We sent a sign-in link to <strong class="text-emerald-200">{{ email }}</strong
                >. Click it to continue.
              </p>
            </div>
          </div>
        </div>
        <button type="button" class="btn-secondary w-full px-4 py-2.5 text-md" @click="tryAgain">
          Use a different email
        </button>
      </div>

      <!-- Legal footer — reachable without auth so visitors can read
           policies before signing up. Compact text + brand-violet
           hover so it doesn't distract from the magic-link CTA. -->
      <nav
        class="mt-6 flex justify-center gap-4 text-[11px] text-muted"
        aria-label="Legal information"
      >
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
    </div>
  </main>
</template>
