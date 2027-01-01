import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTestCut,
  nextSetupStep,
  settingsForMachine,
  setupError,
  type SetupStatus,
} from '../src/lib/joy-setup';
import { DEFAULT_CUT_SETTINGS, directCutIssue } from '../src/lib/cut-settings';
import { stickerSheets } from '../src/lib/stickers';
import { prepareJoyJob } from '../src/lib/joy-job';

const ready: SetupStatus = {
  engine: true,
  key: true,
  keySaved: true,
  bluetooth: 'on',
  quick: 'on',
  progress: null,
};

test('setup shows the first step that still needs the user', () => {
  assert.equal(nextSetupStep({ ...ready, engine: false, key: false, quick: 'off' }), 'engine');
  assert.equal(nextSetupStep({ ...ready, key: false, quick: 'off' }), 'account');
  assert.equal(nextSetupStep({ ...ready, quick: 'off' }), 'speed');
  assert.equal(nextSetupStep({ ...ready, quick: 'off' }, { skippedSpeed: true }), 'connect');
  assert.equal(nextSetupStep({ ...ready, quick: 'unavailable' }), 'connect');
  assert.equal(nextSetupStep(ready, { connected: true }), 'done');
});

test('setup errors read as plain sentences', () => {
  const wrapped = "Error invoking remote method 'cutter-setup-engine': Error: Your disk is full.";
  assert.equal(setupError(Error(wrapped)), 'Your disk is full.');
  assert.equal(setupError(Error('Could not connect.')), 'Could not connect.');
});

test('choosing a machine also chooses a material it can cut', () => {
  const joy = { ...DEFAULT_CUT_SETTINGS, ...settingsForMachine(DEFAULT_CUT_SETTINGS, 'joy-2') };
  assert.equal(joy.cutMaterial, 'joy-2-smart-vinyl');
  assert.equal(directCutIssue(joy, 'joy-2', 'matless'), '');
  assert.deepEqual(settingsForMachine({ ...joy, cutPasses: 2 }, 'joy-2'), {});
  const back = { ...joy, ...settingsForMachine(joy, 'explore-5') };
  assert.equal(directCutIssue(back, 'explore-5'), '');
  assert.deepEqual(settingsForMachine(DEFAULT_CUT_SETTINGS, 'maker-5'), {});
});

test('the test cut is a ready Joy 2 job on a short piece of vinyl', async () => {
  const project = await createTestCut(async () => 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(project.machine, 'joy-2');
  const [sheet] = stickerSheets(project);
  const job = prepareJoyJob(project, sheet, 'cut');
  assert.equal(directCutIssue(job.settings, 'joy-2', 'matless'), '');
  assert.deepEqual([job.cuts, job.draws], [1, 0]);
  assert.ok(job.width <= 25.1 && job.height <= 25.1);
  assert.ok(job.geometry.length <= 101.7);
});
