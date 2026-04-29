import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

// Placeholder routes — replaced by real views in Phase 1 (§3 of CODING_PLAN.md).
const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'home',
    component: () => import('@/views/HomeStub.vue'),
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

export default router
