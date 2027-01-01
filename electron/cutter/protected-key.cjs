// Main-process only. This fixed store never accepts paths or credentials from the renderer.
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { bifrostMachine } = require('./bifrost-device.cjs');
const { isSupportedApplicationVersion } = require('./versions.cjs');
const validKey = (key) => typeof key === 'string' && key.length > 0 && key.length <= 16384;

function createProtectedKeyStore({ safeStorage, directory, platform = process.platform }) {
  const file = (machine) => {
    bifrostMachine(machine);
    return path.join(
      directory(),
      machine === 'explore-5' ? 'cutter-key.bin' : `cutter-key-${machine}.bin`,
    );
  };
  async function available() {
    if (!['win32', 'darwin', 'linux'].includes(platform)) return false;
    if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
    // Without a desktop keyring, Linux would only scramble the key with a fixed password.
    return (
      platform !== 'linux' ||
      !['basic_text', 'unknown', undefined].includes(safeStorage.getSelectedStorageBackend?.())
    );
  }
  async function save(applicationVersion, key, machine = 'explore-5') {
    const target = file(machine);
    if (!isSupportedApplicationVersion(applicationVersion) || !validKey(key))
      throw Error('Invalid cutter key.');
    if (!(await available())) throw Error('Protected storage unavailable.');
    const encrypted = await safeStorage.encryptStringAsync(
      JSON.stringify({
        schema: 1,
        machine,
        applicationVersion,
        key,
      }),
    );
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, encrypted, { flag: 'wx', mode: 0o600 });
      await fs.rename(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  async function read(machine) {
    try {
      const target = file(machine);
      // Look for a saved key first. Opening a desktop keyring can ask for a password.
      if ((await fs.stat(target)).size > 128 * 1024) return null;
      if (!(await available())) return null;
      const decrypted = await safeStorage.decryptStringAsync(await fs.readFile(target));
      const record = JSON.parse(decrypted.result);
      // The stored version identifies the build that saved this model's key.
      // A different supported build must still verify it with the cutter.
      if (
        record.schema !== 1 ||
        record.machine !== machine ||
        !isSupportedApplicationVersion(record.applicationVersion) ||
        !validKey(record.key)
      )
        return null;
      if (decrypted.shouldReEncrypt) await save(record.applicationVersion, record.key, machine);
      return record.key;
    } catch {
      // Missing, corrupt, foreign-user or unavailable storage falls back to ordinary sign-in.
      return null;
    }
  }
  async function has(machine = 'explore-5') {
    return (await read(machine)) !== null;
  }
  async function load(applicationVersion, machine = 'explore-5') {
    if (!isSupportedApplicationVersion(applicationVersion)) return null;
    return read(machine);
  }
  async function clear(machine = 'explore-5') {
    await fs.rm(file(machine), { force: true });
  }
  return { has, load, save, clear };
}
module.exports = { createProtectedKeyStore, validKey };
