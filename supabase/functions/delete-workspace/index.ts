/**
 * delete-workspace — Edge Function that fully deletes a workspace
 * including its storage objects.
 *
 * Invocation: supabase.functions.invoke('delete-workspace', {
 *   body: { workspace_id }
 * })
 *
 * Why an Edge Function instead of a client-side cascade: storage
 * objects under <wsId>/ in the workspace-files bucket are NOT
 * cleaned up by Postgres FK CASCADE — the row vanishes but the
 * bytes stay. Doing the storage cleanup from the browser would
 * require listing objects under the prefix (allowed by RLS for
 * the owner, but slow over many round-trips) and is fragile if
 * the user closes the tab mid-delete. Centralizing it in a
 * service-role function gives a single atomic-feeling path.
 *
 * Flow:
 *   1. Verify the user's JWT.
 *   2. Verify the caller is the owner of the workspace.
 *   3. List + delete every object under <workspace_id>/ in the
 *      workspace-files bucket, in batches.
 *   4. DELETE the workspace row (FK ON DELETE CASCADE handles
 *      tasks, pages, comments, files metadata, snapshots, pins,
 *      invitations, AI messages).
 *   5. Return { deleted_files: N }.
 *
 * Failure modes: if storage cleanup fails partway, we still
 * return the error to the caller. The DB row stays — they can
 * retry. If the row delete fails after storage cleanup, the
 * caller sees the error and the rows are still consistent.
 *
 * Env vars: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 */

// deno-lint-ignore-file no-explicit-any

import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

const BUCKET = 'workspace-files'
const LIST_PAGE_SIZE = 1000
const REMOVE_BATCH_SIZE = 100

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

interface DeleteRequest {
  workspace_id: string
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  // ----- 1. Authn -----
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return jsonResponse({ error: 'Missing Authorization' }, 401)

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: userData, error: userErr } = await userClient.auth.getUser()
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'Invalid token' }, 401)
  }
  const userId = userData.user.id

  // ----- 2. Validate body -----
  let body: DeleteRequest
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400)
  }
  const workspaceId = body?.workspace_id
  if (!workspaceId || typeof workspaceId !== 'string') {
    return jsonResponse({ error: 'Missing workspace_id' }, 400)
  }

  // ----- 3. Authz: owner only -----
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  const { data: ws, error: wsErr } = await service
    .from('workspaces')
    .select('id, owner_id')
    .eq('id', workspaceId)
    .single()
  if (wsErr || !ws) return jsonResponse({ error: 'Workspace not found' }, 404)
  if (ws.owner_id !== userId) {
    return jsonResponse({ error: 'Only the workspace owner can delete it' }, 403)
  }

  // ----- 4. List + remove storage objects under <workspaceId>/ -----
  // Recursively list the prefix and gather every full path. Supabase
  // Storage's list() returns folder placeholders (id=null) plus file
  // entries with metadata for the requested prefix only — no built-in
  // recursive flag — so we walk subdirectories ourselves.
  let totalDeleted = 0
  try {
    const allPaths = await listAllUnderPrefix(service, BUCKET, workspaceId)
    for (let i = 0; i < allPaths.length; i += REMOVE_BATCH_SIZE) {
      const batch = allPaths.slice(i, i + REMOVE_BATCH_SIZE)
      const { error: rmErr } = await service.storage.from(BUCKET).remove(batch)
      if (rmErr) throw rmErr
      totalDeleted += batch.length
    }
  } catch (err: any) {
    return jsonResponse({ error: `Storage cleanup failed: ${err?.message ?? 'unknown'}` }, 500)
  }

  // ----- 5. Delete the workspace row (cascade handles dependent rows) -----
  const { error: delErr } = await service.from('workspaces').delete().eq('id', workspaceId)
  if (delErr) {
    return jsonResponse(
      { error: `Workspace delete failed: ${delErr.message}`, deleted_files: totalDeleted },
      500,
    )
  }

  return jsonResponse({ deleted_files: totalDeleted }, 200)
})

// ----------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

/**
 * Recursively list every object path under `prefix` in `bucket`.
 * Supabase Storage's list() is shallow: it returns the immediate
 * children of the requested folder. Files have an `id`; folders
 * (placeholders) have `id === null`. We descend into folders and
 * paginate via `offset` until each level returns < LIST_PAGE_SIZE
 * rows.
 */
async function listAllUnderPrefix(service: any, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = []
  const queue: string[] = [prefix]

  while (queue.length > 0) {
    const folder = queue.shift()!
    let offset = 0
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const { data, error } = await service.storage.from(bucket).list(folder, {
        limit: LIST_PAGE_SIZE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      })
      if (error) throw error
      const rows: Array<{ name: string; id: string | null }> = data ?? []
      for (const r of rows) {
        const fullPath = `${folder}/${r.name}`
        if (r.id === null) {
          // Folder placeholder — descend into it.
          queue.push(fullPath)
        } else {
          out.push(fullPath)
        }
      }
      if (rows.length < LIST_PAGE_SIZE) break
      offset += LIST_PAGE_SIZE
    }
  }

  return out
}
