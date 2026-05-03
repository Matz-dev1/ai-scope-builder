/**
 * ai — Edge Function that powers the workspace AI co-pilot.
 *
 * Invocation: supabase.functions.invoke('ai', {
 *   body: { workspaceId, scope: 'shared' | 'private', content }
 * })
 *
 * Flow (synchronous, non-streaming for v1):
 *   1. Verify the user's JWT.
 *   2. Authz by scope:
 *        shared  — caller must have workspace access (owner or
 *                  active client invitation).
 *        private — caller must be the owner.
 *   3. Insert the user message (status='complete') and a
 *      pending assistant placeholder (status='pending'). The
 *      frontend sees both via realtime; the placeholder shows
 *      the typing indicator.
 *   4. Build a rich workspace context: name + tasks (top-20 most-
 *      recent) + page titles + page bodies (compact text) +
 *      recent comments (last 50). This is what makes the AI
 *      actually useful — it can answer "what did the client
 *      flag last?" or "summarize the homepage scope".
 *   5. Call Google Gemini (gemini-2.5-flash). Insert/update the
 *      assistant row with the response, status='complete'. On
 *      failure, flip status='failed' with the error.
 *   6. Return the assistant row to the caller (the realtime
 *      UPDATE will arrive in parallel; the response is for
 *      callers that want a synchronous result).
 *
 * Why Gemini over OpenAI: Google's free tier on the current
 * gemini-2.5-flash doesn't require billing setup. Quality is on
 * par with gpt-4o-mini for chat / summarization. Swapping back
 * to OpenAI is mostly replacing callGemini with the previous
 * callOpenAi shape.
 *
 * Env vars (Edge Function secrets):
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY —
 *     auto-populated.
 *   GOOGLE_API_KEY — required. Get one (no billing) at
 *     https://aistudio.google.com/apikey, then set in the
 *     Supabase dashboard (Edge Functions → Secrets).
 *   GOOGLE_MODEL — optional override; defaults to gemini-2.5-flash.
 */

// deno-lint-ignore-file no-explicit-any

import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const GOOGLE_API_KEY = Deno.env.get('GOOGLE_API_KEY') ?? ''
// gemini-1.5-flash was removed from the v1beta endpoint; the
// current free-tier flash is gemini-2.5-flash. The
// gemini-flash-latest alias also works and auto-tracks new
// stable releases. Override via env if needed.
const GOOGLE_MODEL = Deno.env.get('GOOGLE_MODEL') ?? 'gemini-2.5-flash'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

/** Mode discriminator for the AI function:
 *   - 'chat' (default): user types a message; we insert their turn
 *     and a streaming assistant reply.
 *   - 'summarize': no user content; we insert one assistant row that
 *     streams a summary of the existing thread.
 *   - 'create-tasks': no DB writes; we synthesize a task list from a
 *     specific assistant message (sourceMessageId) and return it as
 *     JSON to the caller for review/confirmation.
 */
type AiMode = 'chat' | 'summarize' | 'create-tasks'

interface AiRequest {
  workspaceId: string
  scope: 'shared' | 'private'
  content?: string
  mode?: AiMode
  sourceMessageId?: string
}

/** Conversation turn shape we hand to callGemini. Matches our
 * historical OpenAI-flavored shape; the Gemini call translates
 * the role names ('assistant' → 'model') and wraps `content` in
 * Gemini's {parts: [{text}]} envelope. Keeping our internal
 * shape simple makes it easy to switch providers again later. */
interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS })
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405)
  }

  if (!GOOGLE_API_KEY) {
    return jsonResponse({ error: 'GOOGLE_API_KEY is not configured on the server' }, 500)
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
  let body: AiRequest
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400)
  }
  const { workspaceId, scope } = body
  const mode: AiMode = body.mode ?? 'chat'
  if (!workspaceId || !scope) {
    return jsonResponse({ error: 'Missing workspaceId or scope' }, 400)
  }
  if (scope !== 'shared' && scope !== 'private') {
    return jsonResponse({ error: 'Invalid scope' }, 400)
  }
  if (mode !== 'chat' && mode !== 'summarize' && mode !== 'create-tasks') {
    return jsonResponse({ error: 'Invalid mode' }, 400)
  }

  let trimmed = ''
  if (mode === 'chat') {
    trimmed = String(body.content ?? '').trim()
    if (!trimmed) return jsonResponse({ error: 'Empty content' }, 400)
    if (trimmed.length > 8000) {
      return jsonResponse({ error: 'Message too long (max 8000 chars)' }, 400)
    }
  }
  if (mode === 'create-tasks' && !body.sourceMessageId) {
    return jsonResponse({ error: 'create-tasks requires sourceMessageId' }, 400)
  }

  // ----- 3. Authz by scope -----
  const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)

  const { data: ws, error: wsErr } = await service
    .from('workspaces')
    .select('id, owner_id, name, staging_url')
    .eq('id', workspaceId)
    .single()
  if (wsErr || !ws) return jsonResponse({ error: 'Workspace not found' }, 404)

  const isOwner = ws.owner_id === userId
  if (scope === 'private' && !isOwner) {
    return jsonResponse({ error: 'Private scope is owner-only' }, 403)
  }
  if (!isOwner) {
    // Clients access shared via active invitation. Re-check using
    // has_workspace_access via an RPC against the user's JWT.
    const { data: hasAccess, error: accErr } = await userClient
      .rpc('has_workspace_access', { ws: workspaceId })
      .single<boolean>()
    if (accErr || !hasAccess) {
      return jsonResponse({ error: 'No workspace access' }, 403)
    }
  }

  // ----- 4a. Mode 'create-tasks' — synchronous, no DB writes -----
  // The action button on an assistant message asks the AI to propose
  // tasks based on the discussion that produced it. We build a small
  // history (the source assistant message + a few preceding turns),
  // call Gemini with a JSON-only system prompt, parse the result,
  // and return it. The browser shows a confirmation modal so the
  // user can edit / uncheck before any tasks are persisted.
  if (mode === 'create-tasks') {
    const { data: turns, error: turnsErr } = await service
      .from('ai_messages')
      .select('role, content, status, created_at, id')
      .eq('workspace_id', workspaceId)
      .eq('scope', scope)
      .order('created_at', { ascending: true })
      .limit(40)
    if (turnsErr) return jsonResponse({ error: turnsErr.message }, 500)
    const all = turns ?? []
    const idx = all.findIndex((t) => t.id === body.sourceMessageId)
    if (idx === -1) {
      return jsonResponse({ error: 'sourceMessageId not found in this thread' }, 404)
    }
    // Take the source message + the 6 turns leading up to it.
    const start = Math.max(0, idx - 6)
    const slice = all
      .slice(start, idx + 1)
      .filter((m) => m.status === 'complete')
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'assistant',
        content: m.content,
      }))

    // Also pull workspace context as a safety net so the model has
    // something to ground tasks in even when the discussion is thin.
    let context = ''
    try {
      context = await buildWorkspaceContext(service, ws, scope)
    } catch {
      // Best-effort — if context build fails, the discussion alone
      // still has to carry the prompt.
    }

    const sysPrompt = [
      `You generate task lists for the workspace "${ws.name}".`,
      'Output rules (strict):',
      '  - Reply with ONLY a JSON object, no prose before or after, no code fences, no comments.',
      '  - Always reply, even if the discussion is thin — extrapolate or use the workspace context.',
      '  - Never refuse. If you have nothing specific, output a single placeholder task with title "Add more detail to the discussion" and a description explaining what context would help.',
      '',
      'JSON shape:',
      '{ "tasks": [{ "title": "Imperative short title", "description": "1-2 sentence detail" }] }',
      '',
      'Aim for 3–7 well-scoped, actionable tasks based on the conversation below.',
      '',
      '--- WORKSPACE CONTEXT ---',
      context || '(no workspace context available)',
      '--- END WORKSPACE CONTEXT ---',
    ].join('\n')

    // Append a final user turn so the model sees a clear directive
    // at the most recent position. Without this, Gemini often
    // continues the conversation as if it were the assistant's
    // turn — refusing or rambling instead of generating JSON.
    const turnsForGemini: ChatTurn[] = [
      ...(slice as ChatTurn[]),
      {
        role: 'user',
        content:
          'Based on the discussion above, output the task list as JSON now. Reply with the JSON object only.',
      },
    ]

    let raw: string
    try {
      raw = await callGemini(sysPrompt, turnsForGemini)
    } catch (err: any) {
      return jsonResponse({ error: `Gemini call failed: ${err?.message ?? 'unknown'}` }, 500)
    }
    const parsed = parseTasksJson(raw)
    if (!parsed) {
      return jsonResponse({ error: 'Could not parse tasks from AI response', raw }, 500)
    }
    return jsonResponse(parsed, 200)
  }

  // ----- 4b. Insert assistant placeholder (chat: also user msg via RPC) -----
  let assistantMsgId: string
  if (mode === 'chat') {
    // Atomic via the start_ai_turn RPC: both user + pending assistant
    // rows land in a single transaction so a transient failure can't
    // leave an orphaned user message with no answer to follow.
    const { data: turn, error: turnErr } = await service
      .rpc('start_ai_turn', {
        p_workspace_id: workspaceId,
        p_scope: scope,
        p_user_content: trimmed,
        p_author_id: userId,
      })
      .single<{ user_message_id: string; assistant_message_id: string }>()
    if (turnErr || !turn) {
      return jsonResponse({ error: turnErr?.message ?? 'Failed to start AI turn' }, 500)
    }
    assistantMsgId = turn.assistant_message_id
  } else {
    // mode === 'summarize' — single pending assistant row.
    assistantMsgId = crypto.randomUUID()
    const { error: insErr } = await service.from('ai_messages').insert({
      id: assistantMsgId,
      workspace_id: workspaceId,
      scope,
      role: 'assistant',
      author_id: null,
      content: '',
      status: 'pending',
    })
    if (insErr) return jsonResponse({ error: insErr.message }, 500)
  }

  async function failAssistant(message: string, status = 500) {
    await service
      .from('ai_messages')
      .update({ status: 'failed', error: message, content: '' })
      .eq('id', assistantMsgId)
    return jsonResponse({ error: message }, status)
  }

  // ----- 5. Build workspace context -----
  // Used by chat directly. Summarize ALSO pulls it now as a safety
  // net — without it, summarizing a thin thread (only one or two
  // messages) often returned no content because Gemini had nothing
  // to anchor to. Worst case the extra context gets ignored.
  let context = ''
  try {
    context = await buildWorkspaceContext(service, ws, scope)
  } catch (err: any) {
    return failAssistant(`Failed to build context: ${err?.message ?? 'unknown'}`)
  }

  // ----- 6. Build conversation history (current scope, oldest first) -----
  const { data: history, error: histErr } = await service
    .from('ai_messages')
    .select('role, content, status')
    .eq('workspace_id', workspaceId)
    .eq('scope', scope)
    .neq('id', assistantMsgId) // exclude the pending placeholder
    .order('created_at', { ascending: true })
    .limit(40)
  if (histErr) return failAssistant(histErr.message)

  const historyTurns: ChatTurn[] = (history ?? [])
    .filter((m) => m.status === 'complete')
    .map((m) => ({
      role: m.role === 'user' ? 'user' : 'assistant',
      content: m.content,
    }))

  // For summarize mode, append a synthetic user turn so Gemini sees
  // a clear directive at the most recent slot. Without it the
  // contents end with an assistant message and the model often
  // treats the next slot as "continue the chat" instead of
  // "produce the summary I was given as a system instruction".
  // Also handle the empty-thread edge case (only the just-inserted
  // pending placeholder exists, so historyTurns is []) by giving
  // the model something to summarize even if it's just "nothing
  // yet" — otherwise the model returns no content at all.
  if (mode === 'summarize') {
    // Single synthetic user turn at the very end, regardless of
    // whether the thread had prior messages. Two consecutive user
    // turns can confuse Gemini into producing no content; collapsing
    // to one + the system prompt's "always summarize" rule keeps
    // the model engaged. Empty-thread case is handled by mentioning
    // the message count inside the directive itself.
    historyTurns.push({
      role: 'user',
      content:
        historyTurns.length === 0
          ? 'The thread has no prior messages yet. Briefly note that, then suggest 2–3 questions the user could open the conversation with based on the workspace context above.'
          : 'Summarize the conversation above now. Reply with the summary directly — no preamble.',
    })
  }

  // ----- 7. Call Gemini (streaming) -----
  // We stream the response and write the growing content back to the
  // assistant row in throttled UPDATEs. Each UPDATE rides realtime to
  // every open tab, so the user sees the answer materialize in
  // chunks rather than waiting for the full reply. The throttle
  // (150 ms or 80 new chars, whichever comes first) caps the DB
  // load at ~5–10 updates per typical answer.
  const systemPrompt =
    mode === 'summarize'
      ? buildSummarizePrompt(scope, ws.name, context)
      : buildSystemPrompt(scope, ws.name, context)

  const FLUSH_INTERVAL_MS = 150
  const FLUSH_CHAR_DELTA = 80
  let accumulated = ''
  let lastFlushedAt = 0
  let lastFlushedLength = 0
  let didFirstFlush = false
  let inflightFlush: Promise<void> | null = null
  // Set true after the stream loop exits. maybeFlush bails when this
  // is set so the final UPDATE doesn't race a late delta-driven
  // flush. In practice the stream loop's onDelta is synchronous, so
  // no callbacks land after the loop exits — but onDelta is called
  // from within `for await (chunk of reader)` and any microtask the
  // runtime queues could fire between "loop done" and "await
  // inflightFlush", so this is defense-in-depth against a Deno
  // scheduler quirk that could otherwise race a stale snapshot
  // through after the final UPDATE.
  let streamDone = false

  async function flushTo(content: string, status: 'streaming' | 'complete') {
    const { error: upErr } = await service
      .from('ai_messages')
      .update({ content, status })
      .eq('id', assistantMsgId)
    if (upErr) throw upErr
  }

  function maybeFlush() {
    const now = Date.now()
    if (streamDone) return // stream already ended; final UPDATE owns the row from here
    const enoughTime = now - lastFlushedAt >= FLUSH_INTERVAL_MS
    const enoughChars = accumulated.length - lastFlushedLength >= FLUSH_CHAR_DELTA
    const firstChunk = !didFirstFlush
    if (!firstChunk && !enoughTime && !enoughChars) return
    if (inflightFlush) return // back off; the current write is still going
    didFirstFlush = true
    lastFlushedAt = now
    lastFlushedLength = accumulated.length
    const snapshot = accumulated
    inflightFlush = flushTo(snapshot, 'streaming')
      .catch((e) => {
        // Don't abort the stream on a single failed UPDATE — the final
        // flush will still set status='complete' with the full content.
        console.error('[ai] streaming UPDATE failed', e)
      })
      .finally(() => {
        inflightFlush = null
      })
  }

  try {
    if (mode === 'summarize') {
      // Summarize bypasses streaming. Two reasons:
      //   1. Some prompt+thread shapes returned an empty SSE stream
      //      from Gemini (no events at all, no finishReason). The
      //      synchronous endpoint doesn't have that failure mode.
      //   2. Summaries are short and one-shot — token-by-token
      //      reveal isn't a meaningful UX win the way it is for
      //      a long chat answer.
      // Status flow is identical to streaming from the UI's pov:
      // pending → (filled in below) → complete via the final UPDATE.
      accumulated = await callGemini(systemPrompt, historyTurns)
    } else {
      // chat mode — try streaming first for the typing-effect UX.
      // Gemini's :streamGenerateContent has a known intermittent
      // failure where SSE returns zero events (no finishReason, no
      // candidates) for prompt+thread shapes that the synchronous
      // endpoint handles fine. We catch that case and retry through
      // the sync endpoint instead of failing the whole turn.
      try {
        await callGeminiStream(systemPrompt, historyTurns, (delta) => {
          accumulated += delta
          maybeFlush()
        })
      } catch (streamErr: any) {
        const msg = streamErr?.message ?? ''
        // Only fall back on the specific "no content" failure modes
        // that synchronous can recover from. Network errors, auth
        // failures, etc. should still bubble up so we don't mask
        // real problems.
        if (msg.includes('no content') || msg.includes('no events received')) {
          console.warn('[ai] stream returned no content; retrying via generateContent')
          accumulated = await callGemini(systemPrompt, historyTurns)
        } else {
          throw streamErr
        }
      }
      // Stream call returned 200 but produced no tokens — also a
      // known empty-SSE case. Fall back to sync.
      if (!accumulated) {
        console.warn('[ai] stream completed empty; retrying via generateContent')
        accumulated = await callGemini(systemPrompt, historyTurns)
      }
    }
  } catch (err: any) {
    streamDone = true
    return failAssistant(`Gemini call failed: ${err?.message ?? 'unknown'}`)
  }
  // Mark the stream finished BEFORE awaiting the in-flight flush so
  // any maybeFlush callback that fires in the gap (microtask race)
  // bails immediately and lets the final UPDATE be the source of
  // truth for the row content.
  streamDone = true

  // Wait for any in-flight streaming UPDATE to finish before the
  // final flush so we don't race past it with stale content.
  if (inflightFlush) {
    try {
      await inflightFlush
    } catch {
      // already logged
    }
  }

  if (!accumulated) {
    return failAssistant('Gemini returned no content')
  }

  // ----- 8. Final UPDATE — flip to complete with the full text -----
  const { data: ready, error: updateErr } = await service
    .from('ai_messages')
    .update({
      content: accumulated,
      status: 'complete',
    })
    .eq('id', assistantMsgId)
    .select()
    .single()
  if (updateErr) return failAssistant(updateErr.message)

  return jsonResponse(ready, 200)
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
 * Build the system prompt. Encodes the AI's role (per scope) and
 * embeds the workspace context as a single bracketed section so
 * the model treats it as a knowledge base rather than a directive.
 */
