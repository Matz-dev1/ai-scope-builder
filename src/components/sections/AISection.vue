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
import CreateTasksModal from '@/components/sections/CreateTasksModal.vue'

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
  if (msg.role === 'assistant') return 'AI'
  return 'You'
}

const isPendingAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'pending'
const isStreamingAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'streaming'
const isFailedAssistant = (m: AiMessage) => m.role === 'assistant' && m.status === 'failed'

const placeholder = computed(() => {
  if (props.readOnly) return 'Read-only view…'
  if (sending.value) return 'Sending…'
  return scope.value === 'private'
    ? 'Ask the AI privately… (Cmd/Ctrl+Enter to send)'
    : 'Ask the AI… (Cmd/Ctrl+Enter to send)'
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

    <!-- Thread -->
    <div
      ref="threadRef"
      class="flex flex-1 flex-col gap-3 overflow-y-auto bg-[color:var(--color-surface-2)] px-5 py-4"
    >
      <p v-if="loading && list.length === 0" class="text-md italic text-muted">Loading…</p>

      <div
        v-else-if="list.length === 0"
        class="mesh-gradient m-auto max-w-md rounded-xl ring-1 ring-[color:var(--color-rule)] p-6 text-center shadow-lg"
      >
        <p class="text-md font-medium text-ink">
          {{ scope === 'private' ? 'Private AI thread' : 'Shared AI thread' }}
        </p>
        <p class="mt-1 text-sm text-muted">
          The AI has access to this workspace's tasks, pages, and recent comments. Ask it to
          summarize the scope, point out missing details, or suggest next steps.
        </p>
      </div>

      <div v-for="msg in list" :key="msg.id" class="flex gap-2">
        <span
          class="flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
          :class="msg.role === 'assistant' ? 'bg-slate-700' : 'bg-brand'"
          aria-hidden="true"
        >
          {{ msg.role === 'assistant' ? '🤖' : 'Y' }}
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold text-ink">{{ authorLabel(msg) }}</span>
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
          </div>

          <!-- Pending placeholder = animated dots -->
          <p
            v-if="isPendingAssistant(msg)"
            class="mt-1 inline-flex gap-1 rounded-md bg-[color:var(--color-surface)] px-3 py-2 text-md text-muted shadow-sm ring-1 ring-[color:var(--color-rule)]"
          >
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
          <p
            v-else-if="isFailedAssistant(msg)"
            class="mt-1 rounded-md bg-red-50 px-3 py-2 text-md text-red-700 shadow-sm ring-1 ring-red-200"
          >
            {{ msg.error || 'AI request failed.' }}
          </p>
          <pre
            v-else
            class="mt-1 whitespace-pre-wrap break-words rounded-md bg-[color:var(--color-surface)] px-3 py-2 font-sans text-md text-ink shadow-sm ring-1 ring-[color:var(--color-rule)]"
            >{{ msg.content }}</pre
          >

          <!-- Per-assistant-message actions: only on a completed assistant
               row, owner-only (clients shouldn't be creating tasks). -->
          <div
            v-if="
              !readOnly &&
              isOwner &&
              msg.role === 'assistant' &&
              msg.status === 'complete' &&
              msg.content
            "
            class="mt-1.5 flex gap-1.5"
          >
            <button
              type="button"
              class="rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-2 py-0.5 text-[11px] font-medium text-muted transition hover:border-brand hover:text-ink"
              @click="onOpenCreateTasks(msg)"
            >
              + Create tasks
            </button>
          </div>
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
          rows="2"
          class="min-h-[3rem] flex-1 resize-y rounded-md border border-[color:var(--color-rule)] bg-[color:var(--color-surface)] px-3 py-2 text-md outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-default disabled:opacity-60"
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
