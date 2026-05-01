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

interface AiRequest {
  workspaceId: string
  scope: 'shared' | 'private'
  content: string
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
  const { workspaceId, scope, content } = body
  if (!workspaceId || !scope || !content) {
    return jsonResponse({ error: 'Missing workspaceId, scope, or content' }, 400)
  }
  if (scope !== 'shared' && scope !== 'private') {
    return jsonResponse({ error: 'Invalid scope' }, 400)
  }
  const trimmed = String(content).trim()
  if (!trimmed) return jsonResponse({ error: 'Empty content' }, 400)
  if (trimmed.length > 8000) {
    return jsonResponse({ error: 'Message too long (max 8000 chars)' }, 400)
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

  // ----- 4. Insert user message + pending assistant placeholder -----
  const userMsgId = crypto.randomUUID()
  const assistantMsgId = crypto.randomUUID()

  const { error: userInsertErr } = await service.from('ai_messages').insert({
    id: userMsgId,
    workspace_id: workspaceId,
    scope,
    role: 'user',
    author_id: userId,
    content: trimmed,
    status: 'complete',
  })
  if (userInsertErr) {
    return jsonResponse({ error: userInsertErr.message }, 500)
  }

  const { error: assistantInsertErr } = await service.from('ai_messages').insert({
    id: assistantMsgId,
    workspace_id: workspaceId,
    scope,
    role: 'assistant',
    author_id: null,
    content: '',
    status: 'pending',
  })
  if (assistantInsertErr) {
    return jsonResponse({ error: assistantInsertErr.message }, 500)
  }

  async function failAssistant(message: string, status = 500) {
    await service
      .from('ai_messages')
      .update({ status: 'failed', error: message, content: '' })
      .eq('id', assistantMsgId)
    return jsonResponse({ error: message }, status)
  }

  // ----- 5. Build workspace context -----
  let context: string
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

  // ----- 7. Call Gemini -----
  const systemPrompt = buildSystemPrompt(scope, ws.name, context)

  let assistantText: string
  try {
    assistantText = await callGemini(systemPrompt, historyTurns)
  } catch (err: any) {
    return failAssistant(`Gemini call failed: ${err?.message ?? 'unknown'}`)
  }

  // ----- 8. Update placeholder with the response -----
  const { data: ready, error: updateErr } = await service
    .from('ai_messages')
    .update({
      content: assistantText,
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
 */
async function buildWorkspaceContext(
  service: any,
  ws: WorkspaceRow,
  _scope: 'shared' | 'private',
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

  return sections.join('\n')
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

  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${GOOGLE_MODEL}:generateContent` +
    `?key=${encodeURIComponent(GOOGLE_API_KEY)}`

  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
