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
        // Escape exits the block by moving Tiptap's caret just past it.
        {
          key: 'Escape',
          run: () => {
            const pos = props.getPos()
            if (pos === undefined) return false
            const after = pos + props.node.nodeSize
            props.editor.commands.focus(after)
            return true
          },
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
watch(
  () => props.node.textContent,
  (next) => {
    if (!cmView) return
    if (writingToTiptap) return
    const current = cmView.state.doc.toString()
    if (current === next) return
    cmView.dispatch({
      changes: { from: 0, to: cmView.state.doc.length, insert: next ?? '' },
    })
  },
)
</script>

<template>
  <!-- Wrapper background is intentionally darker than --color-surface
       (the page canvas) so a code block reads as a stepped-deeper
       zone, not a flat continuation of the page. slate-950 + a
       subtle brand-tinted top edge gives the block visual weight. -->
  <NodeViewWrapper
    as="div"
    class="my-3 overflow-hidden rounded-lg border border-slate-800 bg-slate-950 shadow-md ring-1 ring-[color:var(--color-brand)]/10"
    :contenteditable="false"
  >
    <div ref="containerRef" />
  </NodeViewWrapper>
</template>
