# Skarix automation

| Workflow                  | Trigger                       | Result |
| ------------------------- | ----------------------------- | ------ |
| Skarix CI                 | PR, main push, manual         | Three-platform tests and builds, website preview, documentation and workflow checks. Every PR merged into main gets a release. |
| Skarix code scanning      | PR, main push, weekly, manual | JavaScript/TypeScript CodeQL results |
| Skarix installer previews | Manual selected branch        | Unsigned installers with checksums and source revision |

## From a merge to a release

1. **Validate workflows** checks the release tools and workflows. On a push to `doudar/Skarix`'s `main`, it looks up the merged PR for that exact commit, including squash and rebase merges. Open PRs, direct pushes and manual checks do not publish.
2. Release Please prepares a local commit containing only the version files and changelog. Each PR contributes one release note from its title. The default bump is a patch, including website, documentation and CI changes. A `feat:` title bumps the minor version. A breaking title such as `feat!:` or a `BREAKING CHANGE:` footer in the PR description bumps the major version.
3. **Studio** tests and builds that commit once per platform. Its Windows and Linux jobs package the built app for x64. Its macOS job signs, notarizes and verifies the universal installer. Only that step receives Apple credentials. For ordinary checks, Studio verifies unpacked desktop apps.
4. **Publish verified installers** waits for every platform and the website checks. It downloads the three installers from this run, checks their names and sizes, and pushes the version commit and tag together. It adds `SHA256SUMS.txt` and `SOURCE.txt`, verifies the five uploads on a draft, then publishes it with the tag as its title. Only this job gets `contents: write`. The built-in token prevents the version push from triggering another release.

Main pushes share a [GitHub Actions queue](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency) with room for 100 pending runs. If a second PR merges during a build, the first run tags its tested version without moving `main`. The next run takes the version and changelog from the latest stable tag, even if its own source predates that tag. No job force-pushes the branch.

## Other checks

PR checks use `pull_request`. Installer previews disable publication and use read-only tokens. CodeQL's `security-events: write` permission is limited to its analysis job.

Windows CI also launches the actual application with disposable storage and closes it with AI access off and on (including an open local connection). The process must exit within 15 seconds and remove its AI connection file. The probe never opens a user's profile or sends printer/cutter operations.

CI and installer previews use the shared `artwork-test-fonts` action before running application tests. On Linux it installs DejaVu and Liberation fonts, refreshes the font cache, and sets `SKARIX_TEST_FONT` to select DejaVu Sans for the native canvas tests' Arial alias. Other platforms retain their normal fonts.

Actions are pinned to full commit hashes. CI verifies actionlint 1.7.12 against its published SHA-256. This version predates the `queue` key, so CI filters that specific diagnostic and checks `queue: max` in the workflow regression test.

## Recover an interrupted publication

Choose **Actions → Skarix CI → the original run → Re-run failed jobs**. The installer and version artifacts are retained for 14 days. If only publication failed, this retries just the publisher with the same files. Rebuilding a signed installer can change its digest. Rerunning an older workflow also retains that run's original code.

If a newer version has already shipped, CI refuses to prepare an older, untagged revision as a new update. Retry a failed build before merging more changes when possible.

The publisher looks up drafts in the authenticated release list. It checks the exact tag, target commit, title, release notes and draft status. When one matching draft has assets and the others are empty, it uses the populated draft. Multiple populated drafts, multiple empty drafts or conflicting metadata require manual review. No draft is deleted.

The normal publish job uploads only missing files by release ID. A file with the wrong size, state or SHA-256 digest stops publication, as does an unexpected or duplicate name. The publisher retries transient connection errors on reads up to twice. If a write loses its response, check GitHub's state before attempting recovery.

For a completed draft left by an older publisher, use Node 22 and the corrected publisher from a trusted checkout. Keep the original build artifacts.

1. Download `prepared-release` and the three `release-installer-*` archives from the same successful build jobs. Check each archive against its GitHub Actions artifact digest before extracting. Set `PREPARED_DIR` to the extracted prepared directory and `ASSETS_DIR` to a separate directory containing only the three extracted installers.
2. Verify `release.bundle` with Git and use a separate checkout at the exact `sha` in `metadata.json` as the working directory. Confirm the tag points to that commit. Set `GITHUB_REPOSITORY` and supply `GH_TOKEN` through the environment with access to the repository's drafts.
3. Run `node /path/to/corrected/.github/release-tools/publish.mjs --verify-only --release-id ID` with the numeric draft ID. This makes only GET requests. It verifies the three installers, the regenerated `SHA256SUMS.txt` and `SOURCE.txt` against GitHub's recorded sizes and digests. The archive digests and the extracted file digests are different.
4. After the maintainer approves publication of that specific ID, repeat the command without `--verify-only`, keeping `--release-id ID`. This mode repeats verification and can only publish that complete draft. It cannot push refs, create a release, upload files or replace assets. Confirm the published release and its downloads. Review any empty duplicate separately.

Run `npm ci --prefix .github/release-tools --ignore-scripts` and `npm test --prefix .github/release-tools` to exercise the publisher with local Git commits and a simulated GitHub API.
