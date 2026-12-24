// Skriva och rita en åkaranalys, i helskärm ovanpå klippet.
//
// Ett utkast (`draft`) har: existing (sparad analys eller null), text, image (canvas utan ritningar eller null),
// newStill, positionMs, drawings, crop, stage ('draw', 'text' eller 'pick') och previous.

import * as db from './db.js';
import {
  COLORS, FULL, NO_ZOOM, TOOLS, extend, heightOf, isDeliberate, moveCorner, moveRect, paint, visiblePart, widthOf, zoomBy,
} from './drawing.js';
import { gestures } from './gestures.js';
import { renderStill, stillToJpeg } from './still.js';
import { confirmDialog, h, toast } from './ui.js';

/** Längsta kommentaren SSLK Coachen tar emot. */
const MAX_TEXT = 1000;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isEdited = (d) => !same(d.drawings, d.existing?.drawings ?? []) || !same(d.crop, d.existing?.crop ?? null);
/** Något som skulle saknas om utkastet kastades. En ny analys med bara en orörd stillbild räknas inte. */
const hasChanges = (d) => d.text !== (d.existing?.text ?? '') || isEdited(d) || Boolean(d.existing && d.newStill);

export const newDraft = (existing = null, image = null) => ({
  existing, image, text: existing?.text ?? '', newStill: false, positionMs: existing?.positionMs ?? null,
  drawings: existing?.drawings ?? [], crop: existing?.crop ?? null, stage: 'text', previous: null,
});

/** En ny stillbild till utkastet. Texten är kvar, men ritningar och beskärning hörde till den gamla bilden. */
export const withStill = (draft, image, positionMs) =>
  ({ ...draft, image, positionMs, newStill: true, drawings: [], crop: null, stage: 'draw' });

async function save(clipId, d) {
  const analysis = { clipId, createdAt: Date.now(), base: null, image: null, imageId: null, ...d.existing, text: d.text.trim() };
  if (d.image && (d.newStill || isEdited(d))) {
    if (d.newStill) analysis.base = await stillToJpeg(d.image);
    analysis.image = d.drawings.length || d.crop ? await stillToJpeg(renderStill(d.image, d.drawings, d.crop)) : analysis.base;
    Object.assign(analysis, { imageId: crypto.randomUUID(), drawings: d.drawings, crop: d.crop, positionMs: d.positionMs });
  }
  await db.saveAnalysis({ drawings: [], crop: null, positionMs: null, ...analysis });
}

/**
 * Visar utkastet. `onChange` får varje ändring, så att utkastet finns kvar om vyn ritas om. `onPick` visar filmen
 * för att välja en annan stillbild. `onClose(saved)` anropas när utkastet är sparat eller kastat.
 */
