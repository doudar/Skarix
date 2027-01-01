import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cutPressureGrams, readCutSettings } from '../src/lib/cut-settings';
const require = createRequire(import.meta.url);
const { resolveCutSettings, startPressureTest } = require('../electron/cutter/pressure-test.cjs');
const settings = {
  cutMaterial: 'white-sticker-paper',
  cutPressure: 'medium',
  cutPasses: 3,
  materialReady: true,
};

test('renderer and native pressure mapping agree for both materials and enforce pass bounds', () => {
  for (const cutMaterial of ['white-sticker-paper', 'medium-cardstock'])
    for (const cutPressure of ['light', 'medium', 'hard']) {
      const value = readCutSettings({ ...settings, cutMaterial, cutPressure });
      assert.equal(resolveCutSettings(value).pressureGrams, cutPressureGrams(value));
    }
  assert.equal(resolveCutSettings(settings).pressureGrams, 80);
  for (const patch of [
    { cutMaterial: '__proto__' },
    { cutMaterial: 'other' },
    { cutPressure: 'extreme' },
    ...[0, 11, 1.5, '3', NaN, Infinity].map((cutPasses) => ({ cutPasses })),
  ])
    assert.throws(() => resolveCutSettings({ ...settings, ...patch }), /Invalid/);
});

function fixture(withScan = false) {
  const names = [
    'PrintThenCutFiducialScanStarted',
    'PrintThenCutFiducialScanCompleted',
    'WaitingForPrintThenCutRestart',
    'PlotResume',
    'PlotCompleted',
    'Finished',
    'WaitingForMaterialLoad',
    'WaitingForMaterialMeasurement',
    'WaitingForPlotStart',
    'MaterialMeasurementStarted',
    'PlotStarted',
    'PlotPaused',
    'WaitingForMaterialUnload',
    'WaitingForUserAction',
  ];
  const E = Object.fromEntries(
    names.map((n) => [
      n,
      class {
        error: any;
        constructor(error?: any) {
          this.error = error;
        }
      },
    ]),
  );
  let callback: any,
    finish: any,
    started = 0,
    removed = 0,
    cancelled = 0,
    resumed = 0;
  const config = {
    tools: new Map(),
    builder: {},
    initialTools: new Set(),
    ptcConfig: withScan ? {} : undefined,
  };
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const active: boolean[] = [];
  const device = {
    uxStateMachineSkill: {
      async enterActiveState() {
        active.push(true);
      },
      async exitActiveState() {
        active.push(false);
      },
    },
    moveSkill: {
      getCarriageStatus: async () => ({ carriageState: 'idle', queuedMovesCount: 0 }),
      getMaxLineToMovementSettings3D: async (): Promise<any> => 'line limit',
      getMaxMoveToMovementSettings3D: async (): Promise<any> => 'move limit',
    },
    toolSkill: { getInitialTools: async () => new Set(['fine-point']) },
    plotJob: {
      registerEventsCallback: async (cb: any) => {
        callback = cb;
        return {
          unregister() {
            removed++;
          },
        };
      },
      start: async (c: any) => {
        assert.equal(c, config);
        started++;
        await done;
      },
      cancel: async () => {
        cancelled++;
      },
      pause: async () => {},
      cancelAndWaitForFinish: async () => {
        cancelled++;
        finish();
      },
      abortAndWaitForFinish: async () => finish(),
      resume: async () => {
        resumed++;
      },
    },
  };
  return {
    device,
    active,
    api: { Bifrost: { PressureMachinesPlotJobEvent: E } },
    build: async (_api: unknown, input: unknown) => ({
      config,
      resolved: resolveCutSettings(input),
    }),
    emit(name: string, error?: any, fields = {}) {
      const result = callback(Object.assign(new E[name](error), fields));
      assert.ok(result instanceof Promise, 'Native event callbacks must return a Promise');
      return result;
    },
    finish: () => finish(),
    counts: () => ({ started, removed, cancelled, resumed }),
  };
}
test('test cut passes verified config to native start and requires completion and idle acknowledgement', async () => {
  const f = fixture(),
    messages: string[] = [];
  const test = await startPressureTest({
    ...f,
    settings,
    onUpdate: (m: string) => messages.push(m),
  });
  assert.equal(f.counts().started, 1);
  await assert.rejects(test.startCut(), /not waiting/);
  await f.emit('WaitingForMaterialMeasurement');
  assert.equal(f.counts().resumed, 1);
  await f.emit('WaitingForPlotStart');
  assert.match(messages.at(-1)!, /Cut test square/);
  assert.equal(f.counts().resumed, 1, 'Cut must wait for the app start command');
  await test.startCut();
  assert.equal(f.counts().resumed, 2);
  await f.emit('WaitingForPlotStart');
  await assert.rejects(test.startCut(), /not waiting/);
  assert.equal(f.counts().resumed, 2, 'Repeated events or clicks must not start another cut');
  await f.emit('PlotCompleted');
  await f.emit('Finished');
  f.finish();
  assert.deepEqual(await test.done, { cancelled: false });
  assert.equal(f.counts().removed, 1);
});
test('test cut rejects busy devices, missing readiness, and missing tools before native motion', async () => {
  const f = fixture();
  await assert.rejects(
    startPressureTest({ ...f, settings: { ...settings, materialReady: false } }),
    /requires prepared/,
  );
  f.device.moveSkill.getCarriageStatus = async () => ({
    carriageState: 'moving',
    queuedMovesCount: 1,
  });
  await assert.rejects(startPressureTest({ ...f, settings }), /must be idle/);
  f.device.moveSkill.getCarriageStatus = async () => ({
    carriageState: 'idle',
    queuedMovesCount: 0,
  });
  f.device.toolSkill.getInitialTools = async () => new Set();
  await assert.rejects(startPressureTest({ ...f, settings }), /resolve/);
  assert.equal(f.counts().started, 0);
});
test('cancellation is acknowledged and an incomplete or failed plot never reports success', async () => {
  const f = fixture(),
    test = await startPressureTest({ ...f, settings });
  await test.cancel();
  await f.emit('WaitingForMaterialMeasurement');
  assert.equal(f.counts().resumed, 0, 'Cancellation must not resume measurement');
  assert.deepEqual(await test.done, { cancelled: true });
  assert.equal(f.counts().cancelled, 1);
  for (const error of [undefined, Error('test failure')]) {
    const g = fixture(),
      failed = await startPressureTest({ ...g, settings });
    await g.emit('Finished', error);
    g.finish();
    await assert.rejects(failed.done, /did not confirm/);
    assert.equal(g.counts().removed, 1);
  }
});

