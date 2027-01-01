import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { buildPressurePlot } = require('../electron/cutter/pressure-test.cjs');

const joy = {
  machine: 'joy-2',
  cutMaterial: 'joy-2-smart-vinyl',
  cutPressure: 'medium',
  cutPasses: 2,
  matlessHeight: 63.5,
};
const registered = {
  machine: 'joy-2',
  cutMaterial: 'joy-2-sticker-paper',
  cutPressure: 'medium',
  cutPasses: 2,
};
function halfSheetScan(width: number, height: number) {
  return {
    page: { width, height },
    frame: { x: 5, y: 5, width: width - 10, height: height - 10 },
    thickness: 1.5,
    padding: 6.35,
  };
}
const paths = ['M1 1 L5 5', 'M10 10 L20 20'];

// Exercise the actual plot builder without loading Design Space or connecting to hardware.
function nativeApi(dropPass = false) {
  class Value {
    args: unknown[];
    constructor(...args: unknown[]) {
      this.args = args;
    }
  }
  const captured: { passes: Value[]; tool: Value }[] = [];
  const builder = {
    addPath: (path: (typeof captured)[number]) => captured.push(path),
    setMovementSettings() {},
    setCanvasRectangle() {},
    async buildAsync() {
      const paths = captured.flatMap(({ passes }) =>
        passes.map(({ args: [numberOfPasses, pressureValueSettings] }) => ({
          numberOfPasses,
          pressureValueSettings,
        })),
      );
      if (dropPass) paths.pop();
      return { getOrUndefined: () => ({ paths }) };
    },
  };
  const identity = (value: unknown) => value;
  return {
    captured,
    CriGeo: { Size: Value, Point: Value, Path: { withSVGString: identity } },
    Bifrost: {
      PressureToolDescription: class extends Value {
        getDefaultToolInformation() {
          return { pathOffsetSettings: this.args[0] };
        }
      },
      PressureMachinesMaterial: Value,
      PressureMachinesPlotJobConfig: { defaultConfig: () => ({}) },
      PressureMachinesPlotJobPTCConfig: Value,
      FiducialScanInputData: Value,
      PrintThenCutDebugDataType: { Basic: Value },
      Margins: Value,
      MovementConfig: { create: (travel: Value, cutting: Value) => [travel, cutting] },
      PressureToolColor: { fromHexString: identity },
    },
    Tesseract: {
      UnitLength: { millimeters: 'mm' },
      LengthMeasurement: { fromValue: identity, fromInches: identity },
      SizeMeasurement: { fromInches: identity },
      PointMeasurement: { fromInches: identity },
      PathMeasurement: { fromValue: identity },
      WeightMeasurement: { fromGrams: (grams: number) => ({ grams }) },
      PressureValueSettings: {
        Pressure: class {
          constructor(public value: unknown) {}
        },
      },
      PressurePassSettings: Value,
      PressureToolSettings: Value,
      PressurePathSettings: {
        create: (_id: string, _path: string, passes: Value[], _motion: Value, tool: Value) => ({
          passes,
          tool,
        }),
      },
      PressurePlotBuilder: { create: () => builder },
      MovementSettings3D: Value,
      MovementSettings1D: Value,
      Vector3D: Value,
      VelocityVector3DMeasurement: Value,
      AccelerationVector3DMeasurement: Value,
      VelocityMeasurement: Value,
      AccelerationMeasurement: Value,
    },
  };
}

test('Joy 2 measures the full mat while scanning only the registered Letter or A4 half', async () => {
  for (const [width, height] of [
    [107.95, 279.4],
    [105, 297],
  ]) {
    const scan = halfSheetScan(width, height);
    const { config, resolved } = await buildPressurePlot(nativeApi(), registered, paths, scan);
    assert.deepEqual(resolved.passPressures, [160, 160]);
    const [type, mat, margins] = config.material.args;
    assert.equal(type, 'matted');
    assert.deepEqual(mat.args, [4.5, 12]);
    assert.deepEqual(margins.args, [1, 0.5, 1, 0.5]);
    assert.equal(config.materialLengthToMeasure, 12);
    assert.equal(config.bladeAlignmentPressure.grams, 40);
    assert.deepEqual([...config.tools.keys()], ['fine-point']);
    const [input, scanLength] = config.ptcConfig.args;
    const [thickness, padding, origin, frame, page] = input.args;
    assert.equal(scanLength, 0.4);
    assert.equal(thickness, 1.5);
    assert.equal(padding, 6.35);
    assert.deepEqual(origin.args, [5 / 25.4, 5 / 25.4]);
    assert.deepEqual(frame.args, [(width - 10) / 25.4, (height - 10) / 25.4]);
    assert.deepEqual(page.args, [width / 25.4, height / 25.4]);
    const [travel, cutting] = config.bladeAlignmentMovementConfig;
    const motion = (value: any) => value.args.map((v: any) => v.args[0].args[0]);
    assert.deepEqual(motion(travel), [6, 30]);
    assert.deepEqual(motion(cutting), [4, 20]);
  }
});