export function openEditor({ clipId, draft, signal, onChange, onPick, onClose }) {
  let page = null;
  const root = h('dialog', { className: 'editor', ariaLabel: 'Åkaranalys' });
  const update = (change) => { draft = { ...draft, ...change }; onChange(draft); };
  const go = (change) => { update(change); show(); };
  const finish = (saved) => { close(); onClose(saved); };
  const close = () => { page?.close?.(); root.remove(); };

  function show() {
    page?.close?.();
    page = draft.stage === 'draw' && draft.image ? drawPage() : textPage();
    root.replaceChildren(...page.content);
    page.start?.();
  }

  const discard = async (changed, action) => {
    if (!changed || await confirmDialog('Kasta ändringarna?', 'Kasta')) action();
  };

  function drawPage() {
    const { previous } = draft;
    const back = () => {
      if (!previous) return discard(hasChanges(draft), () => finish(false));
      const changed = draft.image === previous.image
        ? !same([draft.drawings, draft.crop], [previous.drawings, previous.crop])
        : draft.drawings.length > 0 || Boolean(draft.crop);
      return discard(changed, () => { draft = previous; onChange(draft); show(); });
    };
    return drawing({ getDraft: () => draft, update, back, done: () => go({ stage: 'text', previous: null }) });
  }

  function textPage() {
    const back = () => {
      if (!draft.existing && draft.image) go({ stage: 'draw' });
      else discard(hasChanges(draft), () => finish(false));
    };
    const canSave = () => Boolean(draft.text.trim() || draft.image);
    const saveButton = h('button', { className: 'primary', disabled: !canSave(), onclick: async () => {
      saveButton.disabled = true;
      try {
        await save(clipId, draft);
        finish(true);
      } catch (e) {
        console.error(e);
        toast(e.name === 'QuotaExceededError' ? 'Analysen fick inte plats. Radera några klipp först.' : 'Analysen kunde inte sparas.');
        saveButton.disabled = false;
      }
    } }, 'Spara');
    const text = h('textarea', {
      rows: 4, maxLength: MAX_TEXT, value: draft.text, ariaLabel: 'Kort analys', placeholder: 'Kort analys',
      oninput: () => { update({ text: text.value }); saveButton.disabled = !canSave(); },
    });
    const preview = draft.image && renderStill(draft.image, draft.drawings, draft.crop);
    if (preview) preview.className = 'preview';
    return {
      back,
      content: [
        h('header', {}, h('button', { className: 'back', ariaLabel: 'Tillbaka', onclick: back }, '‹'), h('h1', {}, 'Analys'), saveButton),
        h('div', { className: 'pad stack' }, text,
          h('div', { className: 'row' },
            draft.image && h('button', { onclick: () => go({ stage: 'draw', previous: draft }) }, 'Rita'),
            h('button', { onclick: () => { update({ stage: 'pick', previous: draft }); close(); onPick(); } }, draft.image ? 'Byt stillbild' : 'Lägg till stillbild')),
          preview),
      ],
    };
  }

  // Androids tillbakaknapp och Esc ska fråga innan något kastas.
  root.addEventListener('cancel', (e) => { e.preventDefault(); page.back(); });
  signal.addEventListener('abort', close);
  document.body.append(root);
  root.showModal();
  show();
}

let tool = 'LINE';
let color = Object.keys(COLORS)[0];

const icon = (path) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
};
const ICONS = {
  LINE: 'M4 20 20 4', ARROW: 'M5 19 19 5M9 5h10v10', CIRCLE: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16', PEN: 'M3 17c4-12 7-12 7-4s4 8 11-6',
  undo: 'M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3', clear: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', crop: 'M7 2v15h15M2 7h15v15',
};
const iconButton = (name, label, onclick) => h('button', { className: 'tool', ariaLabel: label, title: label, onclick }, icon(ICONS[name]));

