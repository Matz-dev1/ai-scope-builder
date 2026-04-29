"""Build AI_Scope_Builder_Plan.pdf from structured content + Mermaid PNGs."""
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import cm, inch
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Image, PageBreak,
    Table, TableStyle, KeepTogether, HRFlowable, ListFlowable, ListItem,
)
from PIL import Image as PILImage

ROOT = Path(__file__).parent
DIAGRAMS = ROOT / "diagrams"
OUT = ROOT / "AI_Scope_Builder_Plan_v2.pdf"


def sized_image(path: Path, max_w_in=6.5, max_h_in=8.0):
    with PILImage.open(path) as im:
        w, h = im.size
    aspect = w / h
    max_w = max_w_in * inch
    max_h = max_h_in * inch
    target_w = max_w
    target_h = target_w / aspect
    if target_h > max_h:
        target_h = max_h
        target_w = target_h * aspect
    img = Image(str(path), width=target_w, height=target_h)
    img.hAlign = "CENTER"
    return img


# ---------- styles ----------
INDIGO = colors.HexColor("#1e293b")
ACCENT = colors.HexColor("#7c3aed")
GREEN  = colors.HexColor("#059669")
AMBER  = colors.HexColor("#f59e0b")
MUTED  = colors.HexColor("#64748b")
LIGHT  = colors.HexColor("#f1f5f9")
RULE   = colors.HexColor("#cbd5e1")

styles = getSampleStyleSheet()

title_style = ParagraphStyle("title", parent=styles["Title"],
    fontName="Helvetica-Bold", fontSize=28, leading=32,
    textColor=INDIGO, alignment=TA_LEFT, spaceAfter=4)
subtitle_style = ParagraphStyle("subtitle", parent=styles["Normal"],
    fontName="Helvetica-Oblique", fontSize=12.5, leading=17,
    textColor=MUTED, alignment=TA_LEFT, spaceAfter=14)
h1 = ParagraphStyle("h1", parent=styles["Heading1"],
    fontName="Helvetica-Bold", fontSize=15, leading=20,
    textColor=INDIGO, spaceBefore=14, spaceAfter=6)
h2 = ParagraphStyle("h2", parent=styles["Heading2"],
    fontName="Helvetica-Bold", fontSize=11.5, leading=15,
    textColor=ACCENT, spaceBefore=8, spaceAfter=3)
body = ParagraphStyle("body", parent=styles["BodyText"],
    fontName="Helvetica", fontSize=9.8, leading=13.5,
    textColor=colors.HexColor("#0f172a"), alignment=TA_LEFT, spaceAfter=4)
small = ParagraphStyle("small", parent=body, fontSize=8.8, leading=11.5, textColor=MUTED)
caption = ParagraphStyle("caption", parent=small, alignment=TA_CENTER,
    spaceBefore=2, spaceAfter=10, textColor=MUTED, fontName="Helvetica-Oblique")
pill_style = ParagraphStyle("pill", parent=body, fontName="Helvetica-Bold",
    fontSize=8, leading=10, textColor=colors.white, alignment=TA_CENTER)
quote_style = ParagraphStyle("quote", parent=body, fontName="Helvetica-Oblique",
    fontSize=11, leading=15, textColor=INDIGO, leftIndent=10,
    borderPadding=(8, 8, 8, 12), backColor=LIGHT, spaceBefore=4, spaceAfter=10)


def hr():
    return HRFlowable(width="100%", thickness=0.5, color=RULE,
                      spaceBefore=4, spaceAfter=8)


