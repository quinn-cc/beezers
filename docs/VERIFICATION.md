# Verification record

## Beezers 2.6.3 Windows startup

- The released 2.6.2 installer omitted `VCRUNTIME140.dll`, imported by SDL2 and the Windows keyring. With the system runtime unavailable, the installed renderer failed at the module stage before Vulkan initialization. In this test the error dialog appeared. The reported silent exit on another PC remains unconfirmed.
- A local x64 MinGW build under Wine 10 with software Vulkan rendered the menu after a clean install and an upgrade from 2.6.2. These checks cover fullscreen and windowed startup. Native Windows and the MSVC package still need verification.
- The [Windows installer test](../native/installers/test-windows.ps1) runs the [dependency check](../native/installers/test-windows-runtime.mjs) with the installed Node runtime before and after an upgrade. It checks the DLL paths in the running process so a globally installed runtime cannot hide a missing file. The [supervisor tests](../tests/native-issues.test.ts) cover early exits and a failed dialog helper.

## Beezers 2.5.2 local checks

- [Spawn prediction](../tests/local-launch.test.ts) covers delayed controls and the first shot after a respawn. [Scoring tests](../tests/point-flags.test.ts) exercise Fifty Point, Avenger and private Fifty Fifty messages with multiple real connections.
- [Browser checks](../scripts/browser.ts) follow the visible loading screen from the lobby to the arena. [Desktop tests](../native/check-input.py) query the actual system cursor during hover and drag.
- [Local BZW fixtures](../tests/bzw.test.ts) cover conversion, installation, a failed batch, public and local rules, height queries, portal links, texture data and UV coordinates.
- [WebGL](../scripts/graphics.ts) and [Vulkan](../native/terrain.ts) rendered the same ten Apocalypse viewpoints on a GeForce RTX 5080 Laptop GPU. The native client also ran a 120-frame game with validation enabled.
- [Account tests](../scripts/accounts.ts) exercise the six-digit code step, password confirmation and sign-in. Follow the [separate mail relay checks](../deploy/mail-relay/README.md#check-deployment) when publishing a release.

## Beezers 2.5.1 local checks

### Browser resolution

The [rendering test](../scripts/render-switch.ts) checks the WebGL drawing buffer and HUD against the display size across presets. It passed on Chromium, Firefox and WebKit. A separate Chromium session opened a fresh profile on Low at 1920 × 1080 CSS pixels and 2× density. Both the scene and HUD measured 3840 × 2160. Switching to 1.25× without resizing the window changed both to 2400 × 1350. The same session also matched 3360 × 2208 at 3× and 1920 × 1080 at 1×. A saved choice of High survived reload.

### Combat and sound

The [perimeter tests](../tests/shot-edges.test.ts) cover wall faces and posts, clear sky above the walls, the authored Apocalypse boundaries and tank containment. In a Wayland match, holding F for one second fired 30 machine gun rounds at two-tick intervals. The [audio test](../scripts/audio.ts) verified a shield absorption and a laser kill with only the positional melt sound. All 39 shipped recordings decoded.

### Low graphics

The [WebGL scene test](../scripts/graphics.ts) staged seven nearby explosions on Low. Two runs per version used 150 GPU timer samples each on a GeForce RTX 5080 Laptop GPU, Chromium and a 1440 × 810 viewport. The run order was 2.5.0, 2.5.1, 2.5.1, 2.5.0. Each version used its own game and content. These are GPU times for that scene. The browser animation clock stayed near 60 Hz.

| Version | Median GPU time | 95th percentile | Volume instances |
| --- | --- | --- | --- |
| 2.5.0 (`67cc84c`) | 15.43–15.45 ms | 16.30–16.60 ms | 7 |
| 2.5.1 | 1.08–1.17 ms | 1.84–1.97 ms | 0 |

Run `GPU=1 SKIP_PARTS=1 QUALITY=low WIDTH=1440 SCENES=stressPile FRAMES=150 npm run test:graphics` on each revision. The [Vulkan checks](../native/visuals.ts) start with no fire atlas loaded and then change quality during a pileup. On Low the cold scene contained eight fixed flags and one flat team flag. One explosion used three visible fire sheets, 14 sparks and six metal fragments. No skinned wreck was allocated. Returning to Ultra restored cloth animation and the volume pass.

### Desktop input

The [input probe](../native/ui-latency.ts) used Linux, X11 under Xvfb, 1280 × 720, Ultra and the default 60 FPS cap. Each median covers 24 key presses per version in two alternating runs. Timing ends at the first changed pixels, before monitor scanout.

| Action | Installed 2.5.0 | Initial 2.5.1 |
| --- | ---: | ---: |
| Open slash commands | 67.1 ms | 47.6 ms |
| Dismiss commands | 64.1 ms | 47.0 ms |
| Open Escape menu | 67.5 ms | 52.0 ms |
| Close Escape menu | 61.0 ms | 48.7 ms |

The hidden console flashed on the installed build in both runs. Both updated runs passed the hidden-console check. A separate Low run opened commands in 47.3 ms over nine samples. The [browser test](../scripts/commands.ts) also covered scrolling, wrapping, completion, keyboard isolation and mobile layout.

### High-DPI desktop menus

The second comparison used the previous 2.5.1 build (`f01b623`) and the updated client (`0ccbfe2`). Both ran at 2400 × 1350 on the same GeForce RTX 5080 Laptop GPU with Ultra graphics, the default 60 FPS cap and the software WebKit panel. Each ran with its matching local server. The [probe](../native/latency.py) sent real X11 input to a private Xvfb display and timed the first changed pixels in the affected control. Xvfb presentation and image readback add overhead. These results describe the test display and exclude monitor scanout.

| Action | Previous median | Updated median | Previous p95 | Updated p95 |
| --- | ---: | ---: | ---: | ---: |
| Switch tabs during a match | 194.1 ms | 96.6 ms | 259.9 ms | 122.2 ms |
| Switch tabs on the title screen | 98.5 ms | 45.1 ms | 130.0 ms | 55.1 ms |
| Open Settings from the title screen | 194.4 ms | 99.4 ms | 231.0 ms | 130.7 ms |
| Close Settings with Escape | 85.7 ms | 62.0 ms | 118.7 ms | 77.7 ms |
| Open the match menu with Escape | 152.7 ms | 102.7 ms | 188.4 ms | 148.1 ms |
| Resume with Escape | 145.9 ms | 101.1 ms | 200.7 ms | 123.1 ms |

The order was previous, updated, updated, previous. Each pass took ten samples per action. The table combines each pair of runs and uses the 19th sorted observation of 20 for p95. Reproduce with the [same probe in both checkouts](PACING.md#vulkan-menus-and-presentation).

```sh
for mode in tabs settings match-tabs escape
do
  BEEZERS_SOFTWARE_UI=1 UI_SIZE=2400x1350 MODE="$mode" SAMPLES=10 npm run test:ui-latency
done
```

### Wayland fractional scaling

A private GNOME Mutter session ran the packaged Linux client fullscreen at 2880 × 1800, 240 Hz and 150% scaling. Both builds used the same RTX 5080 Laptop GPU, Ultra, Vulkan Mailbox, 4× MSAA and the 60 FPS cap. A virtual pointer and keyboard triggered each action. A 60 Hz PipeWire crop measured the time to changed pixels, including capture overhead. These runs used a virtual monitor.

| Action | Samples per build | Median before scale fix (`0ccbfe2`) | Median after (`390d672`) |
| --- | ---: | ---: | ---: |
| Open Settings from Home | 20 | 112.4 ms | 42.5 ms |
| Return to Home with Escape | 20 | 78.8 ms | 32.9 ms |
| Switch Gameplay and Graphics tabs from Home | 40 | 52.7 ms | 39.0 ms |
| Switch the same tabs during a match | 32 | 64.9 ms | 43.7 ms |

The [scale fix](PACING.md#vulkan-menus-and-presentation) kept the layout at 1600 × 1000. Startup reported `panelPixelRatio: 1` at 125%, 150% and 200%. We checked click alignment at all three scales. The Windward Isle match with no bots had a median frame time of 16.67 ms and p95 of 16.97 ms. The final in-match tab p95 was 64.3 ms.

The title-screen tab capture sometimes missed a single redraw until the one-second idle refresh. This happened twice before and four times after the change. Those samples are included in the medians. The final capture p95 was 1,038 ms. On the same run the first Wayland frame callback arrived in 33.0 ms at the median, 40.5 ms at p95 and 44.3 ms at worst. A callback measures compositor progress and cannot establish physical display latency.

To check whether the game or the capture stalled, a separate run observed 56 tab switches through two simultaneous crops. The first captured every change within 48.3 ms (median 38.7 ms, p95 47.4 ms). The other missed four changes for over 105 ms. In those four cases the first crop showed the correct tab in 29.6–45.6 ms. A fresh third capture confirmed the same pixels before the game submitted another frame.

### Desktop lobby scale

At 2560 × 1600 and 133⅓% desktop scaling, the browser has a 1920 × 1200 logical viewport. The 2.6.2 Linux panel used the same viewport. We measured the first row in each list in drawable pixels after the fonts loaded.

| Screen | Linux 2.6.1 | Linux 2.6.2 | Chromium web |
| --- | ---: | ---: | ---: |
| Multiplayer | 94.69 | 64.39 | 64.38 |
| Mod Bank | 103.67 | 70.50 | 70.79 |

The [fullscreen test](../native/test.ts) checks that a 1:1 display keeps the same menu scale above 1600 × 900. The [Wayland installer test](../native/installers/test-linux.mjs) checks the embedded browser's pixel ratio against the window scale.

### Depth and vehicles

The [window test](../scripts/abbey-glass.ts) found zero missing glass samples and zero gaps on the same GPU at 120, 250, 340, 480 and 620 world units on Ashfall Abbey and Windward Isle. The [vehicle checks](../scripts/graphics/parts.ts) exercised all six hulls at two detail levels, including their mounted equipment and breakup. [Garage tests](../tests/garage.test.ts) verify the Sentry is reserved for bots and cannot be unlocked by a player.

### Package and startup checks

* The Linux installer and Debian package passed local checks. A browser and the packaged Vulkan client joined the same private match with the bundled server. The repackaged source includes the Caddy site configuration. All 600 tests passed from a clean source archive.
* With a 2.5.0 server already on the default port, the Linux and Windows clients each rendered a match on a separate 2.5.1 host. Both then joined 2.5.0 by explicit address. The older server stayed online throughout.
* The Windows upgrade from 2.5.0 used to leave six old JavaScript and CSS bundles totaling 1,800,994 bytes. The original fix passed clean install, reinstall and upgrade checks with 294 files. The refreshed installer passed the 295-file check, including all 35 sound files and 35 SPIR-V shaders. The test also checked shortcuts, the uninstall entry, profile preservation, upgrade and removal. The installed launcher rendered a 1280 × 720 Vulkan scene on Low.
* The Windows check used a local unsigned MinGW build and NSIS 3.10 under Wine 10 on Linux. Native Windows, publisher trust and the MSVC build still need separate verification.
* The Android debug APK entered Quick Play with an empty cache and airplane mode enabled on an Android 15 emulator. The test spawned a player, checked the HUD and touch controls, opened Settings and returned to the match menu. The APK and unsigned app bundle passed the 84-file content checks. Physical phones and store signing remain unverified.

## Beezers 2.5.0

The release uses protocol 15. Local checks used disposable identities and a simulated payment provider. The desktop rendering checks used Linux, Vulkan and an RTX 5080 Laptop GPU.

### Release verification on 17 December 2026

* [Stable 2.5.0](https://beezers.io/downloads/) and [Nightly 62.1](https://beezers.io/downloads/?channel=nightly) came from commit `67cc84c`. The server and desktop jobs passed in [the Stable run](https://github.com/quinn-cc/beezers/actions/runs/50172531231) and [the Nightly run](https://github.com/quinn-cc/beezers/actions/runs/50172535991). The operator finished signing and publishing both channels after the phone smoke tests timed out and the Actions budget blocked new jobs. The update manifest uses the pinned desktop key. Nightly publication uses a separate key.
* All ten public downloads matched the GitHub asset sizes and SHA-256 hashes. HTTP ranges returned the requested bytes. The four desktop targets accepted the update from 2.4.3, rejected a modified manifest and offered no repeat upgrade from 2.5.0. Both Linux packages played a match with a browser using their respective packaged servers.
* A temporary production match with 22 bots and two clients sustained 60.24 simulation ticks and 20.08 snapshots per second over the sample interval. The phone web bundle in Chromium joined a private match on the public host. A browser player saw the touch jump.
* The APK, Play bundle, iOS device archive and iPhone simulator ZIP matched all 83 game files. Both hosted phones reached the new spawn screen. Their tests still expected a countdown and an automatic spawn. The corrected probes in `8abc6d9` passed against the offline bundle in Chromium. The hosted rerun was budget-blocked. Store signing and physical device tests remain outstanding.

### Public worlds

* [Apocalypse](APOCALYPSE.md) matches the supplied source geometry. Collision tests cover the rooftop routes, raised flags, shots and one-way gates. A 20-second loopback run with 40 moving drivers and six observers sustained 1,200 simulation ticks. Each connection received 20 snapshots per second. The 95th percentile room step, including compression and broadcast, was 2.52 ms on the development machine.
* [Admission tests](../tests/worlds.test.ts) fill all four public rooms simultaneously with 40 drivers and ten observers per room, reject an extra driver, and check team limits. A separate test checks the private observer limit.
* A separate 45-second loopback run used the production heap limit, 160 moving drivers and 40 observers across the same four rooms. All 200 connections stayed open. Each room sustained 60 ticks per second and each client received 20 snapshots per second. The peak resident host memory was 163 MiB.
* The [Ashfall Abbey depth test](../scripts/abbey-glass.ts) samples 100 camera positions. It measured no gaps or lost glass on the NVIDIA GPU. The worst glass loss on SwiftShader was 0.031%. Seven native Vulkan views passed validation.

### From submission to a running mod

The [marketplace test](../scripts/marketplace.ts) exercises the free directory, verified author, site owner and a separate reviewer. It downloads Afterglow, checks that the pending file stays private, displays the submitted script, inspects all three images, plays the sound and approves the release. It browses the published version at four viewport sizes and checks revocation and reviewer removal. The browser downloads the approved file once. The optional WebView test repeats this check. The host applies a turn multiplier of 1.5 and a five-second decoy lifetime. The pilot receives Aurora Prism, sees its artwork in the HUD and jumps to trigger the decoy.

The [deployment test](../scripts/deployment.mjs) runs a disposable HTTPS site, email fixture, SQLite store and game server. It checks the package digest, protects the pending download, requires an independent reviewer and restores the same release after restart. [Room tests](../tests/marketplace.test.ts) also cover revocation during team selection.

### Controls, cosmetics and rendering

* A clean desktop profile opened **Beezers - 2.5.0** fullscreen. F1 switched to a window. Launching again restored the window, and a one-time fullscreen override left the saved preference intact.
* [Garage tests](../tests/garage.test.ts) compare movement, shot origins and hit boundaries across all five models. The [export test](../scripts/models.ts) also compares the size of each exported supporter model with the free chassis along all three axes. The largest observed difference was under 8%.
* A 14-second uncapped browser sample with 24 pilots at 1600 × 900 on High measured 238.54 draws per second. The 95th percentile interval was 6.7 ms, with two intervals above 25 ms. The default cap is 60 FPS.
* The [desktop UI test](../native/ui-latency.ts) recorded a median console response of 30.81 ms and a 95th percentile of 44.06 ms across 20 samples with the default cap. This measures the application, excluding the physical input device and monitor.

## Beezers 2.4.3

### Input to first draw

[Browser latency test](../scripts/trigger-latency.ts) measured from the keyboard event in Chromium to the end of the first game draw containing that shot. The acknowledgement column measures when a draw first had a matching host sequence. These are measurements of the application, excluding compositor and monitor latency. The two network columns show delays inserted by the test on top of the ordinary browser, WebSocket and host work.

| Added outbound | Added inbound | Key | First draw | Host acknowledgement |
| ---: | ---: | --- | ---: | ---: |
| 90 ms | 140 ms | F | 11.5 ms | 358.7 ms |
| 90 ms | 140 ms | E | 16.0 ms | 331.4 ms |
| 310 ms | 390 ms | F | 14.1 ms | 810.6 ms |
| 310 ms | 390 ms | E | 15.2 ms | 830.8 ms |

All four presses appeared on the first draw, spent a slot, produced a single fire cue and kept the same visual ID. The [Vulkan test](../native/test.ts) held the native input on the host before it could reach the match. A swapchain capture showed the white center of the shot while the host still had zero projectiles. Releasing those inputs created one confirmed projectile. Browser and Vulkan pilots scored, restarted, dropped a flag inside a timing window after a Dimension Door warp and completed the match on an RTX 5080 Laptop GPU.

### Motion under delay

[The stopping test](../scripts/release-motion.ts) covered 42,336 releases in 1,512 runs from 48 to 360 Hz. It recorded zero backward motion, reverse turning or subsequent drift and zero final separation between the host and stopped cockpit. [The regression suite](../tests/local-launch.test.ts) also covers airborne movement, delayed speed changes, held fire, charged slots, missed event frames, surface reflections, guided turns, server placements and older hosts. The browser audio test suspended the output device, delayed resume by 80 ms and checked for a single shot cue. It verified all 34 recordings with both the installed and bundled sound paths.

## Beezers 2.4.2

### Highcross and Ashfall Abbey

The [navigation test](../tests/crossings.test.ts) checks the routes to the raised bases and ground objectives. `npm run test:arenas` selects each world in the browser, checks the available teams and every power type, and exercises the radar and headlights. The 24-seat soak completed 3,600 simulated seconds with 720 joins and 23 rounds across ten maps.

The desktop comparison ran three times per map at 1920 × 1080 on an RTX 5080 Laptop GPU. Both clients used Auto quality, uncapped rendering and the full HUD. Highcross placed the driver on a viaduct 28 units above the meadow. Ashfall Abbey placed the driver on the ground facing the lit courtyard. Three other tanks held their positions in both scenes.

| Scene | Timing source | Median interval | 95th percentile |
| --- | --- | ---: | ---: |
| Highcross | Vulkan frame loop | 2.22–2.25 ms | 3.18–3.24 ms |
| Highcross | Chromium animation callbacks | 4.6–4.8 ms | 7.8 ms |
| Ashfall Abbey | Vulkan frame loop | 2.45–2.48 ms | 3.43–3.48 ms |
| Ashfall Abbey | Chromium animation callbacks | 4.9–5.1 ms | 8.3–8.9 ms |

These ranges describe the application intervals in the stationary scenes. They exclude display latency, active combat and network jitter. Use [the comparison script](../scripts/desktop-cadence.ts) with the same GPU on both clients. On the Linux test laptop, SDL used X11 to get matching pixel dimensions at the desktop's fractional scale.

```sh
export DEVICE=NVIDIA GPU=1 SDL_VIDEODRIVER=x11
MAP=highcross node --import tsx scripts/desktop-cadence.ts
MAP=ashfall node --import tsx scripts/desktop-cadence.ts
```

Each report and its two cockpit captures are in `artifacts/checks/desktop-cadence-<map>/`. To reproduce the map previews in the README, run these commands after building the native renderer.

```sh
WIDTH=1120 SHADOW=4096 MAP=highcross SCENES=cross-viaduct npm run test:vulkan:terrain
WIDTH=1120 SHADOW=4096 MAP=ashfall SCENES=court npm run test:vulkan:terrain
```

### Feedback, observers and mods

The [browser accounts test](../scripts/accounts.ts) posts a feature request and a bug in a disposable community, checks replies, changes status as an administrator and filters the results at phone width. The [observer test](../scripts/browser.ts) follows the leader, pins a cockpit from each scoreboard and checks the separate white observer list. The [mod test](../scripts/mods.ts) checks explicit browser consent, joining a modded room by code and reusing the download after reloading. It also checks file verification, uninstallation and private games. The [offline test](../scripts/site/smoke.ts) checks bundled pack hashes and spawns in a modded world.

## Beezers 2.4.1

The download button, pilot name, sign-in, community links, tank selector and Controls button share the main menu. A window exactly as wide as it was tall could apply two different layouts at once. On compact landscape screens the tank selector could cover Controls. After the layout fixes, Chromium, Firefox and WebKit each passed 1,108 viewport checks using a 16-character pilot name and a four-digit connection time. The checks looked for overlapping controls and controls outside the window. The [download regression test](../scripts/test-downloads.ts) exercises eight representative sizes, follows the link with Enter and verifies the served files. The Linux build runs it before uploading the installers.

The download link keeps its full accessible name when the button collapses. In Chromium with the game artwork and fonts loaded, both lines on the desktop button had over 11:1 contrast. The download page headline, version and paragraph each exceeded 6:1 across 32 widths from 320 to 3440 CSS pixels.

The [Android emulator](https://github.com/quinn-cc/beezers/actions/runs/49632574099/job/152859180573) and [iPhone simulator](https://github.com/quinn-cc/beezers/actions/runs/49632574099/job/152857394335) reached the offline cockpit with a visible touch stick and an advancing clock. On the slow Android runner the first load took almost four minutes with software rendering. This tests startup and recovery. We haven't measured physical phone performance. Both platforms passed the same 79 file hash checks.

Offline Quick Play now holds the first game tick until the cockpit paints. A [regression test](../tests/lobby.test.ts) checks that a 35-second warmup preserves the offline seat, that the same silence disconnects a multiplayer client and that an abandoned start expires. All 397 tests passed. A separate browser test delayed the local welcome message by 36.6 seconds in both Chromium and WebKit. Both resumed play.

### Reproduce the desktop comparison

Use a Linux graphics session with the [native client](../native/README.md) and web assets built from the same revision. The [comparison script](../scripts/desktop-cadence.ts) runs a hidden Vulkan window, closes it, then measures Chromium in a second match on a temporary loopback server. Each run uses the same camera and three stationary opponents on Windward Isle, with the full HUD and Auto quality at 1920 × 1080.

```sh
npx playwright install chromium
node --import tsx scripts/desktop-cadence.ts
```

Set `BIN` to use an installed Beezers executable. On the NVIDIA laptop we prefixed the command with `DEVICE=NVIDIA GPU=1 SDL_VIDEODRIVER=x11`. Inspect `native.png`, `web.png` and `report.json` in `artifacts/checks/desktop-cadence` after each run. Check the framing, device names and present mode before comparing intervals. Drivers may cap the rate even when the application requests uncapped rendering.

In three trials of this patch on the RTX 5080 Laptop GPU, native loop intervals had medians of 2.11–2.12 ms and p95 values of 3.76–3.87 ms with ray queries and 4× MSAA. Chromium callback intervals had medians of 4.5–4.6 ms and p95 values of 7.6–8.0 ms. A repeat with the checked-in script measured 1.95 ms and 3.7 ms at the median respectively. These are application timings on one machine. They exclude input and display latency.

## Beezers 2.4

* The test suite passed 396 checks. Each of the seven maps provides all 36 powers. Automated play covered all 35 map and mode combinations for both Ace and Neural. [Bot evaluation and caveats](BOT-RESULTS.md).
* A local 24-seat match with two scripted clients and 22 Neural drivers sustained 60 ticks and 20 snapshots per second over 15 seconds. The host measured 2.25 ms p95 loopback latency on the development laptop. These figures measure local simulation and networking.
* Browser tests covered mod consent, a corrupted download, reuse, uninstallation, creating and sharing a private match, and a confirmed handoff to another operator without forwarding a session. The support flow used a local Stripe fixture. The container test verified HTTPS, private SMTP, group and forum access, restart persistence and two WebSocket clients behind Caddy.
* Browser and Vulkan captures checked the view through the Windward and Scarwall gates. The Vulkan image test changed only a destination driver and verified that the gate changed. Both ray queries and the raster fallback passed validation. The Linux runtime passed standalone launch, upgrade and recovery checks.
* The playback clock now counts only the most recent timing sample in each burst. The regression test models eight queued snapshots across display rates from 30 to 240 Hz. On the RTX 5080 Laptop GPU, three 1,920 × 1,080 Chromium runs with delayed sky loading each captured 641 frames. Test-tab stalls of 0, 235 and 500 ms occurred before the 1.15-second settling window. During measurement, p95 frame intervals were 16.8, 16.7 and 16.7 ms. The p95 absolute speed errors for a remote tank driving at 20 units per second were 0.049, 0.082 and 0.074 units per second. No local driving hitches or ground jumps were recorded. Reproduce the delayed case with `STARTUP_STALL_MS=500 QUALITY=ultra WIDTH=1920 DELAY_SKY=1 GPU=1 npm run test:cadence`.
* The packaged server returned the expected SHA-256 for all 34 WAVs and both license files. Sound also worked with local file discovery disabled.

### Desktop download performance

Three uncapped runs used one RTX 5080 Laptop GPU with Auto quality on Linux. Each renderer drew the Windward Isle cockpit, full HUD and three stationary opponents from the same position at 1920 × 1080. The native client used a hidden X11 window with immediate presentation, 4× MSAA and Vulkan ray queries. Playwright used GPU-accelerated Chromium with browser frame limiting disabled. The clients ran separately against a temporary local server.

| Interval across three runs | Median | 95th percentile |
| --- | ---: | ---: |
| Native render loop | 1.94 ms | 2.73–2.75 ms |
| Chromium animation callback | 3.7–3.8 ms | 6.1–6.5 ms |

These intervals measure the application loops after startup. They exclude physical display latency and do not predict the performance of other devices. Vulkan recorded 4,400 to 4,700 frames per run with its first 60 excluded. Chromium recorded 2,637 to 2,680 callbacks over 10.5 seconds per run. Both clients rendered the same output pixel count. Ultra uses a larger internal resolution in the browser and was excluded from the comparison.

### Public release on December 15, 2026

[Build 49621713381](https://github.com/quinn-cc/beezers/actions/runs/49621713381) produced the desktop installers and server from `8ef4823`. The desktop jobs and distribution passed. The phone checks in that run failed and were handled separately. The five [public downloads](https://beezers.io/downloads/) matched the SHA-256 digests in the private release draft and the [published checksums](https://beezers.io/downloads/SHA256SUMS). All 154 files in the server ZIP matched the local build. The installers are unsigned.

* The [public host check](../scripts/host-smoke.ts) used the 2 GB Lightsail server in Northern Virginia. In a 15-second private match, two WebSocket clients and 22 Neural bots averaged 60.00 simulation ticks and 20.00 snapshots per second. The check verified both public rooms, the Moonrise pack, all 34 WAV hashes, the license files and the active SES delivery setting.
* Chromium and a Vulkan client extracted from the public Debian package joined another private match with four Neural bots. Each player's steering appeared in the server snapshots. Over 22 seconds after warm-up, Chromium received 440 snapshots. The median and p95 round-trip times from this laptop were 11 and 24 ms. Its 1,320 animation intervals had a median of 16.7 ms and a p95 of 16.8 ms. The Vulkan validation layer reported no warnings or errors.
* The [download test](../scripts/test-downloads.ts) checked layout, installer choice, HTTP range support, sizes and digests. A separate browser check of the live site exercised the download button, the five links, registration, community and disabled checkout on desktop and phone layouts. The [ChatGPT Site](https://skytreads.sarevok222.chatgpt.site/) links to the same installers.
* The [phone crossplay check](../scripts/phone-public.ts) used the 79 packaged files in Chromium with touch events. It fetched the public room and mod lists, canceled the Night Shift prompt without downloading a pack and created a private match. A second browser joined by code and saw the touch player's jump and landing.

The [iPhone simulator](https://github.com/quinn-cc/beezers/actions/runs/49624036440/job/152826827307) and [Android emulator](https://github.com/quinn-cc/beezers/actions/runs/49626134224/job/152836625806) each ran an offline Quick Play match. The checks waited for a rendered cockpit, a visible touch stick and a running clock. Android used ANGLE on the hosted runner after the earlier GLES emulator process crashed. The APK, Play bundle, iOS simulator ZIP and device archive carried identical game files. A temporary test key exercised Play bundle signing. Physical devices, production signing and store submissions remain untested.

## Beezers 2.3

The [bot evaluation](BOT-RESULTS.md) reports the paired games, uncertainty and CPU timings. The [test methodology](BOTS.md) covers which player observations a controller may use.

* All 349 automated checks passed on Node.js 22.23.5. The seven-map simulation ran 21 rounds over 2,520 seconds of game time with 24 seats, checking 3,202,905 state conditions across all 33 powers.
* In an isolated deployment behind Caddy, a private mail service handled STARTTLS verification. Two clients shared a match over WSS. Sign-in persisted through a restart. A browser host admitted a verified Vulkan player through a shared admin group, then revoked access while the player was connected. The private mail service contained all test messages.
* A separate Linux loopback test ran the packaged server with a 304 MiB old-space limit on a Core Ultra 9 275HX. It added Quick Play rooms in stages from 1 to 24, rotating through the seven maps. Every room had one scripted WebSocket client and seven Neural bots. After five seconds of settling, the final ten-second sample had 60 ticks and 20 snapshots per second in the slowest room, 5.17 ms p95 client round-trip time and 161 MiB resident server memory at the end. This short desktop test cannot establish sustained AWS capacity.

### Public deployment on December 15, 2026

[Build 49572482244](https://github.com/quinn-cc/beezers/actions/runs/49572482244) packaged commit `e841ab4`. Windows x64, Apple silicon macOS, Linux x64 and the server passed their respective CI jobs. The Windows and macOS checks cover installation and startup. Gameplay on physical machines running those operating systems remains unverified. Each of the five files retrieved from [the public download page](https://beezers.io/downloads/) matched its release SHA-256. The website and the running server came from the same server archive.

The [host check](../scripts/host-smoke.ts) opened one unlisted match on an otherwise idle 1 GB Lightsail instance in Ohio. Over 15 seconds, two WSS clients and 22 Neural bots averaged 60.02 simulation ticks and 20.01 snapshots per second as observed by the second client. The second client saw the first turn. Both connections closed after the test. These are server and network rates. The renderer has a separate frame rate.

In a second match, a Linux Vulkan client extracted from the public Debian package and Chromium joined the same private room with four Neural bots. Both clients steered, both inputs appeared in the snapshots, and the Vulkan validation layer reported zero errors and warnings. Browser checks at widths of 390 and 1520 CSS pixels also verified the public lobby, room creation menu, saved Neural choice and download links. The narrow viewport used touch emulation.

A longer connection put the downloaded Debian client and a 1280 × 720 Chromium window on the same RTX 5080 Laptop GPU and repeated this match setup on Windward Isle. During a 21.93-second window after warm-up, the browser received 440 snapshots. HUD samples ranged from 58 to 60 FPS with a median of 60, and from 19 to 25 ms round-trip time with a median of 23. The 1,315 browser callback intervals had a median of 16.7 ms, p95 of 16.8 ms and peak of 33.3 ms. Initial scene loading and shader compilation are outside that window. These are browser timing observations on one connection, without a physical display measurement.

## Beezers 2.2 local measurements

Beezers 2.2 was exercised on Linux x86-64 with Node.js 22.23.5 and the locked dependencies. The graphics numbers below come from Playwright Chromium on an NVIDIA GeForce RTX 5080 Laptop GPU through ANGLE and WebGL 2. All multiplayer tests ran on loopback. These runs do not measure a physical monitor, speaker output, a physical phone or the quality of a remote internet connection.

## Close explosions and frame timing

A 60 Hz display interval lasts 16.67 ms. [The graphics test](../scripts/graphics.ts) times GPU passes separately from browser callbacks. Each row gives the 95th percentile of 125 frames in the same scripted scene. The earlier build used the prior panorama and marched the gas lighting for each pixel. The later run included the 8K panorama and a shared voxel illumination pass. Both used 4× MSAA. The [rendering notes](GRAPHICS.md) give the reproduction commands and active ray budgets.

| Configuration | Scenario | Earlier GPU time | Updated GPU time |
| --- | --- | ---: | ---: |
| Ultra at 2726 × 1533 | One nearby explosion | 8.85 ms | 5.46 ms |
| Ultra at 2726 × 1533 | Seven overlapping explosions near windows | 19.95 ms | 13.58 ms |
| Auto at 1920 × 1080 | One nearby explosion | 3.58 ms | 3.29 ms |
| Auto at 1920 × 1080 | Seven overlapping explosions near windows | 11.36 ms | 8.44 ms |

In the final Ultra run, the view inside an explosion had a 4.52 ms p95. A distant explosion cost 2.76 ms for the timed passes, with no volume pass submitted. In the seven-explosion view, the gas lighting and integration passes individually had 0.06 and 3.45 ms p95 times. Percentiles of different passes can fall on different frames.

The [hosted match test](../scripts/session-load.ts) played a real match with 23 bots and one browser driver at a 1920 × 1200 viewport. The host introduced twelve bursts during each 42-second window, rotating through a nearby explosion, a reflection-heavy view, an explosion at the cockpit and a seven-explosion group. Ordinary gameplay continued. The test recorded completed scene submissions separately from animation callbacks.

| Mode | Internal resolution | Draw intervals | With one volume | With multiple volumes | Draw FPS | Longest interval |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Ultra | 2726 × 1704 | 2,520 | 1,808 | 594 | 60.00 | 16.8 ms |
| Auto | 1920 × 1200 | 2,520 | 1,585 | 825 | 60.00 | 16.8 ms |

Neither test linked a shader or reduced the graphics budget in the measured window. Both reached four simultaneous volumes. The Ultra run used three specular and two diffuse rays per lighting sample. The Auto run used one of each. Different views, background GPU activity, browser limits and thermal state can all change these numbers. The [frame pacing guide](PACING.md) covers high-refresh sensitivity and the on-screen diagnostics.

Two further 31-second runs disabled the browser frame limit and vertical sync for profiling. Both used the same 24-seat setup, 1920 × 1200 viewport and nine bursts. The table groups intervals by the number of visible or shadow-casting volumes on the preceding submission. The rates are throughput under load. An actual screen can present fewer images.

| Mode | Draw intervals | Draw FPS | One volume | 2–4 volumes | p95 | p99 | Longest interval | Intervals above 25 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ultra | 4,391 | 141.67 | 144.15 | 117.79 | 11.1 ms | 13.6 ms | 28.4 ms | 1 |
| Auto | 6,045 | 195.02 | 199.88 | 173.75 | 8.3 ms | 10.7 ms | 24.3 ms | 0 |

As a control, half-rate pacing delivered 30 draws per second on 60 browser callbacks per second. This verifies that the match test can distinguish a requested frame from a submitted one. Neither the capped nor uncapped results establish a particular monitor refresh rate.

A second browser build, the installed Ubuntu Chromium 158 Snap, also reported the RTX 5080 Laptop GPU through ANGLE. At Ultra's 2726 × 1704 resolution the p95 GPU timings over 125 frames were 5.74 ms close, 4.87 ms inside, 13.88 ms for the group of seven and 3.22 ms at a distance. No far-volume pass ran. Known [test rays](../scripts/graphics/proof.ts) hit geometry behind the camera and returned the expected distances and normals within the test's 0.05 unit tolerance.

In a 42-second run of the 24-seat test on this browser, Ultra averaged 59.84 submitted frames per second and Auto averaged 59.93. Both had a 16.8 ms p99 and no new shader links. Ultra recorded five intervals over 25 ms among 2,512 draws, including one of 66.6 ms. Auto had three among 2,516 and a worst interval of 33.4 ms. These slower frames are why the mean alone is insufficient.

## Sky and lighting

The [sky checks](../scripts/sky-check.ts) used 64 views around potential discontinuities. Re-rendering the same ray with an offset projection changed individual color channels by at most 1 out of 255. Mean error in the worst view was 0.003 levels. Reinstating the earlier implicit derivative on the same 8K panoramas produced mean errors of 20.13 to 27.38 levels around the south meridian. The tests also check the poles, fallbacks and texture disposal. The direct and interrupted uploads produced identical rendered images.

A test that withheld the panorama until after play started initially measured a 374 ms gap. The first sky reflection triggered 22 late shader queries. The renderer now prepares the lighting with the procedural sky and streams the full texture into the same lighting setup. In the 60 Hz Ultra repeat, 641 sampled frames had a maximum interval of 16.8 ms, zero late shader queries and no vertical body displacement. With the browser frame limit disabled, a repeat covering 2,269 draws showed an 8.1 ms p95 and a 17.0 ms maximum interval. The test checks a single delayed load. It cannot predict the time taken to download an image on another network.

## Rules and networking

The pack validates with 33 non-penalty flags, seven maps, four vehicle models, four teams, four palettes and 84 registered slash commands. The automated tests include strict TypeScript checks, [room-specific names and four team colors](../tests/teams.test.ts), [single-floor drops](../tests/descend.test.ts), [disguises, portals and chain reactions](../tests/abilities.test.ts), and [beam distortion and duration](../tests/blueprints.test.ts).

- [Field allocation](../tests/positive-powers.test.ts) covers the 36 sites on the original four maps, 48 each on Tidal Basin and Midnight Pass, and 68 on Castle Scarwall, filters and resets. [Flag behavior](../tests/flags.test.ts) and [visibility](../tests/field.test.ts) cover interactions and concealed pickups. The public room catalog omits pickup assignments.
- [Driving](../tests/driving.test.ts), [prediction](../tests/prediction.test.ts), [collision](../tests/physics.test.ts) and [launch](../tests/launch.test.ts) cover simultaneous inputs, stop and turn, ramps, ground and roof support, size changes, sightline alignment and rebounds.
- [Network tests](../tests/network.test.ts) connect real sockets. [Command tests](../tests/commands.test.ts) cover access control, custom handlers, sensitive traffic, administration, voting and recordings. The [API guide](COMMANDS.md) describes the differences from legacy server commands. [Loopback traffic](HOSTING.md#measured-traffic) covers both small rooms and 24 connected clients.
- [Content](../tests/content.test.ts) and [documentation](../tests/docs.test.ts) tests validate the expanded pack, local links and generated command and power indexes. The browser suite also replaces stock identifiers to check that the client can use a new pack.

[Portal tests](../tests/abilities.test.ts) exercise a muzzle inside a wall, a full hangar crossing, diagonal edge clearance, a falling shot above a raised deck and both vertical directions. They also cover blocked destinations, expiry, reloading and preserving momentum after a warp. The earlier six-map check sampled 25,000 launches. Two muzzle positions reached the ground on a steep downward slope. The other 24,998 shots kept their expected launch vector. Every successful warp left the hull clear of solid geometry.

## Bot matches

[Bot tests](../tests/bots.test.ts) check observation delays, occlusion, radar visibility, anonymous pickups, aiming from observations and reactions to visible projectiles. [The playtest](../scripts/playtest.ts) ran eight bots per map and mode with fixed seeds. All 35 matches reached a result after 458,372 simulation steps in total. The two highest scores are shown for each round.

| Arena | Capture | Sky Relay | Team Battle | Free-for-All | Crown Run |
| --- | --- | --- | --- | --- | --- |
| Castle Scarwall | 5–3 | 3–2 | 20–17 | 12–10 | 29–27 |
| Frostfall | 4–3 | 2–1 | 20–17 | 12–11 | 21–20 |
| Midnight Pass | 5–4 | 2–2 | 20–19 | 12–9 | 34–30 |
| Petal Plaza | 4–4 | 3–2 | 20–18 | 12–9 | 18–17 |
| Red Rock Ridge | 4–3 | 2–1 | 20–18 | 12–10 | 45–23 |
| Tidal Basin | 5–4 | 1–1 | 20–16 | 12–11 | 33–30 |
| Windward Isle | 5–3 | 1–1 | 20–15 | 12–9 | 39–28 |

Thirty-one rounds had a winner. Sky Relay ended in a draw on Tidal Basin, Midnight Pass and Windward Isle. The capture round on Petal Plaza was also a draw. These runs establish that bots can complete objectives. Human play is still necessary to assess map balance and difficulty.

The [soak test](../scripts/soak.ts) uses 24 seats with repeated replacements, alternating Pilot and Ace opponents, scoring, compressed snapshots and round transitions. For 2.2.1 the seven-map runs with seeds `42731`, `90210`, `392183` and `20261216` covered 168 simulated minutes, 2,016 replacements, 69 rounds, all 33 flags and 12,639,353 live vehicle poses. Each ordinary pose had to clear both the full oriented hull check and a separate center clearance probe. In the earlier four-map pack, seeds 90210, 155, 42, 888, 12056 and 90701 covered 144 simulated minutes, 1,728 guest arrivals and departures, and 10,725,800 live vehicle poses.

## Terrain and lighting

The [ramp sweep](../scripts/ramp-sweep.ts) checks the Midnight Pass ramp and adjoining deck, then the Scarwall bridge with its side road. The chassis stayed clear at 1,101,873 successive positions on 32,988 paths. Seed `42731` previously exposed a sudden sideways correction when turning at a bridge corner. [Both directions of that turn](../tests/scarwall.test.ts) now have checks for a level cockpit, smooth steering and hull clearance. The test rejects excessive vertical steps or a horizontal shove greater than the commanded travel. Run it using `npm run test:ramps`.

The [driving check](../scripts/drive-terrain.ts) selects Tidal Basin, crosses shallow water with keyboard input, measures speed and brakes on dry ground. It then selects Midnight Pass and checks the cockpit lights on approach, under a bridge, beyond an exit and on the roof. The [shadow checks](../tests/headlights.test.ts) compare individual depth samples to server intersections, including partial-height ramps. They also check the light contribution of a concealed opponent and a destroyed tank.

The desktop test selected both maps in the packaged Vulkan menu, drove with the keyboard and sampled the light in the cockpit screenshots under and above the deck. Run it with `MENU=1 DRIVE=midnight npm run test:vulkan` or `MENU=1 DRIVE=estuary npm run test:vulkan` on Linux with Xvfb.

The WebGL and Vulkan fixtures share [camera and pilot poses](../scripts/graphics/terrain.ts). Both passed at low and ultra quality on the RTX 5080 Laptop GPU. The Vulkan run with hardware ray queries and 4× MSAA exercised all nine night views at 1366 × 768. It reported no validation errors. These tests exercise the renderers offscreen. They do not measure input-to-display latency.

## Native input and menu rendering

On 15 December 2026, each comparison alternated two runs per build in the order previous, updated, updated, previous. [The probe](../native/latency.py) sent XTest events into an isolated Xvfb desktop and measured time to a visible change. Both Linux executables ran at 1280 × 720 on the same RTX 5080 Laptop GPU, with Ultra quality and FIFO presentation. Times include scheduling and the virtual display. They exclude physical display scanout.

The first comparison covers the whole update. The original desktop executable connected to the server from `ec0460c` with protocol 11. Beezers 2.2.1 used `6cb8fc2` with protocol 13. The probe and sample areas were identical.

| Input | Samples per build | Starting median | 2.2.1 median | Starting p95 | 2.2.1 p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| C to toggle the console | 72 | 59.0 ms | 30.4 ms | 73.3 ms | 43.2 ms |
| Wheel over the flag guide | 72 | 70.8 ms | 32.5 ms | 85.7 ms | 50.1 ms |

The first guide open took 114 and 121 ms before the change, then 90 and 111 ms in 2.2.1. Two opens per build are too few to estimate a reliable percentile.

A separate comparison isolated the later menu changes. Commit `09ae20a` already included the console toggle and partial HUD updates. Here are the medians from two trials with 72 inputs per action per build.

| Baseline | Updated build | Console before | Console after | Guide before | Guide after |
| --- | --- | ---: | ---: | ---: | ---: |
| `09ae20a` | `4a2c814` | 30.4 ms | 27.5 ms | 55.1 ms | 35.3 ms |
| `09ae20a` | `6cb8fc2` | 33.2 ms | 33.9 ms | 66.6 ms | 53.6 ms |

The later menu changes consistently helped guide scrolling. The console difference in that comparison was small and changed direction on the second run. Timing varies with scheduling and load. Run `BIN=/path/to/Beezers SAMPLES=36 npm run test:ui-latency` on an idle machine with a compatible server. Set `MODE=guide`, `MODE=console`, `MODE=settings`, `MODE=commands` or `MODE=escape` to isolate one interaction.

The Settings, slash command and match menu probes measure opening and dismissal separately. The Escape probe then hides the console, samples the dialog and console areas together, and fails if the old console flashes before the menu appears. On Linux, repeat with `BEEZERS_SOFTWARE_UI=1` to exercise the software compositor. The probe uses a fresh local match and profile for each mode.

[The offscreen test](../native/menu-cache.ts) alternates frame slots and changes the UI, removes the panel and changes the tank paint. Uncovered pixels matched the original exactly. With 120 measured frames at 1920 × 1080, the animated terrace used 0.692 ms of median GPU time per frame and the retained background used 0.041 ms. The latter still composites panel changes. Run `WIDTH=1920 HEIGHT=1080 FRAMES=120 npm run test:vulkan:cache` after a native build. Vulkan validation is enabled by default.

## Native and browser compatibility

[The native test](../native/test.ts) launched a packaged Vulkan client and a browser against a private host. Each player scored and restarted. The native driver pressed Use on a roof, descended into the building and retained Overthruster. With Dimension Door the driver fired a portal, waited for it to reach the far side of the map, then warped there with all shot slots intact. The menu check selected Green Team, scrolled the guide, audio list and bindings, changed a key and reopened the menu. The [Vulkan visual tests](../native/visuals.ts) checked the portal glow against a reference frame with no portal, the soft ray with and without its lens effect, the cloud, booster hardware, reflections, alternate deaths, and phase filters on an RTX 5080 Laptop GPU.

The [web accounts test](../scripts/accounts.ts) registers a pilot, reopens a pending verification, checks the guest name conflict, shares a roster with another host and exercises the forum. Run `npm run test:accounts` after building the web client. On Linux, run `GPU=1 DEVICE=NVIDIA npm run test:vulkan:groups` after a native build. [The shared admin room](../native/lobby-fixture.ts) has three distinct accounts. The roster owner invites a member and shares the group with a host. The host accepts the share, then enables the group and restricts the match. The registered Vulkan pilot joins, receives room admin access and plays with a browser pilot. Revoking membership sends the native pilot back to the menu. [Delivery failure tests](../tests/community.test.ts) also check that a failed resend leaves the previous verification code usable.

The [packaged release test](../scripts/test-release.ts) uses the contents of the server ZIP and the Debian package. It starts a clean server, verifies a private test message and confirms that a registered browser player can join a native match. The [release guide](RELEASES.md) covers the prerequisites and checksum checks. The separate [deployment test](../scripts/deployment.mjs) exercises production settings with a private mail relay and checks persistence across restart. The [desktop option](../deploy/README.md#try-a-private-deployment) repeats the invite, verified sign-in, shared room, chat and live removal through Caddy using the Vulkan and browser interfaces over HTTPS and WSS.

The [public site smoke test](../scripts/site/smoke.ts) checked the four color choices, a solo match, the Dimension Door practice timer, then two tabs in one profile sharing a room. A separate run disables shared workers and verifies single-tab bot play. After a web build, run `npm run test:practice` to exercise this edition locally without a Site account. The public browser edition has a separate room directory from the dedicated host.

## Browser, controls and sound

- [Live menu and room flows](../scripts/browser.ts) included Quick Play, private rooms, invitations, chat, spectator changes, touch controls, the guide, practice and a custom pack. [The duel](../scripts/duel.ts) used two browser drivers, two defeats and two restarts. It checked the solid cyan radar marker beyond radar range, teleportation and a reflected chain reaction. [HUD checks](../scripts/hud.ts) covered 11 viewports from 320 × 568 to 2560 × 1080.
- [The command UI](../scripts/commands.ts) covered completion, authentication, settings, binding a key release, local downloads, replay and mobile layout. A focus regression test replaces a selected callsign before saving.
- The [keyboard drive](../scripts/steering.ts) recorded 13 releases from a level team start. The longest interval until a stopped pose was 17 ms. With `STAGGER=1` to skip callbacks it was 27 ms. Neither run showed any camera movement after stopping. The maximum difference between the stopped camera and the server position was 0.66 mm. A [separate test](../tests/physics.test.ts) checks that releasing the controls beyond a roof preserves momentum in the air and brakes on the first grounded tick. The [timing guide](PACING.md) gives simulated refresh and delay results. [The pickup drive](../scripts/cadence.ts) includes size and speed changes, a moving remote pilot, repeated drops and an optional delayed panorama.
- In the initial four-map graphics check on port 4173, each map loaded its full-resolution sky, GPU tracing, volumetric fire and 4× MSAA. The [audio test](../scripts/audio.ts) checked the 34 installed WAVs at native playback speed and compared in-game cues with the preview buffers. With automatic lookup disabled and no imports, the game stayed silent. A separate loopback playback check measured a nonzero signal after ordinary startup, resuming a suspended audio context, restoring volume from zero and recovering from a failed library request. Audio is local to each browser or loopback installation.

## Model exports and effects

The [composition checks](../tests/blueprints.test.ts) exercise both ray types, lost power recovery, friendly transfers, an exchange in a low passage and equivalent custom radial effects. [Projection tests](../tests/lighting.test.ts) cover window alignment, obstructions, lamps and renderer state restoration. [Track tests](../tests/prints.test.ts) check slope, spacing, visibility and capacity. [Plume checks](../tests/plume.test.ts) decode the actual shipped flow field.

The [graphics suite](../scripts/graphics.ts) exercises real WebGL rendering. [The ray test](../scripts/graphics/proof.ts) checks measured distances for known rays. [The breakup test](../scripts/graphics/parts.ts) verifies component transforms, tread separation, paint and disposal at both levels of detail. Each chassis has 14 wheels. Compact models use 80 track links and 41–43 moving groups. Detailed versions use 116 links and 49–51 groups.

[The model checks](../scripts/models.ts) exported the four detailed vehicles. Khronos validation returned zero errors and zero warnings for each. The independent viewer loaded every binary GLB and sampled the two four-second clips, including moving tread links and loop continuity.

| Model | Livery | Triangles including repeated meshes | Animated nodes in Idle | Animated nodes in Drive |
| --- | --- | ---: | ---: | ---: |
| Comet | Red Team | 54,602 | 3 | 133 |
| Osprey | Blue Team | 54,082 | 3 | 133 |
| Badger | Purple Team | 54,906 | 3 | 133 |
| Bumble | Green Team | 54,354 | 3 | 133 |

The standalone gallery ran in a network-disabled browser context. The test switched models and animation clips, paused and resumed, reset the camera and compared a downloaded GLB byte for byte with its source. The hosted gallery was also checked under the production content policy. See [rendering and reproduction steps](GRAPHICS.md) for quality settings and test commands.
