import { Node, mergeAttributes } from '@tiptap/core'
import { VueNodeViewRenderer, type NodeViewProps } from '@tiptap/vue-3'
import type { Component } from 'vue'
import ImageView from '@/components/ui/ImageView.vue'

/**
 * Block image node. Two source modes are stored in the same node:
 *   - external `src` (paste-a-URL flow)
 *   - internal `storagePath` (workspace-files bucket upload)
 *
 * The NodeView resolves storagePath to a fresh signed URL at render
 * time, so a doc that's days old still shows the image when its
 * previous URL would have long since expired. External `src` is
 * rendered as-is.
 *
 * Storage shape (Tiptap JSON):
 *   { type: 'image', attrs: { src, storagePath, alt } }
 *
 * Storage shape (HTML / parseHTML):
 *   <img data-image src="…" data-storage-path="…" alt="…" />
 */
export const ImageNode = Node.create({
  name: 'image',
  group: 'block',
  inline: false,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('src'),
        renderHTML: (attrs: { src: string | null }) => (attrs.src ? { src: attrs.src } : {}),
      },
      storagePath: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-storage-path'),
        renderHTML: (attrs: { storagePath: string | null }) =>
          attrs.storagePath ? { 'data-storage-path': attrs.storagePath } : {},
      },
      alt: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('alt'),
        renderHTML: (attrs: { alt: string | null }) => (attrs.alt ? { alt: attrs.alt } : {}),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'img[data-image]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes({ 'data-image': '' }, HTMLAttributes)]
  },

  addNodeView() {
    return VueNodeViewRenderer(ImageView as unknown as Component<NodeViewProps>)
  },
})
