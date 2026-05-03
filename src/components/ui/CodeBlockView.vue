<script setup lang="ts">
/**
 * NodeView replacing Tiptap's default codeBlock rendering with a
 * CodeMirror 6 editor. Gives us:
 *  - syntax highlighting (via the chosen language extension)
 *  - HTML auto-close-tags (`<div>` auto-completes to `</div>`)
 *  - bracket / quote matching, indentation, history, autocomplete
 *
 * v1 is HTML-flavored by default. The slash command always inserts a
 * codeBlock with no language attr; this view assumes HTML — covers
 * the user's "<div> + auto-close" case directly. Language picker can
 * come later (the CodeBlock extension already accepts a `language`
 * attr; we just don't expose UI to set it yet).
 *
 * Sync model:
 *  - On mount, seed CodeMirror's doc from node.textContent.
 *  - On every CM change, dispatch a Tiptap transaction that replaces
 *    the codeBlock's inner text with the new CM content. A `meta` flag
 *    on the transaction lets our own watcher recognize echoes and
 *    skip them (otherwise we'd loop).
 *  - On any external change to node.textContent (realtime, undo from
 *    the host editor), reset CM's doc to match.
 *
 * Keyboard / focus: stopEvent returns true for everything so CM sees
 * all keys exclusively while the user is inside the block. Escape
 * exits the block by moving Tiptap's selection past it.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { Editor } from '@tiptap/core'
import type { Node as ProseNode } from '@tiptap/pm/model'
import { EditorState } from '@codemirror/state'
import { EditorView, drawSelection, keymap, lineNumbers } from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching,
  defaultHighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { html } from '@codemirror/lang-html'
import { javascript } from '@codemirror/lang-javascript'
import { css } from '@codemirror/lang-css'

// Tiptap NodeViewProps subset we actually consume.
const props = defineProps<{
  node: ProseNode
  editor: Editor
  getPos: () => number | undefined
}>()

const containerRef = ref<HTMLElement | null>(null)
let cmView: EditorView | null = null
// Set when WE'RE the source of a Tiptap transaction so the watcher
// below ignores the echo.
let writingToTiptap = false

/**
 * Pick the CodeMirror language extension for the code block. The
 * codeBlock node carries an optional `language` attr (Tiptap's
 * default). For v1 we default to HTML — that's the case the user
 * specifically asked for and gives them auto-close-tags right away.
 */
function languageFor(lang: string | null | undefined) {
  switch ((lang ?? 'html').toLowerCase()) {
    case 'javascript':
    case 'js':
    case 'typescript':
    case 'ts':
      return javascript({ typescript: true, jsx: true })
    case 'css':
      return css()
    case 'html':
    case 'xml':
    default:
      return html({ matchClosingTags: true, autoCloseTags: true })
  }
}

/**
 * Replace the inner text of the codeBlock node with `content` via a
 * single Tiptap transaction. We compute positions from getPos() each
 * time — getPos is reactive and yields the current document position,
 * which can shift as content above the block changes.
 */
function syncToTiptap(content: string) {
  const pos = props.getPos()
  if (pos === undefined) return
  if (props.node.textContent === content) return

  writingToTiptap = true
  try {
    const editor = props.editor
    const tr = editor.state.tr
    const inside = pos + 1
    const insideEnd = pos + props.node.nodeSize - 1
    if (content.length === 0) {
      tr.delete(inside, insideEnd)
    } else {
      tr.replaceWith(inside, insideEnd, editor.state.schema.text(content))
    }
    tr.setMeta('codeBlockView', true)
    editor.view.dispatch(tr)
  } finally {
    writingToTiptap = false
  }
}

/**
 * Move Tiptap's caret out of this code block to the position just
 * before or after the block. 'after' is the common exit (Escape,
 * Mod-Enter, ArrowDown-from-last-line) and lands the caret in the
 * trailing paragraph that the TrailingNode extension guarantees
 * exists. 'before' (ArrowUp-from-first-line) lands above the block,
 * which may be another atomic block — that's fine, gap-cursor /
 * subsequent ArrowUp keeps walking up.
 */
function exitBlock(edge: 'before' | 'after'): boolean {
  const pos = props.getPos()
  if (pos === undefined) return false
  const target = edge === 'after' ? pos + props.node.nodeSize : pos
  props.editor.commands.focus(target)
  return true
}

/**
 * Click handler for the hover-revealed strips above + below the
 * block. Inserts a fresh empty paragraph at the corresponding edge
 * and focuses it, so the user never has to dig through the drag-
 * handle menu just to escape a code block. Mirrors the affordance
 * we add to ImageView for the same reason.
 */
function insertParagraphAt(edge: 'before' | 'after') {
  const pos = props.getPos()
  if (pos === undefined) return
  const target = edge === 'after' ? pos + props.node.nodeSize : pos
  props.editor
    .chain()
    .insertContentAt(target, { type: 'paragraph' })
    .focus(target + 1)
    .run()
}

