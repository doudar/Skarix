import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { isSupportedApplicationVersion } = require('../electron/cutter/versions.cjs');
const { readVerifiedRuntime, verifiedInstallation } = require('../electron/cutter/runtime.cjs');

test('installation markers and supported Design Space client versions have separate meanings', () => {
  for (const [marker, version] of [
    ['43.2.0', '10.8.81'],
    ['43.8.12', '10.16.114'],
  ]) {
    assert.equal(isSupportedApplicationVersion(marker), false);
    assert.equal(isSupportedApplicationVersion(version), true);
  }
});

// Minimal ASAR-shaped test data. No installed files, account or device are used.
function archive(entry: string) {
  const bytes = Buffer.from('untrusted');
  const index = Buffer.from(
    JSON.stringify({
      files: { 'design-space-app': { files: { [entry]: { size: bytes.length, offset: '0' } } } },
    }),
  );
  const header = Buffer.alloc(16);
  header.writeUInt32LE(index.length + 8, 4);
  header.writeUInt32LE(index.length, 12);
  return Buffer.concat([header, index, bytes]);
}

test('Windows and Mac verify the same engine bytes independently of installer and app versions', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'skarix-runtime-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fixture.asar');
  for (const entry of ['chunk-DFowBT-7.js', 'chunk-KEEGO4M6.js', 'chunk-TO5TFYMB.js']) {
    await writeFile(file, archive(entry));
    for (const platform of ['win32', 'darwin'])
      for (const version of ['43.8.12', '10.8.81', '10.16.114', '99.0.0', null])
        await assert.rejects(
          verifiedInstallation({
            platform,
            version,
            applicationVersion: version,
            archivePath: file,
          }),
          /Unverified Cricut runtime component/,
        );
  }
  await assert.rejects(
    verifiedInstallation({ platform: 'linux', archivePath: file }),
    /inspected Design Space/,
  );
  await writeFile(file, archive('future.js'));
  await assert.rejects(readVerifiedRuntime(file), /Unverified Design Space engine/);
});
