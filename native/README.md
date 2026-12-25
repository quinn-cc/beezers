# Beezers for Linux

After installing the Linux `.run` or `.deb` package, run `beezers` in a terminal to open the main menu on Wayland or X11. Use `beezers --quick` for Quick Play. The separate nightly channel uses `beezers-nightly`.

The per-user installer creates the command in `~/.local/bin` and leaves existing files alone. If your shell cannot find it, add that directory to your path with `export PATH="$HOME/.local/bin:$PATH"`.

The game reads your desktop language preferences at launch. **Settings → Gameplay → Language** lets you choose English, Español or Français for this device. Automatic falls back to English. All three languages are included for offline play.

For a portable download, open **Beezers** or run it from its folder.

```sh
./Beezers --quick
```

The Linux x86-64 executable includes the game, server, HUD, shaders, blueprints and art. You can move this file by itself. If a browser download stripped its execute permission, run `chmod +x Beezers`. The archive includes the software notices and file checksums. Run `sha256sum -c SHA256SUMS` in the extracted directory to check the bundle.

The title bar shows **Beezers - MAJOR.MINOR.PATCH**. The installed game starts in fullscreen and limits rendering to 60 FPS. In **Settings → Graphics**, select a window mode and frame cap, pick Auto, Low, Medium, High or Ultra, and expand Advanced for individual effects. Settings persist on this device.

**Mod Bank** opens the public catalog. Preview a mod, download it, and choose **Create world** to configure its settings. [Creators can submit complete packages](../docs/MARKETPLACE.md) through the website.

## Public multiplayer and bots

