const timers = require('node:timers/promises');
const { getMachineKey } = require('./session-key.cjs');
const { isSupportedApplicationVersion } = require('./versions.cjs');

async function connectionKey(
  applicationVersion,
  {
    authorized,
    store,
    fresh = false,
    savedOnly = false,
    fetchKey = getMachineKey,
    machine = 'explore-5',
  } = {},
) {
  if (authorized !== true) throw Error('Authorize the cutter connection first.');
  if (!isSupportedApplicationVersion(applicationVersion))
    throw Error('Authenticated connections require an inspected version of Design Space.');
  const saved = fresh ? null : await store.load(applicationVersion);
  if (!saved && savedOnly)
    throw Error(
      'Open Design Space, sign in and connect your cutter, then close it and connect in Skarix.',
    );
  return {
    key: saved || (await fetchKey(applicationVersion, { authorized, machine })),
    cached: !!saved,
  };
}
function isTimeout(error) {
  return [error?.code, error?.name, error?.message, error].some(
    (value) => typeof value === 'string' && /timed?[ _-]?out/i.test(value),
  );
}
async function authenticateWithKey(
  device,
  record,
  store,
  applicationVersion,
  { machine, signal } = {},
) {
  try {
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      let established = false;
      try {
        await device.handshakeSkill.establishEncryption(record.key);
        established = true;
        signal?.throwIfAborted();
        if ((await device.handshakeSkill.isConnectionEncrypted()) !== true) throw Error();
        break;
      } catch (cause) {
        signal?.throwIfAborted();
        // A Joy 2 may be slow to respond on first contact. A timeout doesn't
        // invalidate its saved key and must never bypass verification.
        if (machine === 'joy-2' && !established && isTimeout(cause)) {
          if (attempt >= 3)
            throw Error('The cutter timed out during authentication. Reconnect and try again.');
          await timers.setTimeout(1000, undefined, { signal });
          continue;
        }
        if (record.cached) {
          await store.clear();
          const error = Error('Could not authenticate with the saved cutter key.');
          error.code = 'RETRY_FRESH_KEY';
          throw error;
        }
        throw Error(
          'The cutter connected, but authentication failed. Power it off for 10 seconds, then reconnect with Design Space closed.',
        );
      }
    }
    signal?.throwIfAborted();
    if (record.cached) return true;
    try {
      return (await store.save(applicationVersion, record.key)) === true;
    } catch {
      return false;
    }
  } finally {
    record.key = undefined;
  }
}
module.exports = { connectionKey, authenticateWithKey };
