<script setup lang="ts">
import { ref } from 'vue'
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
    <div
      class="w-full max-w-md rounded-xl bg-[color:var(--color-surface)]/80 p-8 shadow-2xl ring-1 ring-[color:var(--color-rule)] backdrop-blur-xl"
    >
      <h1 class="text-2xl font-bold text-ink">Sign in to AI Scope Builder</h1>
      <p class="mt-1 text-sm text-muted">
        Enter your email — we'll send you a magic link. No password needed.
      </p>

      <!-- Email form -->
      <form v-if="!sent" class="mt-6 space-y-4" @submit.prevent="onSubmit">
        <label class="block">
          <span class="text-sm font-medium text-ink">Email</span>
          <input
            v-model="email"
            type="email"
            required
            autocomplete="email"
            placeholder="you@example.com"
            class="mt-1 w-full rounded-lg border border-[color:var(--color-rule)] px-3 py-2 text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
          />
        </label>

        <button type="submit" :disabled="submitting" class="btn-primary w-full px-4 py-2">
          {{ submitting ? 'Sending…' : 'Send magic link' }}
        </button>

        <p v-if="errorMsg" class="text-sm text-red-600" role="alert">
          {{ errorMsg }}
        </p>
      </form>

      <!-- Success state -->
      <div v-else class="mt-6 space-y-4">
        <div class="rounded-lg bg-emerald-50 p-4 text-emerald-900 ring-1 ring-emerald-200">
          <p class="font-medium">Check your inbox</p>
          <p class="mt-1 text-sm">
            We sent a sign-in link to <strong>{{ email }}</strong
            >. Click it to continue.
          </p>
        </div>
        <button
          type="button"
          class="w-full rounded-lg border border-[color:var(--color-rule)] px-4 py-2 text-sm text-muted transition hover:bg-[color:var(--color-surface-2)]"
          @click="tryAgain"
        >
          Use a different email
        </button>
      </div>
    </div>
  </main>
</template>
