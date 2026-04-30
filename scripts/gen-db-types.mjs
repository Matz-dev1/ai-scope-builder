// Regenerate src/lib/types.ts from the linked Supabase project.
// Wraps `supabase gen types typescript --linked` and strips a stray
// "Initialising login role..." line that the CLI prints to stdout.
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const out = './src/lib/types.ts'

// Use the locally-installed supabase binary (devDependency) rather than
// `npx supabase`. npx caches its own copy under %LOCALAPPDATA%\npm-cache,
// which on Windows is prone to file-locking by Defender / antivirus and
// fails with "Odmowa dostępu" / Access denied. The local dep is in our
// own node_modules, owned by the project, and works reliably.
const cli = resolve(
  process.cwd(),
  'node_modules/supabase/bin/supabase' + (process.platform === 'win32' ? '.exe' : ''),
)

const r = spawnSync(cli, ['gen', 'types', 'typescript', '--linked'], {
  encoding: 'utf8',
})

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
