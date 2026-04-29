# AI Scope Builder

A shared build workspace for freelancers and clients — Notion-style tasks, Word-style comments, a live preview of the work, and an AI co-pilot. All in one link.

> **Status:** Planning complete · Phase 1 (Foundation) starting.

## What it is

One workspace per project. The freelancer organizes the build with Notion-style tasks and rich descriptions. The client gets a permanent link to comment, react, and pin Word-style feedback directly onto a live preview of the page being built. AI sits inside the workspace to help shape ideas — shared with both, plus a private sidekick for the freelancer.

No contracts, no approval gates. The workspace _is_ the work.

## Stack

- **Frontend:** Vue 3 + TypeScript + Vite + Tailwind v4 + Pinia + Vue Router + Tiptap
- **Backend:** Supabase (Postgres + Auth + Realtime + Storage + Edge Functions)
- **AI:** OpenAI gpt-4o-mini
- **Hosting:** Vercel (frontend) + Supabase (backend)

## Documentation

- [Project plan (PDF)](docs/AI_Scope_Builder_Plan_v2.pdf) — vision, MVP, architecture, roadmap
- [Coding plan](docs/CODING_PLAN.md) — step-by-step build guide

## Local development

> Setup instructions land here once Phase 1 scaffolding is in.

```bash
npm install
npm run dev
```

## License

Private — all rights reserved (until v1 ships).
