// Platform detection and access to Claude artifact capabilities.

const ua = navigator.userAgent || '';
export const isIPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isIOS = /iPhone|iPod/.test(ua) || isIPad;
export const isTouch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
/** The main pointer is a finger (iPad, phones), not a mouse or trackpad (also on touch-screen laptops). */
export const coarsePointer = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)').matches : isTouch;
export const isStandalone =
  (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;

/** True when the page runs inside the Claude artifact viewer. */
export function inClaude() {
  return typeof window.claude?.use === 'function';
}

/** Best guess (synchronous) whether we are embedded in claude.ai. */
export function looksEmbedded() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

const capCache = new Map();

/**
 * Resolve a Claude artifact capability namespace, or null.
 * Waits briefly for the runtime to appear; never throws.
 */
export function cap(name, waitMs = 4000) {
  if (capCache.has(name)) return capCache.get(name);
  const p = (async () => {
    const t0 = Date.now();
    while (!inClaude() && Date.now() - t0 < waitMs) await new Promise((r) => setTimeout(r, 150));
    if (!inClaude()) return null;
    try {
      const v = await Promise.race([
        window.claude.use(name),
        new Promise((r) => setTimeout(() => r(null), 90000)),
      ]);
      return v || null;
    } catch {
      return null;
    }
  })();
  capCache.set(name, p);
  return p;
}

export const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

// Numeric safe-area insets (env() values cannot be read directly from JS).
let insetProbe = null;
let insetCache = null;
export function safeInsets() {
  if (insetCache) return insetCache;
  if (!insetProbe) {
    insetProbe = document.createElement('div');
    insetProbe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);';
    document.documentElement.append(insetProbe);
    addEventListener('resize', () => (insetCache = null));
  }
  const cs = getComputedStyle(insetProbe);
  insetCache = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  return insetCache;
}
