import test from 'node:test';
import assert from 'node:assert/strict';
import { silhouetteRings, tracedDesign } from '../src/lib/sticker-trace';
import { designCutPaths, designOutputBounds, pathSvg } from '../src/lib/sticker-contours';
import { newDesign, newElement, validateStickerDesign } from '../src/lib/sticker-design';

const design = newDesign(40, 40);
function trace(mask: (x: number, y: number) => boolean, border = 0, holes = false) {
  const size = 160;
  const alpha = Array.from({ length: size * size }, (_, i) =>
    mask(((i % size) + 0.5) / 4, (Math.floor(i / size) + 0.5) / 4) ? 255 : 0,
  );
  return tracedDesign(design, silhouetteRings(alpha, size, size, 40, 40), { border, holes });
}
test('tracing follows concavities, omits specks before adding the border, and saves editable paths', () => {
  const lShape = (x: number, y: number) =>
    (x >= 5 && x < 20 && y >= 5 && y < 20 && (x < 10 || y >= 15)) || (x < 0.25 && y < 0.25);
  const result = trace(lShape, 2);
  const [cut] = designCutPaths(result);
  assert.equal(result.elements.filter((e) => e.operation === 'cut').length, 1);
  assert.equal(cut.closed, true);
  assert.ok(cut.points.some((p) => Math.abs(p.x - 12) < 0.3 && Math.abs(p.y - 13) < 0.3));
  const box = designOutputBounds(result);
  assert.ok(Math.abs(box.x - 3) < 0.2 && Math.abs(box.width - 19) < 0.2);
  assert.equal(
    pathSvg(designCutPaths(validateStickerDesign(JSON.parse(JSON.stringify(result))))[0]),
    pathSvg(cut),
  );
});
test('interior cuts are optional and disappear when the border fills the hole', () => {
  const donut = (x: number, y: number) =>
    Math.hypot(x - 20, y - 20) < 12 && Math.hypot(x - 20, y - 20) > 3;
  assert.equal(designCutPaths(trace(donut)).length, 1);
  assert.equal(designCutPaths(trace(donut, 0, true)).length, 2);
  assert.equal(designCutPaths(trace(donut, 4, true)).length, 1);
});
test('offset unions neighboring islands so the cutter never crosses the shared border', () => {
  const pieces = (x: number, y: number) =>
    y >= 10 && y < 20 && ((x >= 5 && x < 15) || (x >= 17 && x < 27));
  assert.equal(designCutPaths(trace(pieces)).length, 2);
  assert.equal(designCutPaths(trace(pieces, 2)).length, 1);
});
test('empty artwork and locked cuts leave the design intact', () => {
  assert.throws(() => trace(() => false), /No silhouette/);
  const locked = {
    ...design,
    elements: [{ ...newElement('shape', design), operation: 'cut' as const, locked: true }],
  };
  assert.throws(
    () =>
      tracedDesign(
        locked,
        [
          [
            [
              { X: 0, Y: 0 },
              { X: 5000, Y: 0 },
              { X: 0, Y: 5000 },
            ],
          ],
        ],
        { border: 1, holes: false },
      ),
    /Unlock/,
  );
});
