/**
 * Vitest global setup. Runs once before any test file.
 *
 * Verifies the env vars the RLS suite needs are present and fails
 * fast if not — the alternative is opaque "fetch failed" errors
 * deep inside fixture setup that take 5 minutes to diagnose.
 */
const REQUIRED = [
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'TEST_USER_PASSWORD',
] as const

for (const key of REQUIRED) {
  if (!process.env[key]) {
    throw new Error(
      `[tests/setup] Missing env var ${key}. ` +
        `Add it to .env.local (anon key + URL) or .env.test.local (service-role key + test password). ` +
        `See .env.example for the full list.`,
    )
  }
}
