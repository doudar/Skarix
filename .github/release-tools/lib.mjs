import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

export function pinHistory(github, sha) {
  // Release Please's GraphQL history reader requires a branch name, while its
  // file reader accepts a SHA. Skip any newer commits so both use one snapshot.
  const history = github.mergeCommitIterator.bind(github);
  github.mergeCommitIterator = async function* (_ref, options) {
    let reachedSource = false;
    for await (const commit of history('main', options)) {
      if (commit.sha === sha) reachedSource = true;
      if (reachedSource) yield commit;
    }
    if (!reachedSource) throw new Error('Tested source revision was not found in main history.');
  };
  return github;
}

const transientErrors = new Set([
  'EPIPE',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

export async function api(route, { allowMissing, upload, method = 'GET', headers, body } = {}) {
  const host = upload ? 'uploads.github.com' : 'api.github.com';
  const url = `https://${host}/repos/${process.env.GITHUB_REPOSITORY}/${route}`;
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await fetch(url, {
        method,
        body,
        redirect: 'error',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${process.env.GH_TOKEN}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          ...headers,
          // Never reuse a socket left idle while installers were uploading.
          Connection: 'close',
        },
      });
      // A connection can drop after the headers arrive, while reading the body.
      if (response.ok) return response.status === 204 ? null : await response.json();
    } catch (error) {
      const code = error.cause?.code ?? error.code;
      if (method !== 'GET' || attempt >= 3 || !transientErrors.has(code)) throw error;
      console.warn(`GitHub GET ${route} failed (${code}). Retrying (${attempt}/2).`);
      await sleep(250 * attempt);
      continue;
    }
    if (response.status === 404 && allowMissing) return null;
    throw new Error(`GitHub ${route}: ${response.status} ${await response.text()}`);
  }
}

export function installerNames(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable release version.');
  return [
    `Skarix-${version}-win-x64.exe`,
    `Skarix-${version}-mac-universal.dmg`,
    `Skarix-${version}-linux-x64.AppImage`,
  ];
}

export function checksumInstallers(directory, version) {
  const expected = installerNames(version).sort();
  const actual = readdirSync(directory).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `Expected exactly the three versioned installers; received: ${actual.join(', ')}`,
    );
  }
  return expected
    .map((name) => {
      const bytes = readFileSync(path.join(directory, name));
      if (!bytes.length) throw new Error(`Empty installer: ${name}`);
      return `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`;
    })
    .join('');
}

export function assertReleaseTarget(metadata) {
  if (!/^[a-f0-9]{40}$/.test(metadata.base) || !/^[a-f0-9]{40}$/.test(metadata.sha)) {
    throw new Error('Invalid release source revision.');
  }
  installerNames(metadata.version);
  if (metadata.tag !== `v${metadata.version}`) throw new Error('Release tag/version mismatch.');
  if (git('rev-parse', 'HEAD') !== metadata.sha || git('rev-parse', 'HEAD^') !== metadata.base) {
    throw new Error('Prepared release commit does not match its source.');
  }
  const changed = git('diff', '--name-only', `${metadata.base}..HEAD`).split('\n').sort();
  const allowed = [
    '.release-please-manifest.json',
    'CHANGELOG.md',
    'package-lock.json',
    'package.json',
  ].sort();
  if (JSON.stringify(changed) !== JSON.stringify(allowed))
    throw new Error('Unexpected release commit files.');
  for (const file of ['package.json', 'package-lock.json']) {
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    if (
      pkg.version !== metadata.version ||
      (pkg.packages && pkg.packages[''].version !== metadata.version)
    ) {
      throw new Error(`Version mismatch in ${file}`);
    }
  }
  if (JSON.parse(readFileSync('.release-please-manifest.json', 'utf8'))['.'] !== metadata.version) {
    throw new Error('Release manifest version mismatch.');
  }
}
