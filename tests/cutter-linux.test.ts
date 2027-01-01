import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const dbus = require('@particle/dbus-next');
const {
  BluezSession,
  bluetoothState,
  turnOnBluetooth,
} = require('../electron/linux/bluetooth.cjs');
const {
  engineFolder,
  findLinuxEngine,
  installLinuxEngine,
} = require('../electron/linux/engine.cjs');
const { unpackFile } = require('../electron/linux/unpack.cjs');
const { askInWindow, finishSignIn, readSignInLink } = require('../electron/linux/sign-in.cjs');
const {
  createLinuxSetup,
  installQuickLink,
  rememberingKeyStore,
} = require('../electron/linux/setup.cjs');
const { verifiedInstallation } = require('../electron/cutter/runtime.cjs');
const { createProtectedKeyStore } = require('../electron/cutter/protected-key.cjs');
const { createCutterController } = require('../electron/cutter/controller.cjs');

const v = (signature: string, value: unknown) => new dbus.Variant(signature, value);
const DEVICE = '/org/bluez/hci0/dev_1',
  TX = '00000001-0000-1000-8000-00805f9b34fb',
  RX = '00000002-0000-1000-8000-00805f9b34fb';

function bluez({
  powered = true,
  connectFailures = 0,
  rssi = true,
  flags = ['write-without-response'],
} = {}) {
  const calls: any[] = [];
  const bus: any = new EventEmitter();
  let failures = connectFailures;
  const device = (name: string) => ({
    'org.bluez.Device1': {
      Address: v('s', '00:11:22:33:44:55'),
      AddressType: v('s', 'public'),
      Name: v('s', name),
      ...(rssi ? { RSSI: v('n', -50) } : {}),
      ManufacturerData: v('a{qv}', { 1: v('ay', Buffer.from([9, 8])) }),
    },
  });
  const characteristic = (uuid: string) => ({
    'org.bluez.GattCharacteristic1': { UUID: v('s', uuid), Flags: v('as', flags), MTU: v('q', 23) },
  });
  bus.call = async (m: any) => {
    calls.push(m);
    if (m.member === 'GetManagedObjects')
      return {
        body: [
          {
            '/org/bluez/hci0': { 'org.bluez.Adapter1': { Powered: v('b', powered) } },
            [DEVICE]: device('Cricut'),
            [`${DEVICE}/s/tx`]: characteristic(TX),
            [`${DEVICE}/s/rx`]: characteristic(RX),
          },
        ],
      };
    if (m.member === 'Connect' && failures-- > 0) throw Error('failed');
    if (m.member === 'Get') return { body: [v('b', true)] };
    return { body: [] };
  };
  bus.disconnect = () => calls.push({ member: 'bus closed' });
  const change = (object: string, iface: string, values: object) =>
    bus.emit('message', {
      path: object,
      interface: 'org.freedesktop.DBus.Properties',
      member: 'PropertiesChanged',
      body: [iface, values, []],
    });
  const session = new BluezSession({ dbus, bus, hurry: async () => false });
  return {
    session,
    bus,
    calls,
    change,
    count: (member: string) => calls.filter((c) => c.member === member).length,
  };
}
const scan = (session: any, options = {}) => session.scanBluetooth(40, { pollMs: 10, ...options });

test('Linux finds a cutter, retries the connection and carries bytes in order', async () => {
  const f = bluez({ connectFailures: 1 });
  const found = await scan(f.session);
  assert.equal(found.ready, true);
  assert.equal(found.devices.length, 1);
  assert.deepEqual([...found.devices[0].manufacturerData], [1, 0, 9, 8]);
  assert.equal(f.count('StopDiscovery'), 1);
  await f.session.createTransport(found.devices[0], { tx: TX.toUpperCase(), rx: RX });
  assert.equal(f.count('Connect'), 2);

  // Bytes that arrive before the engine listens are kept.
  const got: Buffer[] = [];
  f.change(`${DEVICE}/s/rx`, 'org.bluez.GattCharacteristic1', { Value: v('ay', Buffer.from([1])) });
  f.session.onBytes = (b: Buffer) => got.push(b);
  await f.session.operation(12);
  f.change(`${DEVICE}/s/rx`, 'org.bluez.GattCharacteristic1', { Value: v('ay', Buffer.from([2])) });
  assert.deepEqual(Buffer.concat(got), Buffer.from([1, 2]));

  const data = Buffer.from(Array.from({ length: 45 }, (_, i) => i));
  await Promise.all([f.session.send(data), f.session.send(Buffer.from([99]))]);
  const writes = f.calls.filter((c) => c.member === 'WriteValue');
  assert.deepEqual(
    writes.map((w) => w.body[0].length),
    [20, 20, 5, 1],
  );
  assert.deepEqual(
    Buffer.concat(writes.map((w) => w.body[0])),
    Buffer.concat([data, Buffer.from([99])]),
  );
  assert.ok(writes.every((w) => w.path === `${DEVICE}/s/tx` && w.body[1].type.value === 'command'));

  const states: number[] = [];
  f.session.onState = (s: number) => states.push(s);
  f.change(DEVICE, 'org.bluez.Device1', { Connected: v('b', false) });
  assert.deepEqual(states, [0]);
  await assert.rejects(f.session.send(Buffer.from([1])), /disconnected/);
  await f.session.close();
  assert.equal(f.count('bus closed'), 1);
});

