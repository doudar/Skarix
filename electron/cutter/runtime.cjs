// Load only hash-verified components from the user's installed Design Space.
// No Cricut runtime code or keys are distributed with Skarix.
// Electron virtualizes .asar paths. Read the installed archive as raw bytes for hash verification.
const fs = process.versions.electron
  ? require('original-fs').promises
  : require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { brotliDecompressSync } = require('node:zlib');
const { pathToFileURL } = require('node:url');
const { findCricutInstallation } = require('../cricut-installation.cjs');
const { CLIENT_VERSIONS } = require('./versions.cjs');
const { findLinuxEngine } = require('../linux/engine.cjs');

const VERIFIED_FILES = {
  'design-space-app/chunk-TO5TFYMB.js':
    'fd017c3890886e2aee5969d35af6b4ec878b0930319ee5a7ea46862a1eb7a3a1',
  'design-space-app/chunk-2ZBRDBX3.js':
    '919fcf8f33935996a72ad158c04fb7d0103e82ed003e8a4730745ecf440355a6',
  'design-space-app/chunk-IN2AQKOL.js':
    'b3928298c373fac2ab3e36fb855ef4b74ff54c65a2b6adb65e37f6d7bb9d68d1',
  'static-asset/wasm/Bifrost.wasm.br':
    'c5bda89f968959967cbf63da3bc84bb1a4fe8001536c356e5f1f6db118310c5c',
};

const UPDATED_FILES = {
  'design-space-app/chunk-KEEGO4M6.js':
    '6dc259e6eea14c17c3c080e14895d269ec22fb5a999cb29ffe9ba69267646e4c',
  'design-space-app/chunk-2ZBRDBX3.js': VERIFIED_FILES['design-space-app/chunk-2ZBRDBX3.js'],
  'design-space-app/chunk-IN2AQKOL.js': VERIFIED_FILES['design-space-app/chunk-IN2AQKOL.js'],
  'static-asset/wasm/Bifrost.wasm.br':
    '3e7d5ae2b6c3afbf45f9f398bcf96c8ae9a29a9a7de987e8e26f2976f770af57',
};

const BIFROST_45_FILES = {
  'design-space-app/chunk-DFowBT-7.js':
    'cf04486262370d39bba97cb12ae7f574ed27d3dc96f404bb89b7bbeba02f425d',
  'design-space-app/chunk-CUFXHXs0.js':
    'ab4f588d621074329a70ce73a336b41998c7651b7014ffcfd347dd297d1c8170',
  'design-space-app/chunk-CB8wB5og.js':
    'b90e862ac40e77e5b76b1b0a33c6571b80265fb41e75707a67c91870ba110907',
  'static-asset/wasm/Bifrost.wasm.br':
    '91201e9381c17a054df21282f67cb9e1f3ff92c6dcf113d39752afbadc3024dd',
};

// Each wrapper and its imports belong to one pinned component set. Only these
// local constants determine the loader, never a path or expression from the archive.
const builds = [
  {
    clientVersion: CLIENT_VERSIONS.bifrost45,
    manifest: BIFROST_45_FILES,
    entry: 'chunk-DFowBT-7.js',
    start: 'function ru(s){return typeof ArrayBuffer',
    end: 'var ve;var Dt;var Dr;var bI;var RI;var II;',
    imports: [
      "import {n as zu$1,t as Ku$1} from './chunk-CUFXHXs0.js';",
      "import {n as B,t as A} from './chunk-CB8wB5og.js';",
    ],
    wrapper: 'new ap(zu$1, Ku$1)',
    parts: 'jO, YO, $O, XO, KO, VO',
    initialize: 'GO(api, {wasmNapi: wrapper}); WO(api, {wasmNapi: wrapper});',
  },
  {
    clientVersion: CLIENT_VERSIONS.bifrost36,
    manifest: UPDATED_FILES,
    entry: 'chunk-KEEGO4M6.js',
    start: 'function M_(',
    end: 'var At,qi,uo',
    imports: [
      "import {l as Zb,m as Jb} from './chunk-2ZBRDBX3.js';",
      "import {a as G,b as re} from './chunk-IN2AQKOL.js';",
      "import * as Od from 'node:buffer';",
    ],
    wrapper: 'new zT(Zb, Jb)',
    parts: 'rL, nL, oL, sL, cL, tL',
    initialize: 'iL(api, {wasmNapi: wrapper}); aL(api, {wasmNapi: wrapper});',
  },
  {
    // Original 43.2.0 installation. Offline probes only.
    clientVersion: null,
    manifest: VERIFIED_FILES,
    entry: 'chunk-TO5TFYMB.js',
    start: 'function v_(',
    end: 'var Ut,Ji',
    imports: [
      "import {l as Mb,m as wb} from './chunk-2ZBRDBX3.js';",
      "import {a as j,b as oe} from './chunk-IN2AQKOL.js';",
      "import * as fd from 'node:buffer';",
    ],
    wrapper: 'new wT(Mb, wb)',
    parts: 'kw, Uw, Hw, Vw, jw, Bw',
    initialize: 'Fw(api, {wasmNapi: wrapper}); Gw(api, {wasmNapi: wrapper});',
  },
];
async function readVerifiedRuntime(archive) {
  const handle = await fs.open(archive, 'r');
  try {
    const read = async (size, offset) => {
      const bytes = Buffer.alloc(size);
      let completed = 0;
      while (completed < size) {
        const result = await handle.read(bytes, completed, size - completed, offset + completed);
        if (!result.bytesRead) throw new Error('Truncated Design Space archive');
        completed += result.bytesRead;
      }
      return bytes;
    };
    const header = await read(16, 0),
      length = header.readUInt32LE(12);
    if (!length || length > 16 * 1024 * 1024)
      throw new Error('Invalid Design Space archive header');
    const index = JSON.parse((await read(length, 16)).toString('utf8'));
    const base = 8 + header.readUInt32LE(4),
      total = (await handle.stat()).size;
    const result = {};
    const build = builds.find(({ entry }) => index.files?.['design-space-app']?.files?.[entry]);
    if (!build)
      throw Error(
        'Unverified Design Space engine. Update Skarix for this version of Design Space.',
      );
    for (const [name, expected] of Object.entries(build.manifest)) {
      const entry = name.split('/').reduce((node, part) => node?.files?.[part], index);
      const offset = base + Number(entry?.offset),
        size = entry?.size;
      if (
        !Number.isSafeInteger(offset) ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > 30 * 1024 * 1024 ||
        offset < base ||
        offset + size > total
      )
        throw new Error(`Missing or invalid runtime component: ${name}`);
      const bytes = await read(size, offset);
      if (createHash('sha256').update(bytes).digest('hex') !== expected)
        throw new Error(
          `Unverified Cricut runtime component: ${name}. Check for a Skarix update before connecting.`,
        );
      result[name] = bytes;
    }
    return result;
  } finally {
    await handle.close();
  }
}

