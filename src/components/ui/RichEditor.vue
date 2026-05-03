<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { useEditor, EditorContent, VueNodeViewRenderer, type NodeViewProps } from '@tiptap/vue-3'
import { Fragment as PMFragment, type Node as ProseNode } from '@tiptap/pm/model'
import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { Component } from 'vue'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import Mention from '@tiptap/extension-mention'
import CodeBlock from '@tiptap/extension-code-block'
import { TodoItem } from '@/components/ui/TodoItem'
import Underline from '@tiptap/extension-underline'
import Highlight from '@tiptap/extension-highlight'
import Link from '@tiptap/extension-link'
import { DragHandle } from '@tiptap/extension-drag-handle-vue-3'
// Note: tried defineAsyncComponent for CodeBlockView to drop ~170 kB
// gzip from the workspace chunk. ProseMirror's NodeView lifecycle
// (and the DragHandle plugin's anchoring) doesn't tolerate the
// placeholder→real component swap that async-component introduces —
// the editor went weird (drag-drop dead, navigation jittery) after
// re-mount. Reverted to a static import; the size cost is the
// price of editor stability.
import CodeBlockView from '@/components/ui/CodeBlockView.vue'
import { useMembersStore, type WorkspaceMember } from '@/stores/members'
import { usePagesStore } from '@/stores/pages'
import MentionList from '@/components/comments/MentionList.vue'
import SlashMenu from '@/components/ui/SlashMenu.vue'
import { PageLink } from '@/components/ui/PageLink'
import { TaskEmbed } from '@/components/ui/TaskEmbed'
import { ImageNode } from '@/components/ui/ImageNode'
import { SlashCommand, SLASH_ITEMS, type SlashItem } from '@/components/ui/SlashCommand'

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
    /** Page-canvas mode. Drops the bordered-card chrome, applies Notion-
     * style prose typography, and lets the content fill its parent.
     * Used by the Pages section for full-page rich-doc editing. */
    bare?: boolean
    /** When set, enables @mentions powered by the workspace_members RPC.
     * Required for the comment composer; not needed for read-only renders. */
    workspaceId?: string
    /** Page hosting this editor (page-canvas mode only). When set, enables
     * the "Subpage" slash command — new pages it creates are parented to
     * this id. Without it, Subpage falls back to creating a root page. */
    parentPageId?: string
    /** What an /image upload should attach to. 'page' for pages,
     * 'task' for task descriptions; together with uploadParentId
     * decides files.parent_type / parent_id. Without these, /image
     * still allows pasting a URL but rejects file uploads. */
    uploadParentType?: 'page' | 'task'
    uploadParentId?: string
  }>(),
  {
    editable: true,
    minimal: false,
    bare: false,
    placeholder: 'Write something…',
    workspaceId: undefined,
    parentPageId: undefined,
    uploadParentType: undefined,
    uploadParentId: undefined,
  },
)

// Inject-key for the image-upload context. Exported as a module-level
// symbol so the consumer (ImageView) can reference the same key
// without stringly-typing it.
provide(
  'asbImageUploadContext',
  computed(() => {
    if (!props.workspaceId || !props.uploadParentType || !props.uploadParentId) return null
    return {
      workspaceId: props.workspaceId,
      parentType: props.uploadParentType,
      parentId: props.uploadParentId,
    }
  }),
)

const emit = defineEmits<{ 'update:modelValue': [value: object] }>()

// Editable mode gets a generous click target (min-h-[8rem]) so it's
// obvious you can type in there. Read-only mode (rendering a comment or
// preview) hugs the content height — no min-h, smaller padding.
//
// Bare (page-canvas) mode replaces both: the page-prose class drives
// Notion-style typography defined in the scoped <style> below, and the
// editor stretches to fill its parent.
const contentClass = computed(() => {
  if (props.bare) {
    // Page editor body uses text-sm (14px after the type-scale
    // rename) — feels closest to a comfortable docs-app reading
    // size at the page-canvas's wide measure. Headings keep their
    // explicit sizes from the page-prose styles below.
    return 'page-prose flex-1 cursor-text px-0 py-0 text-sm text-ink focus:outline-none'
  }
  return props.editable
    ? 'min-h-[8rem] cursor-text px-3 py-2 text-md text-ink focus:outline-none'
    : 'px-3 py-2 text-md text-ink focus:outline-none'
})

