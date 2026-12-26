# Beezers installers and downloads

Choose an installer on [beezers.io/downloads](https://beezers.io/downloads/). A running local host also serves [its own download page](http://127.0.0.1:4173/downloads/). Use a current Vulkan graphics driver. Browser players can join the same host as desktop players.

| Platform | File | Installation |
| --- | --- | --- |
| Windows 10 or 11, x86-64 | `Beezers-Windows-x64.exe` | Run the installer for the current user. Launch from Start. Remove it through Installed apps. |
| macOS 14 or later, Apple silicon | `Beezers-macOS-arm64.pkg` | Install Beezers into Applications. The renderer uses MoltenVK. |
| Linux, x86-64 | `Beezers-Linux-x64.run` | Run `sh Beezers-Linux-x64.run` as your own user, then open Beezers from Applications. Add `--uninstall` to remove it. |
| Ubuntu 24.04 or later, x86-64 | `Beezers-Linux-x64.deb` | Run `sudo apt install ./Beezers-Linux-x64.deb` for a system installation. Start with `beezers`. |
| Game server and website | `Beezers-Server.zip` | Extract the entire archive, open its Beezers folder and run `node Beezers.mjs` with Node.js 22.13 or newer. |

Choose one Linux installer. Both need Vulkan, SDL 2, GTK 3 and WebKitGTK 4.1. The [standalone Linux binary](../native/README.md) can run directly from the build folder. The desktop installers include the game runtime, artwork, shaders, desktop icon and local server. All sound recordings and their notices are bundled.

These builds are for testing. The Windows and macOS installers have no publisher signature. The macOS app has an ad hoc signature and has not been notarized. The OS may warn about or block them. Check the source of a download before running it. Compare its SHA-256 hash with the release's `SHA256SUMS`, using `Get-FileHash` on Windows, `shasum -a 256` on macOS or `sha256sum` on Linux. A matching checksum detects a damaged file and does not establish who published it.

Desktop version 2.4.2 and later check the [signed release manifest](UPDATES.md) at startup. The manifest signature covers the installer hashes. Windows and macOS may also require separate platform signing or approval.

## Try a nightly build

Use [Nightly downloads](https://beezers.io/downloads/?channel=nightly) for builds from the latest verified main branch. The page shows the UTC publication time, short commit, protocol, and a checksum list. Install **Beezers Nightly** alongside **Beezers**. The two apps keep separate preferences and installed mods. To update a nightly, install another nightly manually. For private multiplayer use the server archive from the same build. Stable remains the default download and the only automatic desktop update channel.

GitHub Actions schedules desktop builds at 07:17 UTC every day. Android and iOS have a [separate weekly build](../mobile/README.md#github-actions). Start an early nightly publication from **Actions → Beezers → Run workflow → nightly** or with the command below.

```sh
gh workflow run build.yml --ref main -f platforms=nightly
```

A complete set contains four desktop installers and the matching server. CI checks the build and installers before sending the signed manifest and files to the [nightly receiver](../deploy/lightsail/README.md#nightly-downloads). The last successful build stays available if a new run fails. Nightlies cannot update the stable manifest or restart the game host.

## Build and test a candidate

The [workflow](../.github/workflows/build.yml) checks pushes to main and pull requests. In **Actions → Beezers → Run workflow**, **desktop** builds the matching server, Linux, macOS and Windows packages. Select **all** to add the phone builds. With **candidate** enabled on the private repository this also prepares a draft release. A draft leaves the public download site unchanged. You can also run the workflow with the GitHub CLI.

```sh
gh workflow run build.yml --ref main -f platforms=desktop -f candidate=true
gh run list --workflow build.yml --limit 3
```

Use the run ID from the list with `gh run watch RUN_ID --exit-status`. The build validates maps and tests the game server, HTTPS proxy, isolated mail service and WebSocket connections. The native jobs exercise a Linux install, Windows install, upgrade and removal, and macOS package installation and startup. A startup check on a hosted runner does not test gameplay on that platform's GPU.

If GitHub reports an Actions budget block, check [Budgets and alerts](https://github.com/settings/billing/budgets) and the [included compute allowance](https://docs.github.com/en/billing/concepts/product-billing/github-actions#included-compute-usage-and-storage). Removing old artifacts only reduces storage. A blocked publication leaves the last successful download available. Start a new run when the budget permits, especially if the previous run was published manually.

For official private candidates, the workflow attaches the installers, server, requested phone archives, checksums and `Beezers-Downloads.tar.gz` directly to the `candidate-RUN_ID` draft. The draft exists during the build and can contain partial results. Check the workflow conclusion and [release verification record](VERIFICATION.md) before relying on the files. The archive contains a static download site. A standalone build without a draft uses the **download-page** Actions artifact.

Each [private draft transfer](../scripts/ci-transfer.mjs) checks the repository, draft ID, run and commit. The originating runner passes the verified file hashes through job outputs. Receiving runners check the hashes before extracting the shaders, running the Android app or signing desktop downloads. Public nightlies collect the four desktop installers and matching server from the same Actions run. Private nightlies use a temporary draft removed after successful publication. Pull requests run the [checks](../.github/actions/verify/action.yml) with read-only permissions.

To test the candidate download site independently, use a new directory.

```sh
gh release download candidate-RUN_ID -p Beezers-Downloads.tar.gz -D artifacts/candidate
mkdir -p artifacts/candidate/site
tar -xzf artifacts/candidate/Beezers-Downloads.tar.gz -C artifacts/candidate/site
(cd artifacts/candidate/site/downloads && sha256sum -c SHA256SUMS)
python3 -m http.server 8081 --bind 127.0.0.1 --directory artifacts/candidate/site
```

Visit [the preview](http://127.0.0.1:8081/). A standalone download page opens [the public game](https://beezers.io/) by default. A page served by the game itself links back to that host. For another host, set the GitHub Actions repository variable `BEEZERS_PLAY_URL` to its public HTTPS address before building. See the [promotion runbook](../deploy/lightsail/README.md) for installing a matching host and download page.

## Test the actual downloads together

On Linux x86-64, a machine with Vulkan, `dpkg-deb`, the desktop libraries above and Playwright Chromium can exercise the entire package path. Run this check only on trusted builds. It executes the binaries in the supplied directory as your current user. The test uses its own profile, loopback port and private outbox. It starts the zipped server, downloads the Debian package through that website, checks both hashes, verifies an account and creates a group. It then launches the extracted Vulkan client offscreen and joins it from the website to check public and direct chat.

```sh
npm ci
npx playwright install chromium
BEEZERS_RELEASES_DIR=artifacts/candidate/site/downloads npm run test:release
```

For a local build, omit `BEEZERS_RELEASES_DIR` to check `artifacts/releases`. Add `GPU=1 DEVICE=NVIDIA QUALITY=ultra VALIDATE=1` for the NVIDIA test path with Vulkan validation layers installed. Screenshots are written to `artifacts/checks/release`. The sample credentials and test mailbox are discarded on exit.

## Serve a release

* **On the game host**, place the individual release files, `manifest.json` and `SHA256SUMS` in `artifacts/releases` or point `BEEZERS_RELEASES_DIR` to their folder. Use the release manifest for the integrated page. Its default play link goes to that host. The static site's manifest has a different link because its parent redirects to the download page. The [Compose setup](../deploy/README.md) supports a read-only mount. Only published files belong in that directory.
* **On a separate web server**, extract the static tarball to a fresh directory. Check the hashes first, then switch the site to the new directory in one step. The site works under a path prefix.
* **On GitHub Pages**, configure Pages to use GitHub Actions and opt in with `BEEZERS_PAGES_ENABLED=true` only when the downloads should be visible to that site's audience. Repository visibility and Pages visibility may differ. A version tag matching `v` followed by the package version triggers release publication and optional Pages deployment. Manual test runs skip Pages. Keep repository credentials on the build service.

To check a local Linux build while an older release is still public, write both packages into a separate folder. This keeps the current download manifest and its checksums valid.

```sh
BEEZERS_RELEASES_DIR=artifacts/linux-check npm run native:installer
BEEZERS_RELEASES_DIR=artifacts/linux-check npm run test:installer
```

To create local packages on Linux, run `npm run native:installer` after the [native build](../native/README.md), then `npm run package` and `npm run downloads`. Check with `npm run test:installer` and `npm run test:downloads` after installing Playwright Chromium. To assemble a standalone release from all five prebuilt packages, use `npm run downloads -- --all --site`. This checks that every required package is present and generates hashes for both destinations.