test('registered sheets start once after measurement and require successful optical registration', async () => {
  for (const scan of [true, false, undefined]) {
    const f = fixture();
    const job = await startPressureTest({ ...f, settings, requireScan: true, autoStart: true });
    await f.emit('WaitingForMaterialMeasurement');
    await f.emit('WaitingForPlotStart');
    await f.emit('WaitingForPlotStart');
    assert.equal(f.counts().resumed, 2);
    if (scan !== undefined) {
      await f.emit('PrintThenCutFiducialScanStarted');
      await f.emit('PrintThenCutFiducialScanCompleted', undefined, {
        result: { isSuccess: () => scan },
      });
    }
    if (scan === false) {
      await f.emit('WaitingForPrintThenCutRestart');
      await f.emit('WaitingForMaterialMeasurement');
      assert.equal(f.counts().cancelled, 1);
      assert.equal(f.counts().resumed, 2);
      await assert.rejects(job.resume(), /not ready/);
    }
    await f.emit('PlotCompleted');
    f.finish();
    if (scan) assert.deepEqual(await job.done, { cancelled: false });
    else await assert.rejects(job.done, /did not confirm/);
  }
});

test('paused registered jobs resume only after a pause event and never after cancellation', async () => {
  const f = fixture(),
    job = await startPressureTest({ ...f, settings, requireScan: true });
  await assert.rejects(job.resume(), /not ready/);
  await f.emit('PlotPaused');
  await job.resume();
  await assert.rejects(job.resume(), /not ready/);
  await job.cancel();
  await f.emit('PlotPaused');
  await assert.rejects(job.resume(), /not ready/);
  await job.done;
});

