import assert from 'node:assert/strict';
import test from 'node:test';
import { api } from './lib.mjs';

const route = 'releases/42/assets';
const failure = (code) => new TypeError('fetch failed', { cause: { code } });

test('GET retries connection errors before headers and during response reads', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    assert.equal(options.headers.Connection, 'close');
    assert.equal(options.allowMissing, undefined);
    if (++calls === 1) throw failure('EPIPE');
    if (calls === 2) {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.error(failure('UND_ERR_SOCKET'));
          },
        }),
      );
    }
    return Response.json([{ id: 123 }]);
  });
  assert.deepEqual(await api(route, { allowMissing: true }), [{ id: 123 }]);
  assert.equal(calls, 3);
});

test('GET stops after three connection failures and preserves the last error', async (t) => {
  const error = Object.assign(new Error('socket reset'), { code: 'ECONNRESET' });
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw error;
  });
  await assert.rejects(api(route), (e) => e === error);
  assert.equal(fetch.mock.callCount(), 3);
});

test('HTTP errors, invalid JSON and permanent transport failures are not retried', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw failure('CERT_HAS_EXPIRED');
  });
  fetch.mock.mockImplementationOnce(async () => new Response('', { status: 404 }));
  assert.equal(await api(route, { allowMissing: true }), null);
  fetch.mock.mockImplementationOnce(async () => new Response('Denied', { status: 403 }));
  await assert.rejects(api(route), /403 Denied/);
  fetch.mock.mockImplementationOnce(async () => new Response('malformed'));
  await assert.rejects(api(route), SyntaxError);
  await assert.rejects(api(route), /fetch failed/);
  assert.equal(fetch.mock.callCount(), 4);
});

test('asset uploads and release mutations never redirect or retry ambiguous writes', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw failure('UND_ERR_SOCKET');
  });
  const body = new Blob(['installer']);
  await assert.rejects(
    api(`${route}?name=file.exe`, {
      method: 'POST',
      upload: true,
      headers: { 'Content-Type': 'application/octet-stream' },
      body,
    }),
    /fetch failed/,
  );
  await assert.rejects(api('releases', { method: 'POST' }), /fetch failed/);
  await assert.rejects(api('releases/42', { method: 'PATCH' }), /fetch failed/);
  assert.equal(fetch.mock.callCount(), 3);
  const [[url, options], ...mutations] = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(new URL(url).host, 'uploads.github.com');
  assert.equal(options.upload, undefined);
  assert.equal(options.body, body);
  assert.equal(options.headers['Content-Type'], 'application/octet-stream');
  assert.equal(options.redirect, 'error');
  for (const [url, options] of mutations) {
    assert.equal(new URL(url).host, 'api.github.com');
    assert.equal(options.redirect, 'error');
  }
});
