# Skarix website

The static website lives in `site/` and reads the README, Markdown guides and published releases from **doudar/Skarix**. It is separate from the Electron package.

## Build and preview

```sh
npm ci --prefix site
npm test --prefix site
npm run build --prefix site -- --offline
npm run preview --prefix site
```

Preview the default repository path at http://127.0.0.1:4174/Skarix/. Offline mode uses bundled changelog data and is for local review; published builds fetch current GitHub releases and exclude drafts/prereleases.

Defaults are `SITE_ORIGIN=https://doudar.github.io` and `SITE_BASE_PATH=/Skarix/`. Override both for another destination. This change does not enable Pages, change DNS, or deploy a website. Skarix CI builds an offline preview artifact; the inherited automatic Pages workflow has been removed. A maintainer must separately review and configure deployment before publishing.

## Sources of truth

- Introduction, feature table and workflow: README.md.
- Guides: docs/*.md, CONTRIBUTING.md and SECURITY.md.
- Release downloads: published doudar/Skarix assets.
- Branding: public/favicon.svg and docs/assets/skarix-home.png.

The footer credits CriProx, Chris Engle and the original contributors. Historical release notes retain their original content.

The header, footer and favicon use the Aurora badge shared with the app. Regenerate shared assets with `node --import tsx scripts/generate-brand.ts` before rebuilding the website.

## Pull requests and releases

Every PR merged into `main` triggers a Skarix release after checks pass, including website and documentation changes. A release increments the patch version by default. A PR title starting with `feat:` or `feat(site):` increments the minor version. Marking a breaking change with `!` before the title's colon or a `BREAKING CHANGE:` footer in the PR description increments the major version. Website deployment remains separate.

For features that change the app, update `README.md` or a guide in `docs/`. A maintainer can apply the `documentation-not-needed` label when the feature needs no documentation changes. Website-only features pass this check without an app guide update.
