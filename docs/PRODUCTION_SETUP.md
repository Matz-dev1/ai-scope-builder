# Production setup — Phase A checklist

The code for Phase A (error tracking, analytics, legal pages, env-driven
email sender) has all landed. This document walks through the manual
dashboard / DNS steps that bring those features to life in production.

Estimated time: **~60-90 min total** (a chunk of that is just waiting
for DNS to propagate).

## Order of operations

Do them roughly top-to-bottom; later items depend on the domain being
live.

1. [Custom domain](#1-custom-domain) — 15 min + DNS wait
2. [Resend domain verification](#2-resend-domain-verification) — 15 min + DNS wait
3. [Sentry project setup](#3-sentry-project-setup) — 10 min
4. [PostHog project setup](#4-posthog-project-setup) — 10 min
5. [Update Supabase Auth redirect URLs](#5-supabase-auth-redirect-urls) — 5 min
6. [Update Supabase Edge Function secrets](#6-supabase-edge-function-secrets) — 5 min
7. [Update Vercel env vars](#7-vercel-env-vars) — 5 min
8. [Smoke test](#8-smoke-test) — 5 min

---

## 1. Custom domain

You're currently on `ai-scope-builder-seven.vercel.app`. Move to your
own domain so emails, links, and SEO all point at a brand you own.

**Steps:**

1. Buy a domain. Recommend Cloudflare (cheap renewals + good DNS UX)
   or Namecheap. Pick whatever name you've settled on. Avoid `.io` if
   you can — `.com`, `.app`, `.dev`, `.so`, `.build` all work.
2. In Vercel dashboard: Project → Settings → Domains → "Add" → enter
   your domain.
3. Vercel will show you the DNS records to add at your registrar.
   Typically one of:
   - **A** record `@` → `76.76.21.21` (Vercel's apex IP)
   - **CNAME** `www` → `cname.vercel-dns.com`
4. Add those at your registrar. DNS propagates in 5-60 min depending
   on registrar.
5. Once Vercel shows the domain as "Valid", set it as Production in
   Vercel.

---

## 2. Resend domain verification

Without this, @mention emails ONLY deliver to your Resend account
owner's address (currently the `onboarding@resend.dev` sandbox sender).
Verifying lets emails reach actual collaborators.

**Steps:**

1. resend.com → Domains → "Add Domain" → enter `<yourdomain.com>`.
2. Resend will show 3 DNS records: **SPF**, **DKIM**, **DMARC**.
   Copy them into your DNS registrar (same place you set up the
   Vercel records).
3. Wait for Resend's status to flip to "Verified" (5-30 min).
4. Once verified, set the Edge Function secret:
   ```bash
   cmd //c "node_modules\\supabase\\bin\\supabase.exe secrets set EMAIL_FROM='AI Scope Builder <notifications@yourdomain.com>'"
   cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy notify --no-verify-jwt"
   ```
   The notify function will pick up the new sender on its next invocation.
5. Test: have a non-account-owner email post a comment that
   @mentions you. Email should arrive at their inbox from
   `notifications@yourdomain.com`.

---

## 3. Sentry project setup

**Steps:**

1. sentry.io → sign up (free Developer plan: 5k errors/month).
2. Create a new project → Platform: **Vue**.
3. After creation, Settings → Projects → `<your project>` → Client Keys (DSN).
   Copy the DSN — looks like `https://<hash>@o<org>.ingest.sentry.io/<project>`.
4. Optional but recommended: generate a source map upload token at
   Settings → Auth Tokens → "Create New Token" → scope to
   `project:releases`. We don't need this for v1; can wire up source
   map upload in a later commit once errors are flowing.

---

## 4. PostHog project setup

**Steps:**

1. us.posthog.com or eu.posthog.com → sign up (free tier: 1M events,
   5k recordings).
2. Create a new project.
3. Settings → Project → API Keys → copy "Project API Key" (starts with
   `phc_...`).
4. If you chose the EU region, note the host URL — `https://eu.i.posthog.com`.
   US is the default.

---

## 5. Supabase Auth redirect URLs

When you change domains, the magic-link emails Supabase sends will
keep pointing at the OLD URL until you update the allowed redirects.

**Steps:**

1. Supabase dashboard → Authentication → URL Configuration.
2. **Site URL**: set to `https://<yourdomain.com>`.
3. **Redirect URLs**: add (one per line):
   ```
   https://<yourdomain.com>/**
   https://*.vercel.app/**
   http://localhost:5173/**
   ```
   The Vercel wildcard keeps PR preview deploys working. Localhost
   keeps local dev signing in cleanly.
4. Save.

---

## 6. Supabase Edge Function secrets

```bash
# Point email links + APP_URL meta at the new domain.
cmd //c "node_modules\\supabase\\bin\\supabase.exe secrets set APP_URL=https://<yourdomain.com>"

# Switch sender from sandbox to your verified domain.
cmd //c "node_modules\\supabase\\bin\\supabase.exe secrets set EMAIL_FROM='AI Scope Builder <notifications@yourdomain.com>'"

# Redeploy notify so it picks up the new EMAIL_FROM.
cmd //c "node_modules\\supabase\\bin\\supabase.exe functions deploy notify --no-verify-jwt"
```

---

## 7. Vercel env vars

In the Vercel dashboard: Project → Settings → Environment Variables.

Add for **Production** + **Preview** (and Development if you want them locally):

| Name | Value | Scope |
|---|---|---|
| `VITE_SENTRY_DSN` | The Sentry DSN from §3 | Production, Preview |
| `VITE_POSTHOG_KEY` | The PostHog project key from §4 | Production, Preview |
| `VITE_POSTHOG_HOST` | Only if you're on EU: `https://eu.i.posthog.com` | Production, Preview |

After adding env vars, trigger a fresh deploy (the existing build doesn't
have the vars baked in):

```bash
cd <repo>
vercel --prod
```

Or just push a no-op commit to `main` and let auto-deploy handle it.

---

## 8. Smoke test

Once everything's live:

1. Visit `https://<yourdomain.com>` in incognito → sign in with magic
   link. Magic link should arrive from `<your-supabase-project>@auth.supabase.com`
   (Supabase Auth handles this — not your Resend domain). Click the
   link → land on `/`.
2. Create a workspace. Check PostHog → Events → see `workspace_created`
   within 30s.
3. Create a task. Check `task_created` event.
4. Invite yourself at a different email (or a friend) as a Commenter.
   Post a comment that @mentions them. Their inbox should receive
   the email FROM your custom domain.
5. Open the JS console on your live site, type
   `throw new Error('sentry test')`. Check Sentry → see the error
   within ~30s with the right environment tag (`production`).
6. Visit `/terms`, `/privacy`, `/cookies` — all three should render.
   Check the contact emails + jurisdiction placeholders in
   `src/views/legal/TermsView.vue` and `PrivacyView.vue` — search for
   `[YOUR LEGAL ENTITY]`, `[SUPPORT EMAIL]`, `[PRIVACY EMAIL]`,
   `[YOUR JURISDICTION]` and replace before going public.

---

## Done. What you have now

- ✅ Real error visibility — every uncaught error in production lands
  in Sentry within seconds. You'll fix bugs you would have never known
  existed.
- ✅ Usage analytics — see what features people use, where they
  drop off in onboarding, which buttons are dead weight.
- ✅ Working email — `@mention` emails reach actual collaborators
  instead of disappearing.
- ✅ Legal pages — `/terms`, `/privacy`, `/cookies` exist and link
  from the login footer. Required in many jurisdictions; necessary
  before paying customers.
- ✅ Branded domain — looks like a real product, not a Vercel demo.

Phase B (onboarding + templates + AI suggest tasks) is unblocked.
