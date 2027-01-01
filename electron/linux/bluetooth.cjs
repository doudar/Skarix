// Linux Bluetooth through BlueZ, with the DeviceSession interface the worker uses.
// Design Space has no Linux helper, so Skarix opens the byte pipe itself.
const { spawn } = require('node:child_process');
const path = require('node:path');
const timers = require('node:timers/promises');

const ADAPTER = 'org.bluez.Adapter1',
  DEVICE = 'org.bluez.Device1',
  CHARACTERISTIC = 'org.bluez.GattCharacteristic1',
  PROPERTIES = 'org.freedesktop.DBus.Properties';

class BluezSession {
  constructor({
    dbus = require('@particle/dbus-next'),
    bus = dbus.systemBus(),
    hurry = hurryLink,
  } = {}) {
    this.dbus = dbus;
    this.bus = bus;
    this.hurry = hurry;
    this.adapters = new Set();
    this.failure = null;
    this.early = [];
    this.aborter = new AbortController();
    this.bus.on('error', () => {
      this.failure ??= Error('Could not reach the Linux Bluetooth service.');
    });
    this.onMessage = (message) => this.changed(message);
    this.bus.on('message', this.onMessage);
  }
  async call(object, iface, member, signature = '', body = [], timeoutMs = 10000) {
    if (this.failure) throw this.failure;
    const destination =
      iface.startsWith('org.freedesktop.DBus') && object === '/org/freedesktop/DBus'
        ? 'org.freedesktop.DBus'
        : 'org.bluez';
    const message = new this.dbus.Message({
      destination,
      path: object,
      interface: iface,
      member,
      signature,
      body,
    });
    const timer = new AbortController();
    try {
      const reply = await Promise.race([
        this.bus.call(message),
        timers.setTimeout(timeoutMs, undefined, { signal: timer.signal }).then(() => {
          throw Error('Could not get an answer from the Linux Bluetooth service.');
        }),
      ]);
      return reply?.body?.[0];
    } finally {
      timer.abort();
    }
  }
  objects() {
    return this.call('/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects');
  }
  async listAdapters() {
    return Object.entries(await this.objects()).flatMap(([object, interfaces]) =>
      interfaces[ADAPTER] ? [[object, interfaces[ADAPTER]]] : [],
    );
  }
  async property(object, iface, name) {
    return (await this.call(object, PROPERTIES, 'Get', 'ss', [iface, name])).value;
  }
  async scanBluetooth(durationMs = 5000, { signal, match = () => true, pollMs = 400 } = {}) {
    signal?.throwIfAborted();
    const adapter = (await this.listAdapters()).find(([, a]) => a.Powered?.value);
    if (!adapter) return { ready: false, devices: [] };
    const [id] = adapter;
    this.adapters.add(id);
    await this.call(id, ADAPTER, 'SetDiscoveryFilter', 'a{sv}', [
      { Transport: new this.dbus.Variant('s', 'le') },
    ]);
    await this.call(id, ADAPTER, 'StartDiscovery');
    let deadline = Date.now() + durationMs,
      found = [];
    try {
      do {
        await timers.setTimeout(pollMs, undefined, { signal });
        const before = found.length;
        found = describeDevices(await this.objects(), id).filter(match);
        // Listen a little longer for a second machine before choosing the only one.
        if (!before && found.length) deadline = Math.min(deadline, Date.now() + 1500);
      } while (Date.now() < deadline);
    } finally {
      await this.call(id, ADAPTER, 'StopDiscovery').catch(() => {});
    }
    return { ready: true, devices: found };
  }
  async createTransport(device, { tx, rx }) {
    if (this.transportId !== undefined) throw Error('Invalid second Bluetooth connection.');
    this.device = device.path;
    this.transportId = 1;
    await this.call('/org/freedesktop/DBus', 'org.freedesktop.DBus', 'AddMatch', 's', [
      `type='signal',sender='org.bluez',interface='${PROPERTIES}',path_namespace='${device.path}'`,
    ]);
    for (let attempt = 1; ; attempt++) {
      try {
        await this.call(device.path, DEVICE, 'Connect', '', [], 20000);
        break;
      } catch {
        if (attempt === 3 || this.failure)
          throw this.failure || Error('Could not connect to the cutter over Bluetooth.');
        await timers.setTimeout(1000);
      }
    }
    const deadline = Date.now() + 15000;
    while (!(await this.property(device.path, DEVICE, 'ServicesResolved'))) {
      if (Date.now() > deadline) throw Error('Could not read the cutter’s Bluetooth services.');
      await timers.setTimeout(100);
    }
    const objects = await this.objects();
    const find = (uuid) =>
      Object.entries(objects).find(
        ([object, i]) =>
          object.startsWith(`${device.path}/`) &&
          i[CHARACTERISTIC]?.UUID.value.toLowerCase() === uuid.toLowerCase(),
      );
    const incoming = find(rx),
      outgoing = find(tx);
    if (!incoming || !outgoing) throw Error('Could not find the cutter’s Bluetooth service.');
    this.incoming = incoming[0];
    this.outgoing = outgoing[0];
    const { Flags, MTU } = outgoing[1][CHARACTERISTIC];
    this.chunk = Math.max(23, MTU?.value ?? 23) - 3;
    this.writeType = Flags.value.includes('write-without-response') ? 'command' : 'request';
    await this.call(this.incoming, CHARACTERISTIC, 'StartNotify');
    this.connected = true;
    void this.keepQuick(device);
  }
  // BlueZ sets its own slow pace shortly after connecting, so ask again later.
  async keepQuick(device) {
    const signal = this.aborter.signal;
    try {
      for (const wait of [0, 1500, 3000, 6000]) {
        await timers.setTimeout(wait, undefined, { signal });
        if (!(await this.hurry(device, signal))) return;
      }
    } catch {
      // Optional. Jobs still work at the slower pace, with pauses between shapes.
    }
  }
  changed({ path: object, interface: iface, member, body }) {
    if (member !== 'PropertiesChanged' || iface !== PROPERTIES || !body) return;
    const [changedInterface, values] = body;
    if (object === this.incoming && changedInterface === CHARACTERISTIC && values.Value) {
      const bytes = Buffer.from(values.Value.value);
      if (this.onBytes) this.onBytes(bytes);
      else this.early.push(bytes);
    } else if (
      object === this.device &&
      changedInterface === DEVICE &&
      values.Connected?.value === false
    ) {
      const was = this.connected;
      this.connected = false;
      if (was) this.onState?.(0);
    }
  }
  // Request numbers match DeviceIO: 10 destroy, 12 connect, 14 disconnect.
  async operation(request) {
    if (request === 12) {
      // Already connected by createTransport.
      if (!this.connected) throw Error('Could not connect to the cutter over Bluetooth.');
      for (const bytes of this.early.splice(0)) this.onBytes?.(bytes);
    } else if (request === 14) await this.disconnect();
    else if (request !== 10) throw Error('Invalid Bluetooth operation.');
  }
  async disconnect() {
    if (!this.device || this.failure) return;
    await this.call(this.device, DEVICE, 'Disconnect').catch(() => {});
  }
  send(bytes) {
    const data = Buffer.from(bytes);
    const write = async () => {
      if (!this.connected) throw Error('The cutter disconnected.');
      const options = { type: new this.dbus.Variant('s', this.writeType) };
      for (let start = 0; start < data.length; start += this.chunk)
        await this.call(this.outgoing, CHARACTERISTIC, 'WriteValue', 'aya{sv}', [
          data.subarray(start, start + this.chunk),
          options,
        ]);
    };
    // Keep writes in order, and let a failed one fail only its own caller.
    const sent = (this.sendQueue ?? Promise.resolve()).then(write);
    this.sendQueue = sent.catch(() => {});
    return sent;
  }
  close() {
    this.closePromise ??= (async () => {
      this.aborter.abort();
      await this.disconnect();
      this.bus.removeListener('message', this.onMessage);
      this.bus.disconnect();
      this.failure ??= Error('Bluetooth session closed.');
    })();
    return this.closePromise;
  }
}

