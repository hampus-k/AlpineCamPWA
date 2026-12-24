import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as draw from '../js/drawing.js';
import { zoomLabel, zoomTicks } from '../js/zoom.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} skiljer sig från ${b}`);

test('punkten under fingrarna ligger kvar när man zoomar', () => {
  const v = draw.zoomBy(draw.NO_ZOOM, { x: 0.3, y: 0.7, factor: 2 });
  const part = draw.visiblePart(draw.FULL, v);
  close(part.left + 0.3 * draw.widthOf(part), 0.3);
  close(part.top + 0.7 * draw.heightOf(part), 0.7);
});

test('zoomen stannar inom bilden och mellan 1x och 8x', () => {
  assert.deepEqual(draw.zoomBy(draw.NO_ZOOM, { x: 0.5, y: 0.5, dx: 0.4, factor: 0.5 }), { scale: 1, left: 0, top: 0 });
  assert.equal(draw.zoomBy(draw.NO_ZOOM, { x: 0.5, y: 0.5, factor: 100 }).scale, 8);
  const v = draw.zoomBy({ scale: 2, left: 0.5, top: 0.5 }, { x: 0.5, y: 0.5, dx: -1, dy: -1 });
  assert.deepEqual(v, { scale: 2, left: 0.5, top: 0.5 });
});

test('beskärningen håller sig inom bilden', () => {
  const r = { left: 0.2, top: 0.2, right: 0.6, bottom: 0.6 };
  assert.deepEqual(draw.moveCorner(r, true, true, -1, -1), { left: 0, top: 0, right: 0.6, bottom: 0.6 });
  close(draw.moveCorner(r, false, false, -1, 0).right, 0.26);
  const moved = draw.moveRect(r, 1, 0.1);
  close(moved.right, 1);
  close(moved.left, 0.6);
  close(moved.top, 0.3);
});

test('en nuddning blir ingen figur, och pennan samlar punkter', () => {
  const start = (tool) => ({ tool, color: '#FF1744', points: [[0.5, 0.5]] });
  assert.equal(draw.isDeliberate(start('LINE'), draw.FULL), false);
  assert.equal(draw.isDeliberate(draw.extend(start('LINE'), [0.501, 0.5]), draw.FULL), false);
  // Samma rörelse är avsiktlig när man har zoomat in.
  assert.equal(draw.isDeliberate(draw.extend(start('LINE'), [0.501, 0.5]), { left: 0.5, top: 0.5, right: 0.55, bottom: 0.55 }), true);
  const twice = (tool) => draw.extend(draw.extend(start(tool), [0.6, 0.6]), [0.7, 0.7]).points.length;
  assert.deepEqual([twice('PEN'), twice('LINE')], [3, 2]);
});

test('zoomhjulets streck och text', () => {
  const ticks = zoomTicks(1, 10);
  assert.deepEqual([ticks[0].ratio, ticks.at(-1).ratio], [1, 10]);
  assert.deepEqual(ticks.filter((t) => t.major).map((t) => t.ratio), [1, 2, 5, 10]);
  assert.deepEqual([1, 1.44, 1.96, 9.98, 12.4].map(zoomLabel), ['1x', '1,4x', '2x', '10x', '12x']);
});
