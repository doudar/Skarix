import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertReleaseTarget, checksumInstallers, installerNames } from './lib.mjs';

function repository(t) {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'skarix-prepare-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  const git = (...args) => execFileSync('git', args, options).trim();
  const read = (file) => readFileSync(path.join(cwd, file), 'utf8');
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), content);
  };
  git('init', '-b', 'main');
  git('config', 'user.name', 'Release test');
  git('config', 'user.email', 'test@example.com');
  const pkg = { name: 'skarix', version: '0.23.0' };
  write('package.json', JSON.stringify(pkg));
  write('package-lock.json', JSON.stringify({ ...pkg, lockfileVersion: 3, packages: { '': pkg } }));
  write('.release-please-manifest.json', JSON.stringify({ '.': pkg.version }));
  write(
    'CHANGELOG.md',
    '# Changelog\n\n## [0.23.0](https://example.com) (2026-12-30)\n\n* Earlier notes\n',
  );
  write(
    'release-please-config.json',
    readFileSync(new URL('../../release-please-config.json', import.meta.url)),
  );
  git('add', '.');
  git('commit', '-m', 'chore(main): release 0.23.0');
  git('tag', 'v0.23.0');
  git('tag', 'v1.0.0-rc.1');

  function push(file) {
    write(file, file);
    git('add', file);
    git('commit', '-m', 'Merge pull request from contributor');
    return git('rev-parse', 'HEAD');
  }

  function prepare(base, pr, releasedTag) {
    git('checkout', '--detach', base);
    const output = mkdtempSync(path.join(cwd, '.git', 'run-'));
    const githubOutput = path.join(output, 'outputs');
    const script = fileURLToPath(new URL('./prepare.mjs', import.meta.url));
    const preload = new URL('./fixtures/pulls.mjs', import.meta.url).href;
    execFileSync(process.execPath, ['--import', preload, script], {
      ...options,
      env: {
        ...process.env,
        GITHUB_REPOSITORY: 'doudar/Skarix',
        GITHUB_SHA: base,
        GITHUB_OUTPUT: githubOutput,
        GH_TOKEN: 'fixture-token',
        PREPARED_DIR: output,
        FIXTURE: JSON.stringify({ pr, releasedTag }),
      },
    });
    const sha = git('rev-parse', 'HEAD');
    if (!existsSync(githubOutput)) {
      assert.equal(sha, base);
      assert.equal(existsSync(path.join(output, 'release.bundle')), false);
      return null;
    }
    assert.equal(readFileSync(githubOutput, 'utf8').trim(), `sha=${sha}`);
    const metadata = JSON.parse(readFileSync(path.join(output, 'metadata.json')));
    const { version } = metadata;
    assert.deepEqual(metadata, { base, sha, tag: `v${version}`, version, pr: pr.number });
    assert.equal(git('rev-parse', 'HEAD^'), base);
    assert.equal(git('bundle', 'list-heads', path.join(output, 'release.bundle')), `${sha} HEAD`);
    assert.equal(JSON.parse(read('package.json')).version, version);
    const lock = JSON.parse(read('package-lock.json'));
    assert.equal(lock.version, version);
    assert.equal(lock.packages[''].version, version);
    assert.equal(JSON.parse(read('.release-please-manifest.json'))['.'], version);
    const notes = readFileSync(path.join(output, 'notes.md'), 'utf8').trim();
    assert.ok(notes.startsWith(`## [${version}](`));
    assert.ok(notes.includes(`#${pr.number}`));
    const changelog = read('CHANGELOG.md');
    assert.ok(changelog.includes(notes));
    assert.ok(changelog.includes('Earlier notes'));
    return { ...metadata, notes, changelog };
  }
  return { git, push, prepare };
}

for (const [title, version, file, body] of [
  ['fix: preserve saved projects', '0.23.1', 'src/app.ts'],
  ['feat(print): add print layouts', '0.24.0', 'src/print.ts'],
  ['docs: clarify installation', '0.23.1', 'docs/INSTALLATION.md'],
  ['chore(site): refresh downloads', '0.23.1', 'site/build.mjs'],
  ['feat(site): add a gallery', '0.24.0', 'site/build.mjs'],
  ['Update screenshots', '0.23.1', 'docs/assets/screenshot.png'],
  ['feat(export)!: replace file format', '1.0.0', 'src/export.ts'],
  ['fix: revise defaults', '1.0.0', 'src/app.ts', 'Details\n\nBREAKING CHANGE: reset defaults'],
]) {
  test(`prepare ${version} for ${title}`, (t) => {
    const { push, prepare } = repository(t);
    const release = prepare(push(file), { number: 24, title, body });
    assert.equal(release.version, version);
    assert.ok(release.notes.includes(title.split(': ').at(-1)));
  });
}

