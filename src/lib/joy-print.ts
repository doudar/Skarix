import { PDFDocument, PrintScaling, rgb, StandardFonts } from 'pdf-lib';
import { directCutIssue, readCutSettings } from './cut-settings';
import type { drawRegistrationMarks, GeneratedPrintResult } from './generated-print';
import { joyPrintArea, registrationGeometry, validateJoyPrintPath } from './generated-registration';
import { PT_PER_MM } from './registration';
import { generatedSheetIssue } from './machine-guides';
import { stickerSheetCuts } from './sticker-cuts';
import { renderStickerSheet } from './sticker-output';
import { stickerSheets, type StickerProject, type StickerSheet } from './stickers';

/** Reflow whole, rotated bounds in source order. Keep artwork and paths on the same half. */
export function joyPrintSheets(project: StickerProject): StickerSheet[] {
  const { paper, gap } = project.settings;
  const issue = generatedSheetIssue('joy-2', paper);
  if (issue) throw Error(issue);
  if (!Number.isFinite(gap) || gap < 0) throw Error('Choose a valid sticker gap.');
  const { width, height } = joyPrintArea(paper);
  const source = stickerSheets(project).flatMap((sheet) => sheet.placements);
  if (!source.length || source.length !== project.items.length)
    throw Error('Place each sticker on a sheet before preparing Joy 2 prints.');
  const sheets: StickerSheet[] = [];
  let x = 0,
    y = 0,
    rowHeight = 0;
  for (const p of source) {
    if (p.width > width + 1e-7 || p.height > height + 1e-7)
      throw Error(
        `“${p.entry.card.name}” does not fit the ${width.toFixed(2)} × ${height.toFixed(2)} mm Joy 2 print area. Rotate or resize it before printing.`,
      );
    if (x + p.width > width + 1e-7) {
      x = 0;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    if (!sheets.length || y + p.height > height + 1e-7) {
      if (sheets.length >= 24) throw Error('Prepare at most 24 Joy 2 halves per job.');
      sheets.push({ index: sheets.length, width, height, placements: [] });
      x = y = rowHeight = 0;
    }
    const sheet = sheets[sheets.length - 1];
    sheet.placements.push({ ...p, x, y, sticker: { ...p.sticker, x, y, sheet: sheet.index } });
    x += p.width + gap;
    rowHeight = Math.max(rowHeight, p.height);
  }
  return sheets;
}

export async function generateJoyPrint(
  project: StickerProject,
  progress: (message: string) => void,
  drawMarks: typeof drawRegistrationMarks,
): Promise<GeneratedPrintResult> {
  const { paper } = project.settings;
  const settings = readCutSettings(project.settings);
  const issue = directCutIssue(settings, 'joy-2', 'matted');
  if (issue) throw Error(issue);
  const halves = joyPrintSheets(project);
  const area = joyPrintArea(paper);
  const origin = { x: area.x, y: area.y };
  const registration = registrationGeometry('joy-2', paper);
  const sheets = halves.map((sheet, i) => {
    const contours = stickerSheetCuts(project, sheet, origin);
    if (!contours.length) throw Error(`Half ${i + 1} needs at least one visible cut path.`);
    if (contours.length > 2000 || contours.reduce((n, c) => n + c.points.length, 0) > 200000)
      throw Error(`Half ${i + 1} is too complex. Use fewer stickers or simpler cut paths.`);
    for (const contour of contours) validateJoyPrintPath(contour, area);
    return {
      sheet: i + 1,
      frontPdfPage: Math.floor(i / 2) + 1,
      half: i % 2 ? 'right' : 'left',
      artworkOriginMm: origin,
      registration,
      contours,
    };
  });
  const job = JSON.stringify({
    kind: 'skarix-cut-job',
    version: 2,
    name: project.name,
    machine: 'joy-2',
    paper,
    units: 'mm',
    origin: 'piece-top-left',
    contourPosition: 'page-points',
    contourShape: 'paths',
    rotationDirection: 'clockwise',
    registrationMode: 'generated',
    hardwareValidated: false,
    cutSettings: {
      material: settings.cutMaterial,
      pressurePreset: settings.cutPressure,
      passes: settings.cutPasses,
      profile: settings.cutProfile,
    },
    backPrint: null,
    sheets,
  });
  if (job.length > 8_000_000)
    throw Error('This cut job is too large. Prepare fewer stickers at once.');

  const doc = await PDFDocument.create();
  doc.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  doc.setTitle(`${project.name} — Joy 2 Print Then Cut`);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = registration.page;
  for (const [i, half] of halves.entries()) {
    progress(`Preparing Joy 2 half ${i + 1} of ${halves.length}…`);
    const leftHalf = sheets[i].half === 'left';
    const x = leftHalf ? 0 : width;
    const page = leftHalf
      ? doc.addPage([2 * width * PT_PER_MM, height * PT_PER_MM])
      : doc.getPage(sheets[i].frontPdfPage - 1);
    if (leftHalf) {
      page.drawLine({
        start: { x: width * PT_PER_MM, y: 5 * PT_PER_MM },
        end: { x: width * PT_PER_MM, y: (height - 5) * PT_PER_MM },
        thickness: 0.6,
        dashArray: [7, 4],
        color: rgb(0.48, 0.48, 0.48),
      });
    }
    // Only PDF positions use the right-hand offset. The cutter sees one trimmed half.
    const art = await doc.embedPng(await renderStickerSheet(half, project));
    page.drawImage(art, {
      x: (x + area.x) * PT_PER_MM,
      y: (height - area.y - area.height) * PT_PER_MM,
      width: area.width * PT_PER_MM,
      height: area.height * PT_PER_MM,
    });
    drawMarks(page, registration, x);
    const label = `TOP    ${i + 1} / ${halves.length}`;
    const center = (x + width / 2) * PT_PER_MM;
    const left = center - (font.widthOfTextAtSize(label, 9) + 5 * PT_PER_MM) / 2;
    const color = rgb(0.3, 0.3, 0.3);
    page.drawSvgPath('M0 2 L1.8 0 L3.6 2 H2.3 V4 H1.3 V2 Z', {
      x: left,
      y: (height - 6) * PT_PER_MM,
      scale: PT_PER_MM,
      color,
    });
    page.drawText(label, {
      font,
      size: 9,
      x: left + 5 * PT_PER_MM,
      y: (height - 9.15) * PT_PER_MM,
      color,
    });
  }
  return {
    pdf: await doc.save(),
    mode: 'front',
    job,
    warnings: [
      'Joy 2 Print Then Cut is experimental. Test alignment on one half before cutting a batch.',
    ],
  };
}
