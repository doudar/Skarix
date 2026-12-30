// Offline only. Build real plots from synthetic paths without creating a transport or device.
const assert = require('node:assert/strict');
const { loadInstalledRuntime } = require('../electron/cutter/runtime.cjs');
const { bifrostMachine } = require('../electron/cutter/bifrost-device.cjs');
const { joyPrintArea, registrationGeometry } = require('../electron/cutter/geometry.cjs');
const { buildSheetJob } = require('../electron/cutter/sheet-job.cjs');

const machine = bifrostMachine('joy-2');
function square(x, y) {
  return {
    closed: true,
    points: [
      { x, y },
      { x: x + 12, y },
      { x: x + 12, y: y + 12 },
      { x, y: y + 12 },
    ],
  };
}

function registeredJob(paper) {
  const registration = registrationGeometry(machine.id, paper);
  const { x, y, width, height } = joyPrintArea(paper);
  return JSON.stringify({
    kind: 'skarix-cut-job',
    version: 2,
    machine: machine.id,
    paper,
    units: 'mm',
    origin: 'piece-top-left',
    contourPosition: 'page-points',
    contourShape: 'paths',
    rotationDirection: 'clockwise',
    registrationMode: 'generated',
    cutSettings: { material: 'joy-2-sticker-paper', pressurePreset: 'medium', passes: 2 },
    sheets: ['left', 'right'].map((half, i) => ({
      sheet: i + 1,
      frontPdfPage: 1,
      half,
      artworkOriginMm: { x, y },
      registration,
      contours: [i ? square(x + width - 15, y + height - 15) : square(x + 3, y + 3)],
    })),
  });
}

function passGrams(plot) {
  return plot.paths.flatMap((path) =>
    Array(path.numberOfPasses).fill(path.pressureValueSettings.value.grams),
  );
}

function checkSize(size, width, height) {
  assert.ok(Math.abs(size.width - width) < 1e-5, `Expected width ${width}, got ${size.width}`);
  assert.ok(Math.abs(size.height - height) < 1e-5, `Expected height ${height}, got ${size.height}`);
}

async function main() {
  const { api, applicationVersion } = await loadInstalledRuntime();
  const B = api.Bifrost;
  assert.equal(typeof B[machine.deviceClass]?.createDevice, 'function', 'Missing Joy 2 factory');
  assert.ok(B.DeviceType.getBluetoothLowEnergyRxUUID(machine.deviceType));
  assert.ok(B.DeviceType.getBluetoothLowEnergyTxUUID(machine.deviceType));
  for (const event of [
    'WaitingForMaterialLoad',
    'WaitingForMaterialMeasurement',
    'WaitingForPlotStart',
    'WaitingForUserAction',
    'PrintThenCutFiducialScanCompleted',
    'WaitingForMaterialUnload',
  ])
    assert.equal(typeof B.PressureMachinesPlotJobEvent[event], 'function', `Missing ${event}`);
  console.log(
    `Joy 2 available in Design Space ${applicationVersion}, Bifrost ${B.BifrostInfo.version}.`,
  );

  for (const [paper, width, height] of [
    ['letter', 107.95, 279.4],
    ['a4', 105, 297],
  ]) {
    const job = registeredJob(paper);
    for (const index of [0, 1]) {
      const { config, plot } = await buildSheetJob(api, job, index);
      const scan = config.ptcConfig.scanInputData;
      checkSize(scan.materialSize.millimeters, width, height);
      checkSize(scan.fiducialSize.millimeters, width - 10, height - 10);
      assert.equal(config.material.type, 'matted');
      checkSize(config.material.size.inches, 4.5, 12);
      assert.equal(config.materialLengthToMeasure.inches, 12);
      assert.deepEqual([...config.tools.keys()], ['fine-point']);
      assert.deepEqual(passGrams(plot), [160, 160]);
    }
    console.log(
      `Verified both ${paper.toUpperCase()} halves on the 12-inch mat at 160 g, two passes.`,
    );
  }

  // Supply the blade first to verify that the job prepares the pen pass first.
  const vinyl = JSON.stringify({
    kind: 'skarix-matless-job',
    version: 1,
    machine: machine.id,
    units: 'mm',
    origin: 'cut-area-top-left',
    registrationMode: 'none',
    settings: { cutMaterial: 'joy-2-smart-vinyl', cutPressure: 'hard', cutPasses: 2 },
    contours: [
      { tool: 'blade', ...square(2, 66) },
      {
        tool: 'pen',
        closed: false,
        points: [
          { x: 4, y: 68 },
          { x: 12, y: 76 },
        ],
      },
    ],
  });
  const { config, plot } = await buildSheetJob(api, vinyl, 0);
  assert.equal(config.ptcConfig, undefined);
  assert.equal(config.material.type, 'matless');
  checkSize(config.material.size.millimeters, 114.3, 78);
  assert.ok(Math.abs(config.materialLengthToMeasure.inches * 25.4 - 116.1) < 1e-5);
  assert.ok(config.tools.has('pen') && config.tools.has('fine-point'));
  assert.deepEqual(passGrams(plot), [60, 64, 64]);
  console.log(
    'Verified Smart Vinyl with one 60 g pen pass and two 64 g blade passes. No hardware accessed.',
  );
}

const deadline = setTimeout(() => {
  console.error('Joy 2 plot probe timed out.');
  process.exit(1);
}, 20000);
main()
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => clearTimeout(deadline));