test('registered Joy 2 jobs reject missing, mismatched and mixed-mode inputs before native calls', async () => {
  const scan = halfSheetScan(105, 297);
  for (const invalid of [
    null,
    {},
    halfSheetScan(210, 297),
    { ...scan, padding: 0 },
    { ...scan, thickness: 0 },
    { ...scan, frame: { ...scan.frame, x: 0 } },
  ])
    await assert.rejects(buildPressurePlot({}, registered, paths, invalid), /registration scan/);
  for (const patch of [
    { drawPathCount: 0 },
    { drawPathCount: 1 },
    { matlessHeight: 100 },
    { feed: 'matless' },
  ])
    await assert.rejects(
      buildPressurePlot({}, { ...registered, ...patch }, paths, scan),
      /registration scan|feed/,
    );
  await assert.rejects(buildPressurePlot({}, registered, paths), /registration scan/);
  await assert.rejects(buildPressurePlot({}, { ...joy, feed: 'matted' }, paths), /feed/);
});

test('Joy 2 enforces material compatibility even if the caller omits the feed setting', async () => {
  const scan = halfSheetScan(107.95, 279.4);
  await assert.rejects(
    buildPressurePlot(nativeApi(), { ...registered, cutMaterial: joy.cutMaterial }, paths, scan),
    /mat|vinyl|paper/i,
  );
  await assert.rejects(
    buildPressurePlot(nativeApi(), { ...joy, cutMaterial: registered.cutMaterial }, paths),
    /mat|vinyl|paper/i,
  );
});

test('Joy 2 uses the cutting area as its canvas and adds both feed margins to the measurement', async () => {
  for (const matlessHeight of [63.5, 127, 1219.2]) {
    const { config } = await buildPressurePlot(nativeApi(), { ...joy, matlessHeight }, paths);
    const [type, size, margins] = config.material.args;
    assert.equal(type, 'matless');
    assert.deepEqual(size.args, [4.5, matlessHeight / 25.4]);
    assert.deepEqual(margins.args, [1, 0.5, 0.5, 0.5]);
    assert.ok(Math.abs(config.materialLengthToMeasure * 25.4 - (matlessHeight + 38.1)) < 1e-6);
    assert.equal(config.bladeAlignmentPressure.grams, 40);
    assert.equal(config.ptcConfig, undefined);
    assert.deepEqual([...config.tools.keys()], ['fine-point']);
  }
});

test('Joy 2 plots one pen pass before all blade passes and verifies the compiled pressures', async () => {
  const api = nativeApi();
  const settings = { ...joy, drawPathCount: 1, cutPressure: 'hard' };
  const { config, plot } = await buildPressurePlot(api, settings, paths);
  assert.deepEqual(config.tools.get('pen').args, ['pen', 'draw', '#000000']);
  assert.deepEqual(config.tools.get('fine-point').args, ['dragKnife', 'cut', '#000000']);
  assert.deepEqual(
    api.captured.map(({ tool }) => tool.args.slice(0, 4)),
    [
      ['pen', 'blade', 0, 'pen'],
      ['fine-point', 'blade', 1, 'dragKnife'],
    ],
  );
  assert.deepEqual(
    plot.paths.map((p: any) => p.pressureValueSettings.value.grams),
    [60, 64, 64],
  );
  await assert.rejects(buildPressurePlot(nativeApi(true), settings, paths), /verify native/);
});

test('draw-only jobs omit the blade and ignore its pressure and pass count', async () => {
  const { config, plot } = await buildPressurePlot(
    nativeApi(),
    { ...joy, cutPressure: 'light', drawPathCount: paths.length },
    paths,
  );
  assert.deepEqual([...config.tools.keys()], ['pen']);
  assert.deepEqual(
    plot.paths.map((p: any) => p.pressureValueSettings.value.grams),
    [60, 60],
  );
});

test('invalid Joy 2 geometry and pen counts are rejected before native calls', async () => {
  for (const matlessHeight of [undefined, NaN, Infinity, '127', 63.49, 1220])
    await assert.rejects(buildPressurePlot({}, { ...joy, matlessHeight }, paths), /matless height/);
  for (const drawPathCount of [-1, 1.5, '1', 3])
    await assert.rejects(buildPressurePlot({}, { ...joy, drawPathCount }, paths), /pen paths/);
  await assert.rejects(buildPressurePlot({}, joy, paths, {}), /registration scan/);
  const matted = { cutMaterial: 'white-sticker-paper', cutPressure: 'medium', cutPasses: 1 };
  await assert.rejects(buildPressurePlot({}, { ...matted, drawPathCount: 1 }, paths), /pen paths/);
  const { config } = await buildPressurePlot(nativeApi(), matted, paths);
  assert.equal(config.material.args[0], 'matted');
  assert.deepEqual(config.material.args[1].args, [12, 12]);
  assert.equal(config.materialLengthToMeasure, 12);
  assert.equal(config.bladeAlignmentPressure.grams, 70);
});

test('Joy 2 never moves faster than the limits the machine reports', async () => {
  const api = nativeApi();
  let travel: unknown;
  const movement = api.Tesseract.MovementSettings3D;
  (movement.prototype as any).limitedBy = (limit: string) => `within ${limit}`;
  api.Tesseract.PressurePlotBuilder.create().setMovementSettings = (value?: unknown) => {
    travel = value;
  };
  const limits = { line: 'line limit', move: 'move limit' };
  const { config } = await buildPressurePlot(api, joy, paths, undefined, limits);
  assert.equal(travel, 'within move limit');
  assert.deepEqual(config.bladeAlignmentMovementConfig, ['within move limit', 'within line limit']);
});
