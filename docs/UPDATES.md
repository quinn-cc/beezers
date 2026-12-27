# Beezers updates

## Players

The Windows, macOS and Linux desktop menus check [Beezers downloads](https://beezers.io/downloads/) once on startup. If a newer release is available, choose **Update now** or **Later**. Downloading takes place only after you accept. You can cancel while the transfer is in progress. Settings and saved content are kept. Offline play still works. The update prompt waits until the main menu is visible.

| Build | What happens after you choose Update now |
| --- | --- |
| Windows x64 | Beezers opens the per-user setup wizard and closes so the installer can replace the running application. |
| macOS Apple silicon | The system Installer opens the package. Follow the macOS prompts. |
| Linux x64, portable binary or per-user installation | The game installs under `$XDG_DATA_HOME/beezers` or `~/.local/share/beezers` and relaunches. A loose copy in another folder stays where it was. Use the installed Applications shortcut next time. |
| Linux x64, Debian installation | The desktop’s package handler opens the Debian update. Approve it with your system package manager. |
| Android | Google Play determines availability for this installation. The app requests the [in-app update flow](https://developer.android.com/guide/playcore/in-app-updates/kotlin-java) or opens the Play listing. |
| iPhone | The app checks Apple's catalog for its bundle identifier and a newer compatible version. The update button opens the [App Store product page](https://developer.apple.com/documentation/storekit/skstoreproductviewcontroller). |

A copy older than 2.4.2 needs a one-time manual [desktop download](https://beezers.io/downloads/). The desktop argument `--no-update-check` skips the check for one launch. Command-line benchmarks, headless runs and direct match launchers do not open an update dialog. Web players get the current build on reload.

## Publishing

Before preparing a stable build, set a higher version with `npm version patch --no-git-tag-version` and commit both package files. Run `npm run check:upgrade` to compare the new version against the signed stable feed. Official desktop release candidates and version tags run this check before building installers. If the feed is unavailable, check the version again before publishing. A nightly build number has no effect on stable update prompts.

Only the official HTTPS download service supplies desktop updates. The client sends no game credentials. It uses fixed platform filenames and refuses redirects. It checks the [Ed25519 signature](https://nodejs.org/docs/latest-v22.x/api/crypto.html#cryptoverifyalgorithm-data-key-signature-callback) on the manifest, compares three numeric version components, then verifies the selected file’s byte count and SHA-256 before opening it. The private key never goes in a build. A mod or multiplayer host cannot pick a download server or installer.

The desktop client pins the [public key](../native/update-public.json). The GitHub Actions `desktop-updates` environment supplies `BEEZERS_UPDATE_SIGNING_KEY` only during distribution on `main` or a `v*` release tag. The job rejects a missing or mismatched key. Keep the offline backup private. For a local operator build, set `BEEZERS_UPDATE_SIGNING_KEY_FILE` to a protected Ed25519 PKCS#8 PEM file and run `node scripts/downloads.mjs --all --site --require-signature`. Normal local builds can create unsigned downloads for testing. They cannot trigger updates. A fork should package its own public key and change the fixed URL before distributing executables.

Publish the complete matching set of installers, checksums and the original signed `manifest.json` together. Rewriting a signed field breaks the signature. Run `npm run test:public -- https://beezers.io` on an idle deployment to check the feed, room list and a private match. OS publisher certificates and macOS notarization are separate from the update signature.

## Nightly channel

[Nightly builds](RELEASES.md#try-a-nightly-build) use a separate app identity and skip the startup update check. The nightly publishing key and the stable release key have different purposes. Clients only trust the pinned stable key for automatic updates.

## Phone release checks

Use an increasing build number and a new public version in the [phone release workflow](../mobile/README.md). An unsigned archive, local debug APK or unpublished store record cannot demonstrate the full store installation. Test Android with the same package and signing identity using [Google Play internal app sharing](https://developer.android.com/guide/playcore/in-app-updates/test). Test iPhone with an older installed version after the new version is available in the device's storefront. Verify accept, defer, launch offline and launch with the current version. The store handles installation on both platforms.

