import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

// https://vite.dev/config/
// @nuxt/ui's vite plugin removed — we no longer use UEditor (the
// experiment didn't pan out, the customization API is too thin for
// our needs). The package stays in node_modules in case we want
// non-editor components like UTooltip later, but nothing currently
// imports it.
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: { port: 5173, strictPort: true },
})