// Linux keeps the engine files loose in one folder. They must match the same pinned hashes.
async function readVerifiedDirectory(directory) {
  const names = new Set(await fs.readdir(directory));
  const build = builds.find(({ entry, clientVersion }) => clientVersion && names.has(entry));
  if (!build) throw Error('Unverified cutting engine. Choose Set up Joy 2 to get it again.');
  const result = {};
  for (const [name, expected] of Object.entries(build.manifest)) {
    const handle = await fs.open(path.join(directory, path.posix.basename(name))).catch(() => {});
    let bytes;
    try {
      // Check and read the same open file, so it cannot be swapped in between.
      const stat = await handle?.stat();
      if (!stat?.isFile() || stat.size < 1 || stat.size > 30 * 1024 * 1024)
        throw Error(
          `Missing or invalid runtime component: ${name}. Choose Set up Joy 2 to get it again.`,
        );
      bytes = await handle.readFile();
    } finally {
      await handle?.close();
    }
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      throw Error(
        `Unverified Cricut runtime component: ${name}. Choose Set up Joy 2 to get it again.`,
      );
    result[name] = bytes;
  }
  return result;
}

async function verifiedInstallation(installation) {
  if (installation?.platform === 'linux' && installation.engineDirectory) {
    const files = await readVerifiedDirectory(installation.engineDirectory);
    return { files, build: builds.find(({ entry }) => files[`design-space-app/${entry}`]) };
  }
  if (!['win32', 'darwin'].includes(installation?.platform) || !installation.archivePath)
    throw Error(
      'Direct cutting requires an inspected Design Space installation on Windows or macOS.',
    );
  // The app and its Electron host can both change without changing the cutter engine.
  // Authenticate all components as a single set on either platform before using them.
  const files = await readVerifiedRuntime(installation.archivePath);
  const build = builds.find(({ entry }) => files[`design-space-app/${entry}`]);
  return { files, build };
}
async function loadInstalledRuntime() {
  const installation = await (process.platform === 'linux'
    ? findLinuxEngine()
    : findCricutInstallation());
  const { files, build } = await verifiedInstallation(installation);
  const source = files[`design-space-app/${build.entry}`].toString('utf8');
  const start = source.indexOf(build.start),
    end = source.indexOf(build.end, start);
  if (start < 0 || end <= start) throw new Error('Cannot isolate the inspected WASM wrapper');
  const scratchParent = path.resolve(os.tmpdir());
  const scratch = await fs.mkdtemp(path.join(scratchParent, 'skarix-cutter-runtime-'));
  try {
    await fs.writeFile(path.join(scratch, 'package.json'), '{"type":"module"}');
    for (const [name, bytes] of Object.entries(files))
      if (name.endsWith('.js') && name !== `design-space-app/${build.entry}`)
        await fs.writeFile(path.join(scratch, path.basename(name)), bytes);
    const loader = [
      ...build.imports,
      source.slice(start, end),
      'export async function load(bytes) {',
      `  const wrapper = ${build.wrapper}, imports = {};`,
      `  for (const part of [wrapper.exports, ${build.parts}])`,
      '    for (const [name, values] of Object.entries(part)) imports[name] = {...imports[name], ...values};',
      '  const {instance} = await WebAssembly.instantiate(bytes, imports);',
      '  const api = wrapper.init(instance);',
      build.initialize,
      '  return api;',
      '}',
    ].join('\n');
    await fs.writeFile(path.join(scratch, 'loader.mjs'), loader);
    const module = await import(pathToFileURL(path.join(scratch, 'loader.mjs')).href);
    const wasm = brotliDecompressSync(files['static-asset/wasm/Bifrost.wasm.br'], {
      maxOutputLength: 80 * 1024 * 1024,
    });
    return {
      installation,
      applicationVersion: build.clientVersion,
      api: await module.load(wasm),
    };
  } finally {
    const resolved = path.resolve(scratch);
    if (
      path.dirname(resolved) !== scratchParent ||
      !path.basename(resolved).startsWith('skarix-cutter-runtime-')
    )
      throw new Error('Unexpected runtime scratch directory');
    await fs.rm(resolved, { recursive: true, force: true });
  }
}

module.exports = {
  loadInstalledRuntime,
  readVerifiedDirectory,
  readVerifiedRuntime,
  verifiedInstallation,
};
