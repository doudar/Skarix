// First-time setup on Linux: the engine, the machine key, Bluetooth and its speed.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { CLIENT_VERSIONS } = require('../cutter/versions.cjs');
const { readVerifiedDirectory } = require('../cutter/runtime.cjs');
const { engineFolder, installLinuxEngine } = require('./engine.cjs');
const { CANCELLED, signInForKey } = require('./sign-in.cjs');
const { QUICK_LINK, bluetoothState, turnOnBluetooth } = require('./bluetooth.cjs');

const MACHINE = 'joy-2';
const VERSION = CLIENT_VERSIONS.bifrost45;

/** Both steps that involve Cricut need the user's agreement, whatever the window shows. */
function requireAgreement(agreed) {
  if (agreed !== true)
    throw Error('Read about Cricut’s terms and tick the box before you continue.');
}

/**
 * Reads the desktop keyring once, because it can stop to ask for a password. Without a keyring a
 * new key is kept until Skarix closes instead of being lost.
 */
function rememberingKeyStore(store) {
  const kept = new Map(),
    reading = new Map(),
    unsaved = new Set(),
    wanted = new Map(),
    writing = new Map();
  function load(version, machine) {
    if (kept.has(machine)) return Promise.resolve(kept.get(machine));
    if (!reading.has(machine)) {
      const read = store
        .load(version, machine)
        .then((key) => {
          // The key may have been forgotten or replaced while the keyring was waiting.
          if (reading.get(machine) !== read) return kept.get(machine) ?? null;
          if (key) kept.set(machine, key);
          return key;
        })
        .finally(() => {
          if (reading.get(machine) === read) reading.delete(machine);
        });
      reading.set(machine, read);
    }
    return reading.get(machine);
  }
  async function forget(machine) {
    wanted.delete(machine);
    reading.delete(machine);
    kept.delete(machine);
    unsaved.delete(machine);
    await store.clear(machine);
  }
  return {
    load,
    has: async (machine) => (await load(VERSION, machine)) !== null,
    isSaved: (machine) => !unsaved.has(machine),
    save(version, key, machine) {
      const request = Symbol();
      const current = () => wanted.get(machine) === request;
      reading.delete(machine);
      kept.set(machine, key);
      wanted.set(machine, request);
      // One write at a time, so an older key never replaces a newer one.
      const written = (writing.get(machine) ?? Promise.resolve()).then(async () => {
        if (!current()) return;
        try {
          await store.save(version, key, machine);
          if (current()) unsaved.delete(machine);
        } catch (error) {
          if (current()) unsaved.add(machine);
          throw error;
        } finally {
          // The key was forgotten while the keyring was waiting, so remove what was just written.
          if (!wanted.has(machine)) await forget(machine);
        }
      });
      writing.set(
        machine,
        written.catch(() => {}),
      );
      return written;
    },
    clear: forget,
  };
}

/** Copies the small helper to a folder only the administrator can change, and lets it set the pace. */
async function installQuickLink(helper, { run = execFile, target = QUICK_LINK } = {}) {
  // The administrator cannot read inside a running AppImage, so hand over a copy.
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'skarix-link-'));
  try {
    const copy = path.join(folder, 'skarix-link');
    await fs.copyFile(helper, copy);
    await fs.chmod(copy, 0o755);
    const script =
      'PATH=/usr/sbin:/usr/bin:/sbin:/bin; install -D -o root -g root -m 755 "$1" "$2" && setcap cap_net_admin+ep "$2"';
    const code = await new Promise((resolve) =>
      run('pkexec', ['/bin/sh', '-c', script, 'sh', copy, target], (error) =>
        resolve(error ? (error.code ?? 1) : 0),
      ),
    );
    if (code === 126) throw Error('No changes were made. You can do this later.');
    if (code === 'ENOENT' || code === 127)
      throw Error('Your desktop could not ask for permission. Cutting still works without this.');
    if (code !== 0)
      throw Error('Could not turn on faster Bluetooth. Cutting still works without this.');
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

function createLinuxSetup({
  keyStore,
  helper,
  electron,
  notify = () => {},
  changed = () => {},
  engine = engineFolder(),
  install = installLinuxEngine,
  verify = readVerifiedDirectory,
  signIn = signInForKey,
  installLink = installQuickLink,
  bluetooth = bluetoothState,
  powerOn = turnOnBluetooth,
  quickLink = QUICK_LINK,
}) {
  let getting, signing, progress;
  const exists = (file) =>
    fs.access(file).then(
      () => true,
      () => false,
    );
  async function status() {
    const [hasEngine, hasKey, state, quick, canQuick] = await Promise.all([
      // A damaged engine counts as missing, so setup offers the download again.
      verify(engine).then(
        () => true,
        () => false,
      ),
      keyStore.has(MACHINE).catch(() => false),
      bluetooth(),
      exists(quickLink),
      exists(helper),
    ]);
    return {
      engine: hasEngine,
      key: hasKey,
      keySaved: keyStore.isSaved(MACHINE),
      bluetooth: state,
      quick: quick ? 'on' : canQuick ? 'off' : 'unavailable',
      progress: progress ?? null,
    };
  }
  async function getEngine(agreed) {
    requireAgreement(agreed);
    if (getting) throw Error('The download is already running.');
    getting = new AbortController();
    let shown = 0;
    try {
      await install({
        signal: getting.signal,
        fetchImpl: electron?.net?.fetch.bind(electron.net),
        target: engine,
        onProgress: (value) => {
          progress = value;
          // Often enough to look alive, without flooding the window.
          if (value.phase === 'download' && Date.now() - shown < 150) return;
          shown = Date.now();
          notify(value);
        },
      });
    } finally {
      getting = progress = undefined;
      notify(null);
    }
    return status();
  }
  async function getKey(parent, agreed) {
    requireAgreement(agreed);
    if (signing) throw Error('Finish the sign-in window that is already open.');
    signing = new AbortController();
    try {
      const key = await signIn({
        ...electron,
        parent,
        signal: signing.signal,
        machine: MACHINE,
        fetchImpl: electron?.net?.fetch.bind(electron.net),
      });
      // The key works right away. Saving it may wait for the keyring's own password window.
      void keyStore
        .save(VERSION, key, MACHINE)
        .catch(() => {})
        .finally(changed);
    } finally {
      signing = undefined;
    }
    return status();
  }
  return {
    status,
    getEngine,
    cancelEngine: () => getting?.abort(),
    getKey,
    async bluetoothOn() {
      await powerOn();
      return status();
    },
    async speedUp() {
      await installLink(helper);
      return status();
    },
    close() {
      getting?.abort();
      signing?.abort();
    },
  };
}

module.exports = { CANCELLED, createLinuxSetup, installQuickLink, rememberingKeyStore };