test('Linux ignores remembered cutters, reports missing Bluetooth and stops a cancelled scan', async () => {
  const quiet = bluez({ rssi: false });
  assert.deepEqual((await scan(quiet.session)).devices, []);
  const off = bluez({ powered: false });
  assert.deepEqual(await scan(off.session), { ready: false, devices: [] });
  assert.equal(off.count('StartDiscovery'), 0);
  const cancelled = bluez();
  const controller = new AbortController();
  const work = cancelled.session.scanBluetooth(5000, { signal: controller.signal, pollMs: 50 });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(work, /abort/i);
  assert.equal(cancelled.count('StopDiscovery'), 1);
});

test('Linux saves a key only behind a real desktop keyring', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'skarix-linux-key-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = (backend: string) =>
    createProtectedKeyStore({
      directory: () => dir,
      platform: 'linux',
      safeStorage: {
        isAsyncEncryptionAvailable: async () => true,
        getSelectedStorageBackend: () => backend,
        encryptStringAsync: async (s: string) => Buffer.from(s).reverse(),
        decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString() }),
      },
    });
  await assert.rejects(store('basic_text').save('10.16.114', 'key', 'joy-2'), /unavailable/);
  await store('kwallet6').save('10.16.114', 'key', 'joy-2');
  assert.equal(await store('kwallet6').load('10.16.114', 'joy-2'), 'key');
  assert.equal(await store('basic_text').load('10.16.114', 'joy-2'), null);
});

test('Linux offers direct control for Joy 2 only', async () => {
  const c = createCutterController({
    platform: 'linux',
    forkProcess: () => assert.fail('must not start'),
  });
  // The panel shows Connect only when this is true before the first connection.
  const { supported, machine: first, transports } = c.snapshot();
  assert.deepEqual(
    { supported, first, transports },
    {
      supported: true,
      first: 'joy-2',
      transports: ['ble'],
    },
  );
  for (const machine of ['explore-5', 'maker-5'])
    await assert.rejects(
      c.command('connect', { machine, transport: 'ble', authorized: true }),
      /Linux supports Joy 2/,
    );
});

test('Linux reports Bluetooth as on, off or missing, and can turn it on', async () => {
  assert.equal(await bluetoothState({ dbus, bus: bluez().bus }), 'on');
  const off = bluez({ powered: false });
  assert.equal(await bluetoothState({ dbus, bus: off.bus }), 'off');
  await turnOnBluetooth({ dbus, bus: off.bus });
  const set = off.calls.find((c) => c.member === 'Set');
  assert.deepEqual(
    [set.path, set.body[1], set.body[2].value],
    ['/org/bluez/hci0', 'Powered', true],
  );
  const none: any = new EventEmitter();
  none.call = async () => {
    throw Error('no service');
  };
  none.disconnect = () => {};
  assert.equal(await bluetoothState({ dbus, bus: none }), 'missing');
  await assert.rejects(turnOnBluetooth({ dbus, bus: none }), /system settings/);
});