function buildSystemPrompt(
  scope: 'shared' | 'private',
  workspaceName: string,
  context: string,
): string {
  const role =
    scope === 'private'
      ? `You are the freelancer's private AI co-pilot for the workspace "${workspaceName}". The freelancer (workspace owner) is talking to you in confidence — the client cannot see this thread. You can be candid about scope creep, pricing concerns, technical concerns, and similar topics that wouldn't go in a shared thread.`
      : `You are the AI co-pilot for the workspace "${workspaceName}". This is the SHARED thread — both the freelancer (workspace owner) and the client can see it. Keep responses constructive and oriented toward shipping the project.`

  return [
    role,
    '',
    'You have access to a snapshot of the workspace. Use it to answer questions about tasks, pages, comments, and the staging URL. If the workspace context lacks the answer, say so plainly rather than inventing details.',
    '',
    'When summarizing or recommending: be concise, use bullets when listing more than 3 items, and link to specific tasks/pages by their title in single quotes.',
    '',
    '--- WORKSPACE CONTEXT ---',
    context,
    '--- END WORKSPACE CONTEXT ---',
  ].join('\n')
}

/**
 * System prompt for the 'summarize' mode. The thread itself becomes
 * the data — workspace context isn't included, since the user is
 * asking about what was discussed, not what's in the workspace.
 */