// Outer wrapper switches between the original bordered card and a flat
// canvas wrapper for page mode.
const wrapperClass = computed(() =>
  props.bare
    ? 'flex flex-1 flex-col'
    : 'flex flex-col overflow-hidden rounded-lg border border-[color:var(--color-rule)] bg-[color:var(--color-surface)]',
)

// Toolbar styling. In bare mode it becomes a soft bar with no card
// border below; the regular mode keeps its dividing border.
const toolbarClass = computed(() =>
  props.bare
    ? 'flex flex-wrap gap-0.5 px-0 py-1.5'
    : 'flex flex-wrap gap-0.5 border-b border-[color:var(--color-rule)] px-2 py-1.5',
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

// ---------- slash command popup state (page-canvas only) ----------
// Mirrors the mention popup but triggered on `/` and inserts blocks
// rather than mention nodes. Only mounted in bare mode — comment
// composers / task descriptions stay slash-free to avoid surprising
// users who just want to type a literal slash.
const slashItems = ref<SlashItem[]>([])
const slashOpen = ref(false)
const slashPos = ref<{ top: number; left: number }>({ top: 0, left: 0 })
const slashListRef = ref<InstanceType<typeof SlashMenu> | null>(null)
const slashCommand = shallowRef<((item: SlashItem) => void) | null>(null)

/**
 * Anchor the floating popup (slash menu, mention list) to a caret
 * rect, flipping above the caret when there isn't enough room below
 * to fit the menu without clipping the viewport. We don't measure
 * the actual menu (it isn't rendered yet on first call) — instead
 * we use a conservative ~280px estimate that matches our menus
 * (slash: 8 items × ~30px + padding; mention: same shape). 16px
 * margin from the viewport edge keeps the menu off the very bottom.
 *
 * Returns the resolved {top, left} so callers can assign to either
 * slashPos or mentionPos.
 */
const POPUP_ESTIMATE_PX = 280
const POPUP_VIEWPORT_MARGIN_PX = 16
function popupAnchorFromCaret(rect: () => DOMRect | null): { top: number; left: number } | null {
  const r = rect()
  if (!r) return null
  const room = window.innerHeight - r.bottom - POPUP_VIEWPORT_MARGIN_PX
  if (room >= POPUP_ESTIMATE_PX) {
    return { top: r.bottom + 4, left: r.left }
  }
  // Not enough room below — flip above the caret. Subtract the menu
  // height + a small gap so the menu's bottom edge ends just above
  // the caret's top.
  return { top: r.top - POPUP_ESTIMATE_PX - 4, left: r.left }
}

function updateSlashPos(rect: (() => DOMRect | null) | null | undefined) {
  if (!rect) return
  const next = popupAnchorFromCaret(rect)
  if (next) slashPos.value = next
}

// Custom CodeBlock: takes Tiptap's default codeBlock and overrides
// its render with a CodeMirror 6 NodeView. We only swap it in for
// `bare` mode (page-canvas) — comment composers and task descriptions
// keep the lightweight default codeBlock to avoid bundling CodeMirror
// into renders that don't need it.
const CodeBlockWithEditor = CodeBlock.extend({
  addNodeView() {
    return VueNodeViewRenderer(CodeBlockView as unknown as Component<NodeViewProps>)
  },
})

/**
 * Always keep an empty paragraph at the end of the document.
 *
 * Without this, a doc that ends in a code block / image / task embed
 * (all atomic-ish from the user's perspective) traps the caret —
 * there's no editable target below the last block, so pressing
 * ArrowDown or clicking below does nothing. With the trailing
 * paragraph in place, ArrowDown / click-below / gap-cursor all land
 * in a writable line and the user can keep typing.
 *
 * Implementation: appendTransaction watches every doc change and
 * inserts a paragraph at the end if the last child isn't one. Cheap
 * (one .lastChild peek per transaction) and idempotent (won't keep
 * adding paragraphs since a paragraph IS a paragraph).
 *
 * Bare mode only — task descriptions and comment composers don't
 * have block-atomic nodes that warrant the trailing slack.
 */
/**
 * Enter on a selected block-atom (image, code block, task embed,
 * subpage chip) inserts a fresh paragraph right after the node and
 * moves the caret into it. Without this, clicking an image to
 * select it and pressing Enter does nothing — users were forced to
 * either find the hover-strip or click "after the doc" (which often
 * landed in the trailing paragraph at the very bottom of a long
 * doc, far from where they actually wanted to type).
 *
 * Mirror behaviour for ArrowDown (after) / ArrowUp (before) to give
 * keyboard navigation past atom blocks consistent with how text
 * editors normally exit from selected nodes.
 *
 * Bare mode only — task descriptions and comment composers don't
 * have block atoms.
 */
const AtomBlockEnter = Extension.create({
  name: 'atomBlockEnter',
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor
        const sel = state.selection
        if (!(sel instanceof NodeSelection)) return false
        const node = sel.node
        if (!node.isBlock || !node.isAtom) return false
        const after = sel.from + node.nodeSize
        const paragraphType = state.schema.nodes.paragraph
        if (!paragraphType) return false
        const tr = state.tr.insert(after, paragraphType.create())
        tr.setSelection(TextSelection.create(tr.doc, after + 1))
        view.dispatch(tr.scrollIntoView())
        return true
      },
      ArrowDown: () => {
        const { state, view } = this.editor
        const sel = state.selection
        if (!(sel instanceof NodeSelection)) return false
        const node = sel.node
        if (!node.isBlock || !node.isAtom) return false
        const after = sel.from + node.nodeSize
        // If the next node is a writable text-block, drop into it.
        // Otherwise our TrailingNode extension guarantees there's a
        // paragraph at the doc end, so we still land somewhere.
        const tr = state.tr.setSelection(
          TextSelection.create(state.doc, Math.min(after + 1, state.doc.content.size - 1)),
        )
        view.dispatch(tr.scrollIntoView())
        return true
      },
      ArrowUp: () => {
        const { state, view } = this.editor
        const sel = state.selection
        if (!(sel instanceof NodeSelection)) return false
        const node = sel.node
        if (!node.isBlock || !node.isAtom) return false
        const before = Math.max(sel.from - 1, 1)
        const tr = state.tr.setSelection(TextSelection.create(state.doc, before))
        view.dispatch(tr.scrollIntoView())
        return true
      },
    }
  },
})

