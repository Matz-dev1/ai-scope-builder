/**
 * capture — Edge Function that screenshots a URL into a workspace
 * snapshot. Phase 4 / preview-as-snapshot pivot.
 *
 * Invocation: supabase.functions.invoke('capture', {
 *   body: { workspaceId, url, title? }
 * })
 *
 * The user's Supabase JWT must be attached (Authorization: Bearer);
 * the JS client does this automatically when the user is signed
 * in. We verify the JWT, confirm the caller owns the workspace,
 * insert a pending snapshot row, capture the screenshot, upload
 * the PNG to Storage, and flip the row to status='ready'. On
 * failure the row is flipped to status='failed' with an error
 * string so the UI can show what went wrong instead of an
 * indefinite spinner.
 *
 * Capture backend (synchronous, runs inside the function body):
 *   - SELFHOSTED_SCREENSHOT_URL set: POST { url, viewport } to that
 *     endpoint, expect raw PNG bytes back. Plug-in point for the
 *     user's own headless-Chrome service deployed wherever (Fly.io,
 *     Railway, their own Node server, etc.).
 *   - Otherwise: fall back to microlink.io's free no-signup API.
 *     Rate-limited but works out of the box for development.
 *
 * Env vars (Edge Function secrets):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY —
 *     auto-populated by Supabase.
 *   SELFHOSTED_SCREENSHOT_URL — optional. If set, used in place of
 *     the microlink fallback.
 */

// deno-lint-ignore-file no-explicit-any

import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const SELFHOSTED_SCREENSHOT_URL = Deno.env.get('SELFHOSTED_SCREENSHOT_URL') ?? ''

const VIEWPORT_WIDTH = 1280
const VIEWPORT_HEIGHT = 800

/**
 * Hard cap on screenshot byte size. Above this we reject the
 * upload — defends against a misbehaving microlink or self-hosted
 * service returning multi-MB animated GIFs / video / arbitrary
 * binaries that would fill Storage. 10 MB matches the per-file
 * upload cap we use for user attachments and is comfortably above
 * any reasonable PNG screenshot at 1280x800-ish.
 */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024

interface CaptureRequest {
  workspaceId: string
  url: string
  title?: string | null
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

Deno.serve(async (req) => {
  // CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  // ----- 1. Authn: verify the user's JWT -----
  const authHeader = req.headers.get('Authorization')
  if (!authHeader) {
    return jsonResponse({ error: 'Missing Authorization' }, 401)
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  })
  const { data: userData, error: userErr } = await userClient.auth.getUser()
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'Invalid token' }, 401)
  }
  const userId = userData.user.id

  // ----- 2. Validate body -----
  let body: CaptureRequest
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400)
  }
  const { workspaceId, url, title } = body
  if (!workspaceId || !url) {
    return jsonResponse({ error: 'Missing workspaceId or url' }, 400)
  }
  try {
    // Surface a clean 400 instead of a cryptic stack later.
    new URL(url)
  } catch {
    return jsonResponse({ error: 'Invalid URL' }, 400)
  }

  // ----- 3. Authz: only the workspace owner can capture -----
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
  const { data: ws, error: wsErr } = await service
    .from('workspaces')
    .select('id, owner_id')
    .eq('id', workspaceId)
    .single()
  if (wsErr || !ws) {
    return jsonResponse({ error: 'Workspace not found' }, 404)
  }
  if (ws.owner_id !== userId) {
    return jsonResponse({ error: 'Only the workspace owner can capture snapshots' }, 403)
  }

  // ----- 4. Insert pending row (so the UI shows a loading state
  // immediately via realtime) -----
  const snapshotId = crypto.randomUUID()
  const storagePath = `${workspaceId}/snapshots/${snapshotId}.png`

  const { error: insertErr } = await service.from('workspace_snapshots').insert({
    id: snapshotId,
    workspace_id: workspaceId,
    url,
    title: title ?? null,
    storage_path: storagePath,
    viewport_width: VIEWPORT_WIDTH,
    viewport_height: VIEWPORT_HEIGHT,
    status: 'pending',
    created_by: userId,
  })
  if (insertErr) {
    return jsonResponse({ error: insertErr.message }, 500)
  }

  // Track whether the storage object exists so a late failure can
  // best-effort clean it up. Without this, an upload-succeeds-then-
  // status-update-fails sequence leaves a 1-2 MB PNG orphaned in
  // Storage with no DB row pointing at it (the snapshot row's
  // status='failed' but the bytes stay forever).
  let storageObjectUploaded = false

  // Helper to mark the snapshot failed and return a structured error.
  // Best-effort cleans up the storage object if we'd already uploaded
  // it. Cleanup is fire-and-forget — if it fails (network blip,
  // Storage hiccup) we still want to report the original error to
  // the caller, not mask it with the cleanup failure.
  async function fail(message: string, status = 500) {
    await service
      .from('workspace_snapshots')
      .update({ status: 'failed', error: message })
      .eq('id', snapshotId)
    if (storageObjectUploaded) {
      try {
        await service.storage.from('workspace-files').remove([storagePath])
      } catch (err) {
        console.error('[capture] orphan cleanup failed', err)
      }
    }
    return jsonResponse({ error: message }, status)
  }

  // ----- 5. Capture screenshot bytes -----
  let imageBytes: Uint8Array
  let imageWidth = VIEWPORT_WIDTH
  let imageHeight = VIEWPORT_HEIGHT
  try {
    const result = SELFHOSTED_SCREENSHOT_URL
      ? await captureViaSelfhosted(SELFHOSTED_SCREENSHOT_URL, url)
      : await captureViaMicrolink(url)
    imageBytes = result.bytes
    imageWidth = result.width
    imageHeight = result.height
  } catch (err: any) {
    return fail(`Capture failed: ${err?.message ?? 'unknown error'}`)
  }

  // ----- 5b. Validate the captured bytes -----
  // Both backends (microlink, self-hosted) are external services we
  // do not control. Verify the bytes are a real PNG within the size
  // cap before persisting — otherwise we'd be a free CDN for
  // whatever a misbehaving service returned. readPngDimensions
  // returns null on signature mismatch (non-PNG), so we use it as a
  // signature check. We also re-read dims here for the microlink
  // path which previously trusted the JSON envelope's width/height.
  if (imageBytes.length === 0) {
    return fail('Capture returned no bytes')
  }
  if (imageBytes.length > MAX_IMAGE_BYTES) {
    return fail(
      `Capture returned ${(imageBytes.length / 1024 / 1024).toFixed(1)} MB, exceeds ${MAX_IMAGE_BYTES / 1024 / 1024} MB limit`,
      413,
    )
  }
  const sigDims = readPngDimensions(imageBytes)
  if (!sigDims) {
    return fail('Capture returned non-PNG bytes (signature mismatch)')
  }
  // Prefer signature-derived dims over backend-reported dims —
  // microlink occasionally returns viewport dims rather than image
  // dims, which throws off pin coordinate scaling.
  imageWidth = sigDims.width
  imageHeight = sigDims.height

  // ----- 6. Upload PNG to Storage -----
  const { error: uploadErr } = await service.storage
    .from('workspace-files')
    .upload(storagePath, imageBytes, {
      contentType: 'image/png',
      upsert: true,
    })
  if (uploadErr) {
    return fail(`Upload failed: ${uploadErr.message}`)
  }
  // Mark the storage object present BEFORE the status UPDATE so a
  // failure of that UPDATE triggers cleanup via fail() below.
  storageObjectUploaded = true

  // ----- 7. Flip to ready -----
  const { data: ready, error: updateErr } = await service
    .from('workspace_snapshots')
    .update({
      status: 'ready',
      image_width: imageWidth,
      image_height: imageHeight,
    })
    .eq('id', snapshotId)
    .select()
    .single()
  if (updateErr) {
    return fail(`Update failed: ${updateErr.message}`)
  }

  return jsonResponse(ready, 200)
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  })
}

