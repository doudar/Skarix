import { createRoot } from 'react-dom/client';
import { get, set, del } from 'idb-keyval';
import { projectFromDefaults, FACTORY_PROJECT_DEFAULTS } from '../src/lib/project-defaults';
import App from '../src/App';
import { invokeAiDesign, registerAiWorkspace, previewAiProject } from '../src/lib/ai-design';
import { newStickerProject, appendSticker, stickerSheets } from '../src/lib/stickers';
import { renderStickerSheet, bytesToBase64 } from '../src/lib/sticker-output';

import {
  rememberRecentProject,
  listRecentProjects,
  readRecentProject,
} from '../src/lib/recent-projects';

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}
const tick = () => new Promise((r) => setTimeout(r, 20));
async function until(fn: () => unknown | Promise<unknown>) {
  for (let i = 0; i < 100; i++) {
    try {
      if (await fn()) return;
    } catch {}
    await tick();
  }
  throw Error('Timed out waiting for renderer');
}
function artwork() {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 60;
  const x = c.getContext('2d')!;
  x.fillStyle = 'white';
  x.fillRect(0, 0, 120, 60);
  x.fillStyle = 'red';
  x.fillRect(20, 10, 40, 40);
  x.fillStyle = 'blue';
  x.fillRect(60, 10, 40, 40);
  return c.toDataURL();
}
async function pixels(source: string) {
  const i = new Image();
  i.src = source;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = i.width;
  c.height = i.height;
  const x = c.getContext('2d')!;
  x.fillStyle = 'white';
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(i, 0, 0);
  return { w: c.width, h: c.height, data: x.getImageData(0, 0, c.width, c.height).data };
}