def feature_block(name: str, desc: str, want: str):
    name_p = Paragraph(f"<b>{name}</b>", body)
    desc_p = Paragraph(desc, body)
    want_p = Paragraph(f"<font color='#059669'>What it feels like:</font> {want}", small)
    inner_t = Table([[name_p], [desc_p], [want_p]], colWidths=[16*cm])
    inner_t.setStyle(TableStyle([
        ("LEFTPADDING", (0,0), (-1,-1), 0),
        ("RIGHTPADDING", (0,0), (-1,-1), 0),
        ("TOPPADDING", (0,0), (-1,-1), 1),
        ("BOTTOMPADDING", (0,0), (-1,-1), 1),
    ]))
    bar = Table([[""]], colWidths=[0.18*cm], rowHeights=[1.6*cm])
    bar.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,-1), ACCENT)]))
    row = Table([[bar, inner_t]], colWidths=[0.45*cm, 16*cm])
    row.setStyle(TableStyle([
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("LEFTPADDING", (0,0), (-1,-1), 4),
        ("RIGHTPADDING", (0,0), (-1,-1), 4),
        ("TOPPADDING", (0,0), (-1,-1), 4),
        ("BOTTOMPADDING", (0,0), (-1,-1), 4),
        ("BACKGROUND", (1,0), (1,0), LIGHT),
    ]))
    return KeepTogether([row, Spacer(1, 4)])


def on_page(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica", 8)
    canvas.setFillColor(MUTED)
    canvas.drawString(2*cm, 1.2*cm, "AI Scope Builder · Project Plan")
    canvas.drawRightString(A4[0] - 2*cm, 1.2*cm, f"Page {doc.page}")
    canvas.setStrokeColor(RULE)
    canvas.setLineWidth(0.4)
    canvas.line(2*cm, 1.5*cm, A4[0] - 2*cm, 1.5*cm)
    canvas.restoreState()


# ---------- build story ----------
story = []

story.append(Paragraph("AI Scope Builder", title_style))
story.append(Paragraph(
    "A shared build workspace — Notion-style tasks, Word-style comments, a live preview "
    "of the work, and an AI co-pilot. All in one link.",
    subtitle_style))
story.append(hr())

pill_data = [[
    Paragraph("VUE 3 + SUPABASE", pill_style),
    Paragraph("OPENAI gpt-4o-mini", pill_style),
    Paragraph("LIVE PREVIEW + AI", pill_style),
    Paragraph("MVP IN 4 PHASES", pill_style),
]]
pill_table = Table(pill_data, colWidths=[4.2*cm, 4.2*cm, 4*cm, 3.8*cm], rowHeights=[0.7*cm])
pill_table.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (0,0), INDIGO),
    ("BACKGROUND", (1,0), (1,0), GREEN),
    ("BACKGROUND", (2,0), (2,0), ACCENT),
    ("BACKGROUND", (3,0), (3,0), AMBER),
    ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
    ("ALIGN", (0,0), (-1,-1), "CENTER"),
]))
story.append(pill_table)
story.append(Spacer(1, 14))

# 1. Problem & Solution
story.append(Paragraph("1 · Problem &amp; Solution", h1))
story.append(Paragraph(
    "Building a website for a client is messy. Conversations live in five places "
    "(email, chat, screenshots, Figma comments, voice notes), the client doesn't have "
    "a single source of truth, and the freelancer constantly translates between tools.",
    body))
story.append(Spacer(1, 4))
problem_data = [
    [Paragraph("<b>Freelancer pain</b>", body), Paragraph("<b>Client pain</b>", body)],
    [Paragraph("Context scattered across tools, repeated explaining, no clean way "
               "to show progress, comments arrive in the wrong place.", small),
     Paragraph("Doesn't know where the project actually stands, can't easily flag "
               "&ldquo;change this button&rdquo;, feels out of the loop.", small)],
]
pt = Table(problem_data, colWidths=[8*cm, 8*cm])
pt.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (-1,0), LIGHT),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.4, RULE),
    ("LEFTPADDING", (0,0), (-1,-1), 8),
    ("RIGHTPADDING", (0,0), (-1,-1), 8),
    ("TOPPADDING", (0,0), (-1,-1), 6),
    ("BOTTOMPADDING", (0,0), (-1,-1), 6),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
]))
story.append(pt)
story.append(Spacer(1, 6))
story.append(Paragraph(
    "<b>The solution.</b> One workspace per project. Freelancer organizes the build "
    "Notion-style; client gets a permanent link to comment, react, and pin feedback "
    "directly onto a live preview of the page being built. AI sits inside the workspace "
    "to help shape ideas — shared with both, plus a private sidekick for the freelancer.",
    body))

