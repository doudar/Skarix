import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createCanvas, loadImage, Path2D } from '@napi-rs/canvas';
import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import { generateMarkedPrint, generatedPrintBundle } from '../src/lib/generated-print';
import { joyPrintArea, registrationGeometry } from '../src/lib/generated-registration';
import { joyPrintSheets } from '../src/lib/joy-print';
import { PT_PER_MM } from '../src/lib/registration';
import { newDesign, newElement } from '../src/lib/sticker-design';
import { newStickerProject } from '../src/lib/stickers';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const { prepareSheetJob } = createRequire(import.meta.url)('../electron/cutter/sheet-job.cjs');
Object.assign(globalThis, {
  Path2D,
  document: {
    createElement() {
      const canvas = createCanvas(1, 1);
      return Object.assign(canvas, {
        toBlob: (callback: (blob: Blob) => void) =>
          callback(
            new Blob([Uint8Array.from(canvas.toBuffer('image/png'))], { type: 'image/png' }),
          ),
      });
    },
  },
  createImageBitmap: async (blob: Blob) =>
    Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close() {} }),
});

function stickers(paper: 'letter' | 'a4', count: number) {
  const project = newStickerProject();
  project.machine = 'joy-2';
  Object.assign(project.settings, {
    paper,
    areaWidth: 100,
    width: 70,
    height: 145,
    cutMaterial: 'joy-2-sticker-paper',
  });
  const image = createCanvas(70, 145);
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#f00';
  ctx.fillRect(0, 0, 70, 145);
  project.artwork = [{ id: 'a', name: 'Red sticker', image: image.toDataURL('image/png') }];
  project.items = Array(count).fill('a');
  return project;
}

test('Joy 2 prints paired numbered portrait halves with their own marks and local cut coordinates', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  for (const paper of ['letter', 'a4'] as const) {
    const project = stickers(paper, 3);
    const result = await generateMarkedPrint({ kind: 'stickers', project });
    const job = JSON.parse(result.job);
    assert.equal(job.origin, 'piece-top-left');
    assert.equal(job.hardwareValidated, false);
    assert.deepEqual(
      job.sheets.map((s: { frontPdfPage: number; half: string }) => [s.frontPdfPage, s.half]),
      [
        [1, 'left'],
        [1, 'right'],
        [2, 'left'],
      ],
    );
    const registration = registrationGeometry('joy-2', paper);
    const { width, height } = registration.page;
    for (const [i, piece] of job.sheets.entries()) {
      assert.equal(piece.sheet, i + 1);
      assert.deepEqual(piece.registration, registration);
      assert.deepEqual(piece.contours, job.sheets[0].contours);
      assert.equal(prepareSheetJob(result.job, i).contourCount, 1);
    }
    const pdf = await PDFDocument.load(result.pdf);
    assert.equal(pdf.getPageCount(), 2);
    assert.equal(pdf.catalog.getOrCreateViewerPreferences().getPrintScaling(), 'None');
    assert.ok(
      Math.abs(pdf.getPage(0).getWidth() / PT_PER_MM - (paper === 'letter' ? 215.9 : 210)) < 1e-6,
    );
    const task = pdfjs.getDocument({ data: result.pdf.slice(), useSystemFonts: true });
    try {
      const doc = await task.promise;
      for (const n of [1, 2]) {
        const page = await doc.getPage(n);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const ctx = canvas.getContext('2d');
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: ctx as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
        const pixel = (x: number, y: number) =>
          Array.from(
            ctx.getImageData(Math.round(x * 2 * PT_PER_MM), Math.round(y * 2 * PT_PER_MM), 1, 1)
              .data,
          );
        const text = (await page.getTextContent()).items
          .flatMap((item) => ('str' in item ? [item.str] : []))
          .join(' ')
          .replace(/\s+/g, ' ');
        const trim = Array.from({ length: 30 }, (_, k) => pixel(width, 30 + k / 2)[0]);
        assert.ok(trim.some((v) => v < 230) && trim.includes(255), 'Missing dashed trim line');
        for (const side of [0, 1]) {
          const offset = side * width;
          const number = (n - 1) * 2 + side + 1;
          if (number === 4) {
            assert.deepEqual(pixel(offset + 20, 5.75), [255, 255, 255, 255]);
            assert.deepEqual(pixel(offset + 40, 70), [255, 255, 255, 255]);
            continue;
          }
          assert.ok(text.includes(`TOP ${number} / 3`), text);
          for (const x of [20, width - 20])
            for (const y of [5.75, height - 5.75])
              assert.deepEqual(pixel(offset + x, y), [0, 0, 0, 255]);
          assert.deepEqual(pixel(offset + 40, 70), [255, 0, 0, 255]);
        }
      }
    } finally {
      await task.destroy();
    }
    const zip = await JSZip.loadAsync(await generatedPrintBundle(result));
    assert.match(await zip.file('READ-ME.txt')!.async('string'), /dashed center line/);
    assert.match(await zip.file('PRINT-ORDER.txt')!.async('string'), /Half 2 .*page 1, right/);
  }
});

