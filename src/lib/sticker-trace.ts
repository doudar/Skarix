import ClipperLib from 'clipper-lib';
import { contours } from 'd3-contour';
import { designSvg, newElement, validateStickerDesign, type StickerDesign } from './sticker-design';
import { designOutputBounds } from './sticker-contours';
import { fitArtworkLayers } from './sticker-fit-cut';
import { multiply } from './design-appearance';

// Integer micrometres keep offsets independent of source resolution.
const units = 1000;
export type TraceOptions = { border: number; holes: boolean };
export function silhouetteRings(
  alpha: number[],
  width: number,
  height: number,
  mmWidth: number,
  mmHeight: number,
) {
  // Bound work before marching squares constructs polygons for noisy images.
  let edges = 0;
  const isSolid = (value: number) => value >= 128;
  for (let i = 0; i < alpha.length; i++) {
    const inside = isSolid(alpha[i]);
    if (i % width && inside !== isSolid(alpha[i - 1])) edges++;
    if (i >= width && inside !== isSolid(alpha[i - width])) edges++;
  }
  if (edges > 80000) throw Error('The silhouette has too much fine detail. Use simpler artwork.');
  const polygons = contours().size([width, height]).contour(alpha, 128).coordinates;
  return polygons.flatMap((polygon) => {
    const rings: ClipperLib.Paths = [];
    for (const [i, ring] of polygon.entries()) {
      const path = ClipperLib.Clipper.CleanPolygon(
        ring.slice(0, -1).map(([x, y]) => ({
          X: Math.round(((x * mmWidth) / width) * units),
          Y: Math.round(((y * mmHeight) / height) * units),
        })),
        35,
      );
      // Skip isolated specks and pinholes smaller than a quarter square millimetre.
      if (Math.abs(ClipperLib.Clipper.Area(path)) < units * units * 0.25) {
        if (!i) break;
        continue;
      }
      if (ClipperLib.Clipper.Orientation(path) !== (i === 0)) path.reverse();
      rings.push(path);
    }
    return rings.length ? [rings] : [];
  });
}

export async function readSilhouette(design: StickerDesign) {
  const elements = fitArtworkLayers(design);
  await document.fonts.ready;
  const bounds = { x: 0, y: 0, width: design.width, height: design.height };
  const svg = designSvg({ ...design, elements }, { bounds, artworkOnly: true });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = Math.min(12, 1536 / Math.max(design.width, design.height));
    canvas.width = Math.ceil(design.width * scale);
    canvas.height = Math.ceil(design.height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = new Array<number>(canvas.width * canvas.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3];
    return silhouetteRings(alpha, canvas.width, canvas.height, design.width, design.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function tracedDesign(
  design: StickerDesign,
  polygons: ClipperLib.Paths[],
  { border, holes }: TraceOptions,
) {
  if (!Number.isFinite(border) || border < 0 || border > 20)
    throw Error('Choose a border from 0 to 20 mm.');
  const rings = polygons.flatMap((p) => (holes ? p : p.slice(0, 1)));
  if (!rings.length)
    throw Error('No silhouette found. Use visible artwork with a solid area of at least 0.25 mm².');
  const joined = ClipperLib.Clipper.SimplifyPolygons(rings, ClipperLib.PolyFillType.pftNonZero);
  const offset = new ClipperLib.ClipperOffset(2, 25);
  offset.AddPaths(joined, ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const tree = new ClipperLib.PolyTree();
  offset.Execute(tree, border * units);
  // Visit interior cuts before their enclosing outline releases the sticker.
  const paths = (
    holes
      ? ClipperLib.Clipper.ClosedPathsFromPolyTree(tree).reverse()
      : tree.Childs().map((n) => n.Contour())
  ).filter((path) => Math.abs(ClipperLib.Clipper.Area(path)) >= units * units * 0.25);
  if (!paths.length) throw Error('No usable cut outlines remain.');
  if (paths.some((p) => p.length > 2000))
    throw Error('This outline is too detailed. Use simpler artwork.');
  const box = ClipperLib.JS.BoundsOfPaths(paths);
  const dx = Math.max(0, -box.left / units),
    dy = Math.max(0, -box.top / units);
  const width = dx + Math.max(design.width, box.right / units);
  const height = dy + Math.max(design.height, box.bottom / units);
  if (width > 250 || height > 250)
    throw Error('The outline exceeds the 250 mm canvas limit. Reduce the border or artwork size.');
  const elements = fitArtworkLayers(design).map((e) => {
    if (e.parentId || !(dx || dy)) return e;
    if (e.matrix) return { ...e, matrix: multiply([1, 0, 0, 1, dx, dy], e.matrix) };
    return { ...e, x: e.x + dx, y: e.y + dy };
  });
  for (const path of paths) {
    const { left, top, right, bottom } = ClipperLib.JS.BoundsOfPath(path);
    elements.push({
      ...newElement('draw', design),
      name: 'Traced outline',
      operation: 'cut',
      closed: true,
      fill: 'transparent',
      strokeWidth: 0,
      x: left / units + dx,
      y: top / units + dy,
      width: (right - left) / units,
      height: (bottom - top) / units,
      points: path.map((p) => ({
        x: (p.X - left) / (right - left),
        y: (p.Y - top) / (bottom - top),
      })),
    });
  }
  const reference = design.reference && {
    ...design.reference,
    x: design.reference.x + dx,
    y: design.reference.y + dy,
  };
  const result = validateStickerDesign({
    ...design,
    width,
    height,
    reference,
    elements,
    cropToCuts: true,
    fitCut: undefined,
  });
  designOutputBounds(result);
  return result;
}