/**
 * microlink.io — free no-signup screenshot API. Rate-limited but
 * works without setup. Returns a JSON envelope pointing at a
 * separately-hosted PNG; we follow the redirect and read bytes.
 */
async function captureViaMicrolink(url: string): Promise<{
  bytes: Uint8Array
  width: number
  height: number
}> {
  const apiUrl = new URL('https://api.microlink.io/')
  apiUrl.searchParams.set('url', url)
  apiUrl.searchParams.set('screenshot', 'true')
  apiUrl.searchParams.set('meta', 'false')
  apiUrl.searchParams.set('viewport.width', String(VIEWPORT_WIDTH))
  apiUrl.searchParams.set('viewport.height', String(VIEWPORT_HEIGHT))

  const resp = await fetch(apiUrl.toString())
  if (!resp.ok) {
    throw new Error(`microlink ${resp.status}`)
  }
  const json: any = await resp.json()
  if (json.status !== 'success' || !json.data?.screenshot?.url) {
    throw new Error('microlink: no screenshot URL in response')
  }
  const imgResp = await fetch(json.data.screenshot.url)
  if (!imgResp.ok) {
    throw new Error(`download ${imgResp.status}`)
  }
  const buffer = await imgResp.arrayBuffer()
  return {
    bytes: new Uint8Array(buffer),
    width: json.data.screenshot.width ?? VIEWPORT_WIDTH,
    height: json.data.screenshot.height ?? VIEWPORT_HEIGHT,
  }
}

/**
 * Plug-in for any user-deployed screenshot service. Contract:
 *   POST { url, viewport: { width, height } } → raw PNG bytes
 *
 * Compatible with a 30-line Express + Playwright service the user
 * can run on Fly.io / Railway / wherever. Keeping the interface
 * dumb means swapping backends is just changing the env var.
 *
 * Image dimensions are read from the PNG header rather than
 * trusted from the requested viewport — full-page captures are
 * usually taller than the viewport, and reporting viewport
 * dimensions when the image is taller misaligns pin %-coordinates
 * vertically.
 */
async function captureViaSelfhosted(
  serviceUrl: string,
  url: string,
): Promise<{
  bytes: Uint8Array
  width: number
  height: number
}> {
  const resp = await fetch(serviceUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url,
      viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
    }),
  })
  if (!resp.ok) {
    throw new Error(`self-hosted ${resp.status}`)
  }
  const buffer = await resp.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const dims = readPngDimensions(bytes)
  return {
    bytes,
    width: dims?.width ?? VIEWPORT_WIDTH,
    height: dims?.height ?? VIEWPORT_HEIGHT,
  }
}

/**
 * PNG sig is 8 bytes; the IHDR chunk follows immediately. Width
 * is bytes 16-19 (big-endian uint32), height is bytes 20-23.
 * Reading these is one DataView read each — no PNG decode needed.
 * Returns null for non-PNG input (signature mismatch).
 */
function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (bytes.length < 24) return null
  if (
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a
  ) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  return { width, height }
}
