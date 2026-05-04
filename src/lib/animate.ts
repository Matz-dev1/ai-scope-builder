/**
 * Custom AutoAnimate plugin function. The library's default animation
 * is a 250 ms fade — visually correct, but easy to miss unless you're
 * watching closely. This adds a subtle slide + scale on top so list
 * mutations register at a glance without crossing into "flashy".
 *
 * Usage in a template:
 *   import { polished } from '@/lib/animate'
 *   <ul v-auto-animate="polished">
 *
 * The function shape matches @formkit/auto-animate's `AnimationFunction`
 * — receives the affected element, the action ("add" | "remove" |
 * "remain"), and the old/new bounding rects (only for "remain"). It
 * returns a KeyframeEffect that the library plays via the Web Animations
 * API; duration / easing are controlled here, not inherited from the
 * directive's own defaults.
 *
 * Tuning knobs:
 *   DURATION  — total animation time. 400 ms reads as motion without
 *               feeling slow; below 300 the slide is hard to see.
 *   EASING    — cubic-bezier(0.22, 1, 0.36, 1) is the "ease-out-expo"
 *               curve from easings.net — fast start, soft landing,
 *               feels native to modern UIs (used by Linear, Stripe).
 *   SLIDE     — vertical pixels the new element travels into / out
 *               of place. 12 px is enough to telegraph direction
 *               without breaking layout.
 *   SCALE     — fractional starting scale on add (1 = no scale).
 *               0.97 gives a faint pop without distracting.
 */

const DURATION = 400
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const SLIDE_PX = 12
const SCALE_FROM = 0.97

/** AutoAnimate's coord shape — { top, left, width, height }, NOT a
 * full DOMRect. Library only populates these for action === 'remain'. */
interface AutoAnimateCoords {
  top: number
  left: number
  width: number
  height: number
}

export function polished(
  el: Element,
  action: 'add' | 'remove' | 'remain',
  oldCoords?: AutoAnimateCoords,
  newCoords?: AutoAnimateCoords,
): KeyframeEffect {
  let keyframes: Keyframe[]

  if (action === 'add') {
    keyframes = [
      { transform: `translateY(${SLIDE_PX}px) scale(${SCALE_FROM})`, opacity: 0 },
      { transform: 'translateY(0) scale(1)', opacity: 1 },
    ]
  } else if (action === 'remove') {
    keyframes = [
      { transform: 'translateY(0) scale(1)', opacity: 1 },
      { transform: `translateY(-${SLIDE_PX / 2}px) scale(${SCALE_FROM})`, opacity: 0 },
    ]
  } else if (action === 'remain' && oldCoords && newCoords) {
    // Element kept in place but its position shifted (sibling added /
    // removed / reordered). Animate from the old position to the new
    // by computing the delta and translating BACK by that amount,
    // then easing to (0, 0). The library handles applying the final
    // transform; we just supply the keyframes.
    const dx = oldCoords.left - newCoords.left
    const dy = oldCoords.top - newCoords.top
    keyframes = [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }]
  } else {
    // Defensive fallback — empty keyframes would create an invalid
    // KeyframeEffect that some browsers throw on. Use a no-op pair
    // so the animation runs but is visually a no-change.
    keyframes = [{ opacity: 1 }, { opacity: 1 }]
  }

  return new KeyframeEffect(el, keyframes, {
    duration: DURATION,
    easing: EASING,
  })
}
