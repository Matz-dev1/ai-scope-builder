import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { autoAnimatePlugin } from '@formkit/auto-animate/vue'
import App from '@/App.vue'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import '@/assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)
// Register `v-auto-animate` globally so any component can opt into
// animated list reorder/insert/delete by dropping the directive on
// the parent element (e.g. <ul v-auto-animate>). ~3 KB gzipped, no
// runtime cost on parents that don't use it.
app.use(autoAnimatePlugin)

// Kick off auth init eagerly so the in-flight promise is hot by the
// time the router guard awaits it. The guard itself is what gates
// protected routes — see router/index.ts. Errors land in console.
const authStore = useAuthStore()
authStore.init().catch((err) => console.error('[main] auth init failed:', err))

app.mount('#app')
