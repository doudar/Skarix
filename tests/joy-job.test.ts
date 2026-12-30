import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { prepareJoyJob } from '../src/lib/joy-job';
import { getMachine, generatedSheetIssue, machineGuide } from '../src/lib/machine-guides';
import { libraryMaterials, validateLibrary } from '../src/lib/material-library';
import { BUILTIN_MATERIALS, selectMaterial } from '../src/lib/cut-settings';
import { newDesign, newElement } from '../src/lib/sticker-design';
import {
  arrangeStickers,
  newStickerProject,
  stickerSheets,
  type StickerProject,
} from '../src/lib/stickers';
const require = createRequire(import.meta.url);
const { prepareSheetJob, startSheetJob } = require('../electron/cutter/sheet-job.cjs');
const { getProvider } = require('../electron/cutters/registry.cjs');
const model = getMachine('joy-2');
const vinyl = BUILTIN_MATERIALS.find((p) => p.id === 'joy-2-smart-vinyl')!;

function project(): StickerProject {
  const p = newStickerProject();
  p.machine = 'joy-2';
  Object.assign(p.settings, selectMaterial(vinyl));
  p.artwork = [{ id: 'a', name: 'Label', image: 'data:image/png;base64,AAAA' }];
  p.items = ['a', 'a'];
  const pose = {
    sheet: 0,
    x: 50,
    y: 30,
    width: 40,
    height: 20,
    rotation: 0,
    flipX: false,
    flipY: false,
    radius: 0,
  };
  p.poses = [pose, { ...pose, x: 100, y: 80, rotation: 90 }];
  return p;
}

test('Joy 2 trims unused sheet edges, preserving spacing, rotations and feed length', () => {
  const p = project();
  const result = prepareJoyJob(p, stickerSheets(p)[0], 'cut');
  assert.deepEqual([result.width, result.height, result.geometry.length], [70, 90, 128.1]);
  assert.equal(result.cuts, 2);
  assert.equal(result.draws, 0);
  const native = getProvider(model).validateJob(result.job, 0, model);
  assert.equal(native.settings.matlessHeight, result.geometry.height);
  assert.equal(native.settings.feed, 'matless');
  assert.equal(native.scan, undefined);
  assert.equal(native.resolved.pressureGrams, 60);
  assert.equal(native.resolved.passes, 1);
  assert.match(native.paths[0], /^M 40\.000000 20\.000000 /);
  assert.match(native.paths[1], /^M 50\.000000 90\.000000 /);
  assert.throws(
    () => getProvider(model).validateJob(result.job, 0, getMachine('explore-5')),
    /different cutter/,
  );
  p.poses![1].sheet = 1;
  const second = prepareJoyJob(p, stickerSheets(p)[1], 'draw');
  assert.equal(second.draws, 1);
  assert.equal(second.cuts, 0);
  assert.equal(second.geometry.length, 101.6);
  assert.equal(prepareSheetJob(second.job, 0).settings.drawPathCount, 1);
});

test('mixed jobs draw open paths before cutting closed paths and omit hidden contours', () => {
  const p = project();
  p.items = ['a'];
  p.poses = [{ ...p.poses![0], flipX: true, rotation: 90 }];
  const d = newDesign(40, 20);
  const rect = { operation: 'cut' as const, x: 0, y: 0, width: 40, height: 20 };
  d.elements = [
    { ...newElement('shape', d), ...rect, shape: 'rectangle' },
    { ...newElement('line', d), ...rect },
    { ...newElement('shape', d), ...rect, hidden: true },
  ];
  p.artwork[0].design = d;
  const sheet = stickerSheets(p)[0];
  const result = prepareJoyJob(p, sheet, 'mixed');
  assert.deepEqual([result.draws, result.cuts], [1, 1]);
  const native = prepareSheetJob(result.job, 0);
  assert.equal(native.settings.drawPathCount, 1);
  assert.doesNotMatch(native.paths[0], / Z$/);
  assert.match(native.paths[1], / Z$/);
  const [start, end] = result.contours[1].points;
  assert.ok(start.x > end.x && start.y > end.y);
  assert.equal(prepareJoyJob(p, sheet, 'cut').draws, 0);
  for (const element of d.elements) element.hidden = true;
  assert.throws(() => prepareJoyJob(p, sheet, 'mixed'), /visible cut paths/);
});

test('Joy 2 auto arrange uses the vinyl width and never generates optical guides', () => {
  const p = project();
  p.poses![1].x = 150;
  assert.throws(() => prepareJoyJob(p, stickerSheets(p)[0], 'cut'), /114.3 mm/);
  const arranged = arrangeStickers(p);
  const packed = prepareJoyJob(arranged, stickerSheets(arranged)[0], 'cut');
  assert.ok(packed.width <= 114.3);
  for (const paper of ['letter', 'a4'] as const) {
    assert.equal(generatedSheetIssue('joy-2', paper), '');
    assert.equal(machineGuide('joy-2', paper).marks.length, 0);
  }
  const old = validateLibrary({
    version: 1,
    imported: true,
    originals: BUILTIN_MATERIALS.slice(0, 2),
    edits: [],
  });
  assert.deepEqual(
    libraryMaterials(old).find((m) => m.id === vinyl.id),
    vinyl,
  );
});

test('native matless jobs reject unsupported tools, registration, unsafe settings and bad paths', async () => {
  const p = project();
  const { job } = prepareJoyJob(p, stickerSheets(p)[0], 'cut');
  for (const change of [
    (j: any) => (j.machine = 'explore-5'),
    (j: any) => (j.version = 2),
    (j: any) => (j.units = 'in'),
    (j: any) => (j.origin = 'page-top-left'),
    (j: any) => (j.paper = 'letter'),
    (j: any) => (j.registrationMode = 'generated'),
    (j: any) => (j.settings.cutPasses = 6),
    (j: any) =>
      Object.assign(
        j.settings,
        selectMaterial(BUILTIN_MATERIALS.find((p) => p.id === 'joy-2-sticker-paper')!),
      ),
    (j: any) => (j.settings.cutProfile.machineId = 24),
    (j: any) => (j.settings.cutProfile.blade = 'deepCut'),
    (j: any) => (j.settings.cutProfile.pressures = [251]),
    (j: any) => (j.settings.cutProfile.pressures = [4]),
    (j: any) => (j.contours[0].points[0].x = 114.301),
    (j: any) => (j.contours[0].points[0].x = -0.1),
    (j: any) => (j.contours[0].points[0].y = 1220),
    (j: any) => (j.contours[0].points[0].y = null),
    (j: any) => (j.contours[0].tool = 'other'),
    (j: any) => (j.contours[0].points = Array(2001).fill({ x: 1, y: 1 })),
    (j: any) => (j.contours = []),
  ]) {
    const value = JSON.parse(job);
    change(value);
    assert.throws(() => prepareSheetJob(JSON.stringify(value), 0), String(change));
  }
  assert.throws(() => prepareSheetJob(job, 1));
  await assert.rejects(
    startSheetJob({ machine: 'joy-2', request: { job, sheetIndex: 0 } }),
    /Confirm/,
  );
  await assert.rejects(
    startSheetJob({ machine: 'maker-5', request: { job, sheetIndex: 0, materialReady: true } }),
    /different cutter/,
  );
});
