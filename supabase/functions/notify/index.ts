/**
 * notify — Edge Function triggered by a Postgres webhook on
 * public.comments INSERT. Sends email notifications via Resend to
 * anyone @mentioned in the comment body.
 *
 * Trigger: configured in the Supabase dashboard (Database → Webhooks)
 * pointing at this function's invoke URL with the
 * `Authorization: Bearer <NOTIFY_SECRET>` header. The function rejects
 * any request whose Authorization doesn't match NOTIFY_SECRET (a
 * shared secret we set in the dashboard alongside the webhook).
 *
 * Env vars (Edge Function secrets):
 *   RESEND_API_KEY  — Resend's `re_...` key
 *   NOTIFY_SECRET   — shared secret matching the webhook's Authorization header
 *   APP_URL         — base URL used in email links (e.g. http://localhost:5173)
 *   SUPABASE_URL    — auto-populated by Supabase
 *   SUPABASE_SERVICE_ROLE_KEY — auto-populated, used to look up author + workspace metadata
 */

// deno-lint-ignore-file no-explicit-any

import { createClient } from 'jsr:@supabase/supabase-js@2'

interface CommentRow {
  id: string
  parent_type: 'task' | 'pin' | 'ai_message'
  parent_id: string
  workspace_id: string
  author_id: string | null
  body: any
  created_at: string
}

interface WebhookPayload {
  type: 'INSERT' | 'UPDATE' | 'DELETE'
  table: string
  schema: string
  record: CommentRow
  old_record: CommentRow | null
}

interface MentionRef {
  /** profile.id when the mentioned user has signed in, else email */
  id: string
  label: string
}

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? ''
const NOTIFY_SECRET = Deno.env.get('NOTIFY_SECRET') ?? ''
const APP_URL = Deno.env.get('APP_URL') ?? ''
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

/**
 * Sender for outgoing notification emails. Default to Resend's shared
 * sandbox sender (`onboarding@resend.dev`) which works without DNS
 * setup but ONLY delivers to the address that owns the Resend
 * account — every other recipient silently drops. Once you've
 * verified a custom domain in Resend (DNS records: SPF, DKIM,
 * DMARC), set this secret to your branded sender and emails reach
 * everyone.
 *
 * Format: either bare email (`mail@yourdomain.com`) or
 * "Name <mail@yourdomain.com>" — both forms valid in Resend's API.
 */
const EMAIL_FROM = Deno.env.get('EMAIL_FROM') ?? 'AI Scope Builder <onboarding@resend.dev>'

if (!RESEND_API_KEY || !SUPABASE_URL || !SERVICE_ROLE || !APP_URL) {
  console.error(
    '[notify] missing required env: ' +
      ['RESEND_API_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'APP_URL']
        .filter((k) => !Deno.env.get(k))
        .join(', '),
  )
}

/** Walk a Tiptap JSON doc and collect every {type:'mention'} node's attrs. */
function extractMentions(doc: unknown): MentionRef[] {
  const out: MentionRef[] = []
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'mention' && node.attrs?.id) {
      out.push({
        id: String(node.attrs.id),
        label: String(node.attrs.label ?? node.attrs.id),
      })
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child)
    }
  }
  walk(doc)
  return out
}

/**
 * Resolve the recipient email for a mention.
 * - If id looks like an email, use it directly.
 * - Else look up profiles.id -> profiles.email.
 */
async function resolveEmail(
  supa: ReturnType<typeof createClient>,
  mention: MentionRef,
): Promise<string | null> {
  if (mention.id.includes('@')) return mention.id
  const { data, error } = await supa
    .from('profiles')
    .select('email')
    .eq('id', mention.id)
    .maybeSingle()
  if (error) {
    console.error('[notify] profile lookup failed:', error)
    return null
  }
  return (data as { email: string } | null)?.email ?? null
}

/** Best-effort plain-text rendering of a Tiptap doc — for email body. */
function tiptapToText(doc: unknown): string {
  const out: string[] = []
  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'text' && typeof node.text === 'string') {
      out.push(node.text)
    } else if (node.type === 'mention') {
      out.push(`@${node.attrs?.label ?? node.attrs?.id ?? 'someone'}`)
    } else if (node.type === 'hardBreak') {
      out.push('\n')
    } else if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child)
      // Add a newline after block nodes (paragraphs, headings, list items).
      if (['paragraph', 'heading', 'listItem', 'blockquote'].includes(node.type)) {
        out.push('\n')
      }
    }
  }
  walk(doc)
  return out.join('').trim()
}

async function sendEmail(opts: {
  to: string
  subject: string
  html: string
  text: string
}): Promise<void> {
  console.log(`[notify] sending email to=${opts.to} subject="${opts.subject}"`)
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      // Resend's default verified sender. Replace with a verified-domain
      // sender once we have one in production.
      from: EMAIL_FROM,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
    }),
  })

  // Logs are persisted by Deno Deploy. Don't log the full Resend
  // response body — it includes the recipient email + message
  // metadata that we don't want sitting in plaintext function logs
  // for any operator with log-read access. On success log only the
  // status + parsed message id; on failure log status + a clipped
  // error string (Resend's error envelopes are short).
  if (!res.ok) {
    const errBody = await res.text().catch(() => '')
    console.error(`[notify] resend API ${res.status}: ${errBody.slice(0, 200)}`)
    return
  }
  let messageId = ''
  try {
    const json = (await res.json()) as { id?: string }
    messageId = json?.id ?? ''
  } catch {
    // Body wasn't JSON — fine, we already know status was ok.
  }
  console.log(`[notify] resend ${res.status}${messageId ? ` id=${messageId}` : ''}`)
}

