<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'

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
  }>(),
  {
    editable: true,
    minimal: false,
    placeholder: 'Write something…',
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

const editor = useEditor({
  content: props.modelValue ?? undefined,
  editable: props.editable,
  extensions: [StarterKit, Placeholder.configure({ placeholder: props.placeholder })],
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
</style>
