<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Mention from '@tiptap/extension-mention'
import { useMembersStore, type WorkspaceMember } from '@/stores/members'
import MentionList from '@/components/comments/MentionList.vue'

/**
 * Generic Tiptap-backed rich editor.
 *
 * v-model is the document JSON (whatever Tiptap calls `JSONContent` —
 * we accept it as `object | null` to keep types loose; Tiptap validates
 * at runtime).
 *
 * Used in two places: task descriptions (Phase 2 §4.5) and comment bodies
 * (Phase 2 §4.7). Same component, same toolbar.
 */
// withDefaults is required for boolean props because Vue 3 coerces a
// missing boolean prop to `false`, not `undefined` — so a plain
// `editable?: boolean` declaration would default to false. That bit us
// once: the editor mounted with contenteditable="false" and silently
// refused input.
const props = withDefaults(
  defineProps<{
    modelValue: object | null
    placeholder?: string
    editable?: boolean
    /** Hide the toolbar — useful for read-only views or compact composers. */
    minimal?: boolean
    /** When set, enables @mentions powered by the workspace_members RPC.
     * Required for the comment composer; not needed for read-only renders. */
    workspaceId?: string
  }>(),
  {
    editable: true,
    minimal: false,
    placeholder: 'Write something…',
    workspaceId: undefined,
  },
)

const emit = defineEmits<{ 'update:modelValue': [value: object] }>()

// Editable mode gets a generous click target (min-h-[8rem]) so it's
// obvious you can type in there. Read-only mode (rendering a comment or
// preview) hugs the content height — no min-h, smaller padding.
const contentClass = computed(() =>
  props.editable
    ? 'min-h-[8rem] cursor-text px-3 py-2 text-sm text-ink focus:outline-none'
    : 'px-3 py-2 text-sm text-ink focus:outline-none',
)

// ---------- @mention popup state ----------
// Only used when props.workspaceId is set. The Tiptap Mention extension
// drives this via its `suggestion` callbacks; we render the popup
// ourselves with a Teleport + MentionList component.
const members = useMembersStore()
const mentionItems = ref<WorkspaceMember[]>([])
const mentionOpen = ref(false)
const mentionPos = ref<{ top: number; left: number }>({ top: 0, left: 0 })
const mentionListRef = ref<InstanceType<typeof MentionList> | null>(null)
// Tiptap calls .command() to insert the mention. We capture it here
// so MentionList can call it when the user picks an item.
const mentionCommand = shallowRef<((attrs: { id: string; label: string }) => void) | null>(null)

// Build the extensions array.
//
// IMPORTANT: Mention is registered ALWAYS, not just when workspaceId is
// set. Reason: read-only renderings of saved comments (CommentItem) need
// the `mention` node in the schema to parse the stored Tiptap doc —
// otherwise Tiptap strips unknown nodes when calling setContent, which
// previously caused mentioned comments to render empty.
//
// The `suggestion` callbacks (the @-popup behavior) ARE conditional on
// workspaceId — that's the only piece that needs the member list and
// the popup chrome. Read-only views just need schema registration.
//
// Tiptap mixes Extensions (StarterKit, Placeholder) and Nodes (Mention)
// in the same array. Typed as any[] because the union type is awkward
// and Tiptap accepts both at runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mentionConfig: any = {
  HTMLAttributes: { class: 'asb-mention' },
  // What to render when serializing back to text (for emails, etc.).
  // Tiptap stores both id (user_id or email) and label (display name).
  renderText({ node }: { node: { attrs: { id?: string; label?: string } } }) {
    return `@${node.attrs.label ?? node.attrs.id}`
  },
}