# 2. Core Concept
story.append(Paragraph("2 · Core Concept", h1))
story.append(Paragraph(
    "&ldquo;Notion + Word comments + a live page preview + AI — in one link.&rdquo;",
    quote_style))
story.append(Paragraph(
    "Each existing tool solves one slice of the problem. We combine the best of each:",
    body))
combo_rows = [
    [Paragraph("<b>From Notion</b>", small),
     Paragraph("Pages, tasks with descriptions, statuses, threaded comments, drag-drop blocks.", small)],
    [Paragraph("<b>From MS Word</b>", small),
     Paragraph("Anchored, conversation-style comments tied to specific text or screen regions.", small)],
    [Paragraph("<b>From Pastel / BugHerd</b>", small),
     Paragraph("Click any element on a live page preview to pin a comment there.", small)],
    [Paragraph("<b>From AI chat</b>", small),
     Paragraph("Shape ideas, draft copy, suggest tasks, answer client questions \u2014 in context.", small)],
]
ct = Table(combo_rows, colWidths=[3.8*cm, 12.2*cm])
ct.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (0,-1), LIGHT),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.4, RULE),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 8),
    ("RIGHTPADDING", (0,0), (-1,-1), 8),
    ("TOPPADDING", (0,0), (-1,-1), 5),
    ("BOTTOMPADDING", (0,0), (-1,-1), 5),
]))
story.append(ct)

# 3. MVP Feature Set
story.append(Paragraph("3 · MVP Feature Set", h1))
story.append(Paragraph(
    "Six capabilities define v1. The product is the workspace itself \u2014 there are no "
    "contracts, no approval gates, no pricing logic.",
    small))
story.append(Spacer(1, 4))

mvp = [
    ("Workspaces &amp; Magic-Link Invites",
     "Freelancer creates a workspace per project. Invite the client via a single link; "
     "client signs in with a magic email link \u2014 no full account.",
     "One link, no friction. Client opens it on phone or laptop, lands straight in the workspace."),
    ("Notion-Style Pages &amp; Tasks",
     "Workspace contains pages (Overview, Tasks, References, AI). Tasks have title, "
     "rich description, status, priority, drag-drop ordering, threaded comments.",
     "Looks and feels like a Notion page. Freelancer organizes the build in plain blocks."),
    ("File Uploads (Images / Videos / Voice)",
     "Both sides can drop files into the workspace \u2014 moodboards, screen recordings, "
     "reference photos. Files attach to tasks, comments, or live in a Files area.",
     "Drag, drop, done. Videos play inline. Images preview in the gallery."),
    ("Live Preview with Pinned Comments",
     "Freelancer adds a staging URL. The page renders inside an iframe with a comment "
     "overlay layer. Click any element \u2192 pin a numbered comment. Pins thread, resolve, "
     "and persist by element selector.",
     "Like Word comments, but on the actual website. Client circles a button, types "
     "&ldquo;make this red&rdquo;, freelancer sees it pinned exactly where it belongs."),
    ("Shared AI Chat",
     "An AI thread visible to both. Asks questions to fill gaps, drafts copy, suggests "
     "tasks, explains technical choices to the client in plain language.",
     "Both sides talk to the same AI. Transparent, builds shared understanding."),
    ("Private Freelancer AI Sidekick",
     "A separate AI thread only the freelancer sees. Used for pricing strategy, "
     "private drafts, technical planning, prompt-tuning before posting publicly.",
     "Like a junior assistant in your DMs. Client never sees it."),
]
for name, desc, want in mvp:
    story.append(feature_block(name, desc, want))