onMounted(() => {
  if (!containerRef.value) return

  const state = EditorState.create({
    doc: props.node.textContent ?? '',
    extensions: [
      lineNumbers(),
      drawSelection(),
      history(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      autocompletion(),
      syntaxHighlighting(defaultHighlightStyle),
      languageFor(props.node.attrs?.language),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        indentWithTab,
        // Escape, ArrowDown at last line, ArrowUp at first line, and
        // Mod-Enter all exit the code block by moving Tiptap's caret
        // past the appropriate edge. Without these, a doc that ends
        // in a code block is a one-way trip — there's no way to
        // escape downward without grabbing the mouse. Mod-Enter
        // specifically handles "I'm done coding, give me a paragraph
        // to keep writing" — the canonical Notion / VS Code pattern.
        // Trailing-paragraph extension on the Tiptap side guarantees
        // the down-exit lands on a writable paragraph.
        {
          key: 'Escape',
          run: () => exitBlock('after'),
        },
        {
          key: 'ArrowDown',
          run: (view) => {
            const sel = view.state.selection
            const lastLine = view.state.doc.lines
            const cursorLine = view.state.doc.lineAt(sel.main.head).number
            if (cursorLine !== lastLine) return false
            return exitBlock('after')
          },
        },
        {
          key: 'ArrowUp',
          run: (view) => {
            const sel = view.state.selection
            const cursorLine = view.state.doc.lineAt(sel.main.head).number
            if (cursorLine !== 1) return false
            return exitBlock('before')
          },
        },
        {
          key: 'Mod-Enter',
          run: () => exitBlock('after'),
        },
      ]),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return
        if (writingToTiptap) return
        syncToTiptap(u.state.doc.toString())
      }),
      // Dark theme — code blocks should pop visually as their own
      // surface, distinct from the page canvas. Colors picked to
      // pair with the slate-900 wrapper background.
      EditorView.theme(
        {
          '&': {
            fontSize: '13px',
            backgroundColor: 'transparent',
            color: '#e2e8f0',
          },
          '.cm-content': {
            fontFamily:
              'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
            padding: '10px 0',
            caretColor: '#e2e8f0',
          },
          '.cm-gutters': {
            backgroundColor: '#020617',
            color: '#64748b',
            border: 'none',
            borderRight: '1px solid #1e293b',
          },
          '.cm-activeLineGutter': {
            backgroundColor: '#0f172a',
            color: '#cbd5e1',
          },
          '.cm-activeLine': {
            backgroundColor: 'rgba(148, 163, 184, 0.07)',
          },
          '.cm-cursor': { borderLeftColor: '#e2e8f0' },
          '.cm-selectionBackground, ::selection': { backgroundColor: '#334155 !important' },
          '.cm-matchingBracket': {
            backgroundColor: 'rgba(148, 163, 184, 0.15)',
            color: '#facc15',
          },
          '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
            backgroundColor: '#334155',
            color: '#fff',
          },
          '.cm-tooltip.cm-tooltip-autocomplete': {
            backgroundColor: '#0f172a',
            border: '1px solid #1e293b',
            color: '#e2e8f0',
          },
          '&.cm-focused': { outline: 'none' },
        },
        { dark: true },
      ),
    ],
  })

  cmView = new EditorView({
    state,
    parent: containerRef.value,
  })
})

onBeforeUnmount(() => {
  cmView?.destroy()
  cmView = null
})

// External-source updates (realtime, undo) — push back into CM if
// they truly differ from CM's view, otherwise we'd be fighting
// ourselves on every keystroke.
//
// The hasFocus guard fixes the "text disappears mid-typing" bug:
// without it, the user types in CM → syncToTiptap commits the new
// content to ProseMirror → debounced page save → realtime echo
// brings back a stale version of node.textContent → this watcher
// pushes that stale version back into CM, wiping the in-flight
// keystrokes. If CM has focus the user is actively typing here, so
// we trust the local state and skip the external sync. The brief
// window where local + remote differ resolves on next blur.
watch(
  () => props.node.textContent,
  (next) => {
    if (!cmView) return
    if (writingToTiptap) return
    if (cmView.hasFocus) return
    const current = cmView.state.doc.toString()
    if (current === next) return
    cmView.dispatch({
      changes: { from: 0, to: cmView.state.doc.length, insert: next ?? '' },
    })
  },
)
</script>

<template>
  <!-- Outer wrapper carries the my-3 spacing + the click-strip
       affordances above and below. The block itself (slate-950
       chrome) is the inner div so the strips can sit visibly above
       / below it without disturbing the existing visual weight. -->
  <NodeViewWrapper as="div" class="my-3" :contenteditable="false">
    <!-- Top click strip — hover reveals a brand-tinted hairline so
         the user discovers it; click inserts a paragraph above the
         block and focuses there. Always rendered (not editable-only)
         since users in any role might want to slide a note in
         without going through the drag-handle menu. -->
    <div
      class="group/edge flex h-2 cursor-text items-center"
      :title="'Click to insert a line above'"
      @click.stop="insertParagraphAt('before')"
    >
      <span
        aria-hidden="true"
        class="block h-px w-full origin-center scale-y-0 bg-[color:var(--color-brand)] opacity-0 transition group-hover/edge:scale-y-100 group-hover/edge:opacity-50"
      />
    </div>

    <div
      class="overflow-hidden rounded-lg border border-slate-800 bg-slate-950 shadow-md ring-1 ring-[color:var(--color-brand)]/10"
    >
      <div ref="containerRef" />
    </div>

    <!-- Bottom click strip — same as top, mirrors below. -->
    <div
      class="group/edge flex h-2 cursor-text items-center"
      :title="'Click to insert a line below'"
      @click.stop="insertParagraphAt('after')"
    >
      <span
        aria-hidden="true"
        class="block h-px w-full origin-center scale-y-0 bg-[color:var(--color-brand)] opacity-0 transition group-hover/edge:scale-y-100 group-hover/edge:opacity-50"
      />
    </div>
  </NodeViewWrapper>
</template>
