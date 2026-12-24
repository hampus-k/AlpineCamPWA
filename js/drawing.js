// Geometri för stillbilder och ritningar, utan koppling till webbläsaren. Punkter anges som [x, y],
// 0..1 av hela stillbilden, så att ritningen varken beror på skärmen eller på beskärningen.

export const TOOLS = { LINE: 'Linje', ARROW: 'Pil', CIRCLE: 'Ring', PEN: 'Penna' };
// Starka färger som syns mot snö. Figurerna får dessutom en mörk kant.
export const COLORS = { '#FF1744': 'Röd', '#FFEA00': 'Gul', '#00E676': 'Grön', '#2979FF': 'Blå' };

export const FULL = { left: 0, top: 0, right: 1, bottom: 1 };
export const NO_ZOOM = { scale: 1, left: 0, top: 0 };
const MAX_SCALE = 8;
const MIN_CROP = 0.06;
const MIN_EXTENT = 0.01;

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);
export const widthOf = (r) => r.right - r.left;
export const heightOf = (r) => r.bottom - r.top;

/** Pennan samlar punkter, övriga verktyg har start och slut. */
export const extend = (drawing, point) =>
  ({ ...drawing, points: drawing.tool === 'PEN' ? [...drawing.points, point] : [drawing.points[0], point] });

/** Falskt för en oavsiktlig nuddning. `visible` är den del av bilden som syns på skärmen. */
export const isDeliberate = ({ points }, visible) => points.length > 1 && points.some(([x, y]) =>
  Math.hypot((x - points[0][0]) / widthOf(visible), (y - points[0][1]) / heightOf(visible)) > MIN_EXTENT);

/** Den del av bilden som syns när man har zoomat in i det beskurna. */
export const visiblePart = (crop, v) => ({
  left: crop.left + v.left * widthOf(crop),
  top: crop.top + v.top * heightOf(crop),
  right: crop.left + (v.left + 1 / v.scale) * widthOf(crop),
  bottom: crop.top + (v.top + 1 / v.scale) * heightOf(crop),
});

/** En nypgest i andelar av vyns storlek. Punkten under fingrarna ligger kvar där den är. */
export function zoomBy(v, { x, y, dx = 0, dy = 0, factor = 1 }) {
  const scale = clamp(v.scale * factor, 1, MAX_SCALE);
  const limit = 1 - 1 / scale;
  return {
    scale,
    left: clamp(v.left + (x - dx) / v.scale - x / scale, 0, limit),
    top: clamp(v.top + (y - dy) / v.scale - y / scale, 0, limit),
  };
}

/** Flyttar ett hörn. Rektangeln stannar inom bilden och blir aldrig för liten. */
export const moveCorner = (r, isLeft, isTop, dx, dy) => ({
  left: isLeft ? clamp(r.left + dx, 0, r.right - MIN_CROP) : r.left,
  top: isTop ? clamp(r.top + dy, 0, r.bottom - MIN_CROP) : r.top,
  right: isLeft ? r.right : clamp(r.right + dx, r.left + MIN_CROP, 1),
  bottom: isTop ? r.bottom : clamp(r.bottom + dy, r.top + MIN_CROP, 1),
});

export function moveRect(r, dx, dy) {
  const x = clamp(dx, -r.left, 1 - r.right);
  const y = clamp(dy, -r.top, 1 - r.bottom);
  return { left: r.left + x, top: r.top + y, right: r.right + x, bottom: r.bottom + y };
}

/** Ändpunkterna på pilspetsens två streck, i pixlar. */
export function arrowHead([x1, y1], [x2, y2], length) {
  const direction = Math.atan2(y2 - y1, x2 - x1);
  return [0.5, -0.5].map((a) => [x2 - length * Math.cos(direction + a), y2 - length * Math.sin(direction + a)]);
}

/**
 * Fyller ytan (`width` x `height`) med delen `visible` av bilden och ritar figurerna. Linjebredden följer
 * beskärningen, inte zoomen. Samma kod används på skärmen och i den sparade bilden.
 */
export function paint(ctx, { image, drawings, crop, visible, width, height }) {
  const fullWidth = width / widthOf(visible);
  const fullHeight = height / heightOf(visible);
  const line = Math.max(fullWidth * widthOf(crop), fullHeight * heightOf(crop)) * 0.005;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.translate(-visible.left * fullWidth, -visible.top * fullHeight);
  ctx.drawImage(image, 0, 0, fullWidth, fullHeight);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const { tool, color, points: relative } of drawings) {
    if (relative.length < 2) continue;
    const points = relative.map(([x, y]) => [x * fullWidth, y * fullHeight]);
    const start = points[0];
    const end = points[points.length - 1];
    ctx.beginPath();
    if (tool === 'CIRCLE') {
      ctx.ellipse((start[0] + end[0]) / 2, (start[1] + end[1]) / 2,
        Math.abs(end[0] - start[0]) / 2, Math.abs(end[1] - start[1]) / 2, 0, 0, 2 * Math.PI);
    } else {
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    }
    if (tool === 'ARROW') {
      const [a, b] = arrowHead(start, end, line * 5);
      ctx.moveTo(...a);
      ctx.lineTo(...end);
      ctx.lineTo(...b);
    }
    ctx.lineWidth = line * 1.7;
    ctx.strokeStyle = 'rgb(0 0 0 / 0.5)';
    ctx.stroke();
    ctx.lineWidth = line;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}
