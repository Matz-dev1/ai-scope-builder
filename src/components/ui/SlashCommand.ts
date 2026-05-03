import { Extension, type Editor, type Range } from '@tiptap/core'
import Suggestion from '@tiptap/suggestion'

/**
 * One row in the slash menu. The command receives the editor + the
 * range that covers the trigger ("/" + query) so it can replace it
 * with the chosen block in a single transaction.
 */
export interface SlashItem {
  /** Stable key — used for v-for and keyboard lookups. */
  id: string
  title: string
  description: string
  /** Single emoji or short glyph rendered in the menu's left chip. */
  icon: string
  /** Lowercase tokens used for fuzzy filtering when the user types after `/`. */
  keywords: string[]
  command: (props: { editor: Editor; range: Range }) => void
}

/**
 * The canonical block list. Ordered by likely usefulness for a brief
 * doc — headings first, then lists/quotes, then structural blocks.
 *
 * Each command operates inside a single `chain()` so the trigger range
 * is deleted and the new block inserted atomically — typing `/h1` and
 * picking Heading 1 should never leave a stray `/h1` in the doc.
 */
export const SLASH_ITEMS: readonly SlashItem[] = [
  {
    id: 'h1',
    title: 'Heading 1',
    description: 'Big section title',
    icon: 'H1',
    keywords: ['heading', 'h1', 'title'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 1 }).run(),
  },
  {
    id: 'h2',
    title: 'Heading 2',
    description: 'Section heading',
    icon: 'H2',
    keywords: ['heading', 'h2'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 2 }).run(),
  },
  {
    id: 'h3',
    title: 'Heading 3',
    description: 'Subsection heading',
    icon: 'H3',
    keywords: ['heading', 'h3'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setNode('heading', { level: 3 }).run(),
  },
  {
    id: 'bullet',
    title: 'Bulleted list',
    description: 'A simple bullet list',
    icon: '•',
    keywords: ['bullet', 'list', 'unordered', 'ul'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: 'ordered',
    title: 'Numbered list',
    description: '1, 2, 3…',
    icon: '1.',
    keywords: ['numbered', 'list', 'ordered', 'ol'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    id: 'todo',
    title: 'To-do',
    description: 'Checkbox + writable line',
    icon: '☑',
    keywords: ['todo', 'task', 'checkbox', 'check', 'list', 'tasks'],
    // Convert the current paragraph to our custom TodoItem node.
    // setNode preserves any inline content the host had (e.g. the
    // user typed "draft outline" then `/todo` → that text becomes
    // the first todo's content). The custom command lives on the
    // TodoItem node itself; chain falls back to setNode if the
    // command isn't registered for some reason.
    command: ({ editor, range }) => {
      const chain = editor.chain().focus().deleteRange(range) as unknown as {
        setTodoItem?: () => { run: () => boolean }
        setNode: (name: string, attrs?: object) => { run: () => boolean }
      }
      if (chain.setTodoItem) {
        chain.setTodoItem().run()
      } else {
        chain.setNode('todoItem', { checked: false }).run()
      }
    },
  },
  {
    id: 'quote',
    title: 'Quote',
    description: 'Set apart a passage',
    icon: '❝',
    keywords: ['quote', 'blockquote', 'cite'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    id: 'code',
    title: 'Code block',
    description: 'Monospaced block of code',
    icon: '{ }',
    keywords: ['code', 'codeblock', 'pre'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: 'divider',
    title: 'Divider',
    description: 'Horizontal rule across the page',
    icon: '—',
    keywords: ['divider', 'rule', 'hr', 'separator'],
    command: ({ editor, range }) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
] as const

/**
 * Filter the canonical list against the user's query. Case-insensitive,
 * matches against title and keywords. An empty query returns everything
 * in canonical order — the menu shouldn't be empty on first open.
 */
export function filterSlashItems(query: string): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...SLASH_ITEMS]
  return SLASH_ITEMS.filter((item) => {
    if (item.title.toLowerCase().includes(q)) return true
    if (item.keywords.some((k) => k.includes(q))) return true
    return false
  })
}

/**
 * Tiptap extension that wires the suggestion plugin to `/`. The
 * `suggestion.command` adapter unpacks the picked item back into its
 * own `command(props)` so RichEditor's render loop only has to know
 * about SlashItems, not Tiptap internals.
 *
 * Callers configure render/items at use sites — same pattern as our
 * Mention setup, since the suggestion plumbing is the same shape.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const SlashCommand = Extension.create<any>({
  name: 'slashCommand',

  addOptions() {
    return {
      suggestion: {
        char: '/',
        startOfLine: false,
        // The picked SlashItem is delivered here as `props`. Apply its
        // own command callback against the live editor + range.
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: SlashItem }) => {
          props.command({ editor, range })
        },
      },
    }
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ]
  },
})