# 4. Roles
story.append(Paragraph("4 · Roles &amp; Permissions", h1))
role_rows = [
    [Paragraph("<b>Capability</b>", small),
     Paragraph("<b>Freelancer</b>", small),
     Paragraph("<b>Client</b>", small)],
    [Paragraph("Create / edit tasks &amp; pages", small),
     Paragraph("\u2713 full edit", small),
     Paragraph("\u2014", small)],
    [Paragraph("Comment &amp; react", small),
     Paragraph("\u2713", small),
     Paragraph("\u2713", small)],
    [Paragraph("Pin comments on Live Preview", small),
     Paragraph("\u2713", small),
     Paragraph("\u2713", small)],
    [Paragraph("Upload files (images / video)", small),
     Paragraph("\u2713", small),
     Paragraph("\u2713", small)],
    [Paragraph("Shared AI chat", small),
     Paragraph("\u2713", small),
     Paragraph("\u2713", small)],
    [Paragraph("Private AI sidekick", small),
     Paragraph("\u2713", small),
     Paragraph("\u2014", small)],
    [Paragraph("Invite / revoke access · settings", small),
     Paragraph("\u2713", small),
     Paragraph("\u2014", small)],
    [Paragraph("Export phase as PDF", small),
     Paragraph("\u2713", small),
     Paragraph("\u2014 (view only)", small)],
]
rt = Table(role_rows, colWidths=[7.2*cm, 4.4*cm, 4.4*cm])
rt.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (-1,0), INDIGO),
    ("TEXTCOLOR", (0,0), (-1,0), colors.white),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.3, RULE),
    ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, LIGHT]),
    ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
    ("ALIGN", (1,0), (-1,-1), "CENTER"),
    ("LEFTPADDING", (0,0), (-1,-1), 6),
    ("RIGHTPADDING", (0,0), (-1,-1), 6),
    ("TOPPADDING", (0,0), (-1,-1), 4),
    ("BOTTOMPADDING", (0,0), (-1,-1), 4),
]))
story.append(rt)

# 5. Wow features
story.append(Paragraph("5 · Post-MVP &amp; &ldquo;Wow&rdquo; Features", h1))
wow_data = [
    [Paragraph("<b>Phase PDF exports</b>", small),
     Paragraph("Snapshot the current state of any workspace section as a PDF for archival or sharing.", small)],
    [Paragraph("<b>Smart Templates</b>", small),
     Paragraph("Pre-filled workspaces for landing page, SaaS MVP, e-commerce.", small)],
    [Paragraph("<b>AI suggests tasks</b>", small),
     Paragraph("AI watches the workspace and proposes missing tasks (\u201cno 404 page in your task list\u201d).", small)],
    [Paragraph("<b>Voice notes</b>", small),
     Paragraph("Either side can record a 30-sec voice comment instead of typing.", small)],
    [Paragraph("<b>Real-time presence</b>", small),
     Paragraph("Cursors + &ldquo;X is editing&rdquo; indicators (deferred from v1).", small)],
]
wt = Table(wow_data, colWidths=[4.2*cm, 11.8*cm])
wt.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (0,-1), LIGHT),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.4, RULE),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 8),
    ("RIGHTPADDING", (0,0), (-1,-1), 8),
    ("TOPPADDING", (0,0), (-1,-1), 5),
    ("BOTTOMPADDING", (0,0), (-1,-1), 5),
]))
story.append(wt)

# 6. Working Flow
story.append(Paragraph("6 · Working Flow", h1))
story.append(Paragraph(
    "There is no linear hand-off. Freelancer and client work in parallel inside the same "
    "workspace; AI is always available. The flow below shows the loop, not a finish line.",
    body))
story.append(Spacer(1, 4))
story.append(Paragraph("6.1 · Freelancer + Client + AI (parallel collaboration)", h2))
story.append(sized_image(DIAGRAMS / "freelancer-flow.png", max_w_in=6.4, max_h_in=4.8))
story.append(Paragraph("Sequence: setup, then ongoing parallel work \u2014 no terminal &ldquo;approval&rdquo; step.", caption))

