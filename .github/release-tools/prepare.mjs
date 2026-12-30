import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Manifest } from 'release-please';
import { api, assertReleaseTarget, git } from './lib.mjs';

const base = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(base) || git('rev-parse', 'HEAD') !== base)
  throw new Error('Expected the exact main push revision.');

// A push gives us trusted main code and credentials even for a merged fork PR.
// Match the final SHA for merge, squash and rebase, never an open PR or a direct push.
async function mergedPullRequest() {
  for (const delay of [0, 2000, 5000]) {
    if (delay) await sleep(delay);
    const pulls = await api(`commits/${base}/pulls`);
    const pr = pulls.find(
      (p) => p.merged_at && p.base.ref === 'main' && p.merge_commit_sha === base,
    );
    if (pr) return pr;
  }
}

const pr = await mergedPullRequest();
if (!pr) {
  console.log('No merged PR for this push. Running checks only.');
  process.exit(0);
}

// A queued merge can predate the previous run's version commit. Use the latest
// stable tag for both version and changelog, even if main has moved on.
const tags = git(
  'for-each-ref',
  '--sort=-version:refname',
  '--format=%(refname:strip=2) %(parent) %(*parent)',
  'refs/tags/v*',
)
  .split('\n')
  .map((line) => line.split(/\s+/))
  .filter(([name]) => /^v\d+\.\d+\.\d+$/.test(name));
const existing = tags.find(([, parent]) => parent === base);
if (existing) {
  const release = await api(`releases/tags/${existing[0]}`, { allowMissing: true });
  if (!release || release.draft)
    throw new Error(
      `${existing[0]} already tagged. Retry the original publish job with its saved installers.`,
    );
  console.log(`PR #${pr.number} already released as ${existing[0]}.`);
  process.exit(0);
}
if (!tags.length) throw new Error('Expected the stable release tags in the checkout.');
const [[previousTag, previousSource]] = tags;
// A re-run of an old, failed build must never offer older code as a newer update.
if (previousSource && git('merge-base', previousSource, base) !== previousSource)
  throw new Error(`This merge predates the source of ${previousTag}. Refusing a stale release.`);
const previous = git('rev-parse', `${previousTag}^{commit}`);

// Feed Release Please one change per PR. This avoids counting both a merge
// commit and its children or including another PR that merged while we waited.
const title = pr.title.trim();
const match = /^(\w+)(?:\([^)]+\))?(!)?:\s+(.+)$/.exec(title);
const type = ['feat', 'fix', 'perf'].includes(match?.[1]) ? match[1] : 'change';
const breaking = match?.[2] || /^BREAKING[ -]CHANGE:\s+\S/m.test(pr.body ?? '');
const message = `${type}${breaking ? '!' : ''}: ${match?.[3] ?? title} (#${pr.number})`;
const [owner, repo] = process.env.GITHUB_REPOSITORY.split('/');
const source = {
  repository: { owner, repo, defaultBranch: 'main' },
  async getFileJson(file) {
    if (file === '.release-please-manifest.json') return { '.': previousTag.slice(1) };
    return JSON.parse(readFileSync(file, 'utf8'));
  },
  async *releaseIterator() {
    yield { tagName: previousTag, sha: previous };
  },
  async *mergeCommitIterator() {
    yield { sha: base, message, files: [] };
    yield { sha: previous };
  },
};
const manifest = await Manifest.fromManifest(source, base, undefined, undefined, {
  separatePullRequests: true,
});
const [candidate] = await manifest.buildPullRequests();
if (!candidate?.version) throw new Error(`No version generated for PR #${pr.number}.`);
const version = candidate.version.toString();
const files = [
  'package.json',
  'package-lock.json',
  '.release-please-manifest.json',
  'CHANGELOG.md',
];
for (const file of files) {
  const update = candidate.updates.find((entry) => entry.path === file);
  const content =
    file === 'CHANGELOG.md'
      ? git('show', `${previous}:${file}`) + '\n'
      : readFileSync(file, 'utf8');
  writeFileSync(file, update.updater.updateContent(content));
}

git('config', 'user.name', 'github-actions[bot]');
git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
git('add', '--', ...files);
git('commit', '-m', `chore(main): release ${version}`);
const sha = git('rev-parse', 'HEAD');
const metadata = { base, sha, version, tag: `v${version}`, pr: pr.number };
assertReleaseTarget(metadata);
const output = process.env.PREPARED_DIR;
mkdirSync(output, { recursive: true });
git('bundle', 'create', path.join(output, 'release.bundle'), `${base}..HEAD`);
writeFileSync(path.join(output, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n');
writeFileSync(path.join(output, 'notes.md'), candidate.body.releaseData[0].notes + '\n');
appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
console.log(`Prepared ${metadata.tag} for PR #${pr.number} at ${sha}.`);
