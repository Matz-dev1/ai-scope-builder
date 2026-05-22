import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

// `meta.public = true` ⇒ accessible without auth (login screens, callback).
// Everything else requires auth and redirects to /login when missing.
const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/auth/LoginView.vue'),
    meta: { public: true },
  },
  {
    path: '/auth/callback',
    name: 'auth-callback',
    component: () => import('@/views/auth/AuthCallbackView.vue'),
    meta: { public: true },
  },
  {
    // Client onboarding via invite link. Public route — visitors hit
    // it before authentication. The view itself drives the magic-link
    // flow + token redemption + redirect into /w/:workspace_id.
    path: '/c/:token',
    name: 'client-landing',
    component: () => import('@/views/client/ClientLandingView.vue'),
    meta: { public: true },
  },
  {
    // Auth landing after sign-in. Picks the user's first workspace, or
    // shows an empty state if they have none. The legacy dashboard
    // (card grid) is gone — workspace switching now lives on the rail
    // inside the shell.
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeView.vue'),
  },
  {
    // Shorthand — drop straight into Tasks, the most common section.
    path: '/w/:id',
    redirect: (to) => ({
      name: 'workspace-section',
      params: { id: to.params.id, section: 'tasks' },
    }),
  },
  {
    // The actual workspace shell. The :section param drives which view
    // renders inside the main panel (Tasks / Pages / Files / Preview /
    // Settings). Falls back to 'tasks' for unknown values.
    path: '/w/:id/:section',
    name: 'workspace-section',
    component: () => import('@/views/workspace/WorkspaceView.vue'),
  },
  // ---------- Legal pages ----------
  // Public, no auth required. Linked from the LoginView footer and
  // from the sign-up flow. Each lazy-loads its own bundle so an
  // authenticated user never pays the cost of legal-page code.
  {
    path: '/terms',
    name: 'legal-terms',
    component: () => import('@/views/legal/TermsView.vue'),
    meta: { public: true },
  },
  {
    path: '/privacy',
    name: 'legal-privacy',
    component: () => import('@/views/legal/PrivacyView.vue'),
    meta: { public: true },
  },
  {
    path: '/cookies',
    name: 'legal-cookies',
    component: () => import('@/views/legal/CookiesView.vue'),
    meta: { public: true },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()

  // Block the initial navigation until auth has read localStorage.
  // Without this, a hard refresh on a protected URL races with
  // authStore.init() in main.ts and the guard sees user.value = null
  // before getSession() resolves — bouncing the user to /login with a
  // redirect param even though they're signed in. init() is idempotent
  // and deduped, so subsequent calls are a no-op.
  await auth.init()

  // Protected route, no user → bounce to /login (preserve where they were going).
  if (!to.meta.public && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  // Already signed in → don't waste time on the login screen.
  if (to.name === 'login' && auth.isAuthenticated) {
    return { name: 'home' }
  }
})

export default router