# Client flow side-by-side caption
story.append(Paragraph("6.2 · Client journey inside the workspace", h2))
client_img = sized_image(DIAGRAMS / "client-flow.png", max_w_in=3.4, max_h_in=4.4)
client_caption_p = Paragraph(
    "<b>One link, four ways to engage.</b> The client lands on the workspace and chooses "
    "how to contribute: review the live page, ask the AI, comment on a task, or upload "
    "references. Every action notifies the freelancer and loops the client back into the "
    "workspace.<br/><br/>"
    "Critically, there's no &ldquo;done&rdquo; state. The workspace stays alive for as "
    "long as the project does.",
    body)
fl_table = Table([[client_img, client_caption_p]], colWidths=[7.4*cm, 8.6*cm])
fl_table.setStyle(TableStyle([
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 0),
    ("RIGHTPADDING", (0,0), (-1,-1), 6),
]))
story.append(KeepTogether(fl_table))

# 7. Architecture
story.append(Paragraph("7 · System Architecture", h1))
story.append(Paragraph(
    "Vue 3 SPA in the browser. Supabase handles auth, data, realtime, storage. "
    "Edge Functions act as a thin proxy to OpenAI (keeps the API key off the client, "
    "validates output, persists messages). The Live Preview iframe loads the freelancer's "
    "staging URL directly; the comment overlay is a Vue layer on top of that iframe.",
    body))
story.append(sized_image(DIAGRAMS / "architecture.png", max_w_in=6.4, max_h_in=2.8))
story.append(Paragraph("Vue 3 \u2194 Supabase \u2194 OpenAI; Live Preview iframe loads the staging site",
                       caption))

# 7.1 Data model
story.append(Paragraph("7.1 · Data model (core tables)", h2))
schema_data = [
    ["Table", "Purpose", "Key fields"],
    ["users", "Authenticated freelancers + clients", "id, email, role, created_at"],
    ["workspaces", "One per project", "id, owner_id, name, staging_url"],
    ["pages", "Notion-style sections in a workspace", "id, workspace_id, title, position"],
    ["tasks", "Editable blocks on a page", "id, page_id, title, description, status, priority, position"],
    ["comments", "Threaded, polymorphic", "id, parent_type, parent_id, author_id, body"],
    ["preview_pins", "Pinned comments on Live Preview", "id, workspace_id, selector, x_pct, y_pct, comment_id, status"],
    ["files", "Uploaded images / video / audio", "id, workspace_id, path, mime, uploaded_by"],
    ["ai_threads", "Shared and private AI conversations", "id, workspace_id, scope (shared|private), owner_id"],
    ["ai_messages", "Messages in a thread", "id, thread_id, role, content, created_at"],
    ["invitations", "Magic-link tokens for clients", "id, workspace_id, token, email, expires_at"],
    ["exports", "On-demand PDF snapshots", "id, workspace_id, page_id, file_path, created_at"],
]
st = Table(schema_data, colWidths=[3*cm, 5.6*cm, 7.4*cm])
st.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (-1,0), INDIGO),
    ("TEXTCOLOR", (0,0), (-1,0), colors.white),
    ("FONTNAME", (0,0), (-1,0), "Helvetica-Bold"),
    ("FONTSIZE", (0,0), (-1,-1), 8.4),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.3, RULE),
    ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, LIGHT]),
    ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
    ("LEFTPADDING", (0,0), (-1,-1), 6),
    ("RIGHTPADDING", (0,0), (-1,-1), 6),
    ("TOPPADDING", (0,0), (-1,-1), 4),
    ("BOTTOMPADDING", (0,0), (-1,-1), 4),
]))
story.append(st)
story.append(Spacer(1, 4))
story.append(Paragraph(
    "Row-Level Security on every table. Client access is scoped via <code>invitations</code>: "
    "policies grant read on <code>tasks</code>/<code>pages</code> and write on "
    "<code>comments</code>/<code>preview_pins</code>/<code>files</code> only when "
    "<code>workspace_id</code> matches a valid invitation token for the user.",
    small))

