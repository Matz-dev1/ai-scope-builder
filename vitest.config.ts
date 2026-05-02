/// <reference types="vitest" />
import { defineConfig, loadEnv } from 'vite'
import path from 'node:path'

/**
 * Vitest config — separate from vite.config.ts because tests need:
 *   - Node environment (not jsdom) so fetch/WebSocket come from
 *     native Node 20+; the RLS suite hits the real Supabase API.
 *   - Env loaded from `.env.test.local` so the SERVICE_ROLE key
 *     never lands in the browser bundle.
 *
 * The Vite plugin pipeline (vue, tailwindcss) is intentionally NOT
 * loaded here — RLS tests are pure TS, no SFCs, no styles.
 */
export default defineConfig(({ mode }) => {
  // Stack: .env.local first, then .env.test.local layers over it.
  // Test runs need both (anon key from .env.local, service-role key
  // from .env.test.local).
  const env = {
    ...loadEnv(mode, process.cwd(), ''),
    ...loadEnv('test', process.cwd(), ''),
  }
  // Vitest reads from process.env, not import.meta.env, so push
  // anything we need into the process for tests/setup.ts to read.
  for (const [k, v] of Object.entries(env)) {
    if (!process.env[k]) process.env[k] = v
  }

  return {
    resolve: {
      alias: { '@': path.resolve(__dirname, './src') },
    },
    test: {
      environment: 'node',
      include: ['tests/**/*.{test,spec}.ts'],
      // Network round-trips to West-EU Supabase — bump generously
      // to absorb the worst-case latency without flake.
      testTimeout: 15_000,
      hookTimeout: 60_000,
      setupFiles: ['./tests/setup.ts'],
      // Run sequentially so the shared fixture in beforeAll isn't
      // raced by parallel workers each trying to provision their
      // own users.
      fileParallelism: false,
    },
  }
})
