import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from '@/App.vue'
import router from '@/router'
import { useAuthStore } from '@/stores/auth'
import '@/assets/main.css'

const app = createApp(App)
app.use(createPinia())
app.use(router)

// Read the existing session (if any) before first render so route guards
// don't have to deal with an indeterminate auth state. Mount even if
// auth init fails — the app can show an error UI.
const authStore = useAuthStore()
authStore
  .init()
  .catch((err) => console.error('[main] auth init failed:', err))
  .finally(() => app.mount('#app'))
