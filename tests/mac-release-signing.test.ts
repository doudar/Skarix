import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { spawnSync } from 'node:child_process';

test('release fails if signing abandons a pending promise or exits early', () => {
  const entry = fileURLToPath(new URL('../scripts/package-mac-release.cjs', import.meta.url));
  for (const task of ['() => new Promise(() => {})', '() => process.exit(0)']) {
    const result = spawnSync(
      process.execPath,
      ['-e', `require(${JSON.stringify(entry)}).runRelease(${task})`],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /before installer verification completed/);
  }
  const success = spawnSync(
    process.execPath,
    ['-e', `require(${JSON.stringify(entry)}).runRelease(async () => {})`],
    { encoding: 'utf8' },
  );
  assert.equal(success.status, 0);
});
const require = createRequire(import.meta.url);
const {
  checkCredentials,
  releaseConfig,
  verifyApp,
} = require('../scripts/package-mac-release.cjs');
const credentials = {
  CSC_LINK: 'test-certificate',
  CSC_KEY_PASSWORD: 'test-password',
  APPLE_ID: 'test@example.invalid',
  APPLE_APP_SPECIFIC_PASSWORD: 'test-notarization-password',
  APPLE_TEAM_ID: 'ABCDE12345',
};

test('release fails closed for missing credentials or disabled signing without exposing values', () => {
  checkCredentials(credentials);
  for (const name of Object.keys(credentials)) {
    const env = { ...credentials, [name]: '' };
    assert.throws(() => checkCredentials(env), new RegExp(name));
  }
  assert.throws(
    () => checkCredentials({ ...credentials, CSC_IDENTITY_AUTO_DISCOVERY: 'false' }),
    /Signing must/,
  );
  assert.throws(
    () => checkCredentials({ ...credentials, APPLE_TEAM_ID: 'invalid' }),
    /Invalid APPLE_TEAM_ID/,
  );
});

test('release config overrides unsigned previews without changing their configuration', () => {
  const pkg = require('../package.json');
  const config = releaseConfig();
  assert.equal(config.extends, null);
  assert.equal(config.forceCodeSigning, true);
  assert.equal(Object.hasOwn(config.mac, 'identity'), false);
  assert.equal(config.mac.notarize, true);
  assert.equal(config.mac.hardenedRuntime, true);
  assert.equal(config.dmg.sign, true);
  assert.equal(config.appId, 'com.skarix.studio');
  assert.equal(pkg.build.mac.identity, null);
});

test('electron-builder loads the release config without inheriting identity:null', async () => {
  const { getConfig, validateConfiguration } = require('app-builder-lib/out/util/config/config.js');
  const root = fileURLToPath(new URL('../', import.meta.url));
  const config = await getConfig(
    root,
    fileURLToPath(new URL('../build/mac-release.cjs', import.meta.url)),
    null,
  );
  assert.equal(config.mac.identity, undefined);
  assert.equal(config.forceCodeSigning, true);
  assert.equal(config.mac.notarize, true);
  await validateConfiguration(config);
});

const signed =
  'Identifier=com.skarix.studio\nTeamIdentifier=ABCDE12345\nAuthority=Developer ID Application: Test\nCodeDirectory v=20500 size=123 flags=0x10000(runtime) hashes=12\n';
test('verification checks both slices, notarization ticket, and Gatekeeper', () => {
  const calls: string[][] = [];
  verifyApp('/mount/Skarix.app', credentials.APPLE_TEAM_ID, (command: string, args: string[]) => {
    calls.push([command, ...args]);
    return args.includes('--display') ? signed : '';
  });
  assert.equal(calls.length, 5);
  assert.ok(calls[0].includes('--all-architectures'));
  assert.ok(calls[1].includes('arm64'));
  assert.ok(calls[2].includes('x86_64'));
  assert.deepEqual(calls[3].slice(0, 3), ['/usr/bin/xcrun', 'stapler', 'validate']);
  assert.equal(calls[4][0], '/usr/sbin/spctl');
});