async function checkSvgImport() {
  const project = async () =>
    (await invokeAiDesign('export_project', { workspace: 'stickers' })).project;
  const choose = (grouped: boolean, ...files: File[]) => {
    const input = document.querySelector<HTMLInputElement>(
      `.sticker-studio input[accept*="image/svg+xml"]${grouped ? ':not([multiple])' : '[multiple]'}`,
    )!;
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const label = new File(
    [
      `<?xml version="1.0"?>
    <!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:ooo="http://xml.openoffice.org/svg/export"
      xmlns:xlink="http://www.w3.org/1999/xlink" width="40mm" height="12mm" viewBox="0 0 400 120">
      <g><g class="Master_Slide"/></g>
      <g class="SlideGroup">
        <rect class="BoundingBox" x="-10" width="420" height="140" fill="none"/>
        <text><tspan x="10" y="80"><tspan font-size="50" textLength="150"
          lengthAdjust="spacingAndGlyphs" style="white-space: pre">Label</tspan></tspan></text>
        <image x="200" y="10" width="180" height="90" xlink:href="${artwork()}"/>
      </g>
    </svg>`,
    ],
    'label.svg',
  );
  const alert = () => document.querySelector('.workspace-input-actions [role="alert"]');
  const truncated = artwork().slice(0, 'data:image/png;base64,'.length + 44);
  choose(true, new File([`<svg><image href="${truncated}"/></svg>`], 'damaged.svg'));
  await until(() => alert()?.textContent?.includes('damaged.svg'));
  check(alert()!.textContent?.includes('Could not read'), 'Corrupt PNG was not decoded');
  const slides = (await label.text()).replace(
    '<g class="SlideGroup">',
    '<g class="SlideGroup"><g class="Slide"/><g class="Slide"/>',
  );
  choose(false, new File([slides], 'slides.svg'));
  await until(() => alert()?.textContent?.includes('multiple slides'));
  choose(false, label, new File(['<svg><image href="file:///external.png"/></svg>'], 'linked.svg'));
  await until(() => alert()?.textContent?.includes('linked.svg'));
  check(alert()!.textContent?.includes('PNG'), 'Missing recovery instructions');
  check(!(await project()).artwork.length, 'Failed import added part of a batch');

  for (const [index, grouped] of [false, true].entries()) {
    choose(grouped, label);
    await until(async () => (await project()).items.length === index + 1);
    check(!alert(), 'Old import error still visible');
    const { artwork: designs, poses } = await project();
    check(poses[index].width === 40 && poses[index].height === 12, 'Changed SVG page size');
    const { w, h, data } = await pixels(designs[index].image);
    const red = (Math.floor(h / 2) * w + Math.floor(w * 0.65)) * 4;
    check(data[red] > 240 && data[red + 1] < 15, 'Missing embedded PNG');
    check(
      data.some((v, i) => i % 4 === 0 && (i / 4) % w < w / 2 && v < 50),
      'Missing SVG text',
    );
  }
  const groupedLabels = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="12mm" viewBox="0 0 400 120">
    <g id="Left"><rect width="100" height="100"/></g>
    <g id="Right"><image x="100" width="200" height="100" href="${artwork()}"/></g>
  </svg>`;
  choose(true, new File([groupedLabels], 'grouped.svg'));
  await until(async () => (await project()).items.length === 4);
  const { poses } = await project();
  check(poses[2].width === 10 && poses[3].width === 20, 'Changed ordinary grouped label sizes');
}

export async function run() {
  const storage = await import('../src/lib/storage');
  await set('criprox-migration-test', { name: 'Saved draft' });
  check(
    (await storage.get<{ name: string }>('skarix-migration-test'))?.name === 'Saved draft',
    'Legacy draft was lost',
  );
  await storage.set('skarix-migration-test', { name: 'New draft' });
  check(
    (await storage.get<{ name: string }>('skarix-migration-test'))?.name === 'New draft',
    'Legacy draft overwrote current data',
  );
  await storage.del('skarix-migration-test');
  check(
    (await storage.get('skarix-migration-test')) === undefined,
    'Deleted draft was resurrected',
  );
  localStorage.setItem('criprox-migration-test', 'dark');
  check(storage.readLocalSetting('skarix-migration-test') === 'dark', 'Legacy preference was lost');
  localStorage.setItem('skarix-migration-test', 'light');
  check(
    storage.readLocalSetting('skarix-migration-test') === 'light',
    'Legacy preference overwrote current value',
  );
  localStorage.removeItem('criprox-migration-test');
  localStorage.removeItem('skarix-migration-test');
  const image = artwork();
  let p = newStickerProject();
  p.name = 'Original';
  p.artwork = [{ id: 'art', name: 'Artwork', image }];
  p = appendSticker(p, 'art');
  p.settings = {
    ...p.settings,
    fit: 'cover',
    borderWidth: 3,
    borderStrokeWidth: 1,
    borderStrokeColor: '#00ff00',
  };
  for (const transformed of [false, true]) {
    const candidate = structuredClone(p);
    if (transformed) candidate.poses![0] = { ...candidate.poses![0], rotation: 90, flipX: true };
    const sheet = stickerSheets(candidate)[0];
    const expected = await pixels(
      'data:image/png;base64,' +
        bytesToBase64(await renderStickerSheet(sheet, candidate, { maxPixels: 1000 })),
    );
    const actual = await pixels(
      await previewAiProject('stickers', candidate, { sheet: 0, maxPixels: 1000, showCuts: false }),
    );
    check(actual.w === expected.w && actual.h === expected.h, 'Preview dimensions differ');
    let changed = 0;
    for (let i = 0; i < actual.data.length; i++)
      if (Math.abs(actual.data[i] - expected.data[i]) > 3) changed++;
    check(
      changed / actual.data.length < 0.005,
      'Preview differs from printed crop, padding, stroke or transform',
    );
    const cutPreview = await pixels(
      await previewAiProject('stickers', candidate, { sheet: 0, maxPixels: 1000, showCuts: true }),
    );
    check(
      cutPreview.data.some((v, i) => v !== actual.data[i]),
      'Cut overlay absent',
    );
  }

  let busy = false,
    writes = 0,
    current = p;
  const stop = registerAiWorkspace('stickers', {
    read: () => current,
    write: (n) => {
      current = n as typeof p;
      writes++;
    },
    busy: () => busy,
    open: () => {},
    undo: () => {},
    redo: () => {},
  });
  const pending = invokeAiDesign('create_design', {
    workspace: 'stickers',
    name: 'Late edit',
    copies: 0,
  });
  busy = true;
  let rejected = false;
  try {
    await pending;
  } catch (e) {
    rejected = /editor operation/.test(String(e));
  }
  check(
    rejected && writes === 0 && current === p,
    'Late AI mutation overwrote active human editor',
  );
  stop();

  await set('skarix-sticker-draft-v1', p);
  const original = (await rememberRecentProject(p, 'stickers'))[0].id;
  localStorage.setItem('skarix-recent-active', JSON.stringify({ stickers: original }));
  const unsavedLegacy = {
    ...projectFromDefaults(FACTORY_PROJECT_DEFAULTS),
    name: 'Unsaved card edits',
    recoverySentinel: 'raw fields survive',
  };
  await set('skarix-project', unsavedLegacy);
  const root = createRoot(document.getElementById('root')!);
  root.render(<App />);
  await until(
    async () =>
      (await invokeAiDesign('get_workspace', { workspace: 'stickers' })).name === 'Original',
  );
  const recoveryButton = () =>
    [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Export last autosaved card draft'),
    );
  await until(() => recoveryButton() && !recoveryButton()!.disabled);
  check(
    !(await listRecentProjects()).some((r) => r.name === unsavedLegacy.name),
    'Recovery fixture unexpectedly present in Recents',
  );
  let exportedLegacy: Blob | undefined;
  const originalObjectUrl = URL.createObjectURL;
  const originalAnchorClick = HTMLAnchorElement.prototype.click;
  URL.createObjectURL = (blob) => {
    exportedLegacy = blob as Blob;
    return originalObjectUrl(blob);
  };
  HTMLAnchorElement.prototype.click = () => {};
  try {
    recoveryButton()!.click();
  } finally {
    URL.createObjectURL = originalObjectUrl;
    HTMLAnchorElement.prototype.click = originalAnchorClick;
  }
  check(
    exportedLegacy &&
      JSON.stringify(JSON.parse(await exportedLegacy.text())) === JSON.stringify(unsavedLegacy),
    'Unsaved legacy draft export lost latest or unknown fields',
  );
  check(
    JSON.stringify(await get('skarix-project')) === JSON.stringify(unsavedLegacy),
    'Recovery altered stored card draft',
  );
  // Creating and loading both replace the workspace, but must not reuse the prior recent ID.
  await invokeAiDesign('create_project', { workspace: 'stickers', name: 'AI new' });
  await tick();

  check(
    (await readRecentProject(original)).name === 'Original',
    'Original cached project was replaced',
  );
  await invokeAiDesign('create_design', { workspace: 'stickers', name: 'New art', copies: 1 });
  await tick();
  const replacement = { ...structuredClone(p), name: 'AI loaded' };
  await invokeAiDesign('load_project', { workspace: 'stickers', project: replacement });
  await tick();

  const recents = await listRecentProjects();
  check(
    recents.some((r) => r.name === 'AI new') && recents.some((r) => r.name === 'Original'),
    'Replacement did not preserve separate prior snapshots',
  );
  (document.querySelector('button[aria-label="Skarix Home"]') as HTMLButtonElement).click();
  await until(async () => (await listRecentProjects()).some((r) => r.name === 'AI loaded'));
  const final = await listRecentProjects();
  check(
    new Set(
      final.filter((r) => ['Original', 'AI new', 'AI loaded'].includes(r.name)).map((r) => r.id),
    ).size === 3,
    'Recent projects share IDs',
  );
  check((await readRecentProject(original)).name === 'Original', 'Home save overwrote original');
  root.unmount();
  await tick();
  await del('skarix-sticker-draft-v1');
  const freshRoot = createRoot(document.getElementById('root')!);
  freshRoot.render(<App />);
  await until(
    async () =>
      (await invokeAiDesign('get_workspace', { workspace: 'stickers' })).name === 'Meet Skarix',
  );
  const starter = await invokeAiDesign('export_project', { workspace: 'stickers' });
  check(
    starter.project.items.length === 1 && starter.project.artwork[0].design.elements.length === 10,
    'Editable starter missing',
  );
  check(
    !document.body.textContent?.includes('Proxy Card Builder'),
    'Gaming workspace still exposed',
  );
  const starterArtworkId = starter.project.artwork[0].id;
  await invokeAiDesign('edit_design', {
    workspace: 'stickers',
    designId: starterArtworkId,
    operations: [
      {
        action: 'update',
        id: starter.project.artwork[0].design.elements.find(
          (e: { text?: string }) => e.text === 'skarix',
        ).id,
        patch: { text: 'My customized starter' },
      },
    ],
  });
  await tick();
  (document.querySelector('button[aria-label="Skarix Home"]') as HTMLButtonElement).click();
  const starterButton = () =>
    [...document.querySelectorAll('button')].find(
      (b) => b.querySelector('strong')?.textContent === 'Meet Skarix',
    );
  await until(() => starterButton() && !starterButton()!.disabled);
  starterButton()!.click();
  await until(
    async () =>
      (await invokeAiDesign('export_project', { workspace: 'stickers' })).project.artwork[0].id !==
      starterArtworkId,
  );
  const newStarter = (await invokeAiDesign('export_project', { workspace: 'stickers' })).project;
  check(
    newStarter.name === 'Meet Skarix' && newStarter.items[0] === newStarter.artwork[0].id,
    'New starter identity is not consistently placed',
  );
  const sameName = (await listRecentProjects()).filter((r) => r.name === 'Meet Skarix');
  const snapshots = await Promise.all(sameName.map((r) => readRecentProject(r.id)));
  check(
    snapshots.some(
      (p) =>
        'artwork' in p &&
        p.artwork.some(
          (a) =>
            a.id === starterArtworkId &&
            a.design?.elements.some((e) => e.text === 'My customized starter'),
        ),
    ),
    'New starter deleted customized same-name recent project',
  );
  check(
    snapshots.some(
      (p) => 'artwork' in p && p.artwork.some((a) => a.id === newStarter.artwork[0].id),
    ),
    'New starter recent snapshot absent',
  );
  freshRoot.unmount();
  await tick();
  const blank = { ...newStickerProject(), name: 'Intentionally blank' };
  await set('skarix-sticker-draft-v1', blank);
  const blankRoot = createRoot(document.getElementById('root')!);
  blankRoot.render(<App />);
  await until(
    async () =>
      (await invokeAiDesign('get_workspace', { workspace: 'stickers' })).name === blank.name,
  );
  check(
    (await invokeAiDesign('export_project', { workspace: 'stickers' })).project.artwork.length ===
      0,
    'Starter overwrote blank draft',
  );
  await checkSvgImport();
  blankRoot.unmount();
  await tick();
  const legacy = { ...projectFromDefaults(FACTORY_PROJECT_DEFAULTS), name: 'Preserved legacy' };
  await rememberRecentProject(legacy, 'cards', 'legacy-sentinel');
  for (let i = 0; i < 10; i++)
    await rememberRecentProject({ ...p, name: 'Recent ' + i }, 'stickers');
  check(
    JSON.stringify(await readRecentProject('legacy-sentinel')) === JSON.stringify(legacy),
    'Legacy project evicted or changed',
  );
  // Exercise the visible update notification with the real App and IPC state events.
  const originalBridge = window.skarix;
  let listener: ((state: UpdateState) => void) | undefined;
  let checks = 0;
  let downloads = 0;
  let installs = 0;
  let finishDownload: (state: UpdateState) => void;
  let unsubscribed = false;
  const available: UpdateState = {
    currentVersion: '0.19.0',
    status: 'available',
    changelog: [],
    lastChecked: new Date().toISOString(),
    transferred: 0,
    total: 0,
    error: '',
    update: {
      currentVersion: '0.19.0',
      latestVersion: '0.20.0',
      releaseUrl: 'https://github.com/doudar/Skarix/releases/tag/v0.20.0',
      releaseNotes: 'New artwork tools',
      releaseHeading: 'New artwork tools',
      releaseNotesHtml: '<p>New artwork tools</p>',
      publishedAt: null,
      installerName: null,
      downloadSize: null,
      canDownload: false,
    },
  };
  const checkRelease = async () => {
    checks++;
    return available;
  };
  const supported: UpdateState = {
    ...available,
    update: {
      ...available.update!,
      installerName: 'Skarix-0.20.0-win-x64.exe',
      downloadSize: 1024,
      canDownload: true,
    },
  };
  const ready: UpdateState = { ...supported, status: 'ready' };
  window.skarix = {
    ...originalBridge,
    platform: 'win32',
    releases: {
      check: checkRelease,
      checkNow: checkRelease,
      state: async () => available,
      onState: (cb) => {
        listener = cb;
        return () => {
          unsubscribed = true;
        };
      },
      download: async () => {
        downloads++;
        listener!({ ...supported, status: 'downloading', transferred: 512, total: 1024 });
        return new Promise<UpdateState>((resolve) => {
          finishDownload = resolve;
        });
      },
      cancel: async () => {
        const cancelled: UpdateState = { ...supported, status: 'cancelled' };
        finishDownload(cancelled);
        return cancelled;
      },
      openInstaller: async () => {
        installs++;
        return { ...ready, error: 'Finish printing or cutting before installing the update.' };
      },
      copyMacCommand: async () => {},
      openTerminal: async () => {},
      open: async () => {},
      openLink: async () => {},
    },
  } as typeof window.skarix;
  const updateRoot = createRoot(document.getElementById('root')!);
  try {
    updateRoot.render(<App />);
    const notice = () => document.querySelector<HTMLButtonElement>('.skarix-update-notice');
    await until(() => notice()?.textContent?.includes('0.20.0'));
    check(checks === 1, 'Missing startup release check');
    notice()!.click();
    await until(() => document.querySelector('dialog[open] .updates-panel'));
    check(
      document.querySelector('.updates-panel')!.textContent!.includes('0.19.0'),
      'Update notice did not open the installed version and release details',
    );
    window.dispatchEvent(new Event('focus'));
    await until(() => checks === 2);
    listener!({ ...available, status: 'up-to-date', update: null });
    await until(() => !notice());
    check(downloads === 0, 'Checking updates started a download');
    document.querySelector<HTMLButtonElement>('[aria-label="Close settings"]')!.click();
    const cardButton = (label: string, container = '.skarix-home') =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(container + ' .update-card button'),
      ).find((button) => button.textContent?.trim() === label && !button.disabled);
    listener!(supported);
    await until(
      () =>
        cardButton('Download update') && document.querySelector('.hero-actions .primary:enabled'),
    );
    cardButton('Download update')!.click();
    await until(() => notice()?.textContent?.includes('50%') && cardButton('Cancel download'));
    const editor = document.querySelector<HTMLButtonElement>('.hero-actions .primary')!;
    check(!editor.disabled, 'A background download blocked the editor');
    editor.click();
    await until(() => !document.querySelector('.skarix-home'));
    notice()!.click();
    await until(() => cardButton('Cancel download', '.updates-panel'));
    cardButton('Cancel download', '.updates-panel')!.click();
    await until(() => cardButton('Retry download', '.updates-panel'));
    cardButton('Retry download', '.updates-panel')!.click();
    await until(() => downloads === 2 && notice()?.textContent?.includes('50%'));
    finishDownload!(ready);
    await until(
      () =>
        cardButton('Install update', '.updates-panel') && notice()?.textContent?.includes('ready'),
    );
    check(installs === 0, 'A verified download opened the installer automatically');
    cardButton('Install update', '.updates-panel')!.click();
    await until(
      () =>
        installs === 1 &&
        document
          .querySelector('.updates-panel [role="alert"]')
          ?.textContent?.includes('Finish printing'),
    );
    check(
      cardButton('Install update', '.updates-panel'),
      'Blocked installation did not allow retry',
    );
  } finally {
    updateRoot.unmount();
    window.skarix = originalBridge;
  }
  check(unsubscribed, 'Update subscription leaked after unmount');
  const checksAfterUnmount = checks;
  window.dispatchEvent(new Event('focus'));
  await tick();
  check(checks === checksAfterUnmount, 'Update focus listener leaked after unmount');
  return 'PASS: raw unsaved card draft export without mutation, same-name customized starter preserved, fresh starter, existing and blank drafts, preserved legacy snapshots, preview pixels match shared output with borders/cropping/transforms, late edits preserve the active designer, real App create/load/Home keeps three separate recent projects, and newer GitHub releases appear in the header and open update details without downloading.';
}
