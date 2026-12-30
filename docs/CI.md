# Skarix automation

The independent repository uses four workflows written for the studio:

| Workflow                  | Trigger                       | Result                                                                                                                        |
| ------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Skarix CI                 | PR, main push, manual         | Tests, renderer preservation checks, three-platform build/package validation, website preview, documentation gate, actionlint |
| Skarix code scanning      | PR, main push, weekly, manual | JavaScript/TypeScript CodeQL results                                                                                          |
| Skarix installer previews | Manual selected branch        | Unsigned Windows x64, macOS universal and Linux x64 artifacts with hashes and exact source commit                             |
| Release                   | Successful main CI, manual main | Prepare a tested version, build all three installers, then publish the complete release                                    |

PRs use pull_request rather than pull_request_target. Installer previews disable publication and use read-only tokens. Release publishing waits for successful installers on all three platforms; Apple signing secrets are scoped to the macOS release signing step. CodeQL's security-events write permission is limited to its analysis job; fork PR token restrictions remain enforced by GitHub.

Windows CI also launches the actual application with disposable storage and closes it with AI access off and on (including an open local connection). The process must exit within 15 seconds and remove its AI connection file. The probe never opens a user's profile or sends printer/cutter operations.

CI, release installers and installer previews all use the shared `artwork-test-fonts` action before running application tests. On Linux it installs DejaVu and Liberation fonts, refreshes the font cache, and sets `SKARIX_TEST_FONT` to select DejaVu Sans for the native canvas tests' Arial alias. This keeps visible-text assertions independent of the hosted runner's fallback font matching. Other platforms retain their normal fonts. A regression check verifies that all three workflows prepare fonts before testing the app.

Actions are pinned to full commit hashes. actionlint 1.7.12 is downloaded from its official release and verified against its published SHA-256 before execution. Jobs have bounded timeouts and CI cancels superseded runs.

Release Please generates version files and release notes from the exact successful main CI revision. The release workflow publishes only after every installer succeeds. Rerunning an old failed workflow retains its old configuration. If publication failed after the installers were built, check the draft and the original artifacts before starting another run.

## Recover an interrupted publication

The publisher looks up drafts in the authenticated release list. It checks the exact tag, target commit, title, release notes and draft status. When one matching draft has assets and the others are empty, it uses the populated draft. Multiple populated drafts, multiple empty drafts or conflicting metadata require manual review. No draft is deleted.

The normal publish job uploads only missing files by release ID. A file with the wrong size, state or SHA-256 digest stops publication, as does an unexpected or duplicate name. The publisher retries transient connection errors on reads up to twice. If a write loses its response, check GitHub's state before attempting recovery.

For a completed draft left by an older publisher, use Node 22 and the corrected publisher from a trusted checkout. Keep the original build artifacts. Rebuilding a signed installer may change its digest.

1. Download `prepared-release` and the three `release-installer-*` archives from the same successful build jobs. Check each archive against its GitHub Actions artifact digest before extracting. Set `PREPARED_DIR` to the extracted prepared directory and `ASSETS_DIR` to a separate directory containing only the three extracted installers.
2. Verify `release.bundle` with Git and use a separate checkout at the exact `sha` in `metadata.json` as the working directory. Confirm the tag points to that commit. Set `GITHUB_REPOSITORY` and supply `GH_TOKEN` through the environment with access to the repository's drafts.
3. Run `node /path/to/corrected/.github/release-tools/publish.mjs --verify-only --release-id ID` with the numeric draft ID. This makes only GET requests. It verifies the three installers, the regenerated `SHA256SUMS.txt` and `SOURCE.txt` against GitHub's recorded sizes and digests. The archive digests and the extracted file digests are different.
4. After the maintainer approves publication of that specific ID, repeat the command without `--verify-only`, keeping `--release-id ID`. This mode repeats verification and can only publish that complete draft. It cannot push refs, create a release, upload files or replace assets. Confirm the published release and its downloads. Review any empty duplicate separately.

Run `npm ci --prefix .github/release-tools --ignore-scripts` and `npm test --prefix .github/release-tools` to exercise the publisher with local Git commits and a simulated GitHub API.
