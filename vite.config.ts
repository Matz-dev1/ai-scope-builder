import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import path from 'node:path'

/**
 * Strip Vue scoped-style `:deep(...)` wrappers from third-party CSS
 * we import at the top level. Scoped styles compile `:deep(.x)` into
 * `[data-v-hash] .x` for component-bounded selectors. When the
 * package ships pre-compiled CSS that still contains `:deep(.x)`
 * (e.g. markstream-vue/dist/index.css), and we import it as plain
 * CSS, the `:deep` token is meaningless at runtime AND lightningcss
 * (Vite's CSS minifier) emits a warning per occurrence:
 *   "':deep' is not recognized as a valid pseudo-class".
 *
 * We pre-process those CSS files to drop `:deep(...)` while keeping
 * the inner selector intact — `.foo :deep(svg)` becomes `.foo svg`.
 * The output is what the original author intended.
 *
 * Scoped to a deny-list of node_modules paths so we don't
 * accidentally touch our own components' scoped styles.
 */
function stripScopedDeepFromVendorCss(): Plugin {
  const TARGETS = [/node_modules[\\/]markstream-vue[\\/]/]
  return {
    name: 'asb-strip-vendor-deep',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.css')) return
      if (!TARGETS.some((rx) => rx.test(id))) return
      // Replace `:deep(<selector>)` with the inner <selector>. The
      // capture group is non-greedy and excludes nested parens —
      // markstream-vue doesn't use nested :deep, so this is safe.
      const stripped = code.replace(/\s*:deep\(([^)]+)\)/g, ' $1')
      return { code: stripped, map: null }
    },
  }
}

// https://vite.dev/config/
// @nuxt/ui's vite plugin removed — we no longer use UEditor (the
// experiment didn't pan out, the customization API is too thin for
// our needs). The package stays in node_modules in case we want
// non-editor components like UTooltip later, but nothing currently
// imports it.
export default defineConfig({
  plugins: [stripScopedDeepFromVendorCss(), vue(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  server: { port: 5173, strictPort: true },
})
