<script setup lang="ts">
/**
 * Client onboarding for /c/:token.
 *
 * State machine (computed from invitation + auth + URL):
 *   loading       — fetching invitation
 *   invalid       — token unknown OR revoked OR expired
 *   wrong-account — signed in with a different email than the invite
 *   need-magic    — need to send magic link
 *   sent          — magic link sent, waiting for click
 *   exchanging    — magic link returned with ?code=, exchanging
 *   redirecting   — auth ok + email matches → bouncing to /w/:wid
 *   error         — any blocking error
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/composables/useAuth'

const route = useRoute()
const router = useRouter()
const { user, signOut } = useAuth()

interface InvitationLookup {
  workspace_id: string
  workspace_name: string
  email: string
  expires_at: string
  is_active: boolean
}

const invitation = ref<InvitationLookup | null>(null)
const phase = ref<
  'loading' | 'invalid' | 'wrong-account' | 'need-magic' | 'sent' | 'exchanging' | 'error'
>('loading')
const errorMsg = ref('')

const token = computed(() => String(route.params.token))

async function lookupInvitation() {
  const { data, error } = await supabase.rpc('invitation_by_token', {
    invite_token: token.value,
  })
  if (error) {
    errorMsg.value = error.message
    phase.value = 'error'
    return
  }
  const row = (data ?? [])[0]
  if (!row) {
    phase.value = 'invalid'
    return
  }
  invitation.value = row as InvitationLookup
  if (!row.is_active) {
    phase.value = 'invalid'
    return
  }
  decideNextPhase()
}

/**
 * Given a fresh-loaded invitation and the current auth state, decide
 * what to render. Called both on mount (post-RPC) and after a code
 * exchange completes.
 */
function decideNextPhase() {
  if (!invitation.value) return
  if (user.value) {
    if (user.value.email?.toLowerCase() === invitation.value.email.toLowerCase()) {
      // Already signed in as the invited account — bounce them straight
      // into the workspace. RLS now sees them as a member.
      router.replace(`/w/${invitation.value.workspace_id}`)
    } else {
      phase.value = 'wrong-account'
    }
  } else {
    phase.value = 'need-magic'
  }
}

onMounted(async () => {
  try {
    // If we landed here from a magic-link click, the URL has ?code=. Run
    // the exchange first so user.value is populated for decideNextPhase.
    const code = new URL(window.location.href).searchParams.get('code')
    if (code) {
      phase.value = 'exchanging'
      const { error } = await supabase.auth.exchangeCodeForSession(code)
      if (error) {
        errorMsg.value = error.message
        phase.value = 'error'
        return
      }
      // Strip the code from the URL so a refresh doesn't re-attempt the
      // (already-consumed) exchange.
      window.history.replaceState({}, '', `/c/${token.value}`)
    }

    await lookupInvitation()
  } catch (e) {
    console.error('[ClientLandingView] mount failed', e)
    errorMsg.value = e instanceof Error ? e.message : 'Failed to load invitation'
    phase.value = 'error'
  }
})

const sending = ref(false)
async function sendMagicLink() {
  if (!invitation.value || sending.value) return
  sending.value = true
  errorMsg.value = ''
  try {
    const { error } = await supabase.auth.signInWithOtp({
      email: invitation.value.email,
      options: {
        emailRedirectTo: `${window.location.origin}/c/${token.value}`,
      },
    })
    if (error) throw error
    phase.value = 'sent'
  } catch (err) {
    errorMsg.value = err instanceof Error ? err.message : 'Failed to send link'
    phase.value = 'error'
  } finally {
    sending.value = false
  }
}

async function onSignOutAndRetry() {
  await signOut()
  // After sign-out the auth store sets user to null; re-run the decision.
  decideNextPhase()
}
</script>

<template>
  <main
    class="flex min-h-screen items-center justify-center bg-[color:var(--color-surface-2)] px-6"
  >
    <div
      class="w-full max-w-md rounded-xl bg-[color:var(--color-surface)] p-8 shadow-sm ring-1 ring-[color:var(--color-rule)]"
    >
      <!-- Loading -->
      <div v-if="phase === 'loading'" class="text-center text-md text-muted">
        Looking up your invitation…
      </div>

      <!-- Exchanging magic-link code -->
      <div v-else-if="phase === 'exchanging'" class="text-center">
        <p class="font-medium text-ink">Signing you in…</p>
        <p class="mt-1 text-md text-muted">One moment.</p>
      </div>

      <!-- Invalid (unknown / expired / revoked token) -->
      <div v-else-if="phase === 'invalid'" class="text-center">
        <p class="text-lg font-medium text-red-600">Invitation isn't valid</p>
        <p class="mt-2 text-md text-muted">
          This link may have expired, been revoked, or never existed. Ask the freelancer who shared
          it for a fresh one.
        </p>
      </div>

      <!-- Wrong account: signed in as someone else -->
      <div v-else-if="phase === 'wrong-account' && invitation && user" class="space-y-4">
        <div>
          <p class="text-lg font-medium text-amber-700">Signed in as a different user</p>
          <p class="mt-2 text-md text-muted">
            This invitation is for <strong>{{ invitation.email }}</strong
            >, but you're signed in as <strong>{{ user.email }}</strong
            >. Sign out and try again.
          </p>
        </div>
        <button type="button" class="btn-primary w-full px-4 py-2" @click="onSignOutAndRetry">
          Sign out
        </button>
      </div>

      <!-- Need magic link -->
      <div v-else-if="phase === 'need-magic' && invitation" class="space-y-4">
        <div>
          <h1 class="text-xl font-bold text-ink">Join "{{ invitation.workspace_name }}"</h1>
          <p class="mt-1 text-md text-muted">
            You've been invited to collaborate. We'll send a one-time sign-in link to
            <strong>{{ invitation.email }}</strong
            >.
          </p>
        </div>

        <button
          type="button"
          :disabled="sending"
          class="btn-primary w-full px-4 py-2"
          @click="sendMagicLink"
        >
          {{ sending ? 'Sending…' : 'Send my sign-in link' }}
        </button>

        <p class="text-sm text-muted">
          By accepting, you'll have read + comment access to this workspace until the freelancer
          revokes it. No password, no full account creation.
        </p>
      </div>

      <!-- Magic link sent -->
      <div v-else-if="phase === 'sent' && invitation" class="space-y-4">
        <div class="rounded-lg bg-emerald-50 p-4 text-emerald-900 ring-1 ring-emerald-200">
          <p class="font-medium">Check your inbox</p>
          <p class="mt-1 text-md">
            We sent a sign-in link to <strong>{{ invitation.email }}</strong
            >. Click it to enter the workspace.
          </p>
        </div>
        <p class="text-sm text-muted">
          Email not arriving? Check your spam folder. The link is single-use and expires in an hour.
        </p>
      </div>

      <!-- Error -->
      <div v-else-if="phase === 'error'" class="space-y-3 text-center">
        <p class="text-lg font-medium text-red-600">Something went wrong</p>
        <p class="text-md text-muted">{{ errorMsg }}</p>
        <button
          type="button"
          class="rounded-lg border border-[color:var(--color-rule)] px-4 py-2 text-md text-muted transition hover:bg-[color:var(--color-surface-2)]"
          @click="lookupInvitation"
        >
          Try again
        </button>
      </div>
    </div>
  </main>
</template>