async function temporary(t: any) {
  const dir = await mkdtemp(path.join(tmpdir(), 'skarix-linux-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('the engine download keeps only checked engine files and cleans up after itself', async (t) => {
  const home = await temporary(t);
  const target = engineFolder({ env: { HOME: home } });
  assert.equal(target, path.join(home, '.local/share/skarix/engine/10.16.114'));
  await assert.rejects(findLinuxEngine({ env: { HOME: home } }), /Set up Joy 2/);
  const archive = Buffer.concat([Buffer.from('377abcaf271c', 'hex'), Buffer.from('archive')]);
  const file = Buffer.concat([Buffer.alloc(5000, 1), archive]);
  const installer = {
    url: 'https://example.invalid/',
    size: file.length,
    sha512: createHash('sha512').update(file).digest('hex'),
  };
  const phases = new Set<string>();
  // Pieces of 7 bytes also split the marker that starts the archive.
  const fetchImpl = async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (let i = 0; i < file.length; i += 7)
            c.enqueue(new Uint8Array(file.subarray(i, i + 7)));
          c.close();
        },
      }),
    );
  const options = {
    target,
    installer,
    fetchImpl,
    onProgress: (p: any) => phases.add(p.phase),
    unpackImpl: async (folder: string) =>
      assert.deepEqual(await readFile(path.join(folder, 'app.7z')), archive),
    readRuntime: async () => ({ 'design-space-app/a.js': Buffer.from('engine') }),
  };
  const parent = path.dirname(target);
  await mkdir(path.join(parent, '.getting-old'), { recursive: true });
  await installLinuxEngine(options);
  assert.deepEqual(await readdir(parent), ['10.16.114']);
  assert.equal(await readFile(path.join(target, 'a.js'), 'utf8'), 'engine');
  assert.deepEqual([...phases], ['download', 'unpack']);
  assert.equal((await findLinuxEngine({ env: { HOME: home } })).engineDirectory, target);

  // A failed or cancelled download leaves the working engine alone.
  const failing = (patch: object) => installLinuxEngine({ ...options, ...patch });
  await assert.rejects(failing({ installer: { ...installer, sha512: 'x' } }), /Could not verify/);
  await assert.rejects(
    failing({ fetchImpl: async () => new Response('', { status: 503 }) }),
    /Cricut answered 503/,
  );
  const never = async () => new Response(new ReadableStream({}));
  await assert.rejects(failing({ fetchImpl: never, idleMs: 30 }), /download stopped/);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(failing({ fetchImpl: never, signal: controller.signal }), /cancelled\.$/);
  assert.deepEqual(await readdir(parent), ['10.16.114']);
  assert.equal(await readFile(path.join(target, 'a.js'), 'utf8'), 'engine');
});

test('unpacking takes only the app archive and stops on a damaged download', async (t) => {
  const folder = await temporary(t);
  // A small LZMA2 archive holding resources/other.txt and resources/app.asar.
  const archive = Buffer.from(
    [
      'N3q8ryccAAT0okCLhwAAAAAAAAAhAAAAAAAAAJiBFbYBABJlbmdpbmUgYXJjaGl2ZW90aGVyAAAAgTMH',
      'rg/Pbu6MB8hDf0Gx+v3nLX3pbT1xTVe+8BZcCXr19qFRHVl7JUn+p4W4xMnZSNOlk0l53LHwLZ/k+fbC',
      'vjCuInt5auzJz0ooWSIt4NI3J+kF/vEeCvzn3ooKod5FhKoaaCDfJG1/cXAAAAAXBhcBCXAABwsBAAEj',
      'AwEBBV0AEAAADICmCgG40elBAAA=',
    ].join(''),
    'base64',
  );
  const source = path.join(folder, 'app.7z'),
    target = path.join(folder, 'resources', 'app.asar');
  await writeFile(source, archive);
  await unpackFile(source, target);
  assert.equal(await readFile(target, 'utf8'), 'engine archive');
  assert.deepEqual(await readdir(path.dirname(target)), ['app.asar']);
  await writeFile(source, archive.subarray(0, archive.length - 20));
  await assert.rejects(unpackFile(source, path.join(folder, 'again', 'app.asar')));
});

test('Linux refuses engine files that do not match', async (t) => {
  const folder = await temporary(t);
  const found = { platform: 'linux', engineDirectory: folder };
  await assert.rejects(verifiedInstallation(found), /Unverified cutting engine/);
  await writeFile(path.join(folder, 'chunk-DFowBT-7.js'), 'changed');
  await assert.rejects(verifiedInstallation(found), /Unverified Cricut runtime component/);
  await rm(path.join(folder, 'chunk-DFowBT-7.js'));
  await mkdir(path.join(folder, 'chunk-DFowBT-7.js'));
  await assert.rejects(verifiedInstallation(found), /Missing or invalid.*Set up Joy 2/);
});

test('setup offers the download again when the engine is damaged', async (t) => {
  const engine = await temporary(t);
  const status = (options = {}) =>
    createLinuxSetup({
      engine,
      helper: engine,
      quickLink: engine,
      keyStore: { has: async () => true, isSaved: () => true },
      bluetooth: async () => 'on',
      ...options,
    }).status();
  assert.equal((await status()).engine, false);
  await writeFile(path.join(engine, 'chunk-DFowBT-7.js'), 'changed');
  assert.equal((await status()).engine, false);
  assert.equal((await status({ verify: async () => ({}) })).engine, true);
});