const trailingNodePluginKey = new PluginKey('asbTrailingNode')
const TrailingNode = Extension.create({
  name: 'trailingNode',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: trailingNodePluginKey,
        appendTransaction: (_transactions, _oldState, newState) => {
          const last = newState.doc.lastChild
          const paragraphType = newState.schema.nodes.paragraph
          if (!paragraphType) return null
          if (last && last.type === paragraphType) return null
          return newState.tr.insert(newState.doc.content.size, paragraphType.create())
        },
      }),
    ]
  },
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const extensions: any[] = [
  // StarterKit (Tiptap 3) ships its own codeBlock, link, AND underline.
  // We register custom-configured Link (autolink, target=_blank, asb-link
  // class) and Underline below, so the bundled ones must be turned off
  // here — otherwise Tiptap warns "Duplicate extension names found:
  // ['link', 'underline']" and the duplicate registration can shadow
  // our config silently. codeBlock is only swapped in bare mode (we
  // replace it with the CodeMirror-backed NodeView there).
  props.bare
    ? StarterKit.configure({ codeBlock: false, link: false, underline: false })
    : StarterKit.configure({ link: false, underline: false }),
  Placeholder.configure({ placeholder: props.placeholder }),
  Mention.configure(mentionConfig),
  // PageLink is always registered so saved docs can re-render their
  // chips even in read-only renders (same reason Mention is). The
  // chip lookup is reactive on the pages store.
  PageLink,
  // TaskEmbed is the same story — register the node always so saved
  // docs round-trip through setContent without losing the block.
  TaskEmbed,
  // ImageNode same — stored docs need the schema to round-trip.
  ImageNode,
  // Task lists (checkbox bullets — Notion's "to-do" block).
  // Always registered so saved docs round-trip the schema; the
  // slash + Turn-into entries that produce them are bare-only.
  TodoItem,
  // Marks the inline toolbar / 3-dot menu surface: underline,
  // yellow highlighter, and inline links. All three are inline
  // marks — register them always so saved docs render correctly
  // even in read-only contexts.
  Underline,
  Highlight,
  Link.configure({
    openOnClick: false,
    autolink: true,
    HTMLAttributes: {
      class: 'asb-link',
      rel: 'noopener noreferrer nofollow',
      target: '_blank',
    },
  }),
]

