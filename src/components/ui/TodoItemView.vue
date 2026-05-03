<script setup lang="ts">
/**
 * Vue NodeView for TodoItem. Renders a checkbox button + editable
 * inline content side-by-side.
 *
 * Why a Vue button instead of <input type="checkbox">:
 *   The native checkbox runs its own toggle on click before any
 *   handler we wire fires. With Vue's :checked binding fighting
 *   ProseMirror's NodeView re-renders, the visual state and
 *   node.attrs.checked desynced. A plain <button> with click →
 *   updateAttributes → re-render is single-source-of-truth: the
 *   tick <span> exists iff node.attrs.checked is true. No browser
 *   default state to fight.
 *
 * <NodeViewContent> is the Tiptap-managed editable surface — Tiptap
 * takes ownership of that element so the user's keystrokes flow
 * through ProseMirror normally.
 */
import { NodeViewWrapper, NodeViewContent } from '@tiptap/vue-3'

const props = defineProps<{
  node: { attrs: { checked: boolean } }
  updateAttributes: (attrs: { checked?: boolean }) => void
  editor: { isEditable: boolean }
}>()

function toggle(e: MouseEvent) {
  // Stop the click from escaping into ProseMirror's selection
  // handling (clicking the box should ONLY toggle, not also
  // reposition the caret onto the checkbox area).
  e.preventDefault()
  e.stopPropagation()
  if (!props.editor.isEditable) return
  props.updateAttributes({ checked: !props.node.attrs.checked })
}
</script>

<template>
  <NodeViewWrapper as="div" class="todo-item" :data-checked="node.attrs.checked ? 'true' : 'false'">
    <!-- Checkbox button. contenteditable=false tells ProseMirror
         this region isn't editable doc content. role=checkbox +
         aria-checked make it announce correctly to screen readers
         + keyboard-focusable via Tab + togglable via Space. -->
    <button
      type="button"
      class="todo-item__check"
      contenteditable="false"
      role="checkbox"
      :aria-checked="node.attrs.checked"
      :disabled="!editor.isEditable"
      @mousedown.prevent
      @click="toggle"
    >
      <span v-if="node.attrs.checked" class="todo-item__tick" aria-hidden="true" />
    </button>
    <NodeViewContent as="span" class="todo-item__text" />
  </NodeViewWrapper>
</template>
