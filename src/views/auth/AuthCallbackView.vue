<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { supabase } from '@/lib/supabase'

const router = useRouter()
const errorMsg = ref('')

onMounted(async () => {
  try {
    // Magic-link flow (PKCE): the URL contains ?code=... after the redirect.
    // exchangeCodeForSession swaps it for an access/refresh-token pair and
    // persists the session via the Supabase client's storage adapter.
    const url = new URL(window.location.href)
    const code = url.searchParams.get('code')
    const errorDescription = url.searchParams.get('error_description')

    if (errorDescription) {
      errorMsg.value = errorDescription
      return
    }

    if (!code) {
      // Either an old hash-based link or a stray hit. Send them home.
      await router.replace('/')
      return
    }

    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      errorMsg.value = error.message
      return
    }

    // onAuthStateChange in the auth store will pick up the SIGNED_IN event;
    // we just send the user to the dashboard.
    await router.replace('/')
  } catch (e) {
    console.error('[AuthCallbackView] mount failed', e)
    errorMsg.value = e instanceof Error ? e.message : 'Sign-in failed'
  }
})
</script>

<template>
  <main class="flex min-h-screen items-center justify-center px-6">
    <div class="text-center">
      <template v-if="!errorMsg">
        <p class="text-lg font-medium text-ink">Signing you in…</p>
        <p class="mt-1 text-md text-muted">One moment.</p>
      </template>
      <template v-else>
        <p class="text-lg font-medium text-red-600">Sign-in failed</p>
        <p class="mt-1 max-w-md text-md text-muted">{{ errorMsg }}</p>
        <RouterLink to="/login" class="btn-primary mt-4 inline-block px-4 py-2 text-md">
          Try again
        </RouterLink>
      </template>
    </div>
  </main>
</template>