if (props.bare) {
  extensions.push(CodeBlockWithEditor)
  extensions.push(TrailingNode)
  extensions.push(AtomBlockEnter)
}

// Dynamic items list — the static block items plus a Subpage entry
// when we have enough context (workspaceId set, bare mode). The
// suggestion config below filters this list per query.
const pagesStore = usePagesStore()
function buildSlashItems(): SlashItem[] {
  const items: SlashItem[] = [...SLASH_ITEMS]
  if (props.bare && props.workspaceId) {
    items.push({
      id: 'task-embed',
      title: 'Tasks',
      description: 'Embed the workspace task board',
      icon: '📋',
      keywords: ['tasks', 'board', 'kanban', 'embed', 'database'],
      command: ({ editor, range }) => {
        const wsId = props.workspaceId
        if (!wsId) return
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: 'taskEmbed', attrs: { workspaceId: wsId } })
          .run()
      },
    })
    items.push({
      id: 'link-page',
      title: 'Link to page',
      description: 'Insert a chip that links to an existing page',
      icon: '🔗',
      keywords: ['link', 'page', 'wiki', 'reference'],
      // Insert an empty pageLink chip; the chip's NodeView shows a
      // picker so the user can choose which page to point at.
      // Symmetric with how /image inserts an empty placeholder.
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: 'pageLink', attrs: { pageId: null } })
          .insertContent(' ')
          .run()
      },
    })
    items.push({
      id: 'image',
      title: 'Image',
      description: 'Paste a URL or upload an image',
      icon: '🖼️',
      keywords: ['image', 'picture', 'photo', 'img', 'upload'],
      // Inserts an empty image placeholder; the NodeView itself shows
      // the URL/upload picker UI. Once the user fills it in, the node
      // updates its own attrs and re-renders as the resolved image.
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: 'image',
            attrs: { src: null, storagePath: null, alt: null },
          })
          .run()
      },
    })
    items.push({
      id: 'subpage',
      title: 'Subpage',
      description: 'Create a nested page and link to it',
      icon: '📄',
      keywords: ['subpage', 'page', 'nested', 'child', 'link'],
      command: ({ editor, range }) => {
        // Fire-and-forget: capture wsId/parent BEFORE the chain, then
        // run the chain to clear the trigger range and insert a chip
        // pointing at the new page id once the network round-trip
        // settles. We replace the range immediately with a placeholder
        // chip carrying a temporary id so the user sees instant
        // feedback; once the create resolves we update the chip's
        // pageId attr.
        const wsId = props.workspaceId
        const parent = props.parentPageId ?? null
        if (!wsId) return
        editor.chain().focus().deleteRange(range).run()
        void pagesStore
          .create(wsId, 'Untitled', parent)
          .then((created) => {
            editor
              .chain()
              .focus()
              .insertContent({ type: 'pageLink', attrs: { pageId: created.id } })
              .insertContent(' ')
              .run()
          })
          .catch((err) => {
            console.error('[pages] subpage from slash failed:', err)
          })
      },
    })
  }
  // Block-action items — Move up / Move down / Duplicate / Delete.
  // Replaces the now-removed 3-dot block menu. Each command first
  // deletes the slash range (clears the typed `/move` etc.) then
  // operates on the current parent block via raw ProseMirror txns.
  if (props.bare) {
    items.push({
      id: 'move-up',
      title: 'Move up',
      description: 'Swap with the block above',
      icon: '↑',
      keywords: ['move', 'up', 'reorder', 'shift'],
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .command(({ tr, state, dispatch }) => swapSibling(tr, state, dispatch, 'up'))
          .run()
      },
    })
    items.push({
      id: 'move-down',
      title: 'Move down',
      description: 'Swap with the block below',
      icon: '↓',
      keywords: ['move', 'down', 'reorder', 'shift'],
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .command(({ tr, state, dispatch }) => swapSibling(tr, state, dispatch, 'down'))
          .run()
      },
    })
    items.push({
      id: 'duplicate-block',
      title: 'Duplicate block',
      description: 'Insert a copy below',
      icon: '⧉',
      keywords: ['duplicate', 'copy', 'clone'],
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .command(({ tr, state, dispatch }) => {
            const $from = state.selection.$from
            const node = $from.node()
            const after = $from.after()
            if (dispatch) {
              tr.insert(after, node)
              dispatch(tr)
            }
            return true
          })
          .run()
      },
    })
    items.push({
      id: 'delete-block',
      title: 'Delete block',
      description: 'Remove this block entirely',
      icon: '×',
      keywords: ['delete', 'remove', 'block'],
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .command(({ tr, state, dispatch }) => {
            const $from = state.selection.$from
            const before = $from.before()
            const after = $from.after()
            if (dispatch) {
              tr.delete(before, after)
              dispatch(tr)
            }
            return true
          })
          .run()
      },
    })
  }
  return items
}