const joy = {
  ...settings,
  machine: 'joy-2',
  cutMaterial: 'joy-2-smart-vinyl',
  drawPathCount: 1,
  matlessHeight: 100,
};

const joySheet = {
  ...settings,
  machine: 'joy-2',
  cutMaterial: 'joy-2-sticker-paper',
  cutPasses: 2,
};

test('Joy 2 refuses mismatched scan modes or a failed activation before starting the job', async () => {
  const f = fixture();
  await assert.rejects(
    startPressureTest({ ...f, settings: joy, requireScan: true }),
    /registration scan/,
  );
  await assert.rejects(startPressureTest({ ...f, settings: joySheet }), /registration scan/);
  await assert.rejects(
    startPressureTest({ ...f, settings: joySheet, requireScan: true }),
    /scan mode/,
  );
  const scanned = fixture(true);
  await assert.rejects(startPressureTest({ ...scanned, settings: joy }), /scan mode/);
  assert.equal(scanned.counts().started, 0);
  assert.deepEqual(scanned.active, []);
  const unknown = fixture();
  unknown.device.moveSkill.getMaxMoveToMovementSettings3D = async () => undefined;
  await assert.rejects(startPressureTest({ ...unknown, settings: joy }), /how fast/);
  assert.equal(unknown.counts().started, 0);
  let limits: unknown;
  const limited = fixture();
  await startPressureTest({
    ...limited,
    settings: joy,
    build: (api: unknown, input: unknown, given: unknown) => {
      limits = given;
      return limited.build(api, input);
    },
  });
  assert.deepEqual(limits, { line: 'line limit', move: 'move limit' });
  f.device.uxStateMachineSkill.enterActiveState = async () => {
    throw Error('activation failed');
  };
  await assert.rejects(startPressureTest({ ...f, settings: joy }), /activation failed/);
  assert.equal(f.counts().removed, 1);
  assert.equal(f.counts().started, 0);
});

test('Joy 2 loads a registered mat automatically and ejects it after a confirmed scan and cut', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(true);
  const messages: string[] = [];
  const phases: string[] = [];
  const job = await startPressureTest({
    ...f,
    settings: { ...joySheet, feed: 'matted' },
    requireScan: true,
    autoStart: true,
    onUpdate: (m: string) => messages.push(m),
    onPhase: (p: string) => phases.push(p),
  });
  assert.deepEqual(f.active, [true]);
  await f.emit('WaitingForMaterialLoad');
  assert.match(messages.at(-1)!, /mat.*half sheet/);
  t.mock.timers.tick(99);
  assert.equal(f.counts().resumed, 0);
  t.mock.timers.tick(1);
  assert.equal(f.counts().resumed, 1);
  await f.emit('WaitingForMaterialMeasurement');
  await f.emit('WaitingForPlotStart');
  assert.equal(f.counts().resumed, 2, 'The start must wait for the callback to return');
  t.mock.timers.tick(100);
  assert.equal(f.counts().resumed, 3);
  await f.emit('PrintThenCutFiducialScanStarted');
  await f.emit('PrintThenCutFiducialScanCompleted', undefined, {
    result: { isSuccess: () => true },
  });
  await f.emit('PlotStarted');
  assert.deepEqual(phases, ['scanning', 'cutting']);
  await f.emit('PlotCompleted');
  await f.emit('WaitingForMaterialUnload');
  assert.match(messages.at(-1)!, /Ejecting the mat/);
  assert.doesNotMatch(messages.join(' '), /vinyl|button/i);
  t.mock.timers.tick(99);
  assert.equal(f.counts().resumed, 3);
  t.mock.timers.tick(1);
  assert.equal(f.counts().resumed, 4);
  await f.emit('Finished');
  f.finish();
  assert.deepEqual(await job.done, { cancelled: false });
  assert.deepEqual(f.active, [true, false]);
});

