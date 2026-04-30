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
    path: '/',
    name: 'dashboard',
    component: () => import('@/views/dashboard/DashboardView.vue'),
  },
  {
    path: '/w/:id',
    name: 'workspace',
    component: () => import('@/views/workspace/WorkspaceView.vue'),
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

router.beforeEach((to) => {
  const auth = useAuthStore()

  // Protected route, no user → bounce to /login (preserve where they were going).
  if (!to.meta.public && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  // Already signed in → don't waste time on the login screen.
  if (to.name === 'login' && auth.isAuthenticated) {
    return { name: 'dashboard' }
  }
})

export default router