/**
 * Swap the top-level block at the current selection with its
 * previous (up) or next (down) sibling. Returns true on success,
 * false at boundaries (top/bottom of doc) or when something else
 * blocks the swap.
 *
 * Strategy: compute the range covering both the current block and
 * the swap partner, then replaceWith a Fragment of the two nodes in
 * the new order. Cleaner than a full parent.copy() since we don't
 * touch any siblings outside the swap pair.
 */
function swapSibling(
  tr: import('@tiptap/pm/state').Transaction,
  state: import('@tiptap/pm/state').EditorState,
  dispatch: ((tr: import('@tiptap/pm/state').Transaction) => void) | undefined,
  direction: 'up' | 'down',
): boolean {
  const $from = state.selection.$from
  // Top-level blocks live at depth 1 (depth 0 is the doc itself).
  // For nested-list contexts this would need a deeper walk, but
  // top-level covers the common page-canvas case the user hit.
  const blockDepth = 1
  if ($from.depth < blockDepth) return false
  const parent = $from.node(blockDepth - 1)
  const indexInParent = $from.index(blockDepth - 1)
  if (direction === 'up' && indexInParent === 0) return false
  if (direction === 'down' && indexInParent >= parent.childCount - 1) return false
  const node = $from.node(blockDepth)
  const nodeStart = $from.before(blockDepth)
  const nodeEnd = $from.after(blockDepth)
  const sibling =
    direction === 'up' ? parent.child(indexInParent - 1) : parent.child(indexInParent + 1)
  const siblingSize = sibling.nodeSize
  const range =
    direction === 'up'
      ? { from: nodeStart - siblingSize, to: nodeEnd }
      : { from: nodeStart, to: nodeEnd + siblingSize }
  const ordered: ProseNode[] = direction === 'up' ? [node, sibling] : [sibling, node]
  if (dispatch) {
    tr.replaceWith(range.from, range.to, PMFragment.from(ordered))
    dispatch(tr)
  }
  return true
}

