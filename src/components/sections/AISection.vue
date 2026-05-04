<script setup lang="ts">
/**
 * AI co-pilot section. Per-workspace chat thread with two scopes:
 *   - Shared: both freelancer (owner) and client see it.
 *   - Private: owner-only.
 *
 * The Private tab is hidden entirely for clients — both visually
 * and functionally — so they can't accidentally peek at owner-
 * only history or send to a thread they can't read back.
 *
 * Sends go through the `ai` Edge Function via aiMessages.send.
 * The function inserts the user message + a pending assistant
 * placeholder; realtime carries both back so the UI shows the
 * message + a "thinking…" pill within the round-trip latency.
 * The assistant row's status flips to 'complete' (or 'failed')
 * once OpenAI responds, ~3-10s later.
 *
 * No optimistic UI on send — the function does the auth + scope
 * checks server-side; failures should be visible, not hidden
 * behind a "your message went out" hint that's actually wrong.
 */
import { computed, nextTick, onMounted, ref, watch, type ComputedRef } from 'vue'
import { useAiMessagesStore, type AiMessage, type AiScope } from '@/stores/aiMessages'
import { formatRelTime } from '@/lib/time'
import { polished } from '@/lib/animate'
import CreateTasksModal from '@/components/sections/CreateTasksModal.vue'
// Markdown renderer for assistant replies. Bot output is markdown
// (Gemini routinely returns headings + lists + fenced code blocks);
// rendering it as a <pre> meant code never highlighted and lists
// looked like raw text. markstream-vue is streaming-aware so the
// progressive content during `streaming` status doesn't jitter.
// Code blocks render as <pre><code> by default — our main.css
// `.ai-markdown pre` rules style them on a slate-950 surface to
// match CodeBlockView in the editor. Heavier highlighting (Monaco
// or Shiki via setLanguageIconResolver) is opt-in if we ever need
// it; not worth the bundle for chat replies.
import MarkdownRender from 'markstream-vue'
import 'markstream-vue/index.css'

const props = defineProps<{
  workspaceId: string
  isOwner: boolean
  readOnly: boolean
}>()

const aiMessages = useAiMessagesStore()

// ---------- scope tab ----------
// Default to Shared. Clients literally cannot see Private (RLS
// hides the rows; we also hide the tab so they don't know it
// exists in the first place — less confusing).
const scope = ref<AiScope>('shared')

// Reactive computed list (avoids the stale-binding bug we hit in
// CommentThread before — props change → list updates).
const list: ComputedRef<AiMessage[]> = computed(
  () => aiMessages.byThread[`${props.workspaceId}:${scope.value}`] ?? [],
)

const loadingKey = computed(() => `${props.workspaceId}:${scope.value}`)
const loading = computed(() => aiMessages.loading[loadingKey.value] ?? false)

// ---------- load on mount + scope/workspace changes ----------
async function loadCurrent() {
  try {
    await aiMessages.loadFor(props.workspaceId, scope.value)
    await nextTick()
    scrollToBottom()
  } catch (e) {
    console.error('[AISection] loadCurrent failed', e)
  }
}

onMounted(loadCurrent)

watch([() => props.workspaceId, scope], loadCurrent)

// ---------- scroll-to-bottom ----------
const threadRef = ref<HTMLElement | null>(null)