# 8. AI Layer
story.append(Paragraph("8 · AI Layer", h1))
ai_data = [
    [Paragraph("<b>Shared thread</b>", body),
     Paragraph("Visible to freelancer + client. Used to shape ideas, draft copy, explain "
               "decisions. Tone: neutral, plain language. Persisted in <code>ai_threads</code> "
               "with <code>scope='shared'</code>.", small)],
    [Paragraph("<b>Private thread</b>", body),
     Paragraph("Freelancer-only. Used for strategy, internal drafts, prompt-tuning before "
               "posting publicly. Same model, different system prompt. <code>scope='private'</code>.", small)],
    [Paragraph("<b>Model</b>", body),
     Paragraph("gpt-4o-mini for both threads (cheap, fast). gpt-4o reserved for the "
               "post-MVP &ldquo;suggest tasks&rdquo; analysis pass.", small)],
    [Paragraph("<b>Context</b>", body),
     Paragraph("Each request includes a compact summary of the workspace (page titles, "
               "open tasks, recent comments). Updated via a small server-side digest "
               "function on each AI call.", small)],
    [Paragraph("<b>Guardrails</b>", body),
     Paragraph("Per-user rate limit at the Edge Function. Hard token cap. AI output is "
               "always rendered as a chat message \u2014 it never edits tasks directly in MVP.", small)],
]
ait = Table(ai_data, colWidths=[2.8*cm, 13.2*cm])
ait.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (0,-1), LIGHT),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.4, RULE),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 8),
    ("RIGHTPADDING", (0,0), (-1,-1), 8),
    ("TOPPADDING", (0,0), (-1,-1), 5),
    ("BOTTOMPADDING", (0,0), (-1,-1), 5),
]))
story.append(ait)

# 9. Roadmap
story.append(Paragraph("9 · Implementation Roadmap", h1))
story.append(Paragraph(
    "Five sequential phases. Phases 1\u20134 form the MVP; Phase 5 is post-launch polish. "
    "Each phase is independently shippable.",
    body))
story.append(sized_image(DIAGRAMS / "roadmap.png", max_w_in=6.4, max_h_in=2.4))
story.append(Paragraph("MVP = Phases 1\u20134 \u00b7 Wow features = Phase 5", caption))

cell = ParagraphStyle("cell", parent=body, fontSize=8.8, leading=11.5, spaceAfter=0)
cellH = ParagraphStyle("cellH", parent=cell, fontName="Helvetica-Bold", textColor=colors.white)
phase_rows = [
    [Paragraph("Phase", cellH), Paragraph("Goal", cellH), Paragraph("Deliverables", cellH)],
    [Paragraph("<b>1 · Foundation</b>", cell), Paragraph("Project skeleton", cell),
     Paragraph("Vue 3 + Vite scaffold \u00b7 Supabase project \u00b7 magic-link auth \u00b7 "
               "DB schema \u00b7 workspaces dashboard", cell)],
    [Paragraph("<b>2 · Notion Core</b>", cell), Paragraph("Workspace feels like Notion", cell),
     Paragraph("Pages \u00b7 tasks (CRUD + drag-drop) \u00b7 rich descriptions \u00b7 "
               "threaded comments \u00b7 file uploads", cell)],
    [Paragraph("<b>3 · Client Layer</b>", cell), Paragraph("Client joins the workspace", cell),
     Paragraph("Invite links \u00b7 read+comment role via RLS \u00b7 realtime sync \u00b7 "
               "reactions \u00b7 @mentions \u00b7 email notifications", cell)],
    [Paragraph("<b>4 · AI + Live Preview</b>", cell), Paragraph("The differentiator", cell),
     Paragraph("Shared AI chat \u00b7 private freelancer AI \u00b7 iframe preview \u00b7 "
               "pinned region comments \u00b7 resolve/thread", cell)],
    [Paragraph("<b>5 · Polish &amp; Wow</b>", cell), Paragraph("Stand-out features", cell),
     Paragraph("Phase PDF exports \u00b7 smart templates \u00b7 AI auto-suggested tasks \u00b7 "
               "voice notes", cell)],
]
pt2 = Table(phase_rows, colWidths=[3.2*cm, 3.6*cm, 9.2*cm])
pt2.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (-1,0), INDIGO),
    ("FONTSIZE", (0,0), (-1,-1), 8.8),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.3, RULE),
    ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, LIGHT]),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 6),
    ("RIGHTPADDING", (0,0), (-1,-1), 6),
    ("TOPPADDING", (0,0), (-1,-1), 5),
    ("BOTTOMPADDING", (0,0), (-1,-1), 5),
]))
story.append(KeepTogether(pt2))