function buildSummarizePrompt(
  scope: 'shared' | 'private',
  workspaceName: string,
  context: string,
): string {
  const role =
    scope === 'private'
      ? `You are summarizing the freelancer's private AI thread for the workspace "${workspaceName}".`
      : `You are summarizing the shared AI thread for the workspace "${workspaceName}". Both the freelancer and the client can see this summary.`

  return [
    role,
    '',
    'Always produce a summary, never refuse. If the conversation is short or has nothing concrete to summarize, say "Nothing concrete to summarize yet — the thread has only [N] message(s)" and list whatever points were raised. You can also reference the workspace context below for grounding.',
    '',
    'Output a compact summary of the conversation so far. Cover, in this order:',
    '1. Decisions or conclusions reached (bullet list).',
    '2. Open questions or items still under discussion (bullet list).',
    '3. Concrete next steps (bullet list, imperative voice).',
    '',
    'Keep the summary under 200 words. If a section has no content, omit it. Do not start with prose like "Here is a summary"; jump straight into the bullets.',
    '',
    '--- WORKSPACE CONTEXT (for grounding only) ---',
    context,
    '--- END WORKSPACE CONTEXT ---',
  ].join('\n')
}

/**
 * Parse the JSON output of the 'create-tasks' mode. Handles a few
 * common LLM quirks: surrounding whitespace, leading/trailing prose,
 * markdown code fences. Returns null on unrecoverable parse failure.
 */