function scrollToBottom() {
  const el = threadRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

// New messages arriving via realtime (or our own send) should pin
// the view to the bottom. flush:'post' so the DOM updates first.
watch(
  () => list.value.length,
  () => nextTick(scrollToBottom),
  { flush: 'post' },
)

// ---------- composer ----------
const draft = ref('')
const sending = ref(false)
const sendError = ref<string | null>(null)
const composerRef = ref<HTMLTextAreaElement | null>(null)

/**
 * Auto-grow the composer the way ChatGPT's does: the box hugs the
 * content as the user types more lines, until it would push past
 * `MAX_COMPOSER_HEIGHT_PX`. At that point we cap the height and let
 * the textarea scroll internally so the rest of the app doesn't get
 * shoved around. Reset to `auto` first each measure so shrinking
 * on backspace works too.
 */
const MAX_COMPOSER_HEIGHT_PX = 240
function autoResizeComposer() {
  const ta = composerRef.value
  if (!ta) return
  ta.style.height = 'auto'
  const next = Math.min(ta.scrollHeight, MAX_COMPOSER_HEIGHT_PX)
  ta.style.height = `${next}px`
  ta.style.overflowY = ta.scrollHeight > MAX_COMPOSER_HEIGHT_PX ? 'auto' : 'hidden'
}

// Measure on every text change (typing, paste, programmatic edit
// via Reply quoting). flush:'post' so DOM has the new value.
//
// Previously also wired to @input on the textarea, but that fires
// synchronously before Vue updates the bound value — so the first
// scrollHeight measurement of every keystroke was one character
// behind, leaving the box one row short on multi-line pastes. The
// programmatic Reply path (which sets `draft` directly) also
// missed the @input branch entirely. The watch handles both cases
// after Vue has flushed; @input is redundant.
watch(draft, () => nextTick(autoResizeComposer), { flush: 'post' })

onMounted(() => {
  void nextTick(autoResizeComposer)
})

async function send() {
  const trimmed = draft.value.trim()
  if (!trimmed) return
  if (sending.value) return
  sendError.value = null
  sending.value = true
  try {
    await aiMessages.send({
      workspaceId: props.workspaceId,
      scope: scope.value,
      content: trimmed,
    })
    draft.value = ''
    nextTick(() => composerRef.value?.focus())
  } catch (err) {
    sendError.value = err instanceof Error ? err.message : 'Send failed'
  } finally {
    sending.value = false
  }
}

function onComposerKeydown(e: KeyboardEvent) {
  // Cmd/Ctrl+Enter sends; plain Enter inserts a newline so users
  // can write multi-line messages without surprises.
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    void send()
  }
}

// ---------- pretty bits ----------
function authorLabel(msg: AiMessage): string {
  if (msg.role === 'assistant') return 'AI BOT'
  return 'You'
}

const isPendingAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'pending'
const isStreamingAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'streaming'
const isFailedAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'failed'

const placeholder = computed(() => {
  if (props.readOnly) return 'Read-only view…'
  if (sending.value) return 'Sending…'
  return scope.value === 'private'
    ? 'Ask AI BOT privately… (Cmd/Ctrl+Enter to send)'
    : 'Ask AI BOT… (Cmd/Ctrl+Enter to send)'
})

// ---------- summarize action ----------
const summarizing = ref(false)
const summarizeError = ref<string | null>(null)

async function onSummarize() {
  if (props.readOnly || summarizing.value) return
  // Need at least one message in the thread to summarize.
  if (list.value.length === 0) return
  summarizing.value = true
  summarizeError.value = null
  try {
    await aiMessages.summarize(props.workspaceId, scope.value)
  } catch (err) {
    summarizeError.value = err instanceof Error ? err.message : 'Summarize failed'
  } finally {
    summarizing.value = false
  }
}

// ---------- create-tasks action ----------
const createTasksOpen = ref(false)
const createTasksSourceId = ref<string | null>(null)

function onOpenCreateTasks(msg: AiMessage) {
  if (props.readOnly) return
  if (msg.role !== 'assistant' || msg.status !== 'complete') return
  createTasksSourceId.value = msg.id
  createTasksOpen.value = true
}

function onCloseCreateTasks() {
  createTasksOpen.value = false
  createTasksSourceId.value = null
}

// ---------- per-message: copy + reply ----------
// Tracks the last id we copied so we can flip the icon to a check
// briefly. Single id (not a set) — only one action per click.
const copiedId = ref<string | null>(null)

async function onCopyMessage(msg: AiMessage) {
  if (!msg.content) return
  try {
    await navigator.clipboard.writeText(msg.content)
    copiedId.value = msg.id
    window.setTimeout(() => {
      if (copiedId.value === msg.id) copiedId.value = null
    }, 1200)
  } catch (err) {
    console.error('[AISection] clipboard write failed', err)
  }
}

/**
 * Quote the assistant message into the composer as a `>` blockquote
 * and focus it. Lightweight reply — we don't have a thread model
 * (every send goes to the same workspace+scope thread), but this
 * makes the user's next message clearly anchored to the bot reply
 * they're responding to.
 */
function onReplyToMessage(msg: AiMessage) {
  if (!msg.content) return
  const quoted = msg.content
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n')
  const prefix = `${quoted}\n\n`
  // Don't wipe what the user is already typing — prepend instead.
  draft.value = draft.value ? `${prefix}${draft.value}` : prefix
  void nextTick(() => {
    const ta = composerRef.value
    if (!ta) return
    ta.focus()
    // Drop the caret at the end so the user starts typing after the quote.
    const end = ta.value.length
    ta.setSelectionRange(end, end)
  })
}
</script>