function describeDevices(objects, adapter) {
  return Object.entries(objects).flatMap(([object, interfaces]) => {
    const device = interfaces[DEVICE];
    // Devices BlueZ remembers but cannot hear right now have no signal strength.
    if (!object.startsWith(`${adapter}/`) || !device?.RSSI || !device.ManufacturerData) return [];
    return Object.entries(device.ManufacturerData.value).map(([company, payload]) => {
      const prefix = Buffer.alloc(2);
      prefix.writeUInt16LE(Number(company));
      return {
        path: object,
        adapter: path.basename(adapter),
        address: device.Address.value,
        addressType: device.AddressType?.value === 'random' ? 'random' : 'public',
        localName: device.Name?.value ?? '',
        manufacturerData: Buffer.concat([prefix, Buffer.from(payload.value)]),
      };
    });
  });
}

// Linux settles on 160 ms between exchanges, which starves a Joy 2 job so it pauses between
// shapes. Changing that needs a permission Skarix does not have, so the optional setup step
// installs a small helper that has it. See native/skarix-link.c.
const QUICK_LINK = '/usr/local/libexec/skarix-link';
function hurryLink({ adapter, address, addressType }, signal) {
  return new Promise((resolve) => {
    const child = spawn(QUICK_LINK, [adapter, address, addressType], {
      stdio: 'ignore',
      timeout: 4000,
      signal,
    });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  });
}

/** 'on', 'off', or 'missing' when there is no adapter or no Bluetooth service. */
async function bluetoothState(options) {
  const session = new BluezSession(options);
  try {
    const adapters = await session.listAdapters();
    if (!adapters.length) return 'missing';
    return adapters.some(([, a]) => a.Powered?.value) ? 'on' : 'off';
  } catch {
    return 'missing';
  } finally {
    await session.close();
  }
}

async function turnOnBluetooth(options) {
  const session = new BluezSession(options);
  try {
    const [adapter] = await session.listAdapters();
    if (!adapter) throw Error();
    await session.call(adapter[0], PROPERTIES, 'Set', 'ssv', [
      ADAPTER,
      'Powered',
      new session.dbus.Variant('b', true),
    ]);
  } catch {
    throw Error('Could not turn on Bluetooth. Turn it on in your system settings, then try again.');
  } finally {
    await session.close();
  }
}

module.exports = { QUICK_LINK, BluezSession, bluetoothState, turnOnBluetooth };