function parseTasksJson(raw: string): { tasks: { title: string; description: string }[] } | null {
  let s = raw.trim()
  // Strip code fences if the model wrapped its output in ```json ... ```.
  if (s.startsWith('```')) {
    s = s.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '')
    s = s.trim()
  }
  // Try direct parse first — when the model is well-behaved this
  // is the only path needed and avoids the brace-slice fallback's
  // failure mode (a stray `{...}` inside a code snippet earlier in
  // the response would otherwise become the parser input ahead of
  // the real task array, returning wrong tasks or none).
  const direct = tryParseTaskEnvelope(s)
  if (direct) return direct

  // Fallback: scan for {"tasks": ...} explicitly rather than the
  // first-{-to-last-} slice. Looking for the keyword anchors the
  // brace match to OUR envelope, not arbitrary content the model
  // hallucinated alongside it.
  const tasksKeyIdx = s.search(/\{[\s\n]*"tasks"\s*:/)
  if (tasksKeyIdx === -1) return null
  // From the matched `{`, find its matching `}` by tracking depth
  // through the rest of the string. Honors string-literal escaping
  // so a `"}"` inside a description doesn't close the envelope.
  const matched = sliceMatchingObject(s, tasksKeyIdx)
  if (!matched) return null
  return tryParseTaskEnvelope(matched)
}