test('Joy 2 cancels once if registration fails, needs a retry or was never confirmed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const event of [
    'PrintThenCutFiducialScanCompleted',
    'WaitingForPrintThenCutRestart',
    'PlotStarted',
    'PlotCompleted',
    'WaitingForMaterialUnload',
  ]) {
    const f = fixture(true);
    const job = await startPressureTest({
      ...f,
      settings: joySheet,
      requireScan: true,
      autoStart: true,
    });
    await f.emit('WaitingForMaterialLoad');
    await f.emit('PrintThenCutFiducialScanStarted');
    await f.emit(event, undefined, { result: { isSuccess: () => false } });
    await new Promise(setImmediate);
    assert.equal(f.counts().cancelled, 1, `Missing cancellation after ${event}`);
    await f.emit('WaitingForPrintThenCutRestart');
    await f.emit('PlotPaused');
    await assert.rejects(job.resume(), /not ready/);
    await f.emit('WaitingForPlotStart');
    await f.emit('PlotCompleted');
    await f.emit('WaitingForMaterialUnload');
    await new Promise(setImmediate);
    t.mock.timers.tick(200);
    assert.equal(f.counts().cancelled, 1);
    assert.equal(f.counts().resumed, 0);
    f.finish();
    await assert.rejects(job.done, /registration scan/);
    assert.deepEqual(f.active, [true, false]);
  }
});

test('Joy 2 feeds after each load and unload callback and waits for a manual tool swap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const messages: string[] = [];
  const phases: string[] = [];
  const job = await startPressureTest({
    ...f,
    settings: joy,
    autoStart: true,
    onUpdate: (m: string) => messages.push(m),
    onPhase: (p: string) => phases.push(p),
  });
  assert.deepEqual(f.active, [true]);
  await f.emit('WaitingForMaterialLoad');
  await f.emit('WaitingForMaterialLoad');
  t.mock.timers.tick(99);
  assert.equal(f.counts().resumed, 0);
  t.mock.timers.tick(1);
  assert.equal(f.counts().resumed, 1);
  await f.emit('WaitingForMaterialLoad');
  t.mock.timers.tick(100);
  assert.equal(f.counts().resumed, 1, 'A duplicate load event must not advance the job');
  await f.emit('WaitingForMaterialMeasurement');
  await f.emit('WaitingForMaterialMeasurement');
  await f.emit('WaitingForPlotStart');
  assert.equal(f.counts().resumed, 2);
  t.mock.timers.tick(100);
  await f.emit('PlotStarted');
  assert.equal(f.counts().resumed, 3);
  await f.emit('WaitingForUserAction', undefined, {
    actions: [{ newTools: new Set([{ toolType: 'dragKnife' }]) }],
  });
  assert.equal(phases.at(-1), 'paused');
  assert.match(messages.at(-1)!, /Joy blade.*Resume/);
  t.mock.timers.tick(1000);
  assert.equal(f.counts().resumed, 3);
  await job.resume();
  await assert.rejects(job.resume(), /not ready/);
  await f.emit('PlotCompleted');
  await f.emit('WaitingForMaterialUnload');
  await f.emit('WaitingForMaterialUnload');
  assert.equal(f.counts().resumed, 4);
  t.mock.timers.tick(100);
  assert.equal(f.counts().resumed, 5);
  assert.doesNotMatch(messages.join(' '), /\bmat\b|button|registration/i);
  await f.emit('Finished');
  f.finish();
  assert.deepEqual(await job.done, { cancelled: false });
  assert.deepEqual(f.active, [true, false]);
});

test('Joy 2 never releases a stale load or unload after pause, cancellation, abort or finish', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const stop of ['pause', 'cancel', 'abort', 'finish', 'fail']) {
    const f = fixture();
    const job = await startPressureTest({ ...f, settings: joy });
    await f.emit(
      stop === 'abort' || stop === 'cancel' ? 'WaitingForMaterialLoad' : 'WaitingForMaterialUnload',
    );
    if (stop === 'pause') {
      await f.emit('PlotPaused');
      await job.resume();
    } else if (stop === 'finish' || stop === 'fail') {
      await f.emit('Finished', stop === 'fail' ? Error('failed') : undefined);
    } else await job[stop]();
    t.mock.timers.tick(100);
    assert.equal(f.counts().resumed, stop === 'pause' ? 1 : 0);
    if (stop === 'pause') await job.cancel();
    f.finish();
    if (stop === 'finish' || stop === 'fail') await assert.rejects(job.done, /did not confirm/);
    else assert.deepEqual(await job.done, { cancelled: true });
    assert.deepEqual(f.active, [true, false]);
  }
});

