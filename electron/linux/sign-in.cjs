// Signs in to Cricut to get the machine key, without Design Space.
//
// Cricut's own page starts the sign-in, and the password is typed only there. The page then opens
// a cricut:// link with a code that works once and the secret that goes with it. The code is
// traded for a short-lived token, which is used for one request and forgotten.
const { getMachineKeyWith } = require('../cutter/session-key.cjs');
const { CLIENT_VERSIONS } = require('../cutter/versions.cjs');

const VERSION = CLIENT_VERSIONS.bifrost45;
const CLIENT = 'RueSyWNI5K4vYT9xw7hcBVuKPj22BmvF';
const START = `https://design.cricut.com/auth/start?clientId=${CLIENT}&appName=design3.appdesign&appVersion=${VERSION}&autoRedirect=true&signUp=`;
const USER_ID = 'https://apis.cricut.com/claims/cricut-user-id';
const CANCELLED = 'Sign-in cancelled.';

const short = (text) => String(text).slice(0, 200);

/** Reads a cricut:// link. Links that are not about a sign-in give null. */
function readSignInLink(text) {
  let link;
  try {
    link = new URL(text);
  } catch {
    return null;
  }
  if (link.protocol !== 'cricut:') return null;
  const get = (name) => link.searchParams.get(name) || undefined;
  const refused = get('error_description') ?? get('error');
  if (refused) throw Error(`Cricut did not sign you in: ${short(refused)}`);
  const code = get('code');
  if (!code) return null;
  let details;
  try {
    details = JSON.parse(get('authTransaction'));
  } catch {}
  const values = ['state', 'code_verifier', 'nonce', 'redirect_uri'].map((n) => details?.[n]);
  if (!values.every((v) => typeof v === 'string' && v))
    throw Error('Could not finish the sign-in. Cricut may have changed how it works.');
  const [state, verifier, nonce, redirectUri] = values;
  if (get('state') !== state) throw Error('Could not finish the sign-in. Try again.');
  return { code, verifier, nonce, redirectUri };
}

async function finishSignIn({ code, verifier, nonce, redirectUri }, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl('https://auth.cricut.com/oauth/token', {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: CLIENT,
        code_verifier: verifier,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw Error('Could not reach Cricut. Check your internet connection, then try again.');
  }
  if (!response.ok)
    throw Error(`Cricut did not accept the sign-in (${response.status}). Try again.`);
  try {
    const tokens = await response.json();
    // The answer came straight from Cricut over HTTPS. It still has to belong to this sign-in.
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString());
    const userId = String(claims[USER_ID] ?? '');
    if (claims.nonce !== nonce || !/^\d{1,20}$/.test(userId) || !tokens.access_token) throw Error();
    return { accessToken: tokens.access_token, userId };
  } catch {
    throw Error('Could not read Cricut’s answer to the sign-in. Try again.');
  }
}

/** Shows Cricut's sign-in and resolves with what finishSignIn needs. */
function askInWindow({ BrowserWindow, session, parent, signal, start = START }) {
  return new Promise((resolve, reject) => {
    // Kept in memory only, so no cookies stay behind.
    const partition = session.fromPartition('cricut-sign-in');
    partition.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    const webPreferences = {
      session: partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    };
    let finished = false;
    const finish = (error, result) => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener('abort', cancel);
      partition.protocol.unhandle('cricut');
      setImmediate(() => {
        if (!window.isDestroyed()) window.destroy();
        void partition.clearStorageData().catch(() => {});
      });
      if (error) reject(error);
      else resolve(result);
    };
    const cancel = () => finish(Error(CANCELLED));
    const follow = (url) => {
      if (!url.startsWith('cricut:')) return false;
      try {
        const result = readSignInLink(url);
        if (result) finish(undefined, result);
      } catch (error) {
        finish(error);
      }
      return true;
    };
    partition.protocol.handle('cricut', (request) => {
      follow(request.url);
      return new Response('', { status: 204 });
    });
    const watch = (contents, shown) => {
      for (const event of ['will-navigate', 'will-redirect', 'will-frame-navigate'])
        contents.on(event, (details) => {
          if (follow(details.url)) details.preventDefault();
          else if (!/^(https:|about:blank)/.test(details.url)) details.preventDefault();
        });
      contents.setWindowOpenHandler(({ url }) => {
        if (follow(url) || !/^(https:|about:blank)/.test(url)) return { action: 'deny' };
        return {
          action: 'allow',
          overrideBrowserWindowOptions: { parent: shown, autoHideMenuBar: true, webPreferences },
        };
      });
      contents.on('did-create-window', (child) => watch(child.webContents, child));
      // The real address stays in the title, so it is clear who gets the password.
      const title = () => {
        if (shown.isDestroyed()) return;
        let host = '';
        try {
          host = new URL(contents.getURL()).host;
        } catch {}
        shown.setTitle(host ? `Sign in to Cricut — ${host}` : 'Sign in to Cricut');
      };
      shown.on('page-title-updated', (event) => {
        event.preventDefault();
        title();
      });
      contents.on('did-navigate', title);
    };
    const window = new BrowserWindow({
      parent,
      width: 560,
      height: 760,
      title: 'Sign in to Cricut',
      autoHideMenuBar: true,
      webPreferences,
    });
    watch(window.webContents, window);
    window.once('closed', cancel);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) return cancel();
    window.webContents.on('did-fail-load', (_event, code, _text, _url, mainFrame) => {
      // -3 is a page being replaced by the next one.
      if (mainFrame && code !== -3)
        finish(Error('Could not open Cricut’s sign-in page. Check your internet connection.'));
    });
    void window.loadURL(start).catch(() => {});
  });
}

async function signInForKey({ machine, fetchImpl, ...options }) {
  const link = await askInWindow(options);
  return getMachineKeyWith(await finishSignIn(link, fetchImpl), VERSION, { machine, fetchImpl });
}

module.exports = { START, CANCELLED, readSignInLink, finishSignIn, askInWindow, signInForKey };