/** Try to JSON.parse + validate the {tasks: [...]} envelope shape. */
function tryParseTaskEnvelope(
  s: string,
): { tasks: { title: string; description: string }[] } | null {
  try {
    const parsed = JSON.parse(s)
    if (!parsed || !Array.isArray(parsed.tasks)) return null
    const tasks = parsed.tasks
      .filter((t: any) => t && typeof t.title === 'string' && t.title.trim())
      .map((t: any) => ({
        title: String(t.title).trim(),
        description: typeof t.description === 'string' ? t.description.trim() : '',
      }))
    if (tasks.length === 0) return null
    return { tasks }
  } catch {
    return null
  }
}

/**
 * Starting at index `start` (which must point at a `{`), return the
 * substring from `{` through its matching `}`. Tracks brace depth
 * while skipping characters inside string literals (with backslash
 * escape handling) so embedded `}` characters don't close the
 * envelope prematurely. Returns null if no matching close found.
 */
function sliceMatchingObject(s: string, start: number): string | null {
  if (s[start] !== '{') return null
  let depth = 0
  let inString = false
  let escape = false
  for (let i = start; i < s.length; i++) {
    const ch = s[i]
    if (escape) {
      escape = false
      continue
    }
    if (inString) {
      if (ch === '\\') escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return s.slice(start, i + 1)
    }
  }
  return null
}

interface WorkspaceRow {
  id: string
  owner_id: string
  name: string
  staging_url: string | null
}

/**
 * Pull a compact view of the workspace into a single string. Order
 * of sections matches what's most likely to be referenced: tasks
 * → pages (with bodies) → comments (recent).
 *
 * Scope-awareness:
 * - 'shared' threads can be read by EVERY member (owner, editor,
 *   commenter, viewer) — including external clients invited by
 *   token. Context is limited to content already visible to those
 *   roles via the UI: tasks, pages, comments. We deliberately
 *   exclude any owner-only signal (member roster, pending
 *   invitations, private AI history) so a client can't introspect
 *   workspace administration via the shared AI.
 * - 'private' threads are owner-only by RLS. The owner already sees
 *   everything, so we can additionally include owner-administrative
 *   context (member roster + active invitations) to make strategy
 *   questions like "who's still missing the kickoff doc?" answerable.
 *
 * Token budget is bounded: max 20 tasks + 15 pages + 50 comments
 * per workspace, each truncated. Plus, in private mode, member
 * roster and active invitations (small, bounded sets). After all
 * sections are built the joined output is hard-capped at
 * MAX_CONTEXT_BYTES to defend against pathological cases — a
 * workspace with 50 huge comments could otherwise push the total
 * over Gemini's free-tier per-request token limit and burn the
 * entire monthly quota on a few requests.
 */
const MAX_CONTEXT_BYTES = 32_000