test('a failed Joy 2 plot cancels instead of hanging at the unload prompt', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const job = await startPressureTest({ ...f, settings: joy });
  await f.emit('PlotCompleted', Error('failed'));
  await f.emit('WaitingForMaterialUnload');
  await new Promise(setImmediate);
  t.mock.timers.tick(200);
  assert.equal(f.counts().resumed, 0);
  assert.equal(f.counts().cancelled, 1);
  f.finish();
  await assert.rejects(job.done, /did not confirm/);
});

test('Joy 2 cancels after a rejected feed and cannot report success', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  f.device.plotJob.resume = async () => {
    throw Error('failed');
  };
  const job = await startPressureTest({ ...f, settings: joy });
  await f.emit('WaitingForMaterialLoad');
  t.mock.timers.tick(100);
  await f.emit('PlotCompleted');
  await new Promise(setImmediate);
  assert.equal(f.counts().cancelled, 1);
  f.finish();
  await assert.rejects(job.done, /did not confirm/);
  assert.deepEqual(f.active, [true, false]);
});

test('Explore 5 keeps button-based feeding and no Joy 2 activation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const job = await startPressureTest({ ...f, settings });
  await f.emit('WaitingForMaterialLoad');
  t.mock.timers.tick(200);
  await f.emit('WaitingForMaterialUnload');
  t.mock.timers.tick(200);
  assert.equal(f.counts().resumed, 0);
  await job.cancel();
  await job.done;
  assert.deepEqual(f.active, []);
});

test('other cutters never offer engine error fields as a message', async () => {
  const f = fixture();
  f.device.plotJob.start = async () => {
    throw Object.assign(Error('engine'), { reason: { serial: '123' } });
  };
  const job = await startPressureTest({ ...f, settings });
  await assert.rejects(job.done, (error: any) => error.userMessage === undefined);
});

test('Joy 2 says why a job stopped without repeating raw engine text', async () => {
  class MaterialTooShort extends Error {
    detectedLength = { inches: 3.9 };
  }
  class EndOfMaterial {}
  class PressureMachinesGenericError {
    code = 42;
    message = 'serial 123';
  }
  class AlignFailed extends Error {
    reason = new PressureMachinesGenericError();
  }
  class ToolMissing extends Error {
    reason = new EndOfMaterial();
  }
  const stop = async (error?: Error) => {
    const f = fixture();
    const build = f.build;
    const job = await startPressureTest({
      ...f,
      api: {
        Bifrost: {
          ...f.api.Bifrost,
          PressureMachinesPlotJobError: { MaterialTooShort, ToolMissing, AlignFailed },
          PressureMachinesGenericError,
          AlignError: Object.assign(() => {}, { EndOfMaterial }),
        },
      },
      build: async (api: unknown, input: unknown) => {
        const built = await build(api, input);
        return {
          ...built,
          config: Object.assign(built.config, { materialLengthToMeasure: { inches: 4 } }),
        };
      },
      settings: joy,
      autoStart: true,
    });
    await f.emit('MaterialMeasurementStarted');
    if (error) await f.emit('WaitingForMaterialUnload', error);
    await new Promise(setImmediate);
    assert.equal(f.counts().cancelled, error ? 1 : 0);
    f.finish();
    return job.done.then(
      () => assert.fail('must not succeed'),
      (e: any) => e.userMessage,
    );
  };
  assert.match(
    await stop(new MaterialTooShort()),
    /too short.*99\.1 mm \(3\.90 in\).*101\.6 mm \(4\.00 in\)/,
  );
  assert.match(
    await stop(new ToolMissing('serial 123')),
    /stopped the job: tool missing \(AlignError\.EndOfMaterial\)\./,
  );
  assert.match(await stop(new AlignFailed()), /stopped the job: align failed \(code 42\)\. Check/);
  for (const reason of [await stop(Error('serial 123')), await stop()]) {
    assert.match(reason, /last step: (MaterialMeasurementStarted|WaitingForMaterialUnload)/);
    assert.doesNotMatch(reason, /123/);
  }
});
