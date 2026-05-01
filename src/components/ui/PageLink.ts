import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer, type NodeViewProps } from '@tiptap/vue-3'
import type { Component } from 'vue'
import PageLinkChip from '@/components/ui/PageLinkChip.vue'

/**
 * Inline atomic node referencing another page in the same workspace.
 *
 * Rendered as a chip via PageLinkChip.vue (NodeView). The chip looks
 * up the linked page's title from the pages store at render time, so
 * renaming the target page updates every link to it without rewriting
 * the host page's stored doc.
 *
 * Storage shape (Tiptap JSON):
 *   { type: 'pageLink', attrs: { pageId: '<uuid>' } }
 *
 * Storage shape (HTML / parseHTML):
 *   <span data-page-link data-page-id="<uuid>"></span>
 *
 * The node is `inline + atom` so it behaves like an emoji or a
 * mention — uncuttable, single backspace deletes the whole chip.
 */
export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      pageId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-page-id'),
        renderHTML: (attrs: { pageId: string | null }) =>
          attrs.pageId ? { 'data-page-id': attrs.pageId } : {},
      },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-page-link]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-page-link': '' }, HTMLAttributes)]
  },

  addNodeView() {
    // PageLinkChip only consumes node.attrs; the rest of NodeViewProps
    // (decorations, selected, updateAttributes, …) is ignored. The
    // cast keeps the component free of NodeView boilerplate without
    // sacrificing type safety where it matters.
    return VueNodeViewRenderer(PageLinkChip as unknown as Component<NodeViewProps>)
  },
})