async function buildWorkspaceContext(
  service: any,
  ws: WorkspaceRow,
  scope: 'shared' | 'private',
): Promise<string> {
  const sections: string[] = []

  // Workspace meta
  sections.push(`Workspace name: ${ws.name}`)
  if (ws.staging_url) sections.push(`Staging URL: ${ws.staging_url}`)

  // Tasks (top-20 by updated_at)
  const { data: tasks } = await service
    .from('tasks')
    .select('id, title, status, priority, description, updated_at')
    .eq('workspace_id', ws.id)
    .order('updated_at', { ascending: false })
    .limit(20)

  if (tasks && tasks.length > 0) {
    sections.push('')
    sections.push(`Tasks (${tasks.length} most recent):`)
    for (const t of tasks) {
      const desc = tiptapToText(t.description)
      const truncDesc = desc.length > 200 ? desc.slice(0, 200) + '…' : desc
      sections.push(
        `- "${t.title}" [${t.status}, priority=${t.priority}]${truncDesc ? `: ${truncDesc}` : ''}`,
      )
    }
  }

  // Pages with bodies
  const { data: pages } = await service
    .from('pages')
    .select('id, title, body, parent_page_id')
    .eq('workspace_id', ws.id)
    .order('position', { ascending: true })
    .limit(15)

  if (pages && pages.length > 0) {
    sections.push('')
    sections.push(`Pages (${pages.length}):`)
    for (const p of pages) {
      const body = tiptapToText(p.body)
      const truncBody = body.length > 400 ? body.slice(0, 400) + '…' : body
      sections.push(
        `- "${p.title}"${p.parent_page_id ? ' (subpage)' : ''}${truncBody ? `: ${truncBody}` : ''}`,
      )
    }
  }

  // Recent comments (last 50, newest first; we'll reverse so the
  // model reads them oldest-first).
  const { data: comments } = await service
    .from('comments')
    .select('parent_type, body, created_at')
    .eq('workspace_id', ws.id)
    .order('created_at', { ascending: false })
    .limit(50)

  if (comments && comments.length > 0) {
    sections.push('')
    sections.push(`Recent comments (${comments.length}):`)
    for (const c of [...comments].reverse()) {
      const body = tiptapToText(c.body)
      const trunc = body.length > 200 ? body.slice(0, 200) + '…' : body
      sections.push(`- [on ${c.parent_type}] ${trunc}`)
    }
  }

  // Owner-only sections — included only for private threads.
  // RLS already enforces that 'private' threads are owner-only, so
  // surfacing this material to the model is safe; surfacing it in
  // 'shared' would leak admin info to clients/viewers.
  if (scope === 'private') {
    // Member roster (display name + role). Bounded by workspace size.
    const { data: members } = await service
      .from('workspace_members')
      .select('role, profiles(email, display_name)')
      .eq('workspace_id', ws.id)
      .limit(50)

    if (members && members.length > 0) {
      sections.push('')
      sections.push(`Members (${members.length}):`)
      for (const m of members) {
        const p = (m.profiles ?? {}) as { email?: string; display_name?: string | null }
        const name = (p.display_name?.trim() || p.email) ?? 'unknown'
        sections.push(`- ${name} [${m.role}]`)
      }
    }

    // Active invitations (not revoked, not expired).
    const { data: invites } = await service
      .from('invitations')
      .select('email, role, expires_at, created_at')
      .eq('workspace_id', ws.id)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(20)

    if (invites && invites.length > 0) {
      sections.push('')
      sections.push(`Active invitations (${invites.length}):`)
      for (const i of invites) {
        sections.push(`- ${i.email ?? '(open link)'} [${i.role}]`)
      }
    }
  }

  const joined = sections.join('\n')
  // Enforce the cap on UTF-8 BYTE length, not JS string length.
  // String.slice operates on UTF-16 code units; for non-ASCII
  // content (CJK, emoji, accented characters) one character can be
  // 2-4 bytes, so a 32k char cap on a Chinese workspace is actually
  // ~96 KB and burns 3x the token budget. TextEncoder gives us the
  // real byte count, and TextDecoder with `fatal: false` cleanly
  // handles a slice landing mid-codepoint.
  const enc = new TextEncoder()
  const bytes = enc.encode(joined)
  if (bytes.length <= MAX_CONTEXT_BYTES) return joined
  const dec = new TextDecoder('utf-8', { fatal: false })
  const truncated = dec.decode(bytes.slice(0, MAX_CONTEXT_BYTES))
  return truncated + '\n\n[Workspace context truncated to fit token budget.]'
}

/**
 * Convert a Tiptap JSONContent doc to a plain text string. Walks
 * the tree picking up text nodes; mention chips become @label,
 * pageLink chips become 'pageLink', taskEmbed becomes 'TaskEmbed'.
 * Not perfect, but good enough for the AI to understand structure.
 */
function tiptapToText(node: any): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(tiptapToText).join('')

  if (node.type === 'text') return String(node.text ?? '')
  if (node.type === 'mention') {
    const label = node.attrs?.label ?? node.attrs?.id ?? ''
    return `@${label}`
  }
  if (node.type === 'pageLink') return '[page link]'
  if (node.type === 'taskEmbed') return '[task board]'
  if (node.type === 'image') return '[image]'

  const inner = Array.isArray(node.content) ? node.content.map(tiptapToText).join('') : ''
  // Block-level nodes get a trailing newline so we can tell paragraphs apart.
  if (
    node.type === 'paragraph' ||
    node.type === 'heading' ||
    node.type === 'blockquote' ||
    node.type === 'codeBlock' ||
    node.type === 'listItem'
  ) {
    return inner + '\n'
  }
  return inner
}

/**
 * Call Google Gemini's generateContent endpoint. Differences from
 * OpenAI's API:
 *  - System prompt goes in `systemInstruction` (its own field)
 *    rather than as the first message.
 *  - Assistant role is named "model" not "assistant".
 *  - Each turn's content goes in {parts: [{text}]} rather than a
 *    plain `content` string.
 *  - Temperature etc. live under `generationConfig`.
 *
 * The translation happens here so the rest of the function keeps
 * dealing with our internal ChatTurn shape.
 *
 * Non-streaming for v1.
 */
