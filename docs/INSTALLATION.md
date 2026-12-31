# Install and run Skarix

Installers are available from [Skarix releases](https://github.com/doudar/Skarix/releases). The signing workflow described below applies to releases built after it is merged; it does not repair existing unsigned installers.

## Development

Install Node.js 22 or newer, clone [doudar/Skarix](https://github.com/doudar/Skarix), and run `npm ci` followed by `npm run desktop`. Use `npm run dev` for the browser preview. Desktop printing and device integrations require Electron.

## Packaging

Use `npm run package:windows`, `npm run package:mac`, or `npm run package:linux` on a suitable build host. Builds do not publish automatically. Local Mac builds and installer previews remain unsigned and are not suitable for validating Bluetooth permission or Keychain persistence across updates.

### Signed macOS releases

The signing step must print `Verified the signed, notarized universal app inside the release DMG.` before it can succeed. If a signing dependency exits early or abandons asynchronous work, the release wrapper fails the step rather than proceeding to upload a missing installer. A log naming `Apple Development` indicates the wrong certificate was selected; export the **Developer ID Application** certificate and its private key instead.

Skarix CI runs `node scripts/package-mac-release.cjs` on the app it just built and tested. This is the signing step of `npm run package:mac:release`. It requires a Developer ID Application certificate, enables hardened runtime, signs the app and its nested components, notarizes and staples the app, and signs the DMG. Before upload it mounts the finished DMG read-only and checks the contained app's signature across both architectures, bundle identifier, Apple team, Developer ID authority, hardened runtime, stapled notarization ticket and Gatekeeper acceptance. Missing credentials or a failed check blocks publication. Windows and Linux installers remain unsigned.

In **doudar/Skarix → Settings → Secrets and variables → Actions → Repository secrets**, configure:

| Secret | Value |
| --- | --- |
| `MAC_CSC_LINK` | Base64 encoding of a password-protected `.p12` export containing the Developer ID Application certificate **and its private key**. Use a Developer ID Application certificate, not Apple Development or a Mac App Store distribution certificate. |
| `MAC_CSC_KEY_PASSWORD` | Password used for that `.p12` export. |
| `APPLE_ID` | Apple account email authorized to notarize for the team. |
| `APPLE_APP_SPECIFIC_PASSWORD` | An app-specific password for that account, not its regular login password. |
| `APPLE_TEAM_ID` | Ten-character Apple Developer team identifier matching the signing certificate. |

Export the certificate and private key from Keychain Access, then encode the `.p12` as one line before storing it as the secret. Keep the export and password out of Git and chat. GitHub maps `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` to electron-builder's `CSC_LINK` / `CSC_KEY_PASSWORD`; credentials are exposed only to the Mac release step, never preview or pull-request builds. Use the same team and app identifier (`com.skarix.studio`) across releases so macOS can recognize updates. See [electron-builder signing](https://www.electron.build/v26/docs/mac/) and [notarization](https://www.electron.build/v26/docs/features/code-signing/notarization/).

After configuring secrets, merge the change through normal CI. Release Please prepares the version and changelog automatically. If notarization fails, resolve the issue and rerun the failed jobs in **Skarix CI**. See [release recovery](CI.md#recover-an-interrupted-publication) if publication fails after signing.

Release packaging pins electron-builder 26.16.1, which fixes temporary signing-keychain password handling. Earlier 26.15.3 builds could import the certificate successfully and then fail at `security set-key-partition-list` with `SecKeychainUnlock`: they incorrectly supplied the certificate export password instead of the temporary keychain password. For that failure, build the updated revision rather than changing the certificate or notarization secrets. Rerunning a workflow on the old revision retains its old lockfile.

For an upgrade from an unsigned build with a stale Bluetooth permission, quit Skarix, install the signed app in `/Applications`, then, if necessary, run `tccutil reset BluetoothAlways com.skarix.studio`. Reopen Skarix and allow Bluetooth when prompted. This resets only Skarix's Bluetooth permission. Validate a real BLE connection, Keychain save/reload, and a subsequent signed update before claiming hardware or permission persistence is verified.

## First launch and existing data

Fresh profiles show Home and an editable Skarix sticker. An existing draft takes precedence, including a blank draft. **Meet Skarix** is also available as an explicit new-project action.

The app reuses an existing Skarix, CriProx, or criprox user-data directory, in that order. Existing drafts, recent projects, and settings are migrated automatically when read. New exports and MCP configuration use Skarix names. Windows keeps its existing installer upgrade identity. The macOS app identifier is now `com.skarix.studio`; macOS may request Bluetooth permission again after this upgrade. User project files are not moved or deleted.

Open prior sticker/design JSON files normally. Expand **Preserved legacy projects** on Home to export legacy card project copies or open their original folder. **Export last autosaved card draft** recovers the latest card edits from the old workspace even when they were never saved in Recents or the library; exporting does not alter that stored draft. Use CriProx to edit that legacy format. Reopening **Meet Skarix** creates a distinct starter and preserves your customized starter in Recents.

## Updates and offline work

The desktop app checks [Skarix releases](https://github.com/doudar/Skarix/releases) for a newer stable version at startup, every 15 minutes and when you return to the app if the last check is more than 15 minutes old. Choose **Settings → Updates → Check now** to refresh at any time.

1. On **Home**, choose **Release notes** to see what changed or **Download update** to get the installer for your computer. If a verified installer is unavailable, **View release on GitHub** shows the manual download options.
2. Keep working while Skarix downloads and verifies the file. Click the progress indicator in the header to see details, cancel or retry. If you restart Skarix, it can reuse a completed download after checking it against the latest release online.
3. Finish any artwork edits, printing or cutting. When you're ready, choose the action for your computer on **Home** or in **Settings → Updates**. Skarix saves a local copy of your draft, checks the file again and closes after the update opens.

| Computer | Finish the update |
| --- | --- |
| Windows | Choose **Install update** and follow the installer prompts. |
| macOS | Choose **Open disk image**, drag Skarix to Applications and choose **Replace**. |
| Linux | Choose **Save and launch**, then select a permanent location for the new AppImage. Cancel the save dialog to stay on the current version. |

If a check fails, choose **Retry** on Home or **Check now** in Settings when you're back online. A failed refresh leaves a verified download ready to open in the same session. Local artwork, editing and exports work offline. Save portable project files regularly as backups.

## Test installers from a branch

After the workflow reaches main, use **Actions → Skarix installer previews → Run workflow** and select the branch to build. Download the platform artifact after the run completes. Each artifact includes SHA256SUMS.txt and SOURCE.txt identifying the exact commit. Previews expire after 14 days and are not published releases.

## Simulate an update locally

Run `npm run desktop:updates` in a development checkout. The isolated simulation uses an 8 MB fixture and verifies download progress, cancellation, checksums and installer handoff without launching an installer. Add `-- --scenario=checksum-failure`, `network-failure`, or `up-to-date` to exercise those cases.

## Design Space compatibility for direct cutting

Skarix creates artwork, marked print PDFs and matching cut jobs without Design Space. To connect directly to a Cricut cutter, Skarix needs the **Bifrost** engine and **DeviceIO** helper from a local Design Space installation. Bifrost prepares the machine instructions and DeviceIO communicates with the cutter.

Windows and macOS use the same compatibility check. All four engine files must exactly match one of the sets verified in Design Space **10.8.81** or **10.16.114**. The app and installer version numbers can differ. An update that keeps those files unchanged remains compatible. If Skarix reports an unverified engine, direct connections are blocked. Check **Settings → Updates** for a Skarix release that supports the new engine.

After a Design Space update, Skarix can try your saved key for the same cutter model under the same Windows or macOS user account. Every connection still requires successful authentication. If Skarix asks for setup again, sign in to Design Space, connect the selected cutter there, then quit Design Space before reconnecting in Skarix. See the [print and cut guide](CRICUT-WORKFLOW.md) for each model’s workflow.

## macOS cutter connection

Direct cutting on macOS is limited to **Explore 5 over Bluetooth LE**. Install Design Space in `/Applications` or your user Applications folder. Quit Design Space and other apps using the cutter, then select Explore 5 and Bluetooth LE inside Skarix. Do not pair Explore 5 through system Bluetooth settings. Allow Bluetooth access when macOS requests it. Initialization waits up to five seconds for the controller. **Cancel connection** releases the attempt. The helper cannot reliably distinguish disabled Bluetooth from denied permission.

Skarix includes a Bluetooth usage description. Signed releases use hardened runtime without App Sandbox. Adopting App Sandbox would also require a Bluetooth entitlement. The saved-key store uses Electron safeStorage with macOS Keychain. The release checks verify signing and notarization, but permission attribution to the packaged app/helper, Keychain denial and update behavior still need hardware testing.

Explore 5 Bluetooth connection and cutting were physically tested on macOS with the engine from Design Space 10.8.81. The 10.16.114 engine has passed offline checks on Windows and still needs hardware testing on both platforms.

The installed application uses the Aurora rounded-square icon with mint and coral chevrons. **Meet Skarix** opens the matching editable logo project.

The MCP server identifies itself as **skarix-design**. Copy the updated **skarix** configuration from Settings → AI design into your MCP client and remove the previous server entry to avoid duplicates. Skarix remembers whether you started or stopped access: leaving it on automatically starts the server when the editor opens in a later session. Closing the app stops the server without clearing that preference. The copied configuration remains reusable across sessions; choose **Stop AI design access** to disable future automatic starts. See [AI setup](AI-DESIGN-MCP.md).