if (props.bare) {
  extensions.push(
    SlashCommand.configure({
      suggestion: {
        char: '/',
        startOfLine: false,
        items: ({ query }: { query: string }) => {
          // Build the full set (static blocks + Subpage when context
          // allows) and filter inline by title/keywords. The static
          // helper only knows about SLASH_ITEMS, so we duplicate the
          // tiny filter here rather than splitting concerns weirdly.
          const all = buildSlashItems()
          const q = query.trim().toLowerCase()
          if (!q) return all
          return all.filter(
            (it) => it.title.toLowerCase().includes(q) || it.keywords.some((k) => k.includes(q)),
          )
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        command: ({ editor, range, props: picked }: any) => {
          ;(picked as SlashItem).command({ editor, range })
        },
        render: () => ({
          onStart: (cp: unknown) => {
            const p = cp as {
              items: SlashItem[]
              command: typeof slashCommand.value
              clientRect?: () => DOMRect | null
            }
            slashItems.value = p.items
            slashCommand.value = p.command
            updateSlashPos(p.clientRect)
            slashOpen.value = true
          },
          onUpdate: (cp: unknown) => {
            const p = cp as {
              items: SlashItem[]
              command: typeof slashCommand.value
              clientRect?: () => DOMRect | null
            }
            slashItems.value = p.items
            slashCommand.value = p.command
            updateSlashPos(p.clientRect)
          },
          onKeyDown: (cp: unknown) => {
            const p = cp as { event: KeyboardEvent }
            if (p.event.key === 'Escape') {
              slashOpen.value = false
              return true
            }
            return slashListRef.value?.onKeyDown(p.event) ?? false
          },
          onExit: () => {
            slashOpen.value = false
            slashItems.value = []
            slashCommand.value = null
          },
        }),
      },
    }),
  )
}

function updateMentionPos(rect: (() => DOMRect | null) | null | undefined) {
  if (!rect) return
  const next = popupAnchorFromCaret(rect)
  if (next) mentionPos.value = next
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

// Hide the floating DragHandle + 3-dot menu on touch devices —
// they're hover-anchored affordances that have no fingertip
// equivalent, and the underlying drag-drop reordering doesn't
// fire from touch events. matchMedia is used directly (instead
// of via TouchHint) because the visibility decision lives in the
// editor template; reactive so plugging in a mouse mid-session
// or rotating into a tablet's keyboard mode brings it back.
const isCoarsePointer = ref(false)
let pointerMQ: MediaQueryList | null = null
function onPointerMatch(e: MediaQueryListEvent | MediaQueryList) {
  isCoarsePointer.value = e.matches
}
onMounted(() => {
  if (typeof window === 'undefined' || !window.matchMedia) return
  pointerMQ = window.matchMedia('(pointer: coarse)')
  isCoarsePointer.value = pointerMQ.matches
  pointerMQ.addEventListener('change', onPointerMatch)
})

onBeforeUnmount(() => {
  if (pointerMQ) pointerMQ.removeEventListener('change', onPointerMatch)
  editor.value?.destroy()
})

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
  /** Move focus into the editor. Optional position lets callers
   * place the caret at the start (Title→Enter→body) or end
   * (canvas-click→focus-at-doc-end), matching Notion's "click in
   * empty space below text drops cursor at the end" behavior. */
  focus: (position?: 'start' | 'end' | number) => editor.value?.commands.focus(position),
  /**
   * "Drop the caret in the first writable paragraph at the top."
   * Used by the page-canvas Title→Enter handler. If the doc starts
   * with a paragraph, focus at start. If it starts with an atomic
   * block (code, image, task embed, etc.), insert an empty paragraph
   * BEFORE that block and focus it — otherwise focus('start') lands
   * the caret INSIDE the atomic block and the user's keystrokes go
   * into the code/embed instead of above it.
   */
  focusEditableStart: () => {
    const ed = editor.value
    if (!ed) return
    const first = ed.state.doc.firstChild
    const paragraphType = ed.state.schema.nodes.paragraph
    if (!first || first.type !== paragraphType) {
      ed.chain().insertContentAt(0, { type: 'paragraph' }).focus(1).run()
      return
    }
    ed.commands.focus('start')
  },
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
function toggleBulletList() {
  editor.value?.chain().focus().toggleBulletList().run()
}
function toggleOrderedList() {
  editor.value?.chain().focus().toggleOrderedList().run()
}

const BTN_BASE =
  'min-w-7 rounded px-2 py-1 text-sm text-muted transition hover:bg-[color:var(--color-surface-2)] hover:text-ink'
const BTN_ACTIVE = 'bg-brand/10 text-brand hover:bg-brand/15'
</script>

<template>
  <div :class="wrapperClass">
    <!-- Inline toolbar — hidden in bare (page-canvas) mode, which
         drives all formatting through the per-block ⋯ menu and the
         slash command instead.
         CRITICAL: every button uses @mousedown.prevent to keep the
         editor focused. Without it, clicking a button blurs the
         editor before the click handler runs, the selection
         collapses, and block-level commands (lists, etc.) silently
         no-op. Bold/Italic appeared to work because mark-toggling
         with no selection still affects future typing — block
         commands need a real selection in the doc.
         Toolbar is intentionally compact: marks + lists only.
         Headings, blockquotes and code blocks live in pages where
         they belong. -->
    <div v-if="!minimal && !bare && editor" :class="toolbarClass">
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('bold') && BTN_ACTIVE]"
        title="Bold (Ctrl+B)"
        @mousedown.prevent
        @click="toggleBold"
      >
        <span class="font-bold">B</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('italic') && BTN_ACTIVE]"
        title="Italic (Ctrl+I)"
        @mousedown.prevent
        @click="toggleItalic"
      >
        <span class="italic">I</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('strike') && BTN_ACTIVE]"
        title="Strikethrough"
        @mousedown.prevent
        @click="toggleStrike"
      >
        <span class="line-through">S</span>
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('code') && BTN_ACTIVE]"
        title="Inline code"
        @mousedown.prevent
        @click="toggleCode"
      >
        <span class="font-mono text-[11px]">{ }</span>
      </button>

      <span aria-hidden="true" class="mx-1 w-px self-stretch bg-slate-200" />

      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('bulletList') && BTN_ACTIVE]"
        title="Bullet list"
        @mousedown.prevent
        @click="toggleBulletList"
      >
        •
      </button>
      <button
        type="button"
        :class="[BTN_BASE, editor.isActive('orderedList') && BTN_ACTIVE]"
        title="Numbered list"
        @mousedown.prevent
        @click="toggleOrderedList"
      >
        1.
      </button>
    </div>

    <!-- Only mount EditorContent once the editor instance exists.
         Tiptap v3's useEditor returns a ShallowRef<Editor | undefined>;
         binding null/undefined to EditorContent at first render seems to
         leave it in a non-interactive state on some setups. -->
    <EditorContent v-if="editor" :editor="editor" />
    <div
      v-else
      :class="
        bare
          ? 'flex-1 cursor-text px-0 py-0 text-sm italic text-muted'
          : 'min-h-[8rem] cursor-text px-3 py-2 text-md italic text-muted'
      "
    >
      Loading editor…
    </div>

    <!-- Block-level gutter — drag handle (⋮⋮) only. The 3-dot block
         menu was removed; everything it offered is reachable through
         the slash menu now: Move up / Move down / Duplicate /
         Delete via `/move`, `/dup`, `/del`; Turn-into via the
         existing slash inserts (h1, h2, etc. use setNode which
         transforms the current block); Format marks via keyboard
         shortcuts (Ctrl+B etc.). One affordance per gesture.
         Only mounted when editable + bare AND the device has a
         fine pointer — touch users don't have hover, slash is the
         universal fallback. -->
    <DragHandle
      v-if="bare && editor && editor.isEditable && !isCoarsePointer"
      :editor="editor"
      :compute-position-config="{ placement: 'left' }"
      class="z-30 flex items-center"
    >
      <span
        class="flex size-7 items-center justify-center text-muted transition hover:cursor-grab hover:text-[color:var(--color-brand)] active:cursor-grabbing"
        title="Drag to reorder"
      >
        <span aria-hidden="true" class="text-base font-bold leading-none">⋮⋮</span>
      </span>
    </DragHandle>
  </div>

  <!-- Slash command popup — appears when the user types `/` in bare
       mode. Same positioning approach as the mention popup. -->
  <Teleport to="body">
    <div
      v-if="slashOpen && slashCommand"
      class="fixed z-50"
      :style="{ top: `${slashPos.top}px`, left: `${slashPos.left}px` }"
    >
      <SlashMenu ref="slashListRef" :items="slashItems" :command="slashCommand" />
    </div>
  </Teleport>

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

