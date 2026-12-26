// Help for fingers: pinch to zoom, a magnifier beside the finger, and what differs on phones.

const { userAgent = '', maxTouchPoints = 0, userAgentData } = globalThis.navigator ?? {};

/** Phones and tablets have less memory, and run few decoders at once. iPads call themselves Macs. */
export const isPhone = userAgentData?.mobile || /Android|iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

/** True if the main pointer is a finger. */
export const usesFingers = () => matchMedia('(pointer: coarse)').matches;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Zooms and pans. `view` is the part of the picture that is shown, `widest` the view without zoom, and
 * `area` the limits. What was under point `from` comes to lie under point `to`, both given as shares
 * of the canvas, and is enlarged by `factor`.
 */
export function moveView(view, widest, area, from, to, factor = 1, most = 10) {
  const w = clamp(view.w / factor, widest.w / most, widest.w), h = w * (widest.h / widest.w);
  return {
    w, h,
    x: clamp(view.x + from[0] * view.w - to[0] * w, area.x, area.x + area.w - w),
    y: clamp(view.y + from[1] * view.h - to[1] * h, area.y, area.y + area.h - h),
  };
}

/**
 * Watches a canvas for two fingers, or Ctrl and the mouse wheel. While two fingers are down, the
 * canvas gets no other pointer events. Call this before adding other listeners.
 *   start()                   two fingers are down: drop what one finger began
 *   change(from, to, factor)  points as shares of the canvas, see moveView()
 *   keeps(touch)              whether one finger here is for the canvas. If not, it scrolls the page.
 */
export function watchPinch(canvas, { start, change, keeps }) {
  const fingers = new Map();
  let pinching = false;
  const share = (x, y) => { const r = canvas.getBoundingClientRect(); return [(x - r.left) / r.width, (y - r.top) / r.height]; };
  const measure = () => {
    const [a, b] = [...fingers.values()];
    return { middle: share((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), size: Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1])) };
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (fingers.size === 2) { pinching = true; start(); }
    if (pinching) e.stopImmediatePropagation();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    const before = pinching && fingers.size > 1 && measure();
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!pinching) return;
    e.stopImmediatePropagation();
    if (!before) return;
    const after = measure();
    change(before.middle, after.middle, after.size / before.size);
  });
  for (const type of ['pointerup', 'pointercancel'])
    canvas.addEventListener(type, (e) => {
      if (!fingers.delete(e.pointerId) || !pinching) return;
      e.stopImmediatePropagation();
      if (!fingers.size) pinching = false;
    });
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1 || keeps(e.touches[0])) e.preventDefault();
  }, { passive: false });
  canvas.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const at = share(e.clientX, e.clientY);
    change(at, at, Math.exp(-clamp(e.deltaY, -60, 60) * 0.01));
  }, { passive: false });
}

const LOUPE = 75;

/**
 * Draws a magnifier in the top corner away from the finger. `image` covers `area` of the picture,
 * `point` is what to magnify and `at` where that is on the canvas, which is `width` wide.
 */
export function drawLoupe(ctx, { image, area, point: [x, y], at, width, zoom, label = '' }) {
  const cx = at > width / 2 ? LOUPE + 10 : width - LOUPE - 10, cy = LOUPE + 10;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, LOUPE, 0, 7); ctx.clip();
  ctx.fillStyle = '#20272b'; ctx.fill();
  ctx.drawImage(image, cx + (area.x - x) * zoom, cy + (area.y - y) * zoom, area.w * zoom, area.h * zoom);
  ctx.lineWidth = 1; ctx.strokeStyle = '#0a6fcc';
  ctx.beginPath(); ctx.moveTo(cx - LOUPE, cy); ctx.lineTo(cx + LOUPE, cy); ctx.moveTo(cx, cy - LOUPE); ctx.lineTo(cx, cy + LOUPE); ctx.stroke();
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, LOUPE, 0, 7); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
  if (!label) return;
  ctx.font = '600 13px system-ui'; ctx.textAlign = 'center';
  ctx.lineWidth = 4; ctx.strokeText(label, cx, cy + LOUPE - 12);
  ctx.fillStyle = '#1b2226'; ctx.fillText(label, cx, cy + LOUPE - 12);
}

/** Calls back when the window changes size, but not when a phone only shows or hides its address bar. */
export function onResize(callback) {
  let width = window.innerWidth, height = window.innerHeight;
  window.addEventListener('resize', () => {
    if (isPhone && window.innerWidth === width && Math.abs(window.innerHeight - height) < 160) return;
    width = window.innerWidth; height = window.innerHeight;
    callback();
  });
}

/** Keeps the screen on until the returned function is called. Phones stop working on a clip when it goes dark. */
export function keepAwake() {
  let lock = null, over = false;
  const ask = async () => {
    if (document.hidden) return;
    try {
      const got = await navigator.wakeLock?.request('screen');
      if (over) got?.release(); else lock = got;
    } catch { /* not allowed, for example to save power */ }
  };
  document.addEventListener('visibilitychange', ask); // the lock is lost when another app comes to the front
  ask();
  return () => { over = true; document.removeEventListener('visibilitychange', ask); lock?.release(); };
}