/** Ritvyn. Ett finger ritar, två zoomar och flyttar bilden. Beskärningen är ett läge i samma vy. */
function drawing({ getDraft, update, back, done }) {
  const { image } = getDraft();
  const canvas = h('canvas', { ariaLabel: 'Stillbild att rita på' });
  const area = h('div', { className: 'draw-area' }, canvas);
  const bar = h('div', { className: 'draw-bar' });
  const tools = h('div', { className: 'draw-tools' });
  let viewport = NO_ZOOM;
  let current = null; // figuren som ritas just nu
  let cropping = null; // rektangeln som justeras
  let cropDrag = null;
  let frame = 0;

  const crop = () => getDraft().crop ?? FULL;
  const shown = () => (cropping ? FULL : visiblePart(crop(), viewport));

  function resize() {
    const part = cropping ? FULL : crop();
    const ratio = (image.width * widthOf(part)) / (image.height * heightOf(part));
    // Plats för fingret när ett hörn ligger vid bildens kant.
    const margin = cropping ? 48 : 0;
    const width = Math.max(1, Math.min(area.clientWidth - margin, (area.clientHeight - margin) * ratio));
    const scale = devicePixelRatio || 1;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${width / ratio}px`;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round((width / ratio) * scale);
    draw();
  }

  function draw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const ctx = canvas.getContext('2d');
      const { width, height } = canvas;
      const { drawings } = getDraft();
      paint(ctx, { image, drawings: current ? [...drawings, current] : drawings, crop: crop(), visible: shown(), width, height });
      if (cropping) drawCrop(ctx, width, height);
    });
  }

  function drawCrop(ctx, width, height) {
    const r = cropping;
    const box = [r.left * width, r.top * height, widthOf(r) * width, heightOf(r) * height];
    const unit = devicePixelRatio || 1;
    ctx.fillStyle = 'rgb(0 0 0 / 0.6)';
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(...box);
    ctx.fill('evenodd');
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    ctx.lineWidth = 2 * unit;
    ctx.strokeRect(...box);
    for (const x of [r.left, r.right]) {
      for (const y of [r.top, r.bottom]) {
        ctx.beginPath();
        ctx.arc(x * width, y * height, 13 * unit, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
  }

  const clamp01 = (v) => Math.min(Math.max(v, 0), 1);
  const toImage = ([x, y]) => {
    const part = shown();
    return [part.left + clamp01(x) * widthOf(part), part.top + clamp01(y) * heightOf(part)];
  };

  function startCropDrag([x, y]) {
    const r = cropping;
    const isLeft = Math.abs(x - r.left) < Math.abs(x - r.right);
    const isTop = Math.abs(y - r.top) < Math.abs(y - r.bottom);
    const distance = Math.hypot((x - (isLeft ? r.left : r.right)) * canvas.clientWidth, (y - (isTop ? r.top : r.bottom)) * canvas.clientHeight);
    const corner = distance < 40;
    if (!corner && (x < r.left || x > r.right || y < r.top || y > r.bottom)) return null;
    return ([nx, ny]) => (corner ? moveCorner(r, isLeft, isTop, nx - x, ny - y) : moveRect(r, nx - x, ny - y));
  }

  gestures(canvas, {
    onStart: (p) => {
      if (cropping) cropDrag = startCropDrag(p);
      else current = { tool, color, points: [toImage(p)] };
    },
    onMove: (p) => {
      if (cropping) cropping = cropDrag?.(p) ?? cropping;
      else if (current) current = extend(current, toImage(p));
      draw();
    },
    onEnd: () => {
      cropDrag = null;
      if (current && isDeliberate(current, shown())) update({ drawings: [...getDraft().drawings, current] });
      current = null;
      draw();
      buttons();
    },
    onCancel: () => { current = null; cropDrag = null; draw(); },
    onZoom: (z) => { if (!cropping) { viewport = zoomBy(viewport, z); draw(); } },
  });

  function buttons() {
    if (cropping) {
      bar.replaceChildren(
        h('button', { onclick: () => leaveCrop() }, 'Avbryt'),
        h('button', { onclick: () => { cropping = FULL; draw(); } }, 'Hela bilden'),
        h('button', { className: 'primary', onclick: () => {
          update({ crop: same(cropping, FULL) ? null : cropping });
          viewport = NO_ZOOM;
          leaveCrop();
        } }, 'Beskär'));
      tools.replaceChildren();
      return;
    }
    const undo = iconButton('undo', 'Ångra senaste ritningen', () => { update({ drawings: getDraft().drawings.slice(0, -1) }); draw(); buttons(); });
    const clear = iconButton('clear', 'Rensa alla ritningar', async () => {
      if (!await confirmDialog('Rensa alla ritningar?', 'Rensa')) return;
      update({ drawings: [] });
      draw();
      buttons();
    });
    undo.disabled = clear.disabled = getDraft().drawings.length === 0;
    bar.replaceChildren(
      h('button', { className: 'tool', ariaLabel: 'Avbryt', onclick: back }, '✕'), undo, clear,
      // Börjar med det som syns, så att man kan zooma in och sedan beskära direkt.
      iconButton('crop', 'Beskär', () => { cropping = shown(); buttons(); resize(); }),
      h('button', { className: 'primary', onclick: done }, 'Nästa'));
    tools.replaceChildren(
      h('div', {}, Object.entries(TOOLS).map(([key, label]) => {
        const b = iconButton(key, label, () => { tool = key; buttons(); });
        b.ariaPressed = String(tool === key);
        return b;
      })),
      h('div', {}, Object.entries(COLORS).map(([key, label]) => {
        const b = h('button', { className: 'color', ariaLabel: label, ariaPressed: String(color === key), onclick: () => { color = key; buttons(); } });
        b.style.setProperty('--color', key);
        return b;
      })));
  }

  function leaveCrop() {
    cropping = null;
    buttons();
    resize();
  }

  const observer = new ResizeObserver(resize);
  buttons();
  return {
    back: () => (cropping ? leaveCrop() : back()),
    content: [h('div', { className: 'draw' }, bar, area, tools)],
    start: () => observer.observe(area),
    close: () => { observer.disconnect(); cancelAnimationFrame(frame); },
  };
}