/* Mention chip rendering. Mention extension wraps in
   <span data-type="mention"> with our HTMLAttributes class.
   Tinted brand background that pops on dark surfaces. */
:deep(.asb-mention) {
  background: rgba(167, 139, 250, 0.15);
  color: #c4b5fd;
  border-radius: 9999px;
  padding: 1px 6px;
  font-weight: 500;
  white-space: nowrap;
}

/* Page-canvas typography. Applied when the editor renders in `bare`
   mode (Pages section). Notion-ish: comfortable line-height, generous
   spacing between blocks, large headings. Font-size is inherited from
   the parent so the global type scale (text-base on the bare wrapper
   / body baseline) governs how large body text reads — overriding it
   here was clamping page text to 16px and ignoring the type-scale
   bumps in main.css. */
:deep(.page-prose) {
  line-height: 1.85;
  color: var(--color-ink);
}
:deep(.page-prose > * + *) {
  margin-top: 0.85rem;
}
:deep(.page-prose h1) {
  font-size: 1.875rem;
  font-weight: 700;
  line-height: 1.25;
  margin-top: 1.75rem;
  margin-bottom: 0.5rem;
}
:deep(.page-prose h2) {
  font-size: 1.5rem;
  font-weight: 700;
  line-height: 1.3;
  margin-top: 1.5rem;
  margin-bottom: 0.5rem;
}
:deep(.page-prose h3) {
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.35;
  margin-top: 1.25rem;
  margin-bottom: 0.25rem;
}
:deep(.page-prose p) {
  margin: 0;
}
:deep(.page-prose ul),
:deep(.page-prose ol) {
  padding-left: 1.5rem;
}
:deep(.page-prose ul) {
  list-style: disc;
}
:deep(.page-prose ol) {
  list-style: decimal;
}
:deep(.page-prose li) {
  margin: 0.15rem 0;
}
:deep(.page-prose li > p) {
  margin: 0;
}
:deep(.page-prose blockquote) {
  border-left: 3px solid var(--color-rule);
  color: var(--color-muted);
  padding-left: 0.875rem;
  font-style: italic;
}
:deep(.page-prose code) {
  background: var(--color-surface-2);
  color: #c4b5fd;
  border-radius: 0.25rem;
  padding: 1px 5px;
  font-size: 0.9em;
  font-family:
    ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New',
    monospace;
}
:deep(.page-prose pre) {
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 0.5rem;
  padding: 0.875rem 1rem;
  overflow-x: auto;
  font-size: 0.875rem;
  line-height: 1.55;
}
:deep(.page-prose pre code) {
  background: transparent;
  color: inherit;
  padding: 0;
}
:deep(.page-prose hr) {
  border: 0;
  border-top: 1px solid #e2e8f0;
  margin: 1.25rem 0;
}
:deep(.page-prose a),
:deep(.asb-link) {
  color: #6d28d9;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
/* Highlight mark — Tiptap renders <mark> with no extra class by
   default. The previous solid yellow (#fef08a) was washed out under
   our vanilla --color-ink (#f5ecd6) text — both warm-light, so the
   contrast disappeared and "highlighted" text became unreadable.
   Switched to amber-400 at low alpha: keeps the highlighter feel
   (warm + slightly luminous), but the surface shows through enough
   that the vanilla text reads cleanly on top. Slightly heavier
   padding so the highlight wraps the glyphs more obviously. */
:deep(.page-prose mark) {
  background: rgba(251, 191, 36, 0.32);
  color: var(--color-ink);
  padding: 1px 3px;
  border-radius: 3px;
  box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.18);
}
/* Bigger placeholder in page mode so an empty doc doesn't look cramped. */
:deep(.page-prose p.is-editor-empty:first-child::before) {
  font-size: 1rem;
  color: #94a3b8;
}

/* Task list styling lives in global main.css — see the
   .ProseMirror ul[data-type='taskList'] rules there. Targeting
   .ProseMirror (always present on every editor surface)
   instead of .page-prose (bare mode only) means inline
   editors (comments, task descriptions) get the same styling.
   Scoped :deep() was leaving them unstyled. */
</style>