/**
 * Constant-time comparison of two strings. A direct `===` (or `!==`)
 * over the secret returns as soon as the first byte differs — over
 * many requests an attacker can binary-search the secret one byte at
 * a time by measuring response latency. Comparing equal-length byte
 * arrays with a fixed-iteration XOR closes that side channel.
 *
 * Length is checked first as a fast-out for completely wrong inputs;
 * since the expected length (NOTIFY_SECRET length + "Bearer " prefix)
 * is constant on a given deployment, leaking it via the length check
 * is a non-issue.
 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  const enc = new TextEncoder()
  const aBytes = enc.encode(a)
  const bBytes = enc.encode(b)
  let diff = 0
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i]
  }
  return diff === 0
}

Deno.serve(async (req) => {
  // Authn — only the Postgres webhook should be allowed to invoke this.
  const auth = req.headers.get('Authorization') ?? ''
  const expected = `Bearer ${NOTIFY_SECRET}`
  if (!NOTIFY_SECRET || !safeEqual(auth, expected)) {
    return new Response('Forbidden', { status: 403 })
  }

  let payload: WebhookPayload
  try {
    payload = (await req.json()) as WebhookPayload
  } catch {
    return new Response('Bad JSON', { status: 400 })
  }

  if (payload.type !== 'INSERT' || payload.table !== 'comments') {
    return new Response('Ignored', { status: 200 })
  }

  const comment = payload.record
  const mentions = extractMentions(comment.body)
  if (mentions.length === 0) {
    return new Response('No mentions', { status: 200 })
  }

  // Service-role client bypasses RLS — needed to look up profile emails
  // and the workspace name without being any specific user.
  const supa = createClient(SUPABASE_URL, SERVICE_ROLE)

  // Workspace name + author for the email body.
  const { data: ws } = await supa
    .from('workspaces')
    .select('name')
    .eq('id', comment.workspace_id)
    .maybeSingle()

  let authorLabel = 'A teammate'
  if (comment.author_id) {
    const { data: author } = await supa
      .from('profiles')
      .select('display_name, email')
      .eq('id', comment.author_id)
      .maybeSingle()
    if (author) {
      authorLabel = author.display_name?.trim() || author.email
    }
  }

  const workspaceName = ws?.name ?? 'your workspace'
  const snippet = tiptapToText(comment.body).slice(0, 500)
  // Same /w/<id> route the app uses; clients hit it from the email and
  // the route guard either lets them in or bounces to /login.
  const link = `${APP_URL}/w/${comment.workspace_id}`

  // Dedupe by email — multiple mentions of the same user in one comment
  // shouldn't send multiple emails. We DO email self-mentions: a "remind
  // future-me" use case is legitimate and the UX is consistent.
  const seen = new Set<string>()

  // Promise.allSettled (not Promise.all) so a single failure
  // doesn't reject the whole batch and trigger a webhook retry.
  // Without this, one bad recipient (404 from Resend, network blip)
  // would cause Postgres to retry the webhook, which would re-send
  // emails to recipients already notified — duplicate emails are a
  // worse user experience than one missing one. Per-mention errors
  // are already logged inside sendEmail / resolveEmail.
  await Promise.allSettled(
    mentions.map(async (mention) => {
      const email = await resolveEmail(supa, mention)
      if (!email) return
      if (seen.has(email)) return
      seen.add(email)

      const subject = `${authorLabel} mentioned you in "${workspaceName}"`
      const text = `${authorLabel} mentioned you in a comment:\n\n${snippet}\n\nOpen the workspace: ${link}`
      const html = `
        <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
          <p style="font-size: 15px; color: #0f172a;">
            <strong>${escapeHtml(authorLabel)}</strong> mentioned you in a comment in
            <strong>${escapeHtml(workspaceName)}</strong>.
          </p>
          <blockquote style="border-left: 3px solid #7c3aed; margin: 16px 0; padding: 8px 16px; color: #334155; background: #f8fafc; border-radius: 4px; white-space: pre-wrap;">
            ${escapeHtml(snippet)}
          </blockquote>
          <p>
            <a href="${link}" style="display: inline-block; background: #7c3aed; color: #fff; padding: 10px 18px; border-radius: 8px; text-decoration: none; font-weight: 500;">
              Open workspace
            </a>
          </p>
          <p style="color: #64748b; font-size: 12px; margin-top: 24px;">
            You're receiving this because you have access to "${escapeHtml(workspaceName)}" on AI Scope Builder.
          </p>
        </div>
      `.trim()

      await sendEmail({ to: email, subject, html, text })
    }),
  )

  return new Response('ok', { status: 200 })
})

/** Minimal HTML escape — emails render in untrusted clients, so be safe. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
