import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import '@/assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)

// Kick off auth init eagerly so the in-flight promise is hot by the
// time the router guard awaits it. The guard itself is what gates
// protected routes — see router/index.ts. Errors land in console.
const authStore = useAuthStore()
authStore.init().catch((err) => console.error('[main] auth init failed:', err))

app.mount('#app')
