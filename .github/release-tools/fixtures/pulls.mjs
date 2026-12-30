// Preload for prepare.mjs. Use the real Git checkout and Release Please, but no network.
import assert from 'node:assert/strict';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';

timers.setTimeout = async () => {};
syncBuiltinESMExports();

const { pr, releasedTag } = JSON.parse(process.env.FIXTURE);
const base = process.env.GITHUB_SHA;
const repo = 'https://api.github.com/repos/doudar/Skarix';
globalThis.fetch = async (url, { method, headers }) => {
  assert.equal(method, 'GET');
  assert.equal(new Headers(headers).get('authorization'), 'Bearer fixture-token');
  if (url === `${repo}/commits/${base}/pulls`) {
    const merged = {
      merged_at: '2026-12-30T12:00:00Z',
      base: { ref: 'main' },
      merge_commit_sha: base,
    };
    return Response.json([
      { ...merged, merged_at: null },
      { ...merged, base: { ref: 'other' } },
      { ...merged, merge_commit_sha: 'a'.repeat(40) },
      ...(pr ? [{ ...merged, ...pr }] : []),
    ]);
  }
  if (url.startsWith(`${repo}/releases/tags/`)) {
    if (!releasedTag) return new Response(null, { status: 404 });
    assert.equal(url, `${repo}/releases/tags/${releasedTag}`);
    return Response.json({ tag_name: releasedTag, draft: false });
  }
  assert.fail(`Unexpected GitHub request: ${url}`);
};
