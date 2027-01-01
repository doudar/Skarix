const {
  registrationGeometry,
  REGISTRATION_METRICS,
  JOY_REGISTRATION_METRICS,
  joyPrintArea,
  validateJoyPrintPath,
  shapePolygon,
  polygonPath,
  registrationConflicts,
  pathBounds,
  matlessGeometry,
} = require('./geometry.cjs');
const { resolveCutSettings, buildPressurePlot, startPressureTest } = require('./pressure-test.cjs');
const { getMachine, generatedSheetIssue } = require('../cutters/catalog.cjs');
const { isDeepStrictEqual } = require('node:util');

function contourPath({ points, closed }) {
  const path = polygonPath(points);
  return closed ? path : path.slice(0, -2);
}
function prepareMatlessJob(job, sheetIndex, machine) {
  if (
    !machine.directCut ||
    !machine.matless ||
    sheetIndex !== 0 ||
    job.version !== 1 ||
    job.units !== 'mm' ||
    job.origin !== 'cut-area-top-left' ||
    job.registrationMode !== 'none' ||
    job.paper !== undefined ||
    job.sheets !== undefined ||
    job.registration !== undefined
  )
    throw Error('Invalid or unsupported matless job.');
  const { height } = matlessGeometry(job.contours, machine.matless);
  const pen = [],
    blade = [];
  for (const contour of job.contours)
    (contour.tool === 'pen' ? pen : blade).push(contourPath(contour));
  const settings = {
    machine: machine.id,
    feed: 'matless',
    cutMaterial: job.settings?.cutMaterial,
    cutPressure: job.settings?.cutPressure,
    cutPasses: job.settings?.cutPasses,
    cutProfile: job.settings?.cutProfile,
    matlessHeight: height,
    drawPathCount: pen.length,
  };
  return {
    machine: machine.id,
    settings,
    resolved: resolveCutSettings(settings),
    paths: [...pen, ...blade],
    contourCount: job.contours.length,
  };
}
function prepareSheetJob(text, sheetIndex) {
  if (typeof text !== 'string' || text.length > 8_000_000) throw Error('Invalid cut job file.');
  const job = JSON.parse(text);
  const machine = getMachine(job?.machine);
  if (job.kind === 'skarix-matless-job') return prepareMatlessJob(job, sheetIndex, machine);
  const joy = machine.id === 'joy-2';
  if (
    !['skarix-cut-job', 'criprox-cut-job'].includes(job?.kind) ||
    ![1, 2].includes(job.version) ||
    !machine.directCut ||
    generatedSheetIssue(machine.id, job.paper) ||
    !['letter', 'a4'].includes(job.paper) ||
    job.units !== 'mm' ||
    job.origin !== (joy ? 'piece-top-left' : 'page-top-left') ||
    (joy &&
      (job.version !== 2 ||
        job.kind !== 'skarix-cut-job' ||
        job.contours !== undefined ||
        job.cutSettings?.drawPathCount !== undefined ||
        job.cutSettings?.matlessHeight !== undefined ||
        job.cutSettings?.feed !== undefined ||
        job.settings !== undefined)) ||
    job.contourPosition !== (job.version === 2 ? 'page-points' : 'rotated-bounds-top-left') ||
    job.contourShape !== (job.version === 2 ? 'paths' : 'rounded-rectangle') ||
    job.rotationDirection !== 'clockwise' ||
    job.registrationMode !== 'generated' ||
    !Array.isArray(job.sheets) ||
    job.sheets.length > 24 ||
    !Number.isInteger(sheetIndex) ||
    sheetIndex < 0 ||
    sheetIndex >= job.sheets.length
  )
    throw Error('Invalid or unsupported registered sheet job.');
  const sheet = job.sheets[sheetIndex],
    geometry = registrationGeometry(machine.id, job.paper);
  if (
    sheet?.registration?.placement !== geometry.placement ||
    ['x', 'y', 'width', 'height'].some(
      (k) => sheet.registration.frame?.[k] !== geometry.frame[k],
    ) ||
    sheet.registration.page?.width !== geometry.page.width ||
    sheet.registration.page?.height !== geometry.page.height ||
    !Array.isArray(sheet.contours) ||
    !sheet.contours.length ||
    sheet.contours.length > (job.version === 2 ? 2000 : 500)
  )
    throw Error('Invalid registration frame or sheet contours. Prepare the print again.');
  const area = joy ? joyPrintArea(job.paper) : undefined;
  if (
    joy &&
    (sheet.sheet !== sheetIndex + 1 ||
      sheet.frontPdfPage !== Math.floor(sheetIndex / 2) + 1 ||
      sheet.half !== (sheetIndex % 2 ? 'right' : 'left') ||
      sheet.artworkOriginMm?.x !== area.x ||
      sheet.artworkOriginMm?.y !== area.y ||
      !isDeepStrictEqual(sheet.registration.marks, geometry.marks))
  )
    throw Error('Invalid Joy 2 printed half or registration marks. Prepare the print again.');
  let pointCount = 0;
  const contours = sheet.contours.map((value, index) => {
    if (job.version === 2) {
      const { x, y, width, height } = area
        ? validateJoyPrintPath(value, area)
        : pathBounds(value, geometry.page);
      pointCount += value.points.length;
      if (pointCount > 200000) throw Error('Too many cut path points.');
      const points = value.points.map((p) => ({ x: p.x, y: p.y }));
      if (joy) return { points, closed: value.closed };
      // Conservative bounds also protect concave and open paths against sensor marks.
      const bounds = {
        x,
        y,
        width: Math.max(width, 0.00001),
        height: Math.max(height, 0.00001),
        radius: 0,
        rotation: 0,
        itemId: `contour-${index}`,
      };
      if (registrationConflicts([bounds], geometry).blocked.length)
        throw Error('The cutter job crosses registration marks or the paper edge.');
      return { points, closed: value.closed };
    }
    if (
      !value ||
      ['x', 'y', 'width', 'height', 'radius', 'rotation'].some((k) => !Number.isFinite(value[k])) ||
      value.width <= 0 ||
      value.height <= 0 ||
      value.width > 300 ||
      value.height > 300 ||
      value.radius < 0 ||
      value.radius > Math.min(value.width, value.height) / 2 ||
      Math.abs(value.rotation) > 360
    )
      throw Error('Invalid cut contour dimensions.');
    return {
      x: value.x,
      y: value.y,
      width: value.width,
      height: value.height,
      radius: value.radius,
      rotation: value.rotation,
      itemId: `contour-${index}`,
    };
  });
  if (job.version === 1 && registrationConflicts(contours, geometry).blocked.length)
    throw Error('The cutter job crosses registration marks or the paper edge.');
  const settings = {
    machine: machine.id,
    feed: 'matted',
    cutMaterial: job.cutSettings?.material,
    cutPressure: job.cutSettings?.pressurePreset,
    cutPasses: job.cutSettings?.passes,
    cutProfile: job.cutSettings?.profile,
  };
  const resolved = resolveCutSettings(settings);
  // Design Space subtracts the inner frame origin before supplying PTC paths to Bifrost.
  const metrics = joy ? JOY_REGISTRATION_METRICS : REGISTRATION_METRICS;
  const padding = metrics.clearance + metrics.printBleed;
  const origin = area ?? {
    x: geometry.frame.x + metrics.thickness + padding,
    y: geometry.frame.y + metrics.thickness + padding,
  };
  const paths = contours.map((shape) => {
    const points = (job.version === 2 ? shape.points : shapePolygon(shape)).map((p) => ({
      x: area ? Math.max(0, p.x - origin.x) : p.x - origin.x,
      y: area ? Math.max(0, p.y - origin.y) : p.y - origin.y,
    }));
    return contourPath({ points, closed: job.version === 1 || shape.closed });
  });
  return {
    machine: machine.id,
    settings,
    resolved,
    paths,
    scan: { frame: geometry.frame, page: geometry.page, thickness: metrics.thickness, padding },
    sheetNumber: sheetIndex + 1,
    totalSheets: job.sheets.length,
    contourCount: contours.length,
  };
}
async function buildPreparedJob(api, prepared, limits) {
  const built = await buildPressurePlot(
    api,
    prepared.settings,
    prepared.paths,
    prepared.scan,
    limits,
  );
  if ((prepared.settings.feed === 'matted') !== !!built.config.ptcConfig)
    throw Error('Could not prepare the registration scan.');
  return { ...built, prepared };
}
async function buildSheetJob(api, text, sheetIndex) {
  return buildPreparedJob(api, prepareSheetJob(text, sheetIndex));
}
async function startSheetJob({ api, device, request, onUpdate, onPhase, machine = 'explore-5' }) {
  if (request?.materialReady !== true) throw Error('Confirm the material and tools first.');
  const prepared = prepareSheetJob(request.job, request.sheetIndex);
  if (prepared.machine !== machine)
    throw Error('The prepared sheet belongs to a different cutter.');
  const job = await startPressureTest({
    api,
    device,
    settings: { ...prepared.settings, materialReady: true },
    onUpdate,
    onPhase,
    autoStart: true,
    requireScan: prepared.settings.feed === 'matted',
    build: (_api, _settings, limits) => buildPreparedJob(api, prepared, limits),
  });
  return { ...job, feed: prepared.settings.feed };
}
module.exports = { prepareSheetJob, buildSheetJob, startSheetJob };
