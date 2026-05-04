import { ref } from 'vue'

/**
 * Imperative confirm() replacement for in-app destructive actions.
 *
 * The native browser confirm() dialog clashes with our dark theme,
 * blocks the JS event loop synchronously, and on iOS Safari can be
 * dismissed by an accidental tap-outside. We render our own modal
 * instead — same imperative API (await a boolean) but visually
 * matches the rest of the workspace.
 *
 * Usage:
 *   const confirm = useConfirm()
 *   if (!(await confirm({ title: 'Delete this task?' }))) return
 *   await tasks.remove(id)
 *
 * Architecture:
 *   - Module-level `currentRequest` ref holds the in-flight prompt
 *     (or null when no modal is open). Only one prompt at a time —
 *     stacking confirms is a UX smell, not a feature, so we keep
 *     the queue depth at 1.
 *   - `useConfirm()` returns a function that pushes a request and
 *     returns a Promise<boolean>. The promise resolves when
 *     ConfirmHost calls back with the user's choice.
 *   - ConfirmHost (mounted once globally in App.vue) reads the same
 *     ref and renders the modal whenever it's non-null.
 *
 * Why not a Pinia store: this is single-use ephemeral state with no
 * sharing across actions, no realtime, no persistence. A bare ref
 * module is the right granularity.
 */

export interface ConfirmOptions {
  /** Short, action-oriented heading. e.g. "Delete this task?" */
  title: string
  /** Optional second line — adds context (count of items affected,
   * irreversibility warning, etc.). Plain string; no markup. */
  body?: string
  /** Confirm-button label. Defaults to "Delete" when danger=true,
   * otherwise "Confirm". */
  confirmLabel?: string
  /** Cancel-button label. Defaults to "Cancel". */
  cancelLabel?: string
  /** Style the confirm button as destructive (red). True for any
   * deletion / revocation / irreversible action. */
  danger?: boolean
}

interface ConfirmRequest extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

const currentRequest = ref<ConfirmRequest | null>(null)

/** Returns the active request ref. Used by ConfirmHost. Not exported
 * from public surface — the rest of the app should only call useConfirm. */
export function _useConfirmRequest() {
  return currentRequest
}

/**
 * Resolve the in-flight confirm with the user's choice and clear the
 * slot. ConfirmHost calls this from the modal's confirm/cancel
 * handlers; not part of the public API.
 */
export function _resolveConfirm(ok: boolean) {
  const req = currentRequest.value
  if (!req) return
  currentRequest.value = null
  req.resolve(ok)
}

/**
 * Get a confirm() function. Identical surface to window.confirm:
 *
 *   const confirm = useConfirm()
 *   if (!(await confirm({ title: 'Delete this?' }))) return
 *
 * If a modal is already open, the new prompt waits for the previous
 * one to close before mounting. (In practice this never happens —
 * the only way two confirms could overlap is a programmatic chain,
 * and our destructive flows never chain.)
 */
export function useConfirm() {
  return (opts: ConfirmOptions): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      // If something's already in flight (shouldn't happen in normal
      // flow, but be safe), push the new prompt onto the resolution
      // chain via a microtask: when the existing one resolves, ours
      // takes its place.
      const fire = () => {
        currentRequest.value = { ...opts, resolve }
      }
      if (currentRequest.value) {
        const prev = currentRequest.value.resolve
        currentRequest.value.resolve = (ok) => {
          prev(ok)
          fire()
        }
      } else {
        fire()
      }
    })
}