test('native Joy 2 jobs require a matching numbered half, scan frame, blade and safe cut area', async () => {
  const { job } = await generateMarkedPrint({ kind: 'stickers', project: stickers('letter', 2) });
  const native = prepareSheetJob(job, 1);
  assert.equal(native.settings.feed, 'matted');
  assert.deepEqual(native.scan, {
    frame: { x: 5, y: 5, width: 97.95, height: 279.4 - 10 },
    page: { width: 107.95, height: 279.4 },
    thickness: 1.5,
    padding: 6.35,
  });
  // Native path coordinates begin inside the scan frame, without the right-half PDF offset.
  assert.match(native.paths[0], /^M 70\.000000 142\.000000 /);
  for (const change of [
    (j: any) => (j.origin = 'page-top-left'),
    (j: any) => (j.registrationMode = 'none'),
    (j: any) => (j.cutSettings.material = 'joy-2-smart-vinyl'),
    (j: any) => (j.settings = { matlessHeight: 100 }),
    (j: any) => (j.cutSettings.feed = 'matless'),
    (j: any) => (j.cutSettings.drawPathCount = 1),
    (j: any) => (j.cutSettings.matlessHeight = 100),
    (j: any) => (j.sheets[1].sheet = 1),
    (j: any) => (j.sheets[1].half = 'left'),
    (j: any) => (j.sheets[1].frontPdfPage = 2),
    (j: any) => (j.sheets[1].registration.page.width = 215.9),
    (j: any) => (j.sheets[1].registration.frame.x = 0),
    (j: any) => j.sheets[1].registration.marks.pop(),
    (j: any) => (j.sheets[1].artworkOriginMm.x += 1),
    (j: any) => (j.sheets[1].contours[0].tool = 'pen'),
    (j: any) => (j.sheets[1].contours[0].points[0] = { x: 12.84, y: 100 }),
    (j: any) => (j.sheets[1].contours[0].points[0] = { x: 95.11, y: 100 }),
    (j: any) => (j.sheets[1].contours[0].points[0] = { x: 40, y: 266.56 }),
  ]) {
    const value = JSON.parse(job);
    change(value);
    assert.throws(() => prepareSheetJob(JSON.stringify(value), 1), String(change));
  }
});

test('Joy 2 reflows whole stickers with the requested gap, preserving mirrored, rotated and hidden paths', async () => {
  const project = stickers('letter', 2);
  const design = newDesign(40, 40);
  design.elements = [
    { ...newElement('line', design), operation: 'cut', x: 4, y: 6, width: 30, height: 20 },
    { ...newElement('shape', design), operation: 'cut', hidden: true },
  ];
  project.artwork[0].design = design;
  project.settings.gap = 4;
  project.poses = [0, 1].map((sheet) => ({
    sheet,
    x: 10,
    y: 30,
    width: 40,
    height: 40,
    radius: 0,
    rotation: 90,
    flipX: true,
    flipY: false,
  }));
  const before = structuredClone(project);
  const { job } = await generateMarkedPrint({ kind: 'stickers', project });
  assert.deepEqual(project, before);
  const { sheets } = JSON.parse(job);
  assert.equal(sheets.length, 1);
  assert.equal(sheets[0].contours.length, 2);
  const area = joyPrintArea('letter');
  for (const [i, path] of sheets[0].contours.entries()) {
    assert.equal(path.closed, false);
    assert.equal(path.points.length, 2);
    assert.ok(Math.abs(path.points[0].x - area.x - 34) < 1e-6);
    assert.ok(Math.abs(path.points[0].y - area.y - 36 - i * 44) < 1e-6);
  }
  assert.equal(prepareSheetJob(job, 0).contourCount, 2);
  design.elements[0].hidden = true;
  await assert.rejects(generateMarkedPrint({ kind: 'stickers', project }), /visible cut path/);
});

test('Joy 2 rejects empty, oversized and over-capacity prints, matless vinyl and card jobs', async () => {
  const project = stickers('letter', 1);
  assert.throws(() => joyPrintSheets(stickers('letter', 0)), /sticker/);
  assert.equal(joyPrintSheets(stickers('letter', 24)).length, 24);
  assert.throws(() => joyPrintSheets(stickers('letter', 25)), /24/);
  project.settings.width = 95;
  assert.throws(() => joyPrintSheets(project), /does not fit/);
  project.settings.width = 70;
  project.settings.cutMaterial = 'joy-2-smart-vinyl';
  await assert.rejects(generateMarkedPrint({ kind: 'stickers', project }), /Joy 2|mat|paper/i);
  await assert.rejects(
    generateMarkedPrint({
      kind: 'cards',
      project: {
        version: 1,
        name: 'Cards',
        entries: [],
        settings: { ...DEFAULT_SETTINGS, machine: 'joy-2' },
      },
    }),
    /sticker projects only/,
  );
});