const details = {
  nonce: 'n~1',
  code_verifier: 'v~1',
  redirect_uri: 'https://design.cricut.com/auth/success?clientId=c',
  state: 'czE=',
};
const link = (state = details.state, transaction: object = details) =>
  `cricut://?${new URLSearchParams({ code: 'a+b', state, authTransaction: JSON.stringify(transaction) })}`;

test('the sign-in link is read carefully and exchanged once', async () => {
  const back = readSignInLink(link());
  assert.deepEqual(back, {
    code: 'a+b',
    verifier: 'v~1',
    nonce: 'n~1',
    redirectUri: details.redirect_uri,
  });
  for (const other of ['cricut://', 'cricut://setup', 'https://example.com/?code=a', 'nonsense'])
    assert.equal(readSignInLink(other), null);
  for (const broken of [
    link('other'),
    link(details.state, { ...details, code_verifier: undefined }),
    'cricut://?code=ab&state=s&authTransaction=%7B',
  ])
    assert.throws(() => readSignInLink(broken), /Could not finish/);
  assert.throws(() => readSignInLink('cricut://?error=access_denied'), /did not sign you in/);

  const tokens = (nonce: string) => async (url: string, request: any) => {
    assert.equal(url, 'https://auth.cricut.com/oauth/token');
    assert.equal(JSON.parse(request.body).code_verifier, 'v~1');
    const claims = { nonce, 'https://apis.cricut.com/claims/cricut-user-id': 123 };
    return Response.json({
      access_token: 'token',
      id_token: `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.x`,
    });
  };
  assert.deepEqual(await finishSignIn(back, tokens('n~1')), {
    accessToken: 'token',
    userId: '123',
  });
  await assert.rejects(finishSignIn(back, tokens('other')), /Could not read/);
  await assert.rejects(
    finishSignIn(back, async () => new Response('', { status: 403 })),
    /did not accept the sign-in \(403\)/,
  );
});

test('the sign-in window ends with the link, a closed window or a cancel', async () => {
  const open = () => {
    const contents: any = new EventEmitter();
    contents.setWindowOpenHandler = (handler: any) => (contents.open = handler);
    contents.getURL = () => 'https://auth.cricut.com/login';
    const window: any = new EventEmitter();
    let options: any,
      destroyed = false,
      title = '';
    Object.assign(window, {
      webContents: contents,
      loadURL: async () => {},
      isDestroyed: () => destroyed,
      destroy: () => (destroyed = true),
      setTitle: (text: string) => (title = text),
    });
    const partition = {
      setPermissionRequestHandler: () => {},
      protocol: { handle: () => {}, unhandle: () => {} },
      clearStorageData: async () => {},
    };
    const controller = new AbortController();
    const result = askInWindow({
      BrowserWindow: function (value: any) {
        options = value;
        return window;
      },
      session: { fromPartition: () => partition },
      signal: controller.signal,
    });
    return { contents, window, controller, result, options: () => options, title: () => title };
  };
  const signed = open();
  const { sandbox, nodeIntegration, contextIsolation } = signed.options().webPreferences;
  assert.deepEqual([sandbox, nodeIntegration, contextIsolation], [true, false, true]);
  signed.contents.emit('did-navigate');
  assert.equal(signed.title(), 'Sign in to Cricut — auth.cricut.com');
  assert.equal(signed.contents.open({ url: 'file:///etc/passwd' }).action, 'deny');
  let prevented = 0;
  const go = (url: string) =>
    signed.contents.emit('will-navigate', { url, preventDefault: () => prevented++ });
  go('https://auth.cricut.com/next');
  assert.equal(prevented, 0);
  go(link());
  assert.equal(prevented, 1);
  assert.equal((await signed.result).code, 'a+b');

  const closed = open();
  closed.window.emit('closed');
  await assert.rejects(closed.result, /cancelled\.$/);
  const cancelled = open();
  cancelled.controller.abort();
  await assert.rejects(cancelled.result, /cancelled\.$/);
});

