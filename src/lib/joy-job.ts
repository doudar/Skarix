import { matlessGeometry } from '../../electron/cutter/geometry.cjs';
import { getMachine } from './machine-guides';
import { readCutSettings } from './cut-settings';
import { stickerSheetCuts } from './sticker-cuts';
import type { StickerProject, StickerSheet } from './stickers';

export type JoyOperation = 'cut' | 'draw' | 'mixed';

/** A matless job contains only the sheet the user is about to feed. */
export function prepareJoyJob(
  project: StickerProject,
  sheet: StickerSheet,
  operation: JoyOperation,
) {
  const material = getMachine(project.machine).matless;
  if (!material) throw Error('Choose Joy 2 to use Smart Vinyl without a mat.');
  const paths = stickerSheetCuts(project, sheet);
  if (!paths.length) throw Error('Add a design with visible cut paths to this sheet.');
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const path of paths)
    for (const point of path.points) {
      left = Math.min(left, point.x);
      top = Math.min(top, point.y);
      right = Math.max(right, point.x);
      bottom = Math.max(bottom, point.y);
    }
  // Strip blank outer space together. Never scale, rotate or repack a user's paths here.
  const mm = (value: number) => Number(value.toFixed(6));
  const width = mm(right - left),
    height = mm(bottom - top);
  if (width > material.width || height > material.maxHeight)
    throw Error(
      `These paths span ${width.toFixed(2)} × ${height.toFixed(2)} mm. Joy 2 can cut up to ${material.width} mm across. Use Auto arrange or resize the design.`,
    );
  const contours = paths.map(({ points, closed }) => ({
    closed,
    tool:
      operation === 'draw' || (operation === 'mixed' && !closed)
        ? ('pen' as const)
        : ('blade' as const),
    points: points.map(({ x, y }) => ({ x: mm(x - left), y: mm(y - top) })),
  }));
  const geometry = matlessGeometry(contours, material);
  const draws = contours.filter((c) => c.tool === 'pen').length;
  const settings = readCutSettings(project.settings);
  const job = JSON.stringify({
    kind: 'skarix-matless-job',
    version: 1,
    machine: project.machine,
    units: 'mm',
    origin: 'cut-area-top-left',
    registrationMode: 'none',
    settings,
    contours,
  });
  if (job.length > 8_000_000) throw Error('This job is too complex. Use fewer or simpler paths.');
  return {
    job,
    contours,
    material,
    settings,
    geometry,
    width,
    height,
    draws,
    cuts: contours.length - draws,
  };
}
export type JoyJob = ReturnType<typeof prepareJoyJob>;