test('queued merges each release their exact source and preserve the previous release notes', (t) => {
  const { git, push, prepare } = repository(t);
  // Both merges landed with 0.23.0 in package.json, before either installer finished.
  const first = push('.github/workflows/skarix-ci.yml');
  const second = push('docs/INSTALLATION.md');
  const ci = {
    number: 23,
    title: 'ci: resume interrupted releases without replacing verified installers',
  };
  const docs = { number: 24, title: 'docs: clarify installation' };
  const a = prepare(first, ci);
  assert.equal(a.tag, 'v0.23.1');
  assert.match(a.notes, /resume interrupted releases/);
  assert.doesNotMatch(a.notes, /clarify installation/);
  git('tag', a.tag, a.sha);
  const b = prepare(second, docs);
  assert.equal(b.tag, 'v0.23.2');
  assert.match(b.notes, /clarify installation/);
  assert.doesNotMatch(b.notes, /resume interrupted releases/);
  assert.ok(b.changelog.includes(a.notes));
  git('tag', b.tag, b.sha);
  assert.equal(prepare(first, ci, a.tag), null);
  assert.throws(() => prepare(second, docs), /Retry the original publish job/);
});

test('an untagged failed run cannot release older source above a newer tag', (t) => {
  const { git, push, prepare } = repository(t);
  const first = push('src/app.ts');
  const second = push('src/print.ts');
  const newer = prepare(second, { number: 25, title: 'feat: improve printing' });
  git('tag', newer.tag, newer.sha);
  assert.throws(
    () => prepare(first, { number: 24, title: 'fix: improve startup' }),
    /Refusing a stale release/,
  );
});

test('a direct push, open PR or merge onto another branch does not prepare a release', (t) => {
  const { push, prepare } = repository(t);
  assert.equal(prepare(push('README.md')), null);
});

test('release assets require all three matching, nonempty installers and verified SHA-256 hashes', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'skarix-assets-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const names = installerNames('1.2.3');
  assert.throws(() => checksumInstallers(directory, '1.2.3'), /exactly the three/);
  for (const name of names) writeFileSync(path.join(directory, name), name);
  const checksums = checksumInstallers(directory, '1.2.3');
  for (const name of names)
    assert.ok(checksums.includes(`${createHash('sha256').update(name).digest('hex')}  ${name}\n`));
  writeFileSync(path.join(directory, names[0]), '');
  assert.throws(() => checksumInstallers(directory, '1.2.3'), /Empty installer/);
  writeFileSync(path.join(directory, 'wrong-version.exe'), 'unexpected');
  assert.throws(() => checksumInstallers(directory, '1.2.3'), /exactly the three/);
  assert.throws(() => installerNames('1.2.3-rc.1'), /stable release version/);
});

test('release commit and bundle preserve the exact source and reject extra changes', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'skarix-commit-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = (...args) =>
    execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  run('init');
  run('config', 'user.name', 'Release test');
  run('config', 'user.email', 'test@example.com');
  writeFileSync(path.join(directory, 'base.txt'), 'source');
  run('add', '.');
  run('commit', '-m', 'fix: base');
  const base = run('rev-parse', 'HEAD');
  const version = '1.2.3';
  for (const file of ['package.json', 'package-lock.json'])
    writeFileSync(path.join(directory, file), JSON.stringify({ version }));
  writeFileSync(
    path.join(directory, '.release-please-manifest.json'),
    JSON.stringify({ '.': version }),
  );
  writeFileSync(path.join(directory, 'CHANGELOG.md'), 'notes');
  run('add', '.');
  run('commit', '-m', 'chore(main): release 1.2.3');
  const metadata = { base, sha: run('rev-parse', 'HEAD'), version, tag: `v${version}` };
  const cwd = process.cwd();
  try {
    process.chdir(directory);
    assertReleaseTarget(metadata);
    assert.throws(() => assertReleaseTarget({ ...metadata, tag: 'v1.2.4' }), /mismatch/);
    run('bundle', 'create', 'release.bundle', `${base}..HEAD`);
    assert.match(run('bundle', 'list-heads', 'release.bundle'), new RegExp(`${metadata.sha} HEAD`));
    writeFileSync(path.join(directory, 'unexpected.txt'), 'extra');
    run('add', 'unexpected.txt');
    run('commit', '--amend', '--no-edit');
    assert.throws(
      () => assertReleaseTarget({ ...metadata, sha: run('rev-parse', 'HEAD') }),
      /Unexpected release commit files/,
    );
  } finally {
    process.chdir(cwd);
  }
});
