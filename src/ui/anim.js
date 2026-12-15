// Spring animations via the Web Animations API, with a fallback for engines without linear() easing.
import { springEasing } from '../core/util.js';
import { settings } from '../core/store.js';
import { motionQuery } from '../core/platform.js';

const hasLinear = typeof CSS !== 'undefined' && CSS.supports?.('animation-timing-function', 'linear(0, 0.5, 1)');
const cache = new Map();

function spring(stiffness, damping) {
  const k = stiffness + ':' + damping;
  if (!cache.has(k)) cache.set(k, springEasing(stiffness, damping));
  return cache.get(k);
}

export function reducedMotion() {
  return !!settings.get('reduceMotion') || motionQuery.matches;
}

/**
 * Animate keyframes with a spring feel. Returns the Animation (or a finished stub).
 * opts: { stiffness, damping, duration (only for the fallback), delay, fill }
 */
export function springAnimate(el, frames, opts = {}) {
  const { stiffness = 260, damping = 24, delay = 0, fill = 'none' } = opts;
  if (!el || typeof el.animate !== 'function') return { finished: Promise.resolve(), cancel() {} };
  if (reducedMotion()) {
    return el.animate(frames, { duration: 1, delay: 0, fill });
  }
  let anim;
  if (hasLinear) {
    const s = spring(stiffness, damping);
    try {
      anim = el.animate(frames, { duration: s.duration, easing: s.easing, delay, fill });
    } catch {
      anim = null;
    }
  }
  if (!anim) {
    anim = el.animate(frames, { duration: opts.duration || 520, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1.12)', delay, fill });
  }
  return anim;
}

/** Plain eased animation (for exits). */
export function easeAnimate(el, frames, { duration = 280, easing = 'cubic-bezier(0.5, 0, 0.75, 0)', delay = 0, fill = 'forwards' } = {}) {
  if (!el || typeof el.animate !== 'function') return { finished: Promise.resolve(), cancel() {} };
  return el.animate(frames, { duration: reducedMotion() ? 1 : duration, easing, delay, fill });
}

/** Wait for an animation without ever rejecting (cancel() rejects finished). */
export function done(anim) {
  return (anim?.finished || Promise.resolve()).catch(() => {});
}
