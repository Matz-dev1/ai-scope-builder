import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer, type NodeViewProps } from '@tiptap/vue-3'
import type { Component } from 'vue'
import TodoItemView from '@/components/ui/TodoItemView.vue'

/**
 * Custom checkbox / to-do block — single block node, NO list+item
 * nesting.
 *
 * Why custom (third attempt — keeping the lesson notes):
 *   We tried Tiptap's TaskList + TaskItem several ways. Each attempt
 *   hit a different problem:
 *     - The slash handler couldn't reliably toggle a task list from
 *       a paragraph due to UEditor / handler-pipeline issues.
 *     - With TaskItem's `defining: true`, ProseMirror's split/insert
 *       algorithm replaced the host block when same-type content
 *       was inserted at an interior position (the "creating a new
 *       todo replaces the previous" bug).
 *     - Native <input type="checkbox"> click + Vue's :checked
 *       binding raced with NodeView re-renders, leaving the visual
 *       state out of sync with node.attrs.checked.
 *     - The `.page-prose ul[data-type='taskList']` CSS only applied
 *       in bare mode, so inline editors got broken default rendering.
 *
 * This rewrite avoids ALL of those by:
 *   - Single block node (no list/item nesting; no schema dance)
 *   - `defining: false` (default) — Enter behaves like a paragraph
 *   - Vue-controlled <button role="checkbox"> (no native input) —
 *     single source of truth: tick is rendered iff node.attrs.checked
 *   - Class-based CSS (`.todo-item` + `data-checked` attr) styled
 *     in main.css; no scoped/page-prose dependency
 *
 * Schema:
 *   { type: 'todoItem', attrs: { checked: boolean }, content: inline* }
 *
 * Storage shape (HTML):
 *   <div data-type="todo-item" data-checked="true|false">…</div>
 */
export const TodoItem = Node.create({
  name: 'todoItem',
  group: 'block',
  content: 'inline*',

  addAttributes() {
    return {
      checked: {
        default: false,
        // keepOnSplit: false → when Enter splits a checked todoItem,
        // the NEW item created after the cursor starts unchecked.
        // Otherwise the user gets a chain of pre-checked items
        // when they hit Enter at the end of a completed task.
        keepOnSplit: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-checked') === 'true',
        renderHTML: (attrs: { checked: boolean }) => ({
          'data-checked': attrs.checked ? 'true' : 'false',
        }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="todo-item"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'todo-item' }), 0]
  },

  addNodeView() {
    return VueNodeViewRenderer(TodoItemView as unknown as Component<NodeViewProps>)
  },

  addCommands() {
    return {
      // Slash handler calls this. setNode preserves any inline
      // content the host block already had — typing /todo on a
      // paragraph that has text in front of "/todo" keeps that text
      // in the new todoItem.
      setTodoItem:
        (attrs: { checked?: boolean } = {}) =>
        ({ commands }: { commands: { setNode: (name: string, attrs?: object) => boolean } }) =>
          commands.setNode('todoItem', { checked: false, ...attrs }),
    } as Record<string, unknown>
  },

  addKeyboardShortcuts() {
    return {
      // Notion's Mod-Shift-9 toggles task list.
      'Mod-Shift-9': ({ editor }) => {
        const isActive = editor.isActive(this.name)
        if (isActive) return editor.chain().focus().setNode('paragraph').run()
        return editor.chain().focus().setNode(this.name).run()
      },
      // Enter behaviour:
      //   - EMPTY todoItem  → exit back to a paragraph (Notion: empty
      //                       checkbox + Enter = leave the list)
      //   - NON-EMPTY       → split at cursor, create a new SAME-TYPE
      //                       todoItem after, caret lands in it. The
      //                       `keepOnSplit: false` on the checked attr
      //                       ensures the new one starts unchecked.
      // We override explicitly (instead of falling through to the
      // default splitBlock) because Tiptap's default Enter on an
      // inline-content node sometimes produces a paragraph instead
      // of a same-type clone, depending on schema's contentMatch
      // resolution. splitBlock + an explicit setNode keeps the chain
      // in todoItem-land deterministically.
      Enter: ({ editor }) => {
        if (!editor.isActive(this.name)) return false
        const { $from } = editor.state.selection
        if ($from.parent.content.size === 0) {
          return editor.chain().focus().setNode('paragraph').run()
        }
        return editor.chain().focus().splitBlock().setNode(this.name, { checked: false }).run()
      },
    }
  },
})