async function callGemini(systemPrompt: string, turns: ChatTurn[]): Promise<string> {
  // Gemini disallows an assistant ("model") turn at the very start
  // of the contents array. Drop any leading model turns to be
  // safe (shouldn't happen given how we build history, but cheap
  // to guard against).
  let i = 0
  while (i < turns.length && turns[i].role !== 'user') i++
  const contents = turns.slice(i).map((t) => ({
    role: t.role === 'user' ? 'user' : 'model',
    parts: [{ text: t.content }],
  }))

  // API key in the x-goog-api-key header rather than ?key= URL param.
  // Query strings end up in HTTP middlebox / proxy / CDN access logs
  // (anyone who records request URLs gets the key); headers don't.
  // Functionally identical for Google's endpoint.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GOOGLE_MODEL}:generateContent`

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GOOGLE_API_KEY,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.7,
      },
    }),
  })

  if (!resp.ok) {
    const text = await resp.text()
    throw new Error(`Gemini ${resp.status}: ${text.slice(0, 400)}`)
  }
  const json: any = await resp.json()
  const content: string | undefined = json?.candidates?.[0]?.content?.parts?.[0]?.text
  if (typeof content !== 'string' || !content) {
    // Gemini returns finishReason='SAFETY' or similar on blocked
    // outputs — surface that as a useful error.
    const reason = json?.candidates?.[0]?.finishReason
    throw new Error(
      reason ? `Gemini returned no content (finishReason=${reason})` : 'Gemini returned no content',
    )
  }
  return content
}

/**
 * Streaming flavor of callGemini. Hits :streamGenerateContent?alt=sse,
 * parses each SSE event as a JSON delta, and invokes onDelta with the
 * new text chunk. Returns the final accumulated string.
 *
 * SSE format from Gemini: each event is `data: { ... }\n\n`. The JSON
 * shape mirrors generateContent — candidates[0].content.parts[0].text
 * — but each event carries only the new tokens, not the full
 * accumulation. We accumulate locally and let the caller decide what
 * to do with the deltas (we use it to throttle DB writes back into
 * ai_messages.content so realtime carries the growing answer).
 */
async function callGeminiStream(
  systemPrompt: string,
  turns: ChatTurn[],
  onDelta: (delta: string) => void,
): Promise<string> {
  let i = 0
  while (i < turns.length && turns[i].role !== 'user') i++
  const contents = turns.slice(i).map((t) => ({
    role: t.role === 'user' ? 'user' : 'model',
    parts: [{ text: t.content }],
  }))

  // API key in the x-goog-api-key header rather than ?key= URL param
  // (see callGemini for rationale). `alt=sse` stays as a URL param —
  // it's a content-type negotiation, not a credential.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GOOGLE_MODEL}:streamGenerateContent?alt=sse`

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': GOOGLE_API_KEY,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.7 },
    }),
  })

  if (!resp.ok || !resp.body) {
    const text = await resp.text().catch(() => '')
    throw new Error(`Gemini ${resp.status}: ${text.slice(0, 400)}`)
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let accumulated = ''
  let lastFinishReason: string | undefined

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      // SSE events are separated by a blank line. Process every
      // complete event we have buffered.
      let sepIdx: number
      while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
        const rawEvent = buffer.slice(0, sepIdx)
        buffer = buffer.slice(sepIdx + 2)

        // An event can have multiple lines; pick out the data: ones.
        const dataLines = rawEvent
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
        if (dataLines.length === 0) continue
        const dataStr = dataLines.join('')
        if (!dataStr || dataStr === '[DONE]') continue

        let json: any
        try {
          json = JSON.parse(dataStr)
        } catch {
          // Malformed event — skip rather than aborting the whole stream.
          continue
        }
        const part: string | undefined = json?.candidates?.[0]?.content?.parts?.[0]?.text
        if (typeof part === 'string' && part.length > 0) {
          accumulated += part
          onDelta(part)
        }
        const reason: string | undefined = json?.candidates?.[0]?.finishReason
        if (reason) lastFinishReason = reason
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }

  if (!accumulated) {
    // Surface as much detail as we can — the empty-content case is
    // the worst to debug otherwise. Includes the last few raw SSE
    // events from the buffer so safety blocks / promptFeedback
    // entries are visible in function logs.
    console.error('[ai] empty stream', {
      lastFinishReason,
      bufferTail: buffer.slice(-500),
    })
    throw new Error(
      lastFinishReason
        ? `Gemini returned no content (finishReason=${lastFinishReason})`
        : 'Gemini returned no content (no events received)',
    )
  }
  return accumulated
}