test('setup reports each step and keeps a key for this session without a keyring', async (t) => {
  const dir = await temporary(t);
  const engine = path.join(dir, 'engine'),
    helper = path.join(dir, 'helper'),
    quickLink = path.join(dir, 'installed');
  await writeFile(helper, 'x');
  const keyStore = rememberingKeyStore({
    has: async () => false,
    load: async () => null,
    save: async () => {
      throw Error('no keyring');
    },
    clear: async () => {},
  });
  const notes: any[] = [];
  const setup = createLinuxSetup({
    keyStore,
    helper,
    engine,
    verify: readdir,
    quickLink,
    notify: (p: any) => notes.push(p),
    install: async ({ onProgress }: any) => {
      onProgress({ phase: 'unpack', done: 0, total: 0 });
      assert.equal((await setup.status()).progress.phase, 'unpack');
      await assert.rejects(setup.getEngine(true), /already running/);
      await mkdir(engine);
    },
    signIn: async () => 'the-key',
    installLink: async () => writeFile(quickLink, 'x'),
    bluetooth: async () => 'on',
  });
  const steps = async () => {
    const { progress, ...rest } = await setup.status();
    assert.equal(progress, null);
    return Object.values(rest);
  };
  assert.deepEqual(await steps(), [false, false, true, 'on', 'off']);
  // Nothing is fetched from Cricut and no sign-in opens without the user's agreement.
  for (const agreed of [undefined, false, 'yes']) {
    await assert.rejects(setup.getEngine(agreed), /Cricut’s terms/);
    await assert.rejects(setup.getKey(undefined, agreed), /Cricut’s terms/);
  }
  assert.deepEqual(await steps(), [false, false, true, 'on', 'off']);
  await setup.getEngine(true);
  assert.equal(notes.at(-1), null);
  await setup.getKey(undefined, true);
  await setup.speedUp();
  assert.deepEqual(await steps(), [true, true, false, 'on', 'on']);
  assert.equal(await keyStore.load('10.16.114', 'joy-2'), 'the-key');
  await keyStore.clear('joy-2');
  assert.equal(await keyStore.has('joy-2'), false);
});

test('faster Bluetooth asks once for permission and explains a refusal', async (t) => {
  const helper = path.join(await temporary(t), 'helper');
  await writeFile(helper, 'program');
  const answer = (code?: number | string) => ({
    target: '/opt/x y',
    run: (program: string, args: string[], done: (error?: object) => void) => {
      assert.equal(program, 'pkexec');
      assert.equal(args.at(-1), '/opt/x y');
      done(code === undefined ? undefined : { code });
    },
  });
  await installQuickLink(helper, answer());
  await assert.rejects(installQuickLink(helper, answer(126)), /No changes were made/);
  await assert.rejects(installQuickLink(helper, answer('ENOENT')), /could not ask for permission/);
  await assert.rejects(installQuickLink(helper, answer(1)), /Cutting still works/);
});

test('a keyring that waits for a password is asked once and never holds up a new key', async () => {
  let answer: (key: string | null) => void = () => {},
    reads = 0;
  const store = rememberingKeyStore({
    load: () => {
      reads++;
      return new Promise((resolve) => (answer = resolve));
    },
    save: () => new Promise(() => {}),
    clear: async () => {},
  });
  const waiting = [store.has('joy-2'), store.load('10.16.114', 'joy-2')];
  assert.equal(reads, 1);
  void store.save('10.16.114', 'new', 'joy-2');
  assert.equal(await store.load('10.16.114', 'joy-2'), 'new');
  answer('old');
  assert.deepEqual(await Promise.all(waiting), [true, 'new']);
  assert.equal(await store.load('10.16.114', 'joy-2'), 'new');
});

test('a forgotten key stays forgotten when an earlier save finishes late', async () => {
  let file: string | null = null;
  const waiting: (() => void)[] = [];
  const store = rememberingKeyStore({
    load: async () => file,
    save: async (_version: string, key: string) => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      file = key;
    },
    clear: async () => {
      file = null;
    },
  });
  const settle = () => new Promise(setImmediate);
  const first = store.save('10.16.114', 'first', 'joy-2');
  await settle();
  // Forgetting a key does not wait for the keyring.
  await store.clear('joy-2');
  assert.equal(await store.has('joy-2'), false);
  waiting.shift()!();
  await first;
  assert.equal(file, null);
  assert.equal(await store.has('joy-2'), false);

  // A newer key is written last, and an unwanted one in between is never written.
  const save = (key: string) => store.save('10.16.114', key, 'joy-2');
  const saves = [save('old')];
  await settle();
  saves.push(save('skipped'), save('new'));
  waiting.shift()!();
  await settle();
  assert.equal(waiting.length, 1);
  waiting.shift()!();
  await Promise.all(saves);
  assert.equal(file, 'new');
  assert.equal(await store.load('10.16.114', 'joy-2'), 'new');
});

test('checking for a key leaves the keyring alone when nothing was saved', async () => {
  const store = createProtectedKeyStore({
    directory: () => '/nonexistent',
    platform: 'linux',
    safeStorage: { isAsyncEncryptionAvailable: () => assert.fail('keyring opened') },
  });
  assert.equal(await store.has('joy-2'), false);
});
