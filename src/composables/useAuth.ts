import { storeToRefs } from 'pinia'
import { useAuthStore } from '@/stores/auth'

/**
 * Component-friendly wrapper around the auth store.
 *
 * Returns reactive refs (user, session, loading, isAuthenticated) plus the
 * action functions. Equivalent to Nuxt's useSupabaseUser/useSupabaseClient
 * pair, but explicit and Pinia-backed.
 *
 * @example
 * ```vue
 * <script setup lang="ts">
 * const { user, signOut } = useAuth()
 * </script>
 * <template>
 *   <p v-if="user">Hi {{ user.email }}</p>
 *   <button @click="signOut">Sign out</button>
 * </template>
 * ```
 */
export function useAuth() {
  const store = useAuthStore()
  const { user, session, loading, isAuthenticated } = storeToRefs(store)

  return {
    user,
    session,
    loading,
    isAuthenticated,
    signInWithMagicLink: store.signInWithMagicLink,
    signOut: store.signOut,
  }
}
