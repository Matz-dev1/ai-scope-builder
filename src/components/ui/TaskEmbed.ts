import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer, type NodeViewProps } from '@tiptap/vue-3'
import type { Component } from 'vue'
import TaskEmbedView from '@/components/ui/TaskEmbedView.vue'

/**
 * Block-level node that embeds the workspace's tasks board inside a
 * page — Notion's "linked database" pattern. Read-only render: the
 * board is a window into the canonical tasks data, not a copy.
 *
 * Storage shape (Tiptap JSON):
 *   { type: 'taskEmbed', attrs: { workspaceId: '<uuid>' } }
 *
 * Storage shape (HTML / parseHTML):
 *   <div data-task-embed data-workspace-id="<uuid>"></div>
 *
 * `atom: true` keeps the cursor from being able to enter the embed —
 * users select it as a single block, can backspace it out, but can't
 * type inside it.
 */
export const TaskEmbed = Node.create({
  name: 'taskEmbed',
  group: 'block',
  inline: false,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      workspaceId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-workspace-id'),
        renderHTML: (attrs: { workspaceId: string | null }) =>
          attrs.workspaceId ? { 'data-workspace-id': attrs.workspaceId } : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-task-embed]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-task-embed': '' }, HTMLAttributes)]
  },

  addNodeView() {
    // TaskEmbedView only consumes node.attrs; same NodeViewProps cast
    // story as PageLink.
    return VueNodeViewRenderer(TaskEmbedView as unknown as Component<NodeViewProps>)
  },
})
