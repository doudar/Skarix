import { del, get, set } from 'idb-keyval';
import { createRoot } from 'react-dom/client';
import App from '../src/App';
import { newStickerProject } from '../src/lib/stickers';

async function waitFor(test: () => unknown, message: string) {
  for (let i = 0; i < 250; i++) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw Error(message);
}

export async function run() {
  // The hidden workflow runner owns a temporary Chromium profile and has no desktop preload.
  const draftKey = 'skarix-sticker-draft-v1';
  const previousDraft = await get(draftKey);
  const activeKey = 'skarix-recent-active';
  const previousActive = localStorage.getItem(activeKey);
  const recentIndex = 'skarix-recent-projects-v1';
  const previousIndex = await get(recentIndex);
  const recentCopies = new Set<string>();
  const read = IDBObjectStore.prototype.get;
  const put = IDBObjectStore.prototype.put;
  const confirm = window.confirm;
  const prompts: string[] = [];
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
  const notice = () => host.querySelector('.skarix-notice')?.textContent ?? '';
  const title = () => host.querySelector<HTMLInputElement>('[aria-label="Sticker project name"]');
  let blockedWrites = 0;
  function openFile(contents: string) {
    const input = host.querySelector<HTMLInputElement>('.skarix-app > input[type="file"]')!;
    let requested = false;
    input.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        requested = true;
      },
      { once: true },
    );
    button('Open project')!.click();
    if (!requested) throw Error('Home did not request a project file');
    const transfer = new DataTransfer();
    transfer.items.add(new File([contents], 'synthetic.skarix.json', { type: 'application/json' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  try {
    await set(draftKey, newStickerProject());
    window.confirm = (message) => {
      prompts.push(String(message));
      return false;
    };
    IDBObjectStore.prototype.put = function (value, key) {
      if (typeof key === 'string' && key.startsWith('skarix-recent-project:')) {
        blockedWrites++;
        throw new DOMException('Simulated recent project quota', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
    root.render(<App />);
    await waitFor(() => button('Open project')?.disabled === false, 'Home did not finish loading');

    openFile('{');
    await waitFor(
      () => notice() && button('Open project')?.disabled === false,
      'Home did not report malformed JSON',
    );
    openFile(JSON.stringify({ ...newStickerProject(), items: ['missing'] }));
    await waitFor(
      () => /missing artwork/i.test(notice()),
      'Home did not reject broken artwork references',
    );
    if (!host.querySelector('.skarix-home') || blockedWrites)
      throw Error('An invalid project reached the studio or recent cache');

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    canvas.getContext('2d')!.fillRect(0, 0, 8, 8);
    const project = {
      ...newStickerProject(),
      name: 'Synthetic project',
      artwork: [{ id: 'sample', name: 'Sample square', image: canvas.toDataURL() }],
      items: ['sample'],
    };
    openFile(JSON.stringify(project));
    await waitFor(
      () =>
        host.querySelector('.sticker-studio:not([hidden])') &&
        title()?.value === project.name &&
        button('Save')?.disabled === false &&
        button('Home')?.disabled === false,
      'A failed recent cache write prevented the valid file from opening',
    );
    if (!blockedWrites || prompts.length || !/recent projects.*use save/i.test(notice()))
      throw Error('Opening without a recent copy must explain how to save manually');

    button('Home')!.click();
    await waitFor(() => button('Open project')?.disabled === false, 'Could not return to Home');
    openFile(JSON.stringify({ ...project, name: 'Declined replacement' }));
    await waitFor(
      () => prompts.length && button('Save')?.disabled === false,
      'Replacing an uncached draft must ask before discarding it',
    );
    if (prompts.length !== 1 || !/recent copy/i.test(prompts[0]) || title()?.value !== project.name)
      throw Error('Declining to replace an uncached project must preserve the current draft');

    // Reopen with working Recents and an existing draft that fails only its initial read.
    root.render(null);
    await waitFor(() => !host.childElementCount, 'Could not reset the editor');
    IDBObjectStore.prototype.put = put;
    const unread = { ...project, name: 'Unread previous draft' };
    await set(draftKey, unread);
    let failedReads = 0,
      draftWrites = 0;
    IDBObjectStore.prototype.get = function (key) {
      if (key === draftKey) {
        failedReads++;
        throw new DOMException('Simulated draft read failure', 'UnknownError');
      }
      return read.call(this, key);
    };
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === draftKey) draftWrites++;
      if (typeof key === 'string' && key.startsWith('skarix-recent-project:'))
        recentCopies.add(key);
      return put.call(this, value, key);
    };
    root.render(<App />);
    await waitFor(() => button('Open editor')?.disabled === false, 'Missing Open editor action');
    IDBObjectStore.prototype.get = read;
    if (!failedReads) throw Error('Startup did not attempt to restore the draft');
    const autosaveOff = () => host.querySelector('.local-badge')?.textContent === 'AUTOSAVE OFF';
    button('Open editor')!.click();
    await waitFor(
      () => button('Editor')?.getAttribute('aria-current') === 'page' && autosaveOff(),
      'Open editor must select Editor and warn that autosave is off',
    );
    button('Home')!.click();
    await waitFor(() => button('Open project')?.disabled === false, 'Could not return to Home');
    const incoming = { ...newStickerProject(), name: 'Opened after storage error' };
    openFile(JSON.stringify(incoming));
    await waitFor(
      () =>
        title()?.value === incoming.name &&
        !title()?.disabled &&
        button('Home')?.disabled === false &&
        autosaveOff(),
      'File open must remain available with autosave off after a draft read failure',
    );
    const editedName = 'Manually edited project';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      title(),
      editedName,
    );
    title()!.dispatchEvent(new Event('input', { bubbles: true }));
    button('Home')!.click();
    await waitFor(
      () => host.querySelector('.skarix-start')?.textContent?.includes(editedName),
      'The file opened after a draft read error was not editable',
    );
    button('Editor')!.click();
    await waitFor(
      () => title()?.value === editedName && autosaveOff(),
      'Editor lost the manual edit or enabled autosave',
    );
    const preserved = await get(draftKey);
    if (draftWrites || JSON.stringify(preserved) !== JSON.stringify(unread))
      throw Error('Opening or editing overwrote a draft the app could not read');
    return [
      'PASS Home rejects malformed projects before attempting to update Recents',
      'PASS Home opens a valid .skarix.json and explains manual saving when Recents cannot write',
      'PASS Declining a switch after a recent copy fails preserves the populated draft',
      'PASS Open editor and Editor show autosave is off after a draft read error, and opening or editing a file preserves the unread draft',
    ];
  } finally {
    IDBObjectStore.prototype.get = read;
    IDBObjectStore.prototype.put = put;
    window.confirm = confirm;
    root.unmount();
    host.remove();
    if (previousActive === null) localStorage.removeItem(activeKey);
    else localStorage.setItem(activeKey, previousActive);
    for (const key of recentCopies) await del(key);
    if (previousIndex === undefined) await del(recentIndex);
    else await set(recentIndex, previousIndex);
    if (previousDraft === undefined) await del(draftKey);
    else await set(draftKey, previousDraft);
  }
}