if (props.workspaceId) {
  // Make sure the member list is loaded before someone tries to mention.
  members.loadByWorkspace(props.workspaceId)

  mentionConfig.suggestion = {
    char: '@',
    // Synchronous filter — relies on members.search returning fast
    // from the in-memory cache loaded above.
    items: ({ query }: { query: string }) => {
      if (!props.workspaceId) return []
      return members.search(props.workspaceId, query, 5)
    },
    // Tiptap calls these four callbacks during the lifecycle of one
    // mention attempt: start typing → updates → keypresses → exit.
    // The componentProps shapes come from the Tiptap suggestion plugin
    // and don't have stable exported types — `unknown` lets us narrow
    // safely at the use sites.
    render: () => ({
      onStart: (cp: unknown) => {
        const p = cp as {
          items: WorkspaceMember[]
          command: typeof mentionCommand.value
          clientRect?: () => DOMRect | null
        }
        mentionItems.value = p.items
        mentionCommand.value = p.command
        updateMentionPos(p.clientRect)
        mentionOpen.value = true
      },
      onUpdate: (cp: unknown) => {
        const p = cp as {
          items: WorkspaceMember[]
          command: typeof mentionCommand.value
          clientRect?: () => DOMRect | null
        }
        mentionItems.value = p.items
        mentionCommand.value = p.command
        updateMentionPos(p.clientRect)
      },
      onKeyDown: (cp: unknown) => {
        const p = cp as { event: KeyboardEvent }
        // Escape closes the popup without inserting.
        if (p.event.key === 'Escape') {
          mentionOpen.value = false
          return true
        }
        // Defer arrow keys / Enter / Tab to the list component.
        return mentionListRef.value?.onKeyDown(p.event) ?? false
      },
      onExit: () => {
        mentionOpen.value = false
        mentionItems.value = []
        mentionCommand.value = null
      },
    }),
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const extensions: any[] = [
  StarterKit,
  Placeholder.configure({ placeholder: props.placeholder }),
  Mention.configure(mentionConfig),
]

function updateMentionPos(rect: (() => DOMRect | null) | null | undefined) {
  if (!rect) return
  const r = rect()
  if (!r) return
  // Position the popup just below the @ caret.
  mentionPos.value = {
    top: r.bottom + 4,
    left: r.left,
  }
}

const editor = useEditor({
  content: props.modelValue ?? undefined,
  editable: props.editable,
  extensions,
  editorProps: {
    attributes: {
      class: contentClass.value,
    },
  },
  onUpdate: ({ editor }) => {
    emit('update:modelValue', editor.getJSON())
  },
})

// Keep the rendered class in sync when editable flips (e.g. preview mode).
watch(contentClass, (next) => {
  editor.value?.setOptions({ editorProps: { attributes: { class: next } } })
})

// Keep editor in sync if parent swaps the bound value (e.g. switching tasks).
watch(
  () => props.modelValue,
  (next) => {
    if (!editor.value) return
    const current = editor.value.getJSON()
    // Skip if unchanged — avoids stomping cursor position during user typing.
    if (JSON.stringify(current) === JSON.stringify(next)) return
    editor.value.commands.setContent(next ?? '', { emitUpdate: false })
  },
)

watch(
  () => props.editable,
  (next) => editor.value?.setEditable(next),
)

onBeforeUnmount(() => editor.value?.destroy())

// Expose the editor instance + a couple of helpers so parents that need
// imperative control (e.g. comment composers reading the doc on submit
// and clearing on success) can bypass the v-model round-trip.
defineExpose({
  /** Current document as JSON. Returns null if the editor isn't mounted yet. */
  getJSON: () => editor.value?.getJSON() ?? null,
  /** True if the editor has no meaningful content (empty doc / single empty paragraph). */
  isEmpty: () => editor.value?.isEmpty ?? true,
  /** Clear and reset to an empty paragraph. */
  clear: () => editor.value?.commands.clearContent(true),
  /** Move focus into the editor. */
  focus: () => editor.value?.commands.focus(),
})

// Toolbar handlers — `editor.value` may be null for one tick during mount.
function toggleBold() {
  editor.value?.chain().focus().toggleBold().run()
}
function toggleItalic() {
  editor.value?.chain().focus().toggleItalic().run()
}
function toggleStrike() {
  editor.value?.chain().focus().toggleStrike().run()
}
function toggleCode() {
  editor.value?.chain().focus().toggleCode().run()
}
function toggleHeading(level: 1 | 2 | 3) {
  editor.value?.chain().focus().toggleHeading({ level }).run()
}
function toggleBulletList() {
  editor.value?.chain().focus().toggleBulletList().run()
}
function toggleOrderedList() {
  editor.value?.chain().focus().toggleOrderedList().run()
}
function toggleBlockquote() {
  editor.value?.chain().focus().toggleBlockquote().run()
}

const BTN_BASE =
  'min-w-7 rounded px-2 py-1 text-xs text-muted transition hover:bg-slate-100 hover:text-ink'
const BTN_ACTIVE = 'bg-brand/10 text-brand hover:bg-brand/15'
</script>

<template>
  <div class="flex flex-col overflow-hidden rounded-lg border border-slate-300 bg-white">
    <!-- Toolbar -->
    <div
      v-if="!minimal && editor"
      class="flex flex-wrap gap-0.5 border-b border-slate-200 px-2 py-1.5"
    >
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('bold') && BTN_ACTIVE]"
        title="Bold (Ctrl+B)"
        @click="toggleBold"
      >
        <span class="font-bold">B</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('italic') && BTN_ACTIVE]"
        title="Italic (Ctrl+I)"
        @click="toggleItalic"
      >
        <span class="italic">I</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('strike') && BTN_ACTIVE]"
        title="Strikethrough"
        @click="toggleStrike"
      >
        <span class="line-through">S</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('code') && BTN_ACTIVE]"
        title="Inline code"
        @click="toggleCode"
      >
        <span class="font-mono text-[11px]">{ }</span>
      </button>

      <span aria-hidden="true" class="mx-1 w-px self-stretch bg-slate-200" />

      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('heading', { level: 1 }) && BTN_ACTIVE]"
        title="Heading 1"
        @click="toggleHeading(1)"
      >
        H1
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('heading', { level: 2 }) && BTN_ACTIVE]"
        title="Heading 2"
        @click="toggleHeading(2)"
      >
        H2
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('heading', { level: 3 }) && BTN_ACTIVE]"
        title="Heading 3"
        @click="toggleHeading(3)"
      >
        H3
      </button>

      <span aria-hidden="true" class="mx-1 w-px self-stretch bg-slate-200" />

      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('bulletList') && BTN_ACTIVE]"
        title="Bullet list"
        @click="toggleBulletList"
      >
        •
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('orderedList') && BTN_ACTIVE]"
        title="Numbered list"
        @click="toggleOrderedList"
      >
        1.
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('blockquote') && BTN_ACTIVE]"
        title="Quote"
        @click="toggleBlockquote"
      >
        ❝
      </button>
    </div>

    <!-- Only mount EditorContent once the editor instance exists.
         Tiptap v3's useEditor returns a ShallowRef<Editor | undefined>;
         binding null/undefined to EditorContent at first render seems to
         leave it in a non-interactive state on some setups. -->
    <EditorContent v-if="editor" :editor="editor" />
    <div v-else class="min-h-[8rem] cursor-text px-3 py-2 text-sm italic text-muted">
      Loading editor…
    </div>
  </div>

  <!-- @mention popup. Teleported to body so it isn't clipped by the
       editor's overflow-hidden. Position is fixed coordinates from the
       caret rect so it follows scrolling within the drawer. -->
  <Teleport to="body">
    <div
      v-if="mentionOpen && mentionCommand"
      class="fixed z-50"
      :style="{ top: `${mentionPos.top}px`, left: `${mentionPos.left}px` }"
    >
      <MentionList ref="mentionListRef" :items="mentionItems" :command="mentionCommand" />
    </div>
  </Teleport>
</template>

<style scoped>
/* Tailwind v4 doesn't expose utilities to @apply inside scoped styles
   without an @reference directive. We use Tailwind classes directly in
   the template (.rich-btn / .is-active are also Tailwind), and only
   keep the Tiptap placeholder rule here — it targets a node we don't
   own (added by the @tiptap/extension-placeholder extension). */
:deep(.tiptap p.is-editor-empty:first-child::before) {
  color: #94a3b8;
  content: attr(data-placeholder);
  float: left;
  height: 0;
  pointer-events: none;
}

/* Mention chip rendering. The Mention extension wraps each mention in
   a <span data-type="mention"> with our HTMLAttributes class. */
:deep(.asb-mention) {
  background: #ede9fe;
  color: #6d28d9;
  border-radius: 9999px;
  padding: 1px 6px;
  font-weight: 500;
  white-space: nowrap;
}
</style>
