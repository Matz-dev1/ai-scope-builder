import { createClient } from '@supabase/supabase-js'

// TODO Phase 1: replace `any` with `Database` once src/lib/types.ts is generated
// via `npx supabase gen types typescript --linked > src/lib/types.ts`.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_ANON_KEY,
)