<template>
  <div class="flex h-full min-w-0 flex-1 flex-col">
    <!-- Header: scope tabs + scope-specific note -->
    <header
      class="flex shrink-0 items-center justify-between border-b border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-4 py-2"
    >
      <div
        class="flex items-center gap-1 rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] p-0.5"
      >
        <button
          type="button"
          class="rounded px-3 py-1 text-sm font-medium transition"
          :class="scope === 'shared' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="scope = 'shared'"
        >
          Shared
        </button>
        <button
          v-if="isOwner"
          type="button"
          class="rounded px-3 py-1 text-sm font-medium transition"
          :class="scope === 'private' ? 'bg-brand text-white' : 'text-muted hover:text-ink'"
          @click="scope = 'private'"
        >
          Private
        </button>
      </div>

      <div class="flex items-center gap-3">
        <button
          v-if="!readOnly && list.length > 0"
          type="button"
          class="rounded-md border border-[color:var(--color-rule)] px-2 py-1 text-sm font-medium text-muted transition hover:border-brand hover:text-ink disabled:opacity-50"
          :disabled="summarizing"
          :title="summarizeError ?? 'Ask the AI to summarize this thread'"
          @click="onSummarize"
        >
          {{ summarizing ? 'Summarizing…' : 'Summarize thread' }}
        </button>

        <p class="text-sm italic text-muted">
          <template v-if="scope === 'shared'">
            Visible to you and the {{ isOwner ? 'client' : 'freelancer' }}.
          </template>
          <template v-else>Only you can see this thread.</template>
        </p>
      </div>
    </header>

    <!-- Thread. v-auto-animate animates the *appearance* of new
         message bubbles when they're inserted by send(); ongoing
         token-stream updates within an existing bubble don't
         re-trigger because the bubble's element identity stays the
         same (only its inner content mutates). -->
    <div
      ref="threadRef"
      v-auto-animate="polished"
      class="flex flex-1 flex-col gap-3 overflow-y-auto bg-[color:var(--color-surface-2)] px-5 py-4"
    >
      <p v-if="loading && list.length === 0" class="text-md italic text-muted">Loading…</p>

      <div
        v-else-if="list.length === 0"
        class="mesh-gradient m-auto max-w-md rounded-xl ring-1 ring-[color:var(--color-rule)] p-6 text-center shadow-lg"
      >
        <p class="text-md font-medium text-ink">
          {{ scope === 'private' ? 'Private AI BOT thread' : 'Shared AI BOT thread' }}
        </p>
        <p class="mt-1 text-sm text-muted">
          AI BOT has access to this workspace's tasks, pages, and recent comments. Ask it to
          summarize the scope, point out missing details, or suggest next steps.
        </p>
      </div>

      <div v-for="msg in list" :key="msg.id" class="group/msg flex gap-2">
        <!-- Avatar. Inline SVG so the bot avatar reads as a proper
             chat-bubble-with-eyes glyph, not the noisy 🤖 emoji
             that doesn't match our dark/violet palette. The user
             chip stays a bold "Y" so the asymmetry telegraphs which
             side of the conversation you're on. -->
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
          :class="msg.role === 'assistant' ? 'gradient-brand' : 'bg-brand'"
          aria-hidden="true"
        >
          <svg
            v-if="msg.role === 'assistant'"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-4"
          >
            <path d="M21 12a8 8 0 1 1-3.07-6.32L21 4v6h-6" />
            <circle cx="9" cy="13" r="1" />
            <circle cx="15" cy="13" r="1" />
          </svg>
          <span v-else class="text-sm font-bold">Y</span>
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <!-- Author label in brand violet so it pops against the
                 vanilla body text — gives the eye an obvious anchor
                 when scrolling a long thread. -->
            <span
              class="text-sm font-semibold"
              :class="msg.role === 'assistant' ? 'text-brand' : 'text-fuchsia-400'"
            >
              {{ authorLabel(msg) }}
            </span>
            <span class="text-[10px] text-muted">{{ formatRelTime(msg.created_at) }}</span>
            <span
              v-if="isPendingAssistant(msg)"
              class="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
            >
              Thinking…
            </span>
            <span
              v-else-if="isStreamingAssistant(msg)"
              class="rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-700"
            >
              streaming…
            </span>
            <span
              v-else-if="isFailedAssistant(msg)"
              class="rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-700"
              :title="msg.error ?? ''"
            >
              Failed
            </span>

            <!-- Per-assistant-message actions, inline on the author row
                 so they sit on the same horizontal axis as the name +
                 timestamp. Hidden until hover so the chat reads cleanly,
                 revealed via group-hover. Create-tasks stays gated by
                 isOwner since clients can't write tasks anyway. -->
            <div
              v-if="msg.role === 'assistant' && msg.status === 'complete' && msg.content"
              class="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover/msg:opacity-100 focus-within:opacity-100"
            >
              <button
                type="button"
                class="flex size-6 items-center justify-center rounded text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink"
                :title="copiedId === msg.id ? 'Copied' : 'Copy message'"
                :aria-label="copiedId === msg.id ? 'Copied' : 'Copy message'"
                @click="onCopyMessage(msg)"
              >
                <svg
                  v-if="copiedId === msg.id"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3.5 text-emerald-500"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <svg
                  v-else
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3.5"
                >
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>

              <button
                v-if="!readOnly"
                type="button"
                class="flex size-6 items-center justify-center rounded text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink"
                title="Reply to this message"
                aria-label="Reply to this message"
                @click="onReplyToMessage(msg)"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3.5"
                >
                  <polyline points="9 17 4 12 9 7" />
                  <path d="M20 18v-2a4 4 0 0 0-4-4H4" />
                </svg>
              </button>

              <button
                v-if="!readOnly && isOwner"
                type="button"
                class="flex size-6 items-center justify-center rounded text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink"
                title="Create tasks from this reply"
                aria-label="Create tasks from this reply"
                @click="onOpenCreateTasks(msg)"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  class="size-3.5"
                >
                  <path d="M9 11l3 3L22 4" />
                  <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                </svg>
              </button>
            </div>
          </div>

          <!-- Naked message bodies — no card chrome, just text on the
               page. Lets the conversation read like a transcript. -->
          <p v-if="isPendingAssistant(msg)" class="mt-1 inline-flex gap-1 px-1 py-1 text-md">
            <span class="size-1.5 animate-bounce rounded-full bg-slate-400" />
            <span
              class="size-1.5 animate-bounce rounded-full bg-slate-400"
              style="animation-delay: 0.1s"
            />
            <span
              class="size-1.5 animate-bounce rounded-full bg-slate-400"
              style="animation-delay: 0.2s"
            />
          </p>
          <p v-else-if="isFailedAssistant(msg)" class="mt-1 px-1 text-md text-red-400">
            {{ msg.error || 'AI request failed.' }}
          </p>
          <!-- Assistant: render as markdown (headings, lists, code blocks
               with Shiki highlighting). The `final` prop tells the
               renderer the content has stopped streaming — when true it
               skips the incremental-batching optimizations that would
               otherwise hold off on parsing the final tokens.
               User-authored messages stay as a <pre>: they're prose,
               often multi-line, but never markdown structure. -->
          <MarkdownRender
            v-else-if="msg.role === 'assistant'"
            class="ai-markdown mt-1 px-1 text-md text-ink"
            :content="msg.content"
            :is-dark="true"
            :final="msg.status === 'complete'"
          />
          <pre
            v-else
            class="mt-1 whitespace-pre-wrap break-words px-1 font-sans text-md text-ink"
            >{{ msg.content }}</pre
          >
        </div>
      </div>
    </div>

    <!-- Composer -->
    <div
      v-if="!readOnly"
      class="flex shrink-0 flex-col gap-1 border-t border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-5 py-3"
    >
      <p v-if="sendError" class="rounded-md bg-red-50 px-2 py-1 text-sm text-red-700" role="alert">
        {{ sendError }}
      </p>
      <div class="flex items-end gap-2">
        <textarea
          ref="composerRef"
          v-model="draft"
          :placeholder="placeholder"
          rows="1"
          class="composer-textarea flex-1 resize-none rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2 text-md leading-6 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
          :disabled="sending"
          @keydown="onComposerKeydown"
        />
        <button
          type="button"
          class="btn-primary shrink-0 px-4 py-2 text-md"
          :disabled="sending || !draft.trim()"
          @click="send"
        >
          {{ sending ? '…' : 'Send' }}
        </button>
      </div>
    </div>

    <!-- Read-only footer (clients on a private thread shouldn't
         even reach this state because the tab is hidden, but
         catch-all for any future read-only client cases). -->
    <div
      v-else
      class="shrink-0 border-t border-[color:var(--color-rule)] bg-[color:var(--color-surface-2)] px-5 py-3 text-sm italic text-muted"
    >
      You can read this thread but not post.
    </div>

    <!-- Modal for the "Create tasks from this discussion" action.
         Mounted unconditionally; shows itself when open. -->
    <CreateTasksModal
      :open="createTasksOpen"
      :workspace-id="workspaceId"
      :scope="scope"
      :source-message-id="createTasksSourceId"
      @close="onCloseCreateTasks"
    />
  </div>
</template>
