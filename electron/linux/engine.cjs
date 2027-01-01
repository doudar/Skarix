// Design Space does not exist for Linux, but its Windows installer holds the same cutting engine.
// This downloads the installer from Cricut, checks it, keeps the four engine files and deletes
// the rest. Nothing from Cricut is distributed with Skarix.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { fork } = require('node:child_process');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { CLIENT_VERSIONS } = require('../cutter/versions.cjs');

const VERSION = CLIENT_VERSIONS.bifrost45;
const INSTALLER = Object.freeze({
  url: `https://software.cricut.com/prod/win32-x64/CricutDesignSpace-Install-v${VERSION}.exe`,
  size: 409216200,
  sha512:
    'e53d65e287c048ef5fd31ebf5987d16240722fc25b57544bf937c839aea92d98b40805130a2920bd64b7c133b8676ba4d8d8d4ae1295406b3104617454ff4e8f',
});
// The installer, plus the app archive while it is unpacked.
const SPACE_NEEDED = 1.1e9;
const SEVEN_ZIP = Buffer.from('377abcaf271c', 'hex');
const SEARCH_LIMIT = 4 * 1024 * 1024;

function engineFolder({ env = process.env, home = env.HOME || os.homedir() } = {}) {
  const data =
    env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME)
      ? env.XDG_DATA_HOME
      : path.join(home, '.local/share');
  return path.join(data, 'skarix', 'engine', VERSION);
}

async function findLinuxEngine(options) {
  const engineDirectory = engineFolder(options);
  const found = await fs.promises.stat(engineDirectory).catch(() => undefined);
  if (!found?.isDirectory())
    throw Error('Could not find the cutting engine. Choose Set up Joy 2 to get it.');
  return { platform: 'linux', engineDirectory };
}

/** Hashes everything, and passes on only the 7z archive that sits inside the installer. */
function archiveOnly(onBytes) {
  const hash = createHash('sha512');
  let head = Buffer.alloc(0),
    started = false,
    size = 0;
  const stream = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      size += chunk.length;
      onBytes(size);
      if (started) return done(null, chunk);
      head = Buffer.concat([head, chunk]);
      const at = head.indexOf(SEVEN_ZIP);
      if (at < 0)
        return done(
          head.length > SEARCH_LIMIT ? Error('Could not read the file Cricut sent.') : null,
        );
      started = true;
      const rest = head.subarray(at);
      head = undefined;
      done(null, rest);
    },
  });
  return { stream, digest: () => hash.digest('hex') };
}

function unpack(folder, signal) {
  return new Promise((resolve, reject) => {
    // A separate process keeps the window responsive, and gives all its memory back.
    const child = fork(path.join(__dirname, 'unpack.cjs'), [folder], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
      signal,
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(Error('Could not unpack the cutting engine. Try again.')),
    );
  });
}

function explain(error) {
  if (error?.code === 'ENOSPC') return Error('Your disk is full. Free about 1 GB, then try again.');
  if (/^(Could not|Your disk|Unverified|Missing or invalid)/.test(error?.message ?? ''))
    return error;
  return Error('The download stopped. Check your internet connection, then try again.');
}

/** onProgress gets { phase: 'download' | 'unpack', done, total }. */
async function installLinuxEngine({
  signal,
  onProgress = () => {},
  fetchImpl = fetch,
  target = engineFolder(),
  installer = INSTALLER,
  unpackImpl = unpack,
  readRuntime = require('../cutter/runtime.cjs').readVerifiedRuntime,
  idleMs = 60000,
} = {}) {
  const parent = path.dirname(target);
  await fs.promises.mkdir(parent, { recursive: true });
  // Left behind if Skarix was closed or lost power during an earlier try.
  for (const name of await fs.promises.readdir(parent))
    if (name.startsWith('.getting-'))
      await fs.promises.rm(path.join(parent, name), { recursive: true, force: true });
  const disk = await fs.promises.statfs(parent);
  if (disk.bavail * disk.bsize < SPACE_NEEDED && installer === INSTALLER)
    throw Error('Your disk is almost full. Free about 1 GB, then try again.');

  const work = await fs.promises.mkdtemp(path.join(parent, '.getting-'));
  const stalled = new AbortController();
  const stop = AbortSignal.any([stalled.signal, ...(signal ? [signal] : [])]);
  let idle;
  const alive = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stalled.abort(), idleMs);
  };
  try {
    alive();
    const response = await fetchImpl(installer.url, { signal: stop, redirect: 'error' });
    if (!response.ok || !response.body)
      throw Error(`Could not download the engine: Cricut answered ${response.status}.`);
    const { stream, digest } = archiveOnly((done) => {
      alive();
      onProgress({ phase: 'download', done, total: installer.size });
    });
    await pipeline(
      Readable.fromWeb(response.body),
      stream,
      fs.createWriteStream(path.join(work, 'app.7z')),
      { signal: stop },
    );
    clearTimeout(idle);
    if (digest() !== installer.sha512)
      throw Error('Could not verify the download from Cricut. Nothing was installed. Try again.');
    onProgress({ phase: 'unpack', done: 0, total: 0 });
    await unpackImpl(work, signal);
    signal?.throwIfAborted();
    // Checks every engine file against the hashes Skarix was written for.
    const files = await readRuntime(path.join(work, 'resources', 'app.asar'));
    const staging = path.join(work, 'engine');
    await fs.promises.mkdir(staging);
    for (const [name, bytes] of Object.entries(files))
      await fs.promises.writeFile(path.join(staging, path.posix.basename(name)), bytes);
    await fs.promises.rm(target, { recursive: true, force: true });
    await fs.promises.rename(staging, target);
  } catch (error) {
    if (signal?.aborted) throw Error('Download cancelled.');
    throw explain(error);
  } finally {
    clearTimeout(idle);
    await fs.promises.rm(work, { recursive: true, force: true });
  }
}

module.exports = { INSTALLER, engineFolder, findLinuxEngine, installLinuxEngine };
