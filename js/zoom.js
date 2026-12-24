// Zoomhjulet ovanpå kamerabilden. Skalan räknas i fördubblingar, så att zoomen känns lika snabb överallt.

import { h } from './ui.js';

const MAJORS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const RADIUS = 170;
const LENGTH = 232;
const DEPTH = 80;
const RADIANS_PER_DOUBLING = 0.49;
const AMBER = '#FFC107';

/** Strecken mellan min och max, tätast där det behövs. */
export function zoomTicks(min, max) {
  const result = [];
  let t = 10; // hundradelar, så att stegen blir exakta
  while (t <= max * 100 + 0.5) {
    if (t >= min * 100 - 0.5) result.push({ ratio: t / 100, major: MAJORS.includes(t) });
    t += t < 200 ? 10 : t < 500 ? 25 : t < 1000 ? 50 : t < 2000 ? 100 : 500;
  }
  return result;
}

/** "1,4x", men utan decimal för hela tal och från 10x. */
export function zoomLabel(ratio) {
  const tenths = Math.round(ratio * 10);
  return tenths >= 100 || tenths % 10 === 0 ? `${Math.round(tenths / 10)}x` : `${(tenths / 10).toFixed(1).replace('.', ',')}x`;
}

/**
 * Hjul och fasta steg. Lodrätt hjul: dra uppåt för att zooma in. Vågrätt: dra åt vänster.
 * Returnerar hjulet, stegknapparna och `set(ratio)`.
 */
export function zoomControl({ min, max, ratio, onZoom }) {
  const ticks = zoomTicks(min, max);
  const canvas = h('canvas', {
    className: 'zoom-canvas', tabIndex: 0, role: 'slider', ariaLabel: 'Zoom', ariaValueMin: String(min), ariaValueMax: String(max),
    onkeydown: (e) => {
      const direction = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (direction) { e.preventDefault(); set(ratio * 2 ** (direction * 0.1)); }
    },
  });
  const value = h('span', { className: 'zoom-value' });
  const wheel = h('div', { className: 'zoom-wheel' }, value, canvas);
  const steps = [1, 2, 5].filter((s) => s >= min && s <= max + 0.01)
    .map((s) => [s, h('button', { className: 'zoom-step', onclick: () => set(s) }, `${s}x`)]);
  const landscape = matchMedia('(orientation: landscape) and (max-height: 520px)');
  let drag = null;

  function set(next) {
    ratio = Math.min(Math.max(next, min), max);
    onZoom(ratio);
    draw();
  }

  function draw() {
    const vertical = landscape.matches;
    const width = vertical ? DEPTH : LENGTH;
    const height = vertical ? LENGTH : DEPTH;
    const scale = devicePixelRatio || 1;
    canvas.width = width * scale;
    canvas.height = height * scale;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    const [cx, cy] = vertical ? [3 + RADIUS, height / 2] : [width / 2, 3 + RADIUS];
    // Punkt på hjulet, `angle` radianer från visaren. Större zoom ligger nedåt eller åt höger.
    const at = (angle, r) => (vertical
      ? [cx - Math.cos(angle) * r, cy + Math.sin(angle) * r]
      : [cx + Math.sin(angle) * r, cy - Math.cos(angle) * r]);
    const line = (from, to, color, lineWidth) => {
      ctx.beginPath();
      ctx.moveTo(...from);
      ctx.lineTo(...to);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };
    ctx.beginPath();
    ctx.arc(cx, cy, RADIUS, 0, 2 * Math.PI);
    ctx.fillStyle = `rgb(0 0 0 / ${drag ? 0.5 : 0.35})`;
    ctx.fill();
    ctx.strokeStyle = 'rgb(255 255 255 / 0.5)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const visible = Math.PI / 4;
    for (const tick of ticks) {
      const angle = Math.log2(tick.ratio / ratio) * RADIANS_PER_DOUBLING;
      if (Math.abs(angle) > visible) continue;
      const color = `rgb(255 255 255 / ${1 - (0.6 * Math.abs(angle)) / visible})`;
      line(at(angle, RADIUS - 3), at(angle, RADIUS - 3 - (tick.major ? 18 : 10)), color, tick.major ? 2.5 : 1.5);
      if (tick.major && Math.abs(angle) < 0.8 * visible) {
        ctx.fillStyle = color;
        ctx.fillText(zoomLabel(tick.ratio).slice(0, -1), ...at(angle, RADIUS - 38));
      }
    }
    line(at(0, RADIUS), at(0, RADIUS - 26), AMBER, 4);
    value.textContent = zoomLabel(ratio);
    canvas.ariaValueNow = ratio.toFixed(1);
    canvas.ariaValueText = zoomLabel(ratio);
    for (const [s, button] of steps) button.ariaPressed = String(Math.abs(ratio - s) < 0.05);
  }

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const delta = landscape.matches ? e.clientY - drag.y : e.clientX - drag.x;
    Object.assign(drag, { x: e.clientX, y: e.clientY });
    set(ratio * 2 ** (-delta / RADIUS / RADIANS_PER_DOUBLING));
  });
  const release = () => { drag = null; draw(); };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  landscape.addEventListener('change', draw);
  draw();
  return { wheel, steps: steps.map(([, b]) => b), set, get ratio() { return ratio; }, close: () => landscape.removeEventListener('change', draw) };
}
