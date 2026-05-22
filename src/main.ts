import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { autoAnimatePlugin } from '@formkit/auto-animate/vue'
import App from '@/App.vue'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import { setupObservability } from '@/lib/observability'
import '@/assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
// Wire Sentry + PostHog after Pinia/Router so the Vue integration
// can hook into the router for route-change tracking, but BEFORE
// mount() so an error in the first render is captured. Both
// integrations are env-var gated — silently no-op when their keys
// aren't set, so local dev stays quiet.
setupObservability(app, router)
// Register `v-auto-animate` globally so any component can opt into
// animated list reorder/insert/delete by dropping the directive on
// the parent element (e.g. <ul v-auto-animate>). ~3 KB gzipped, no
// runtime cost on parents that don't use it.
//
// disrespectUserMotionPreference: by default AutoAnimate no-ops when
// the OS / browser reports prefers-reduced-motion (Windows "Reduce
// motion", macOS "Reduce motion", Firefox/Chrome accessibility
// flag). For our list-mutation animations the motion is mild —
// 400 ms slide+fade — so we override and always animate. Without
// this, users who happen to have the setting on (often defaulted by
// OS power-saver modes) would see snap transitions and assume the
// feature is broken.
app.use(autoAnimatePlugin, { disrespectUserMotionPreference: true })

// Kick off auth init eagerly so the in-flight promise is hot by the
// time the router guard awaits it. The guard itself is what gates
// protected routes — see router/index.ts. Errors land in console.
const authStore = useAuthStore()
authStore.init().catch((err) => console.error('[main] auth init failed:', err))

app.mount('#app')
