// Material snapshots are validated again before creating native machine commands.
const { materialForSettings, passPressures, directCutIssue } = require('./materials.cjs');
const { bifrostMachine } = require('./bifrost-device.cjs');
const { registrationGeometry, JOY_REGISTRATION_METRICS } = require('./geometry.cjs');
const PEN_GRAMS = 60;
function resolveCutSettings(
  settings,
  machine = settings?.machine ?? 'explore-5',
  feed = settings?.feed,
) {
  const profile = materialForSettings(settings || {}),
    pressures = passPressures(settings);
  const issue = directCutIssue(settings, machine, feed);
  if (issue) throw Error(issue);
  return Object.freeze({
    material: settings.cutMaterial,
    materialName: profile.name,
    preset: settings.cutPressure,
    pressureGrams: pressures[0],
    passPressures: pressures,
    passes: settings.cutPasses,
  });
}
function pressurePasses(T, pressures) {
  return pressures.map(
    (pressure) =>
      new T.PressurePassSettings(
        1,
        new T.PressureValueSettings.Pressure(
          T.WeightMeasurement.fromGrams(pressure),
          T.LengthMeasurement.fromValue(0, T.UnitLength.millimeters),
        ),
        false,
      ),
  );
}
function createPressurePassSettings(T, settings) {
  return pressurePasses(T, resolveCutSettings(settings).passPressures);
}
// Joy 2 feeds both carriers automatically. Only a job without a scan uses loose vinyl.
function plotMaterial(settings, requireScan) {
  const machine = bifrostMachine(settings?.machine ?? 'explore-5');
  const matless = requireScan ? undefined : machine.matless;
  if (settings?.feed !== undefined && settings.feed !== (matless ? 'matless' : 'matted'))
    throw Error('Invalid material feed for this job.');
  if (!matless && (settings?.matlessHeight !== undefined || settings?.drawPathCount !== undefined))
    throw Error('Matless height and pen paths cannot be used with a registration scan or a mat.');
  if (
    matless &&
    (!Number.isFinite(settings.matlessHeight) ||
      settings.matlessHeight < matless.minHeight ||
      settings.matlessHeight > matless.maxHeight)
  )
    throw Error('Invalid matless height. Printed sheets require a registration scan.');
  return { machine, matless, joy: machine.id === 'joy-2' };
}
function validJoyScan(machine, scan) {
  const { thickness, clearance, printBleed } = JOY_REGISTRATION_METRICS;
  if (scan?.thickness !== thickness || scan.padding !== clearance + printBleed) return false;
  return machine.generatedPaper.some((paper) => {
    const { page, frame } = registrationGeometry(machine.id, paper);
    return (
      page.width === scan.page?.width &&
      page.height === scan.page?.height &&
      ['x', 'y', 'width', 'height'].every((key) => frame[key] === scan.frame?.[key])
    );
  });
}
async function buildPressurePlot(api, settings, paths, scan, limits) {
  const { machine, matless, joy } = plotMaterial(settings, scan !== undefined);
  if (joy && !matless && !validJoyScan(machine, scan))
    throw Error('Invalid Joy 2 registration scan. Prepare the printed half sheet again.');
  const resolved = resolveCutSettings(settings, machine.id, matless ? 'matless' : 'matted');
  const { matlessHeight, drawPathCount = 0 } = settings;
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    !Number.isInteger(drawPathCount) ||
    drawPathCount < 0 ||
    drawPathCount > paths.length
  )
    throw Error('Invalid cut or pen paths for this machine.');
  const { Bifrost: B, Tesseract: T, CriGeo: G } = api;
  const move = (speed, accel) =>
    new T.MovementSettings3D(
      new T.VelocityVector3DMeasurement(new T.Vector3D(speed, speed, 5)),
      new T.AccelerationVector3DMeasurement(new T.Vector3D(accel, accel, 150)),
    );
  const requested = materialForSettings(settings).motion;
  const motion = joy ? [4, 20, 6, 30].map((limit, i) => Math.min(limit, requested[i])) : requested;
  // A Joy 2 refuses to line up material faster than its own limits allow.
  const within = (movement, limit) => (limit ? movement.limitedBy(limit) : movement);
  const cutting = within(move(motion[0], motion[1]), limits?.line),
    travel = within(move(motion[2], motion[3]), limits?.move);
  const tool = (type, action) =>
    new B.PressureToolDescription(type, action, B.PressureToolColor.fromHexString('#000000'));
  const tools = new Map();
  if (drawPathCount) tools.set('pen', tool('pen', 'draw'));
  if (drawPathCount < paths.length) tools.set('fine-point', tool('dragKnife', 'cut'));
  const builder = T.PressurePlotBuilder.create();
  const expectedPasses = new Map();
  for (const [index, svg] of paths.entries()) {
    const draw = index < drawPathCount;
    const id = draw ? 'pen' : 'fine-point';
    const pressures = draw ? [PEN_GRAMS] : resolved.passPressures;
    for (const grams of pressures) expectedPasses.set(grams, (expectedPasses.get(grams) ?? 0) + 1);
    builder.addPath(
      T.PressurePathSettings.create(
        `skarix-contour-${index}`,
        T.PathMeasurement.fromValue(G.Path.withSVGString(svg), T.UnitLength.millimeters),
        pressurePasses(T, pressures),
        cutting,
        // Both Joy tools use the same carriage. Sort pen paths ahead of blade paths.
        new T.PressureToolSettings(
          id,
          'blade',
          draw ? 0 : 1,
          tools.get(id).getDefaultToolInformation().pathOffsetSettings,
          undefined,
          undefined,
        ),
      ),
    );
  }
  builder.setMovementSettings(travel);
  const inch = T.LengthMeasurement.fromInches;
  const config = B.PressureMachinesPlotJobConfig.defaultConfig();
  config.materialAlignment = 'single';
  // The matless canvas is the cutting area. Only the feed length includes the end margins.
  const width = matless ? matless.width / 25.4 : machine.mat.width;
  const height = matless ? matlessHeight / 25.4 : machine.mat.height;
  const margins = matless?.margins;
  const fromMm = (value) => inch(value / 25.4);
  config.material = new B.PressureMachinesMaterial(
    matless ? 'matless' : 'matted',
    T.SizeMeasurement.fromInches(new G.Size(width, height)),
    margins
      ? new B.Margins(
          fromMm(margins.top),
          fromMm(margins.left),
          fromMm(margins.bottom),
          fromMm(margins.right),
        )
      : new B.Margins(inch(1), inch(0.5), inch(1), inch(0.5)),
    T.LengthMeasurement.fromValue(0, T.UnitLength.millimeters),
  );
  builder.setCanvasRectangle(config.material.canvasRectangle);
  config.builder = builder;
  config.tools = tools;
  config.materialLengthToMeasure = matless
    ? fromMm(matlessHeight + margins.top + margins.bottom)
    : inch(height);
  config.materialMeasurementMovementSettings = new T.MovementSettings1D(
    new T.VelocityMeasurement(3.5),
    new T.AccelerationMeasurement(13),
  );
  config.bladeAlignmentPressure = T.WeightMeasurement.fromGrams(joy ? 40 : 70);
  config.bladeAlignmentMovementConfig = B.MovementConfig.create(travel, cutting);
  if (scan) {
    const mm = (value) => T.LengthMeasurement.fromValue(value, T.UnitLength.millimeters);
    config.ptcConfig = new B.PressureMachinesPlotJobPTCConfig(
      new B.FiducialScanInputData(
        mm(scan.thickness),
        mm(scan.padding),
        T.PointMeasurement.fromInches(new G.Point(scan.frame.x / 25.4, scan.frame.y / 25.4)),
        T.SizeMeasurement.fromInches(new G.Size(scan.frame.width / 25.4, scan.frame.height / 25.4)),
        T.SizeMeasurement.fromInches(new G.Size(scan.page.width / 25.4, scan.page.height / 25.4)),
      ),
      inch(0.4),
      new B.PrintThenCutDebugDataType.Basic(),
    );
  }
  const plot = (await builder.buildAsync()).getOrUndefined();
  for (const path of plot?.paths ?? []) {
    const grams = path.pressureValueSettings.value.grams;
    expectedPasses.set(grams, (expectedPasses.get(grams) ?? 0) - path.numberOfPasses);
  }
  if ([...expectedPasses.values()].some((count) => count !== 0))
    throw Error('Could not verify native pressure and pass settings.');
  return { config, resolved, plot };
}
// Retained only for offline regression probes, not exposed by the desktop app.
async function buildPressureTest(api, settings) {
  return buildPressurePlot(api, settings, ['M25.4 25.4 L38.1 25.4 L38.1 38.1 L25.4 38.1 Z']);
}
// Names the engine's own error classes only. Other error text may contain device data.
function engineErrorName(errors, error) {
  return Object.getOwnPropertyNames(errors ?? {}).find(
    (key) =>
      /^[A-Z]/.test(key) && typeof errors[key] === 'function' && error instanceof errors[key],
  );
}
// A number or an engine class name identifies the cause without repeating its text.
function describeReason(engine, reason) {
  const Generic = engine.PressureMachinesGenericError;
  if (Generic && reason instanceof Generic) return `code ${Number(reason.code)}`;
  for (const key of Object.getOwnPropertyNames(engine)) {
    if (!key.endsWith('Error') || typeof engine[key] !== 'function') continue;
    const name = engineErrorName(engine[key], reason);
    if (name) return `${key}.${name}`;
  }
}
function describeProblem(api, error, needed) {
  const name = engineErrorName(api.Bifrost.PressureMachinesPlotJobError, error);
  if (!name) return undefined;
  if (name === 'MaterialTooShort') {
    const size = (length) =>
      Number.isFinite(length?.inches)
        ? `${(length.inches * 25.4).toFixed(1)} mm (${length.inches.toFixed(2)} in)`
        : undefined;
    const found = size(error.detectedLength),
      wanted = size(needed);
    return `The material is too short.${found ? ` Joy 2 measured ${found}.` : ''}${
      wanted ? ` This job needs ${wanted}.` : ''
    } Use a longer piece, then reconnect.`;
  }
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  const detail = describeReason(api.Bifrost, error.reason);
  return `Joy 2 stopped the job: ${words}${detail ? ` (${detail})` : ''}. Check the machine, then reconnect.`;
}
function toolPrompt(event) {
  const [tool] = Array.from(event.actions ?? []).flatMap((action) => [...(action.newTools ?? [])]);
  if (tool?.toolType === 'pen') return 'Insert the black Joy pen, then choose Resume in Skarix.';
  if (tool?.toolType === 'dragKnife') return 'Insert the Joy blade, then choose Resume in Skarix.';
  return 'Check the requested tool and machine indicators, then choose Resume in Skarix.';
}
async function startPressureTest({
  api,
  device,
  settings,
  onUpdate = () => {},
  onReadyToCut = () => {},
  build = buildPressureTest,
  requireScan = false,
  autoStart = false,
  onPhase = () => {},
}) {
  const { joy, matless } = plotMaterial(settings, requireScan);
  if (settings?.materialReady !== true)
    throw Error('The cutter requires prepared material and the correct tools.');
  const before = await device.moveSkill.getCarriageStatus();
  if (before.carriageState !== 'idle' || before.queuedMovesCount !== 0)
    throw Error('The cutter must be idle before starting a cut.');
  const limits = joy
    ? {
        line: await device.moveSkill.getMaxLineToMovementSettings3D(),
        move: await device.moveSkill.getMaxMoveToMovementSettings3D(),
      }
    : undefined;
  if (joy && !(limits.line && limits.move))
    throw Error('Could not read how fast this Joy 2 can move. Reconnect and try again.');
  const { config, resolved } = await build(api, settings, limits);
  if (joy && !!config.ptcConfig !== requireScan)
    throw Error('Could not confirm the correct registration scan mode for Joy 2.');
  config.initialTools = await device.toolSkill.getInitialTools(config.tools, config.builder);
  if (!config.initialTools?.size)
    throw Error('Could not resolve the initial tools for this cutter.');
  const E = api.Bifrost.PressureMachinesPlotJobEvent;
  let completed = false,
    readyToCut = false,
    cutRequested = false,
    cancelled = false,
    failed = false,
    finished = false,
    scanned = !requireScan,
    paused = false;
  const canResume = () => !cancelled && !failed && !finished && !paused;
  let feedStep, feedTimer, problem, lastEvent;
  const eventNames = Object.getOwnPropertyNames(E).filter((name) => /^[A-Z]/.test(name));
  const noteProblem = (error) => {
    if (joy && error) problem ??= describeProblem(api, error, config.materialLengthToMeasure);
  };
  function failJob(message) {
    if (failed || cancelled || finished) return;
    failed = true;
    clearTimeout(feedTimer);
    onUpdate(message);
    const cancel = () => {
      if (!cancelled && !finished) void device.plotJob.cancel().catch(() => {});
    };
    // Joy 2 may still be waiting to unload. Cancel after the callback returns,
    // without resuming any failed operation.
    if (joy) setImmediate(cancel);
    else cancel();
  }
  async function advanceJob() {
    if (!canResume()) return;
    try {
      await device.plotJob.resume();
    } catch (error) {
      if (!joy) throw error;
      failJob('Could not advance the Joy 2 job. Cancelling…');
    }
  }
  // Joy 2 has no Load button. The engine accepts load/eject only after the callback returns.
  function requestFeed(step) {
    feedStep = step;
    clearTimeout(feedTimer);
    feedTimer = setTimeout(advanceJob, 100);
  }
  const messages = {
    WaitingForMaterialLoad: joy
      ? 'Feed the mat with the printed half sheet under the guides. Joy 2 will load it automatically.'
      : 'Load the mat using the cutter’s Load button.',
    WaitingForMaterialMeasurement: 'Mat loaded. Preparing to measure it…',
    WaitingForPlotStart: autoStart
      ? 'Mat measured. Starting registration scan and cut…'
      : 'Mat measured. Choose Cut test square in Skarix to start the cut.',
    MaterialMeasurementStarted: 'Measuring the loaded mat…',
    PlotStarted: `Cutting: ${resolved.pressureGrams} g, ${resolved.passes} pass(es)…`,
    PlotPaused: 'Paused. Choose Resume or Cancel in Skarix.',
    WaitingForMaterialUnload: joy
      ? 'Ejecting the mat…'
      : 'Unload the mat using the cutter’s button.',
    WaitingForUserAction: 'The cutter needs attention. Check the blade and machine indicators.',
    ...(matless && {
      WaitingForMaterialLoad:
        'Feed the Smart Vinyl straight under the guides. Joy 2 will load it automatically.',
      WaitingForMaterialMeasurement: 'Material loaded. Preparing to measure it…',
      MaterialMeasurementStarted: 'Measuring the Smart Vinyl…',
      WaitingForPlotStart: 'Material measured. Starting the job…',
      PlotStarted: settings.drawPathCount ? 'Running the Joy 2 job…' : 'Cutting Smart Vinyl…',
      WaitingForMaterialUnload: 'Ejecting the Smart Vinyl…',
    }),
  };
  // Bifrost awaits this callback through its WASM Promise bridge, including terminal events.
  const token = await device.plotJob.registerEventsCallback(async (event) => {
    if (cancelled || finished) return;
    if (joy) {
      noteProblem(event.error);
      if (!failed && !(event instanceof E.Finished))
        lastEvent = eventNames.find((name) => event instanceof E[name]) ?? lastEvent;
      if (failed && !(event instanceof E.Finished)) return;
      if (event.error && !(event instanceof E.Finished)) {
        failJob('Joy 2 reported an error. Cancelling the job…');
        return;
      }
      if (
        !scanned &&
        (event instanceof E.PlotStarted ||
          event instanceof E.PlotCompleted ||
          event instanceof E.WaitingForMaterialUnload)
      ) {
        failJob('Joy 2 did not confirm registration. Cancelling the job…');
        return;
      }
      if (event instanceof E.WaitingForMaterialLoad) {
        if (!canResume() || feedStep) return;
        requestFeed('load');
      }
      if (event instanceof E.WaitingForMaterialUnload) {
        if (!canResume() || feedStep === 'unload') return;
        requestFeed('unload');
      }
      if (event instanceof E.WaitingForUserAction) {
        clearTimeout(feedTimer);
        paused = true;
        onPhase('paused');
        onUpdate(toolPrompt(event));
        return;
      }
    }
    if (requireScan && event instanceof E.PrintThenCutFiducialScanStarted) {
      clearTimeout(feedTimer);
      feedStep = 'scan';
      scanned = false;
      onPhase('scanning');
      onUpdate('Scanning the printed registration marks…');
    }
    if (requireScan && event instanceof E.PrintThenCutFiducialScanCompleted) {
      scanned = event.result?.isSuccess?.() === true;
      if (!scanned) {
        failJob(
          'Registration scan failed. Cancelling without cutting. Check the printed marks and sheet placement.',
        );
      } else onUpdate('Registration marks found. Cutting the matching contours…');
    }
    if (
      requireScan &&
      E.WaitingForPrintThenCutRestart &&
      event instanceof E.WaitingForPrintThenCutRestart
    ) {
      failJob(
        'Registration scan needs a retry. This job is cancelled; inspect the marks before preparing another cut.',
      );
    }
    for (const name of [
      'PlotPaused',
      'PrintThenCutFiducialScanPaused',
      'MaterialMeasurementPaused',
    ]) {
      if (E[name] && event instanceof E[name]) {
        clearTimeout(feedTimer);
        paused = true;
        onPhase('paused');
        onUpdate('Paused. Choose Resume or Cancel in Skarix.');
      }
    }
    for (const name of [
      'PlotResume',
      'PrintThenCutFiducialScanResume',
      'MaterialMeasurementResume',
    ]) {
      if (E[name] && event instanceof E[name]) {
        paused = false;
        onPhase('working');
      }
    }
    if (event instanceof E.WaitingForPlotStart && canResume() && !cutRequested) {
      clearTimeout(feedTimer);
      readyToCut = true;
      onReadyToCut(true);
      if (autoStart) {
        cutRequested = true;
        readyToCut = false;
        onReadyToCut(false);
        // As with loading, Joy 2 is told to go on only after this callback has returned.
        if (joy) requestFeed('start');
        else await advanceJob();
      }
    }
    if (event instanceof E.PlotStarted) {
      clearTimeout(feedTimer);
      onPhase('cutting');
      cutRequested = true;
      readyToCut = false;
      onReadyToCut(false);
    }
    if (event instanceof E.PlotCompleted) {
      completed = !event.error;
      failed ||= !!event.error;
    }
    if (event instanceof E.Finished) {
      clearTimeout(feedTimer);
      finished = true;
      failed ||= !!event.error;
    }
    for (const [name, message] of Object.entries(messages))
      if (event instanceof E[name]) onUpdate(message);
    // The engine pauses here after loading; hardware Go does not release this barrier.
    if (
      event instanceof E.WaitingForMaterialMeasurement &&
      canResume() &&
      (!joy || !feedStep || feedStep === 'load')
    ) {
      clearTimeout(feedTimer);
      feedStep = 'measure';
      await advanceJob();
    }
  });
  if (joy) {
    try {
      await device.uxStateMachineSkill.enterActiveState();
    } catch (error) {
      token?.unregister();
      throw error;
    }
  }
  const done = (async () => {
    try {
      await device.plotJob.start(config);
      finished = true;
      if (cancelled) return { cancelled: true };
      if (!completed || failed || !scanned)
        throw Error(
          requireScan
            ? 'The cutter did not confirm a successful cut and registration scan.'
            : 'The cutter did not confirm a successful job.',
        );
      const after = await device.moveSkill.getCarriageStatus();
      if (after.carriageState !== 'idle' || after.queuedMovesCount !== 0)
        throw Error('The cut finished but the carriage is not idle.');
      return { cancelled: false };
    } catch (error) {
      if (joy && !cancelled) {
        noteProblem(error);
        // Safe to show: our own words, and the name of an engine step.
        error.userMessage =
          problem ??
          `Joy 2 stopped before the job was finished${
            lastEvent ? ` (last step: ${lastEvent})` : ''
          }. Check the material length, tool and machine, then reconnect.`;
      }
      throw error;
    } finally {
      finished = true;
      clearTimeout(feedTimer);
      token?.unregister();
      if (joy) await device.uxStateMachineSkill.exitActiveState();
    }
  })();
  return {
    resolved,
    done,
    async pause() {
      clearTimeout(feedTimer);
      await device.plotJob.pause();
    },
    async resume() {
      if (!paused || failed || cancelled || finished)
        throw Error('The cutter is not ready to resume.');
      paused = false;
      onPhase('working');
      if (joy) onUpdate('Resuming the Joy 2 job…');
      await device.plotJob.resume();
    },
    async startCut() {
      if (!readyToCut || !canResume() || cutRequested)
        throw Error('The cutter is not waiting to start this test.');
      cutRequested = true;
      readyToCut = false;
      onReadyToCut(false);
      await device.plotJob.resume();
    },
    async cancel() {
      cancelled = true;
      clearTimeout(feedTimer);
      readyToCut = false;
      onReadyToCut(false);
      await device.plotJob.cancelAndWaitForFinish();
    },
    async abort() {
      cancelled = true;
      clearTimeout(feedTimer);
      readyToCut = false;
      onReadyToCut(false);
      await device.plotJob.abortAndWaitForFinish();
    },
  };
}
module.exports = {
  resolveCutSettings,
  createPressurePassSettings,
  buildPressureTest,
  buildPressurePlot,
  startPressureTest,
};