Open **Multiplayer** to browse the [public lobby](https://beezers.io/?multiplayer). Pick a room and team, then press **U** or right-click to spawn. Press **F12** to quit immediately, including from a menu or match. **Multiplayer → LAN & hosts** also accepts an invite URL or a server address. Sign-in and password resets always use Beezers.io. The game automatically remembers your session for up to 30 days using your operating system's credential store. Use **My account → Sign out** to forget it. Local and custom hosts allow guest play and never receive your Beezers.io session.

For a local Neural match, open the strip below **Flag Guide**, select **Neural** and choose **Play now**. From the command line, use `./Beezers --quick --difficulty neural`. The [server-side bot](../docs/BOTS.md) works without Python or a GPU for inference.

## Updating

The desktop menu checks for a [signed update](../docs/UPDATES.md) once at launch. Choose **Update now** to download and verify it. Windows, macOS and Debian open the system installer. The per-user Linux build installs into the user’s applications directory and restarts. **Later** keeps the current game open. Use `--no-update-check` to skip this check for one session.

## Driving

I and K drive forward and back. J and L steer. F or E fires, Space jumps, D activates the flag, R identifies, Q drops the current flag and U restarts. S toggles scores and C toggles the console. H toggles flags on radar. Shift + R toggles radar. With D, Guided Missile locks on, Dimension Door sends a portal through buildings or enters it while the countdown runs, and Overthruster drops through the current floor. Shift + E shows flag help. Ready shots are white bars to the right of the aiming box. Green fills each red bar during reload. Escape opens the menu. F1 switches fullscreen and F5 takes a screenshot. Rebind keys under **Settings → Gameplay → Customize controls**.

**Garage** lets you change your model and preview flag attachments. **Settings → Gameplay → Flag attachments** toggles the model changes. The flag guide offers test drives. A standard controller uses the left stick, the right trigger, face buttons and Start.

The desktop pointer is a small crosshair. Its gold center marks the click point and the arms turn gold while you press a mouse button. Mouse steering supports centre, lock and off. Click in the scene to capture and hide the pointer in lock mode. Escape releases it.

## Play together

On startup Beezers looks for a compatible local host at `http://127.0.0.1:4173`. If none is running it starts the same authoritative server on loopback. If that port belongs to another program or an incompatible game version, Beezers starts a private host on a free port and displays the address. Open that address in a browser on this machine to play together. Rooms hosted inside the application end when it closes.

Quick Play gives you an isolated game with bots and full room permissions. Use `/set _randomSpawn 0` to use team bases. `/set _respawnTime 2` sets both the camera flight and restart delay in seconds.

Open **Multiplayer → LAN & hosts** to search the local network or enter an invite. **Share on LAN** opens a listener for the selected private interface until you stop sharing or close the embedded server. Friends can use a browser or Vulkan.

For internet games, choose **Multiplayer → Private server → Host on Beezers.io**. Friends can enter your six-character code in **Join by code** and select **Find room on Beezers.io** if they started locally. For LAN games, paste the full invite there and confirm the address with **Connect**. Codes are specific to a server. **This computer only** keeps a room on the host computer. Drivers choose **Ready up**, then the host presses **Start match**. Public listings are set up by [server operators](../docs/MODS.md).

Choose **Sign in → Create account** to reserve your pilot name. Enter the code from your email to verify it. Open [Community](https://beezers.io/community/) in a browser to manage play groups, admin groups or forums.

You can specify the server and room on the command line.

```sh
./Beezers --server http://127.0.0.1:4173 --create --map scarwall --bots 4
./Beezers --server http://127.0.0.1:4173 --join CODE
./Beezers --practice SW
```

For a host that keeps running when you close the game, use the dedicated server from source or the host distribution. Replace the example address with its URL. An explicitly specified host is always respected. The public ChatGPT Site has a separate session system.

## Graphics and sound

Desktop starts in **Fullscreen** at **60 FPS**. Choose **Settings → Graphics → Display mode → Windowed** or press **F1** to switch modes. The game remembers both the mode and the frame cap. **Graphics → Advanced** includes frame pacing, anti-aliasing, ray tracing, raymarched explosions and lighting. The available effects depend on the device and the quality preset.

The 3D scene runs on Vulkan. Native ray queries use the graphics driver's acceleration structures on supported devices. The fallback uses shadow maps, contact shading and environment reflections. On Low, flags keep their colors and prints on fixed fabric, ordinary explosions use sprites and six fragments, and the renderer skips sun shadow passes. Other presets support GPU raymarching. Turn off **Raymarched explosions** to use sprites at those settings too. The interface uses an offscreen WebKitGTK view for text and menus and a separate instrument layer composited in Vulkan. Node and an external browser installation are unnecessary at runtime.

On Wayland, Beezers draws the menus in software at every resolution. On X11, WebKitGTK can accelerate menus above 1.44 million logical pixels (1600 × 900). If an X11 driver leaves the menus blank, run `BEEZERS_SOFTWARE_UI=1 ./Beezers`. Set the variable to `0` to allow acceleration at any size on X11. The arena still uses Vulkan.

**Audio → Sound mode** and **Graphics → Advanced → Sound mode** share one setting. **Regular** plays positional stereo cues. **Ray-traced** also models blocked paths and echoes from nearby surfaces, even when graphics ray tracing is unavailable.

```sh
./Beezers --info
./Beezers --gpu NVIDIA --quality ultra --fullscreen
./Beezers --windowed --quality medium --frame-cap 90
./Beezers --width 1280 --height 720 --tracing off --msaa 1
./Beezers --help
```

Command-line overrides last for one launch. Supplying a width or height selects a window in logical pixels unless you also pass `--fullscreen`. Use `--frame-cap 0` to remove the cap while keeping display pacing. `--msaa` sets the maximum sample count. `--no-vsync` and `--benchmark` bypass the match limiter. Use `/debug 4` while playing to inspect timings.

The build needs Linux x86-64, glibc, a compatible Vulkan device and driver, SDL 2, GTK 3 and WebKitGTK 4.1. The build was tested on Ubuntu 26.04 with an RTX 5080 Laptop GPU. Runtime libraries and drivers come from the system. `ldd` on the executable alone cannot identify dependencies loaded by the renderer or the menu helper.

The game loads all sound effects directly from its bundled assets. The Audio tab includes volume, a sound mode selector and an output meter. The portal cameras share an HDR atlas for up to four live views. Use `node --import tsx native/gates.ts` after a native build to test both round and rectangular gates. Set `RAYS=0 MSAA=1` for the fallback path.

## Troubleshooting

For a crash, missing driver or another error, choose **Report issue** to send a diagnostic summary to Beezers.io. You can also use the bug icon on the home screen to describe a problem. No sign-in is required. Closing a prompt skips the upload. The [reporting guide](../docs/ISSUE-REPORTS.md) covers privacy and administrator access.

Linux fullscreen draws the cursor alongside the game to avoid flicker on systems that present the mouse separately. Windowed mode uses the system pointer. For comparison, `BEEZERS_SOFTWARE_CURSOR=0 beezers` uses the system pointer in fullscreen too.

## Local files

- Preferences and bindings live under `~/.config/Beezers`.
- Verified runtime files are unpacked under `~/.cache/Beezers`. A missing or damaged file is restored on the next launch.
- If startup fails, check `~/.local/state/Beezers/last-error.log` or launch from a terminal. Standard XDG path overrides are supported.
- To host with custom blueprints, point `CONTENT_DIR` at a complete content tree and use a dedicated server or start the native game without another server on port 4173. Maps and rules come from the server you join.

## Build from the source tree

Use Node.js 22.13 or later with matching Node-API headers, a C++20 compiler and the Vulkan, SDL 2, GTK 3 and WebKitGTK 4.1 development headers. The setup script can extract missing Debian or Ubuntu development packages and validation tools into `artifacts/.native/sdk` without system installation. It also installs the pinned native build tools. Set `NODE_INCLUDE` and `NODE_LICENSE` if using a nonstandard Node distribution.

```sh
npm ci
npm run native:setup
npm run native:build
npm run native:check
npm run native:package
```

The output is `artifacts/Beezers-Desktop/Beezers`. The archive is `artifacts/Beezers-Desktop.tar.gz`. The installer replaces the executable atomically while preserving the directory. Restart an open game to use the new version.

`npm run test:vulkan:menu` exercises an isolated desktop, including the cursor hotspot, button presses and fullscreen resizing. `GPU=1 npm run test:vulkan` checks a native and a browser player in one room. `npm run test:vulkan:visuals` exercises the offscreen Vulkan rendering path. These tests use disposable profiles. The menu and multiplayer tests need Xvfb, Python 3 and the XTest library. The cursor check also uses XFixes. The multiplayer test also needs Playwright Chromium.
