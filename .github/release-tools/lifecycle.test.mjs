import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installerNames } from './lib.mjs';

test('release publisher entry point', async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'skarix-release-lifecycle-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  run('init');
  run('config', 'user.name', 'Release test');
  run('config', 'user.email', 'test@example.com');
  for (const file of ['package.json', 'package-lock.json'])
    writeFileSync(path.join(directory, file), JSON.stringify({ version: '1.2.2' }));
  writeFileSync(
    path.join(directory, '.release-please-manifest.json'),
    JSON.stringify({ '.': '1.2.2' }),
  );
  writeFileSync(path.join(directory, 'CHANGELOG.md'), 'old notes');
  run('add', '.');
  run('commit', '-m', 'fix: preserve projects');
  const base = run('rev-parse', 'HEAD');
  for (const file of ['package.json', 'package-lock.json'])
    writeFileSync(path.join(directory, file), JSON.stringify({ version: '1.2.3' }));
  writeFileSync(
    path.join(directory, '.release-please-manifest.json'),
    JSON.stringify({ '.': '1.2.3' }),
  );
  writeFileSync(path.join(directory, 'CHANGELOG.md'), 'new notes');
  run('add', '.');
  run('commit', '-m', 'chore(main): release 1.2.3');
  const metadata = { base, sha: run('rev-parse', 'HEAD'), version: '1.2.3', tag: 'v1.2.3' };
  const prepared = path.join(directory, 'prepared');
  const assets = path.join(directory, 'assets');
  mkdirSync(prepared);
  mkdirSync(assets);
  writeFileSync(path.join(prepared, 'metadata.json'), JSON.stringify(metadata));
  writeFileSync(path.join(prepared, 'notes.md'), 'Release notes');
  const stateFile = path.join(directory, 'state.json');
  const preload = new URL('./fixtures/github.mjs', import.meta.url).href;
  const publish = fileURLToPath(new URL('./publish.mjs', import.meta.url));
  const installers = installerNames(metadata.version);
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  const files = Object.fromEntries(installers.map((name) => [name, name]));
  files['SHA256SUMS.txt'] = [...installers]
    .sort()
    .map((name) => hash(name) + '  ' + name + '\n')
    .join('');
  files['SOURCE.txt'] =
    `Repository: https://github.com/doudar/Skarix\nCommit: ${metadata.sha}\nCI source: ${base}\nUnsigned installers.\n`;
  const complete = Object.entries(files).map(([name, bytes]) => ({
    name,
    size: Buffer.byteLength(bytes),
    digest: 'sha256:' + hash(bytes),
    state: 'uploaded',
  }));
  const draft = {
    id: 504483795,
    tag_name: metadata.tag,
    target_commitish: metadata.sha,
    name: metadata.tag,
    draft: true,
    prerelease: false,
    body: 'Release notes',
    assets: complete,
  };
  const empty = { ...draft, id: 504512251, assets: [] };
  const pinned = ['--release-id', String(draft.id)];
  const verify = ['--verify-only', ...pinned];
  const patch = 'PATCH releases/' + draft.id;
  const upload = 'POST releases/' + draft.id + '/assets';

  function runPublisher(state, { args = [], failure = false } = {}) {
    writeFileSync(
      stateFile,
      JSON.stringify({ head: metadata.sha, tag: metadata.sha, releases: [], ...state, calls: [] }),
    );
    const result = spawnSync(process.execPath, ['--import', preload, publish, ...args], {
      cwd: directory,
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'doudar/Skarix',
        GH_TOKEN: 'fixture-token',
        GITHUB_TOKEN: '',
        PREPARED_DIR: prepared,
        ASSETS_DIR: assets,
      },
      encoding: 'utf8',
      timeout: 15_000,
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stderr, /AssertionError|Unexpected GitHub request|ReferenceError/);
    assert.equal(result.status, failure ? 1 : 0, result.stderr || result.stdout);
    const remote = JSON.parse(readFileSync(stateFile, 'utf8'));
    return { ...remote, writes: remote.calls.filter((call) => !call.startsWith('GET ')) };
  }

  await t.test('no network access before installer validation', () => {
    const failed = runPublisher({}, { failure: true });
    assert.deepEqual(failed.calls, []);
  });
  for (const name of installers) writeFileSync(path.join(assets, name), files[name]);

  await t.test('new releases identify the PR and macOS signing in SOURCE.txt', () => {
    const file = path.join(prepared, 'metadata.json');
    writeFileSync(file, JSON.stringify({ ...metadata, pr: 24 }));
    try {
      const result = runPublisher({ head: base, tag: null });
      const source = result.releases[0].assets.find((asset) => asset.name === 'SOURCE.txt');
      const text = files['SOURCE.txt'].replace(
        'Unsigned installers.',
        'Pull request: https://github.com/doudar/Skarix/pull/24\nSigned and notarized macOS app. Unsigned Windows and Linux installers.',
      );
      assert.equal(source.digest, 'sha256:' + hash(text));
    } finally {
      writeFileSync(file, JSON.stringify(metadata));
    }
  });

  await t.test(
    'a lost POST response resumes at the next missing file without a second push',
    () => {
      const interrupted = runPublisher(
        { head: base, tag: null, dropUpload: true },
        { failure: true },
      );
      assert.deepEqual(interrupted.writes, ['push', 'POST releases', upload]);
      assert.equal(interrupted.releases[0].draft, true);
      assert.equal(interrupted.releases[0].assets.length, 1);
      const retry = runPublisher({
        releases: interrupted.releases,
        failures: ['EPIPE', 'UND_ERR_SOCKET'],
      });
      assert.deepEqual(retry.writes, [upload, upload, upload, upload, patch]);
      assert.deepEqual(retry.failures, []);
      assert.equal(retry.releases[0].draft, false);
      const byName = (a, b) => a.name.localeCompare(b.name);
      assert.deepEqual(retry.releases[0].assets.sort(byName), [...complete].sort(byName));
      const published = runPublisher({ releases: [empty, ...retry.releases] });
      assert.deepEqual(published.writes, []);
    },
  );

  await t.test('persistent asset GET disconnects leave all uploads in a recoverable draft', () => {
    const failures = ['EPIPE', 'UND_ERR_SOCKET', 'EPIPE', 'UND_ERR_SOCKET'];
    const stopped = runPublisher({ failures }, { failure: true });
    assert.deepEqual(stopped.writes, ['POST releases', ...Array(5).fill(upload)]);
    assert.deepEqual(stopped.failures, ['UND_ERR_SOCKET']);
    assert.equal(stopped.releases[0].draft, true);
    // The populated draft falls on page two, behind an empty same-tag draft.
    const others = Array.from({ length: 99 }, (_, i) => ({
      ...empty,
      id: i + 1,
      tag_name: 'other-' + i,
    }));
    const state = { releases: [empty, ...others, ...stopped.releases] };
    const verified = runPublisher(state, { args: verify });
    assert.deepEqual(verified.writes, []);
    assert.ok(verified.calls.includes('GET releases/' + draft.id + '/assets'));
    for (const args of [[], pinned]) {
      const recovered = runPublisher(state, { args });
      assert.deepEqual(recovered.writes, [patch]);
      assert.equal(recovered.releases.at(-1).draft, false);
      assert.deepEqual(recovered.releases[0], empty);
    }
  });

  await t.test('lost create and publish responses never repeat accepted writes', () => {
    const created = runPublisher({ dropCreate: true }, { failure: true });
    assert.deepEqual(created.writes, ['POST releases']);
    const finished = runPublisher(
      { releases: created.releases, dropPublish: true },
      { failure: true },
    );
    assert.deepEqual(finished.writes, [...Array(5).fill(upload), patch]);
    const retry = runPublisher({ releases: finished.releases });
    assert.deepEqual(retry.writes, []);
    assert.equal(retry.releases[0].draft, false);
  });

  await t.test('a conflicting Git tag prevents every mutation', () => {
    const refused = runPublisher({ tag: base, releases: [draft] }, { failure: true });
    assert.deepEqual(refused.writes, []);
  });

  await t.test('a later merge before or during the push keeps both releases possible', () => {
    const newer = 'a'.repeat(40);
    for (const state of [{ head: newer }, { head: base, advanceDuringPush: newer }]) {
      const published = runPublisher({ ...state, tag: null });
      assert.deepEqual(published.writes, [
        'push tag',
        'POST releases',
        ...Array(5).fill(upload),
        patch,
      ]);
      assert.equal(published.head, newer);
      assert.equal(published.tag, metadata.sha);
      assert.equal(published.releases[0].draft, false);
    }
  });

  await t.test('a source removed from main cannot be tagged', () => {
    for (const status of ['behind', 'diverged']) {
      const refused = runPublisher({ status, tag: null }, { failure: true });
      assert.deepEqual(refused.writes, []);
    }
  });

  await t.test('strict recovery never recreates a missing tag', () => {
    for (const args of [pinned, verify]) {
      const refused = runPublisher({ tag: null, releases: [draft] }, { args, failure: true });
      assert.deepEqual(refused.writes, []);
    }
  });

  await t.test('verification requires an explicit draft ID', () => {
    const refused = runPublisher({}, { args: ['--verify-only'], failure: true });
    assert.deepEqual(refused.calls, []);
  });

  for (const changed of ['tag', 'release', 'digest', 'draft selection']) {
    await t.test('refuses to publish if the ' + changed + ' changes during upload', () => {
      const partial = { ...draft, assets: complete.slice(0, 4) };
      const refused = runPublisher({ releases: [partial], changed }, { failure: true });
      assert.deepEqual(refused.writes, [upload]);
      assert.equal(refused.releases[0].draft, true);
    });
  }

  const incomplete = { ...draft, assets: complete.slice(0, 3) };
  const withAsset = (index, patch) => ({
    ...draft,
    assets: complete.map((asset, i) => (index === i ? { ...asset, ...patch } : asset)),
  });
  for (const [reason, releases, args] of [
    ['multiple populated drafts', [draft, { ...incomplete, id: empty.id }]],
    ['ambiguous pinned draft', [draft, { ...draft, id: empty.id }], pinned],
    ['two empty drafts', [empty, { ...draft, assets: [] }]],
    ['wrong commit', [{ ...draft, target_commitish: base }]],
    ['conflicting target on the empty duplicate', [draft, { ...empty, target_commitish: base }]],
    ['a prerelease', [{ ...draft, prerelease: true }]],
    ['a different title', [{ ...draft, name: 'Manual draft' }]],
    ['changed release notes', [{ ...draft, body: 'Edited by a maintainer' }]],
    ['different pinned ID', [draft, empty], ['--release-id', String(empty.id)]],
    ['missing pinned draft', [], pinned],
    ['incomplete pinned draft', [incomplete], pinned],
    ['incomplete verification', [incomplete], verify],
    [
      'unknown extra file',
      [{ ...draft, assets: [...complete, { ...complete[0], name: 'extra' }] }],
    ],
    ['duplicate filename', [{ ...draft, assets: [...complete, complete[0]] }]],
    ['same-size wrong installer', [withAsset(0, { digest: complete[1].digest })]],
    ['wrong checksum file', [withAsset(3, { digest: complete[1].digest })]],
    ['missing asset digest', [withAsset(4, { digest: null })], verify],
    ['incomplete server upload', [withAsset(1, { state: 'starter' })]],
    ['wrong asset size', [withAsset(0, { size: 0 })]],
  ]) {
    await t.test('refuses writes for ' + reason, () => {
      const refused = runPublisher({ releases }, { args, failure: true });
      assert.deepEqual(refused.writes, []);
      assert.deepEqual(refused.releases, releases);
    });
  }
});
