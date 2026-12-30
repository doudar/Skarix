import { createHash } from 'node:crypto';
import { openAsBlob, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { api, assertReleaseTarget, checksumInstallers, git } from './lib.mjs';

const { values } = parseArgs({
  options: { 'verify-only': { type: 'boolean' }, 'release-id': { type: 'string' } },
});
const verifyOnly = values['verify-only'];
const pinned = values['release-id'];
if (pinned !== undefined && (!/^[1-9]\d*$/.test(pinned) || !Number.isSafeInteger(Number(pinned))))
  throw new Error('Expected a positive numeric release ID.');
if (verifyOnly && !pinned) throw new Error('Verification requires --release-id ID.');

const prepared = process.env.PREPARED_DIR;
const assets = process.env.ASSETS_DIR;
const metadata = JSON.parse(readFileSync(path.join(prepared, 'metadata.json'), 'utf8'));
assertReleaseTarget(metadata);
const { sha, base, tag, version } = metadata;
const notes = readFileSync(path.join(prepared, 'notes.md'), 'utf8');
const repository = process.env.GITHUB_REPOSITORY;
if (!repository || !process.env.GH_TOKEN)
  throw new Error('Authenticated release access is required.');

// Hash the three original installer files. Generate the two small companion files
// in memory so the same directory can be verified and reused after a failure.
const checksums = checksumInstallers(assets, version);
const files = new Map();
for (const line of checksums.trimEnd().split('\n')) {
  const [hex, name] = line.split('  ');
  files.set(name, { body: await openAsBlob(path.join(assets, name)), digest: 'sha256:' + hex });
}
function addText(name, text) {
  files.set(name, {
    body: new Blob([text]),
    digest: 'sha256:' + createHash('sha256').update(text).digest('hex'),
  });
}
addText('SHA256SUMS.txt', checksums);
// Preserve the exact companion file when verifying a draft from the old workflow.
const buildInfo = metadata.pr
  ? `Pull request: https://github.com/${repository}/pull/${metadata.pr}\nSigned and notarized macOS app. Unsigned Windows and Linux installers.`
  : 'Unsigned installers.';
addText(
  'SOURCE.txt',
  `Repository: https://github.com/${repository}\nCommit: ${sha}\nCI source: ${base}\n${buildInfo}\n`,
);

async function list(route) {
  const items = [];
  for (let page = 1; ; page++) {
    const batch = await api(`${route}?per_page=100&page=${page}`);
    if (!Array.isArray(batch)) throw new Error(`Unexpected response listing ${route}.`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

async function readTag() {
  const ref = await api(`git/ref/tags/${tag}`, { allowMissing: true });
  if (ref && ref.object.sha !== sha) throw new Error('Existing tag points to a different commit.');
  return ref;
}

function checkDraft(release, id) {
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    release.id !== id ||
    release.tag_name !== tag ||
    release.target_commitish !== sha ||
    release.draft !== true ||
    release.prerelease !== false ||
    release.name !== tag ||
    release.body?.trimEnd() !== notes.trimEnd()
  )
    throw new Error(`Release ${id} does not match the prepared draft for ${tag} at ${sha}.`);
}

// GET releases/tags/{tag} only finds published releases. A failed upload can
// leave several drafts. Never guess between two that both contain files.
async function findRelease() {
  const matches = (await list('releases')).filter((release) => release.tag_name === tag);
  const published = matches.find((release) => release.draft === false);
  if (published) return { release: published };
  if (!matches.length) return {};
  const candidates = [];
  for (const release of matches) {
    checkDraft(release, release.id);
    const uploaded = await list(`releases/${release.id}/assets`);
    if (matches.length === 1 || uploaded.length) candidates.push({ release, uploaded });
  }
  if (candidates.length !== 1)
    throw new Error(
      `Ambiguous drafts for ${tag}: ${matches.map((r) => r.id).join(', ')}. Inspect them before continuing.`,
    );
  return candidates[0];
}

function missingFiles(uploaded) {
  const missing = new Map(files);
  for (const asset of uploaded) {
    const file = missing.get(asset.name);
    if (
      !file ||
      asset.state !== 'uploaded' ||
      asset.size !== file.body.size ||
      asset.digest !== file.digest
    )
      throw new Error(
        `Unexpected, duplicate or mismatched asset: ${asset.name}. No files will be replaced.`,
      );
    missing.delete(asset.name);
  }
  return missing;
}

async function pushVersion() {
  // Never move main backwards. If another merge landed, its queued run will
  // carry this tag's version and changelog forward onto the newer source.
  const compare = () => api(`compare/${base}...main?per_page=1`);
  const push = (...refs) =>
    git(
      '-c',
      'credential.helper=',
      '-c',
      'credential.helper=!gh auth git-credential',
      'push',
      '--atomic',
      'origin',
      ...refs,
      `${sha}:refs/tags/${tag}`,
    );
  const { status } = await compare();
  if (status === 'identical') {
    try {
      return push(`${sha}:refs/heads/main`);
    } catch (error) {
      // An intervening merge can reject the atomic push. Only retry the tag
      // when the original merge is still on main.
      if ((await compare()).status !== 'ahead') throw error;
    }
  } else if (status !== 'ahead') {
    throw new Error('Release source is no longer on main.');
  }
  console.log(`Main advanced. Tagging the tested version for ${base} without changing main.`);
  push();
}

async function publish() {
  const tagged = await readTag();
  let { release, uploaded = [] } = await findRelease();
  if (pinned && (!tagged || release?.id !== Number(pinned)))
    throw new Error(`Expected existing tag ${tag} and canonical release ${pinned}.`);
  if (release && !release.draft) {
    if (verifyOnly) throw new Error(`${tag} is already published, expected a draft.`);
    console.log(`${tag} is already published. Leaving its assets untouched.`);
    return;
  }
  if (!tagged) {
    if (release) throw new Error('Existing draft has no matching Git tag.');
    await pushVersion();
  }
  if (!release) {
    release = await api('releases', {
      method: 'POST',
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: sha,
        name: tag,
        body: notes,
        draft: true,
        prerelease: false,
      }),
    });
    checkDraft(release, release.id);
    uploaded = await list(`releases/${release.id}/assets`);
  }
  const id = release.id;
  const route = `releases/${id}`;
  const missing = missingFiles(uploaded);
  console.log(
    `Using draft ${id} for ${tag}. Verified ${files.size - missing.size} existing assets.`,
  );
  if (pinned && missing.size)
    throw new Error(`Pinned release ${id} is incomplete. No uploads allowed.`);
  for (const [name, file] of missing) {
    await api(`${route}/assets?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      upload: true,
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file.body,
    });
  }

  // Recheck mutable remote state after the potentially long installer uploads.
  const current = await findRelease();
  if (!current.release?.draft || current.release.id !== id)
    throw new Error(`Draft ${id} is no longer the canonical draft for ${tag}.`);
  if (missingFiles(current.uploaded).size)
    throw new Error(`Incomplete release assets for draft ${id}.`);
  if (!(await readTag())) throw new Error(`Tag ${tag} disappeared.`);
  checkDraft(await api(route), id);
  console.log(
    `Verified ${files.size} asset sizes and SHA-256 digests on draft ${id} for ${tag} at ${sha}.`,
  );
  if (verifyOnly) return;

  const published = await api(route, {
    method: 'PATCH',
    body: JSON.stringify({ draft: false, make_latest: 'legacy' }),
  });
  if (published.id !== id || published.tag_name !== tag || published.draft !== false)
    throw new Error(
      `Could not confirm publication of release ${id}. Check GitHub before retrying.`,
    );
  console.log(`Published https://github.com/${repository}/releases/tag/${tag}`);
}

await publish();
