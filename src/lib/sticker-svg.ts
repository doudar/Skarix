import { Parser } from 'htmlparser2';

const tags = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'clipPath',
  'linearGradient',
  'radialGradient',
  'stop',
  'title',
  'desc',
  'text',
  'tspan',
  'image',
]);
const fontTags = new Set(['font', 'font-face', 'glyph', 'missing-glyph']);
const fontAttrs = new Set(['horiz-adv-x', 'units-per-em', 'ascent', 'descent', 'unicode']);
const namespaces = new Map([
  ['xmlns', 'http://www.w3.org/2000/svg'],
  ['xmlns:xlink', 'http://www.w3.org/1999/xlink'],
  ['xmlns:ooo', 'http://xml.openoffice.org/svg/export'],
  ['xmlns:presentation', 'http://sun.com/xmlns/staroffice/presentation'],
  ['xmlns:smil', 'http://www.w3.org/2001/SMIL20/'],
  ['xmlns:anim', 'urn:oasis:names:tc:opendocument:xmlns:animation:1.0'],
  ['xmlns:svg', 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0'],
]);
const attrs = new Set([
  'id',
  'aria-label',
  'width',
  'height',
  'viewBox',
  'preserveAspectRatio',
  'transform',
  'd',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'points',
  'fill',
  'fill-rule',
  'fill-opacity',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'clip-path',
  'clip-rule',
  'clipPathUnits',
  'style',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'textLength',
  'lengthAdjust',
  'white-space',
  'xml:space',
  'dominant-baseline',
  'letter-spacing',
  'word-spacing',
  'dx',
  'dy',
  'version',
]);

function embeddedPngPixels(value: string): number {
  // Require a PNG signature and IHDR, then check dimensions before decoding compressed data.
  const data = /^data:image\/png;base64,(iVBORw0KGgoAAAANSUhEUg[A-Za-z0-9+/]+={0,2})$/.exec(
    value,
  )?.[1];
  if (!data || data.length < 44 || data.length % 4)
    throw new Error('SVG images must be embedded PNGs. Embed linked graphics or export as PNG.');
  const bytes = Uint8Array.from(atob(data.slice(0, 32)), (c) => c.charCodeAt(0));
  const header = new DataView(bytes.buffer);
  const pixels = header.getUint32(16) * header.getUint32(20);
  if (!pixels) throw new Error('Invalid embedded PNG dimensions.');
  return pixels;
}

/** Return the checked XML. Never pass the original document type to the browser. */
export function validateStickerSvg(source: string) {
  if (source.length > 10_000_000) throw new Error('Use an SVG under 10 MB.');
  // Permit line wrapping and either XML quote style, but no internal subset or other DTD.
  source = source.replace(
    /<!DOCTYPE\s+svg\s+PUBLIC\s+("[^"]*"|'[^']*')\s+("[^"]*"|'[^']*')\s*>/,
    (declaration, publicId: string, systemId: string) =>
      publicId.slice(1, -1) === '-//W3C//DTD SVG 1.1//EN' &&
      systemId.slice(1, -1) === 'http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd'
        ? ''
        : declaration,
  );
  if (/<!DOCTYPE|<!ENTITY/i.test(source))
    throw new Error('Export a plain SVG without custom document types or entities.');
  const images = new Set<string>();
  let elements = 0,
    embeddedPixels = 0,
    root = '';
  const parser = new Parser(
    {
      onprocessinginstruction(name) {
        if (name !== '?xml') throw new Error('SVG processing instructions are not supported.');
      },
      onopentag(name, attributes) {
        if (!elements++) root = name;
        if (elements > 100_000 || (!tags.has(name) && !fontTags.has(name)))
          throw new Error(
            `Unsupported SVG element: ${name}. Export a plain SVG with text converted to paths, or use PNG.`,
          );
        if (name === 'image') {
          const urls = [attributes.href, attributes['xlink:href']].filter((v) => v !== undefined);
          if (urls.length !== 1) throw new Error('Each SVG image needs one embedded PNG.');
          embeddedPixels += embeddedPngPixels(urls[0]);
          if (embeddedPixels > 24_000_000)
            throw new Error('Reduce embedded PNGs to 24 megapixels in total.');
          images.add(urls[0]);
        }
        for (const [key, value] of Object.entries(attributes)) {
          if (name === 'image' && (key === 'href' || key === 'xlink:href')) continue;
          if (key.startsWith('xmlns')) {
            if (namespaces.get(key) !== value) throw new Error('Invalid SVG namespace.');
            continue;
          }
          if (key === 'class' || (fontTags.has(name) && fontAttrs.has(key))) continue;
          if (name === 'g' && (key === 'ooo:slide' || key === 'ooo:id-list')) continue;
          if (!attrs.has(key))
            throw new Error(`Unsupported SVG attribute: ${key}. Export a plain SVG or use PNG.`);
          const withoutInternalRefs = value.replace(/url\(\s*(['"]?)#[a-zA-Z_][\w.-]*\1\s*\)/g, '');
          if (
            /url|\\|@import|expression\s*\(|javascript:|data:|https?:|\/\//i.test(
              withoutInternalRefs,
            )
          )
            throw new Error('SVG external resources and executable styles are not supported.');
          if (
            key === 'style' &&
            !value
              .split(';')
              .filter((v) => v.trim())
              .every((declaration) => {
                const split = declaration.indexOf(':');
                const property = declaration.slice(0, split).trim();
                return split > 0 && attrs.has(property) && property !== 'style';
              })
          )
            throw new Error('SVG contains unsupported styling. Export a plain SVG or use PNG.');
        }
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(source);
  parser.end();
  if (root !== 'svg') throw new Error('Expected an SVG drawing.');
  return { source, images };
}

function mmLength(value: string | null): number | undefined {
  const match = value?.match(/^([\d.]+)\s*(mm|cm|in|pt|px)?$/);
  if (!match) return;
  const factor = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, px: 25.4 / 96 }[match[2] || 'px']!;
  const length = Number(match[1]) * factor;
  return Number.isFinite(length) && length > 0 ? length : undefined;
}
type SvgArtwork = { name: string; image: string; sizeMm?: { width: number; height: number } };

async function rasterize(
  root: SVGSVGElement,
  name: string,
  width: number,
  height: number,
): Promise<SvgArtwork> {
  if (![width, height].every((n) => Number.isFinite(n) && n > 0 && n <= 500))
    throw new Error('SVG dimensions must be between 0 and 500 mm.');
  const scale = Math.min(600 / 25.4, 6000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  root.setAttribute('width', String(canvas.width));
  root.setAttribute('height', String(canvas.height));
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }),
  );
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not render the SVG.'));
      image.src = url;
    });
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { name, image: canvas.toDataURL('image/png'), sizeMm: { width, height } };
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}

// Office wraps a single page in a SlideGroup and can add an empty master slide.
// Its invisible bounding rectangles extend beyond the page, so keep the declared size.
function isOfficePage(root: SVGSVGElement): boolean {
  if (!root.hasAttribute('xmlns:ooo')) return false;
  if (root.querySelectorAll('g.Slide').length > 1)
    throw new Error('This SVG contains multiple slides. Export each page as a separate SVG.');
  return (
    root.querySelectorAll(':scope > g.SlideGroup').length === 1 &&
    Array.from(root.children).every(
      (el) =>
        el.matches('g.SlideGroup, defs, title, desc') ||
        (el.localName === 'g' && !el.querySelector(':not(g)')),
    )
  );
}

export async function importStickerSvg(file: File, splitGroups = false): Promise<SvgArtwork[]> {
  if (file.size > 10_000_000) throw new Error('Use an SVG under 10 MB.');
  const { source, images } = validateStickerSvg(await file.text());
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  if (parsed.querySelector('parsererror')) throw new Error('The SVG is not valid XML.');
  const root = parsed.documentElement as unknown as SVGSVGElement;
  const wholePage = isOfficePage(root) || !splitGroups;
  // SVG rendering can silently omit a corrupt graphic. Check each distinct PNG first.
  for (const data of images) {
    const image = new Image();
    image.src = data;
    try {
      await image.decode();
    } catch {
      throw new Error('Could not read an embedded PNG. Re-export the SVG or use PNG.');
    }
  }
  // Chromium uses installed fonts. Keep legacy font tables and CSS classes out of the editor DOM.
  for (const node of parsed.querySelectorAll('font, font-face, glyph, missing-glyph'))
    node.remove();
  for (const node of parsed.querySelectorAll('[class]')) node.removeAttribute('class');
  const view = (root.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const width = mmLength(root.getAttribute('width')) ?? (view[2] * 25.4) / 96,
    height = mmLength(root.getAttribute('height')) ?? (view[3] * 25.4) / 96;
  if (wholePage) {
    // Without a viewBox the drawing uses CSS pixels, even when the outer size is in millimeters.
    if (!root.hasAttribute('viewBox'))
      root.setAttribute('viewBox', `0 0 ${(width * 96) / 25.4} ${(height * 96) / 25.4}`);
    return [await rasterize(root, file.name, width, height)];
  }
  if (view.length !== 4 || view.some((n) => !Number.isFinite(n)) || view[2] <= 0 || view[3] <= 0)
    throw new Error('Grouped SVG import requires a viewBox with physical dimensions.');
  const groups = Array.from(root.children).filter((node) => node.localName === 'g');
  if (
    !groups.length ||
    groups.length > 500 ||
    Array.from(root.children).some(
      (node) => !['g', 'defs', 'title', 'desc'].includes(node.localName),
    )
  )
    throw new Error(
      'Put each label in its own top-level group (up to 500), or import individual files.',
    );
  const measure = document.importNode(root, true);
  measure.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none';
  measure.setAttribute('aria-hidden', 'true');
  document.body.append(measure);
  try {
    const measured = Array.from(measure.children).filter(
      (node) => node.localName === 'g',
    ) as SVGGraphicsElement[];
    const result: SvgArtwork[] = [];
    let totalBytes = 0;
    for (const [index, group] of groups.entries()) {
      const localBox = measured[index].getBBox();
      const matrix = measured[index].transform.baseVal.consolidate()?.matrix;
      const corners = [
        [localBox.x, localBox.y],
        [localBox.x + localBox.width, localBox.y],
        [localBox.x, localBox.y + localBox.height],
        [localBox.x + localBox.width, localBox.y + localBox.height],
      ].map(([x, y]) =>
        matrix
          ? { x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f }
          : { x, y },
      );
      const left = Math.min(...corners.map((p) => p.x)),
        top = Math.min(...corners.map((p) => p.y));
      const box = {
        x: left,
        y: top,
        width: Math.max(...corners.map((p) => p.x)) - left,
        height: Math.max(...corners.map((p) => p.y)) - top,
      };
      const drawing = root.cloneNode(false) as SVGSVGElement;
      drawing.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
      for (const node of Array.from(root.children))
        if (node.localName === 'defs') drawing.append(node.cloneNode(true));
      const local = group.cloneNode(true) as Element;
      // Keep the group's transform and crop to transformed bounds, including rotation or scale.
      drawing.append(local);
      const artwork = await rasterize(
        drawing,
        group.id || `${file.name} ${index + 1}`,
        (box.width * width) / view[2],
        (box.height * height) / view[3],
      );
      totalBytes += artwork.image.length;
      if (totalBytes > 50_000_000)
        throw new Error('The rendered labels exceed 50 MB. Import smaller batches.');
      result.push(artwork);
    }
    return result;
  } finally {
    measure.remove();
  }
}