# 10. Risks
story.append(Paragraph("10 · Risks &amp; Scope Control", h1))
risk_rows = [
    [Paragraph("<b>Iframe / X-Frame-Options</b>", small),
     Paragraph("Some staging hosts block embedding. Document a one-line header config; "
               "fall back to a server-rendered screenshot mode (puppeteer in an Edge Function).", small)],
    [Paragraph("<b>Pin stability</b>", small),
     Paragraph("Pinning by raw (x,y) breaks on layout changes. Pin to a CSS selector + "
               "offset; on element-not-found, fall back to coordinates and flag the pin as &ldquo;moved&rdquo;.", small)],
    [Paragraph("<b>AI cost drift</b>", small),
     Paragraph("Two AI threads per workspace can rack up tokens. Per-user rate limit, "
               "max-tokens, cheap model, summary digest of context (not full history).", small)],
    [Paragraph("<b>Magic-link client access</b>", small),
     Paragraph("Tokens expire (default 30 days), are scoped to one workspace, and revocable "
               "from the freelancer dashboard.", small)],
    [Paragraph("<b>Realtime conflict</b>", small),
     Paragraph("Multiple comments / pins on same target. Per-row ordering by timestamp; "
               "no CRDTs in MVP. Last write wins on text edits.", small)],
    [Paragraph("<b>Over-engineering</b>", small),
     Paragraph("Lock the MVP to the 6 features in &sect;3. New ideas go to a backlog.", small)],
]
rt2 = Table(risk_rows, colWidths=[4.5*cm, 11.5*cm])
rt2.setStyle(TableStyle([
    ("BACKGROUND", (0,0), (0,-1), LIGHT),
    ("BOX", (0,0), (-1,-1), 0.4, RULE),
    ("INNERGRID", (0,0), (-1,-1), 0.4, RULE),
    ("VALIGN", (0,0), (-1,-1), "TOP"),
    ("LEFTPADDING", (0,0), (-1,-1), 8),
    ("RIGHTPADDING", (0,0), (-1,-1), 8),
    ("TOPPADDING", (0,0), (-1,-1), 5),
    ("BOTTOMPADDING", (0,0), (-1,-1), 5),
]))
story.append(KeepTogether(rt2))

# 11. Success
crit = [
    "Freelancer creates a workspace, drops in a staging URL, and invites a client in &lt;60 s.",
    "Client opens the link on phone or laptop and lands in the workspace with no full signup.",
    "Client pins a comment on a button in the live preview; freelancer sees it in &lt;2 s.",
    "Both sides can ask the shared AI a question and see the same answer; freelancer can use the private AI without the client seeing.",
    "Codebase demonstrates: AI integration, multi-user flow, realtime, RLS, iframe-based commenting.",
]
crit_list = ListFlowable(
    [ListItem(Paragraph(t, body), leftIndent=10, bulletColor=GREEN) for t in crit],
    bulletType="bullet", start="square", bulletColor=GREEN, leftIndent=14,
)
closing = Paragraph(
    "<i>This is the v1 plan. Anything not in &sect;3 (MVP) or &sect;9 phases 1\u20134 "
    "is intentionally out of scope until v1 ships.</i>",
    small)
story.append(KeepTogether([
    Paragraph("11 · Success Criteria", h1),
    crit_list,
    Spacer(1, 6),
    hr(),
    closing,
]))

# build
doc = SimpleDocTemplate(
    str(OUT), pagesize=A4,
    leftMargin=2*cm, rightMargin=2*cm,
    topMargin=1.6*cm, bottomMargin=1.8*cm,
    title="AI Scope Builder \u2014 Project Plan",
    author="AI Scope Builder",
)
doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
print(f"Wrote {OUT} ({OUT.stat().st_size/1024:.1f} KB)")
