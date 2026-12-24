// Fingergester på en yta. Alla mått är andelar av ytans storlek.

/**
 * Två fingrar, eller hjulet på en mus, anropar `onZoom({x, y, dx, dy, factor})`. Ett finger anropar
 * `onStart`, `onMove` och `onEnd` med punkten, och `onCancel` om ett andra finger sätts ned.
 */
export function gestures(el, { onZoom, onStart, onMove, onEnd, onCancel }) {
  const fingers = new Map();
  let single = false;
  let last = null;
  const point = (e) => {
    const box = el.getBoundingClientRect();
    return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  };
  const pair = () => {
    const [[ax, ay], [bx, by]] = [...fingers.values()].map((f) => f.client);
    const box = el.getBoundingClientRect();
    return { x: ((ax + bx) / 2 - box.left) / box.width, y: ((ay + by) / 2 - box.top) / box.height, spread: Math.hypot(ax - bx, ay - by) };
  };
  const store = (e) => fingers.set(e.pointerId, { client: [e.clientX, e.clientY] });

  el.style.touchAction = 'none';
  el.addEventListener('pointerdown', (e) => {
    if (fingers.size >= 2 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    el.setPointerCapture(e.pointerId);
    store(e);
    if (fingers.size === 1) {
      single = true;
      onStart?.(point(e));
    } else {
      if (single) onCancel?.();
      single = false;
      last = pair();
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId)) return;
    store(e);
    if (fingers.size === 2) {
      const now = pair();
      onZoom?.({ x: now.x, y: now.y, dx: now.x - last.x, dy: now.y - last.y, factor: last.spread ? now.spread / last.spread : 1 });
      last = now;
    } else if (single) {
      onMove?.(point(e));
    }
  });
  const up = (e) => {
    if (!fingers.delete(e.pointerId)) return;
    if (single) (e.type === 'pointerup' ? onEnd : onCancel)?.(point(e));
    // Fingret som är kvar efter en nypning ska inte börja rita.
    single = false;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => {
    if (!onZoom) return;
    e.preventDefault();
    const [x, y] = point(e);
    onZoom({ x, y, dx: 0, dy: 0, factor: Math.exp(-e.deltaY / 400) });
  }, { passive: false });
}
