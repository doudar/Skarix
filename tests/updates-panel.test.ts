import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import test from 'node:test';

const { bundledReleaseHistory, mergeReleaseHistory } = createRequire(import.meta.url)(
  '../electron/release-history.cjs',
);
Object.assign(globalThis, {
  __APP_VERSION__: '0.15.0',
  __APP_CHANGELOG__: mergeReleaseHistory('0.15.0', bundledReleaseHistory('0.15.0')),
  window: {},
});
const { default: UpdatesPanel, INITIAL_UPDATE_STATE } =
  await import('../src/components/UpdatesPanel');
const { default: UpdateCard } = await import('../src/components/UpdateCard');

function render(state: UpdateState) {
  return renderToStaticMarkup(
    createElement(UpdatesPanel, {
      state,
      action: () => {},
      openInstaller: () => {},
      installBusy: false,
      installDisabled: false,
    }),
  );
}

test('release history is visible before checking, when up to date, and after a failed check', () => {
  for (const status of ['idle', 'checking', 'up-to-date', 'error'] as const) {
    const html = render({
      ...INITIAL_UPDATE_STATE,
      status,
      error: status === 'error' ? 'Offline' : '',
    });
    assert.match(html, /aria-label="Changelog"/);
    assert.match(html, /aria-label="Skarix 0.15.0"/);
    assert.match(html, />Installed<\/span>/);
    assert.doesNotMatch(html, />New<\/span>|Download update|Install update/);
  }
});

test('new releases are labeled separately from the installed version without requiring an installer', () => {
  const changelog = mergeReleaseHistory('0.15.0', bundledReleaseHistory('0.15.0'), [
    {
      version: '0.16.0',
      body: '* Browse the changelog anytime',
      publishedAt: '2026-10-11T00:00:00Z',
    },
  ]);
  const html = render({ ...INITIAL_UPDATE_STATE, changelog, status: 'up-to-date' });
  assert.match(html, />New<\/span>/);
  assert.match(html, />Installed<\/span>/);
  assert.match(html, /Browse the changelog anytime/);
  assert.ok(
    html.indexOf('aria-label="Skarix 0.16.0"') < html.indexOf('aria-label="Skarix 0.15.0"'),
  );
});

const available: UpdateState = {
  ...INITIAL_UPDATE_STATE,
  status: 'available',
  update: {
    currentVersion: '0.15.0',
    latestVersion: '0.16.0',
    releaseUrl: 'https://github.com/doudar/Skarix/releases/tag/v0.16.0',
    releaseNotes: '',
    releaseNotesHtml: '',
    releaseHeading: '',
    publishedAt: null,
    installerName: 'Skarix-0.16.0-win-x64.exe',
    downloadSize: 8 * 1024 ** 2,
    canDownload: true,
  },
};

function homeCard(state: UpdateState, installDisabled = false) {
  return renderToStaticMarkup(
    createElement(UpdateCard, {
      state,
      action: () => {},
      openInstaller: () => {},
      showNotes: () => {},
      installBusy: false,
      installDisabled,
    }),
  );
}

test('Home offers an explicit download, a manual fallback or a failed-check retry', () => {
  for (const status of ['idle', 'checking', 'up-to-date'] as const)
    assert.equal(homeCard({ ...INITIAL_UPDATE_STATE, status }), '');
  const html = homeCard(available);
  assert.match(html, /Current version 0.15.0 · 8.0 MB/);
  assert.match(html, /Release notes/);
  assert.match(html, /Download update/);
  assert.doesNotMatch(html, /Install update/);
  const manual = homeCard({ ...available, update: { ...available.update!, canDownload: false } });
  assert.match(manual, /View release on GitHub/);
  assert.doesNotMatch(manual, /Download update|Install update/);
  const offline = homeCard({ ...INITIAL_UPDATE_STATE, status: 'error', error: 'Offline' });
  assert.match(offline, /role="alert">Offline/);
  assert.match(offline, /Retry/);
  assert.doesNotMatch(offline, /Download update/);
});

test('installation is offered only after verification and explains the platform step', () => {
  const verifying = homeCard({ ...available, status: 'verifying' });
  assert.match(verifying, /Verifying/);
  assert.doesNotMatch(verifying, /Install update/);
  const ready: UpdateState = { ...available, status: 'ready' };
  for (const [platform, label, hint] of [
    ['win32', 'Install update', 'installer prompts'],
    ['darwin', 'Open disk image', 'Applications'],
    ['linux', 'Save and launch', 'AppImage'],
  ]) {
    Object.assign(window, { skarix: { platform } });
    const html = homeCard(ready);
    assert.ok(html.includes(label) && html.includes(hint));
    assert.match(html, /save your draft and close/);
    assert.match(homeCard(ready, true), /class="primary compact" disabled/);
  }
  delete window.skarix;
});
