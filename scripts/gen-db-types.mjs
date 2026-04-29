// Regenerate src/lib/types.ts from the linked Supabase project.
// Wraps `supabase gen types typescript --linked` and strips a stray
// "Initialising login role..." line that the CLI prints to stdout.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const out = './src/lib/types.ts'

// shell:true is required on Windows so npx is resolved via PATHEXT (npx.cmd).
// Args are static here (not user-supplied), so the Node DeprecationWarning
// about unescaped args is not a security concern in this script.
const r = spawnSync(
  'npx',
  ['supabase', 'gen', 'types', 'typescript', '--linked'],
  { shell: true, encoding: 'utf8' },
)

if (r.status !== 0) {
  process.stderr.write(r.stderr || 'gen-db-types: supabase CLI failed\n')
  process.exit(r.status ?? 1)
}

const cleaned = r.stdout
  .split(/\r?\n/)
  .filter((line) => !line.startsWith('Initialising'))
  .join('\n')

writeFileSync(out, cleaned)
console.log(`Wrote ${out} (${cleaned.length} bytes)`)