test('verification rejects the observed Electron signature and wrong or incomplete release identities', () => {
  for (const bad of [
    signed.replace('Identifier=com.skarix.studio', 'Identifier=Electron'),
    signed.replace('TeamIdentifier=ABCDE12345', 'TeamIdentifier=OTHER12345'),
    signed.replace('Authority=Developer ID Application:', 'Authority=Apple Development:'),
    signed.replace('0x10000(runtime)', '0x0(none)'),
    signed + 'Info.plist=not bound\n',
    signed + 'Signature=adhoc\n',
  ]) {
    assert.throws(
      () =>
        verifyApp('/mount/Skarix.app', credentials.APPLE_TEAM_ID, (_: string, args: string[]) =>
          args.includes('--display') ? bad : '',
        ),
      /unexpected signing identity/,
    );
  }
});

test('signature, ticket, and Gatekeeper failures stop release verification', () => {
  for (const failure of ['--verify', 'stapler', '--assess']) {
    assert.throws(
      () =>
        verifyApp('/mount/Skarix.app', credentials.APPLE_TEAM_ID, (_: string, args: string[]) => {
          if (args.includes(failure)) throw Error('verification rejected');
          return signed;
        }),
      /verification rejected/,
    );
  }
});

test('release workflow scopes Apple secrets to the Mac signing step and gates publication', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/skarix-ci.yml', import.meta.url),
    'utf8',
  );
  assert.match(
    workflow,
    /name: Build unsigned installer\s+if: env.RELEASE_SHA != '' && matrix.platform != 'macos'/,
  );
  const signing = workflow
    .split(/\r?\n      - /)
    .find((step) => step.startsWith('name: Sign, notarize'));
  assert.ok(signing);
  assert.match(
    signing,
    /if: github.event_name == 'push' && env.RELEASE_SHA != '' && matrix.platform == 'macos'\s+run: node scripts\/package-mac-release\.cjs/,
  );
  for (const name of [
    'MAC_CSC_LINK',
    'MAC_CSC_KEY_PASSWORD',
    'APPLE_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID',
  ]) {
    assert.ok(signing.includes(`secrets.${name}`));
    assert.ok(!workflow.replace(signing, '').includes(`secrets.${name}`));
  }
  assert.match(workflow, /needs: \[workflows, studio, docs\]/);
  assert.doesNotMatch(workflow, /continue-on-error: true/);
});

test('main queues every merge and publishes the tested matrix artifacts once', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/skarix-ci.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /push:\s+branches: \[main\]/);
  assert.match(workflow, /^  queue: max$/m);
  assert.doesNotMatch(workflow, /cancel-in-progress: true|workflow_run:|pull_request_target:/);
  assert.match(
    workflow,
    /github.repository == 'doudar\/Skarix' && github.event_name == 'push' && github.ref == 'refs\/heads\/main'\s+run: node .github\/release-tools\/prepare.mjs/,
  );
  const [checks, publish] = workflow.split('  publish:');
  assert.doesNotMatch(checks, /contents: write/);
  assert.equal(checks.match(/- run: npm run build$/gm)?.length, 1);
  assert.doesNotMatch(checks, /npm run package/);
  assert.match(checks, /if: env.RELEASE_SHA == ''\s+run: npx --no-install electron-builder --dir/);
  assert.match(checks, /electron-builder --x64 --publish never/);
  assert.match(checks, /name: release-installer-\$\{\{ matrix.platform \}\}/);
  assert.match(
    publish,
    /if: github.event_name == 'push' && needs.workflows.outputs.release_sha != ''/,
  );
  assert.match(publish, /pattern: release-installer-\*/);
  assert.match(publish, /node .github\/release-tools\/publish.mjs/);
  assert.doesNotMatch(publish, /npm (ci|test|run)|electron-builder/);
});
