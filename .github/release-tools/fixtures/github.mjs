// Preload only for lifecycle.test.mjs. Keep Git reads local, fake the atomic push,
// and persist remote state even when the real publisher exits with a failure.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const metadata = JSON.parse(readFileSync('prepared/metadata.json'));
const state = JSON.parse(readFileSync('state.json'));
process.on('exit', () => writeFileSync('state.json', JSON.stringify(state)));
const exec = childProcess.execFileSync;
childProcess.execFileSync = (command, args, options) => {
  assert.equal(command, 'git', 'Unexpected external command');
  if (args[0] === 'tag') assert.ok(!process.argv.includes('--release-id'));
  if (!args.includes('push')) return exec(command, args, options);
  assert.ok(args.includes('--atomic'));
  const updateMain = args.includes(metadata.sha + ':refs/heads/main');
  assert.equal(updateMain, state.head === metadata.base);
  assert.ok(args.includes(metadata.sha + ':refs/tags/' + metadata.tag));
  if (state.advanceDuringPush && updateMain) {
    state.head = state.advanceDuringPush;
    throw new Error('non-fast-forward');
  }
  state.calls.push(updateMain ? 'push' : 'push tag');
  if (updateMain) state.head = metadata.sha;
  state.tag = metadata.sha;
  return '';
};
syncBuiltinESMExports();

function disconnect(code) {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
}

globalThis.fetch = async (url, options) => {
  const { origin, pathname, searchParams } = new URL(url);
  const route = pathname.replace('/repos/doudar/Skarix/', '');
  const { method = 'GET', headers, body } = options;
  const call = method + ' ' + route;
  state.calls.push(call);
  assert.equal(new Headers(headers).get('authorization'), 'Bearer fixture-token');
  const upload = /^POST releases\/\d+\/assets$/.test(call);
  assert.equal(origin, upload ? 'https://uploads.github.com' : 'https://api.github.com');
  const page = (items) => {
    const count = Number(searchParams.get('per_page'));
    assert.equal(count, 100);
    const end = Number(searchParams.get('page') || 1) * count;
    const next = new URL(url);
    next.searchParams.set('page', end / count + 1);
    return Response.json(items.slice(end - count, end), {
      headers: end < items.length ? { Link: '<' + next.href + '>; rel="next"' } : {},
    });
  };
  const found = (value) => (value ? Response.json(value) : new Response(null, { status: 404 }));
  const { releases } = state;
  if (call === 'GET git/ref/tags/' + metadata.tag)
    return found(state.tag && { object: { type: 'commit', sha: state.tag } });
  if (call === 'GET compare/' + metadata.base + '...main')
    return found({
      status: state.status ?? (state.head === metadata.base ? 'identical' : 'ahead'),
    });
  if (call === 'GET releases/tags/' + metadata.tag)
    return found(releases.find((r) => r.tag_name === metadata.tag && !r.draft));
  if (call === 'GET releases') return page(releases);
  if (call === 'POST releases') {
    assert.equal(state.tag, metadata.sha);
    const draft = { id: 504483795, ...JSON.parse(body), assets: [] };
    assert.equal(draft.draft, true);
    releases.push(draft);
    if (state.dropCreate) disconnect('UND_ERR_SOCKET');
    return Response.json(draft, { status: 201 });
  }
  const release = releases.find((r) => r.id === Number(route.split('/')[1]));
  if (/^GET releases\/\d+$/.test(call)) return found(release);
  if (call === 'GET releases/' + release?.id + '/assets') {
    if (release.assets.length === 5 && state.failures?.length) disconnect(state.failures.shift());
    return page(release.assets);
  }
  if (upload) {
    assert.equal(release.draft, true);
    assert.equal(new Headers(headers).get('content-type'), 'application/octet-stream');
    const name = searchParams.get('name');
    assert.ok(!release.assets.some((a) => a.name === name), 'Overwrote an existing upload');
    const bytes = Buffer.from(await new Response(body).arrayBuffer());
    const asset = {
      name,
      state: 'uploaded',
      size: bytes.length,
      digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
    };
    release.assets.push(asset);
    if (state.dropUpload) disconnect('EPIPE'); // The server accepted the POST.
    // A concurrent edit between a successful upload and the final verification.
    if (state.changed === 'tag') state.tag = metadata.base;
    if (state.changed === 'release') release.target_commitish = metadata.base;
    if (state.changed === 'digest') release.assets[0].digest = asset.digest;
    if (state.changed === 'draft selection') releases.push({ ...release, id: 999 });
    return Response.json(asset, { status: 201 });
  }
  if (call === 'PATCH releases/' + release?.id) {
    assert.equal(release.draft, true);
    assert.deepEqual(JSON.parse(body), { draft: false, make_latest: 'legacy' });
    release.draft = false;
    if (state.dropPublish) disconnect('EPIPE');
    return found(release);
  }
  throw new Error('Unexpected GitHub request: ' + call);
};
