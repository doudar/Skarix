import type { StickerDesign } from './sticker-design';
import { fitArtwork } from './export';
import type { StickerPose, StickerSheet, StickerProject } from './stickers';
import { shapePolygon, type PointMm } from './generated-registration';
import {
  designCutPaths,
  designOutputBounds,
  hasCustomCuts,
  type StickerCutPath,
} from './sticker-contours';
export * from './sticker-contours';
/** Place the same physical paths on either a registered page or a matless strip. */
export function stickerSheetCuts(
  project: StickerProject,
  sheet: StickerSheet,
  origin: PointMm = { x: 0, y: 0 },
): StickerCutPath[] {
  const artwork = new Map(project.artwork.map((a) => [a.id, a.design]));
  return sheet.placements.flatMap((p) => {
    const design = artwork.get(p.entry.card.id);
    const pose = p.sticker;
    if (!design || !hasCustomCuts(design)) {
      const shape = { ...pose, x: origin.x + p.x, y: origin.y + p.y, itemId: p.entry.id };
      return [{ points: shapePolygon(shape), closed: true }];
    }
    const a = (pose.rotation * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    return stickerLocalCuts(design, pose, project.settings.fit).map((path) => ({
      ...path,
      points: path.points.map((point) => {
        const x = point.x - pose.width / 2,
          y = point.y - pose.height / 2;
        return {
          x: origin.x + p.x + p.width / 2 + x * c - y * s,
          y: origin.y + p.y + p.height / 2 + x * s + y * c,
        };
      }),
    }));
  });
}
/** Local, unrotated sticker coordinates, including the same contain/cover and flips as its artwork. */
export function stickerLocalCuts(
  design: StickerDesign,
  pose: StickerPose,
  _fit: 'contain' | 'cover',
  strict = true,
): StickerCutPath[] {
  const bounds = designOutputBounds(design);
  const scale = Math.min(600 / 25.4, Math.sqrt(24_000_000 / (bounds.width * bounds.height)));
  const frame = fitArtwork(
    Math.ceil(bounds.width * scale),
    Math.ceil(bounds.height * scale),
    pose.width,
    pose.height,
    'contain',
  );
  return designCutPaths(design).map((path) => ({
    ...path,
    points: path.points.map((p) => {
      const x = frame.x + ((p.x - bounds.x) / bounds.width) * frame.width,
        y = frame.y + ((p.y - bounds.y) / bounds.height) * frame.height;
      if (strict && (x < -1e-5 || y < -1e-5 || x > pose.width + 1e-5 || y > pose.height + 1e-5))
        throw Error(
          'Crop to fill would crop a cut path. Use Entire image on white or adjust the sticker proportions.',
        );
      return { x: pose.flipX ? pose.width - x : x, y: pose.flipY ? pose.height - y : y };
    }),
  }));
}
