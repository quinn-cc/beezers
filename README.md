# Beezers

An original multiplayer arcade tank game set among mountain forts, spring gardens, snowfields and red-rock mesas. Three.js renders the browser game and Vulkan renders the desktop game. Both connect to the same authoritative Node.js host.

[Play Beezers](https://beezers.io/) · [Public lobby](https://beezers.io/?multiplayer) · [Download](https://beezers.io/downloads/) · [Nightly](https://beezers.io/downloads/?channel=nightly) · [Donate](https://donate.stripe.com/aFa28sd199jZ5Yubdnew800) · [Bots](docs/BOTS.md) · [Mods and servers](docs/MODS.md) · [Phone builds](mobile/README.md) · [Installers and releases](docs/RELEASES.md) · [Host a server](deploy/README.md)

![Quick Play on the left, Download for desktop below and the Comet on the terrace](docs/images/home.png)

**[Download for desktop](https://beezers.io/downloads/)** for smoother play and richer graphics. The Vulkan client supports hardware ray tracing on compatible GPUs and shares matches with the browser game. On Linux, launch an installed game with `beezers` or `beezers-nightly` in a terminal.

**First drive** · Open [the game](https://beezers.io/). Choose **Quick Play**, then press **U**, right click or tap **Spawn** when you’re ready. Use **I J K L** to drive and steer. Press **F** or **E** to fire, **Space** to jump, **Q** to drop your flag and **U** to restart. **D** uses the held power. **R** identifies a target. Toggle scores with **S**, the console with **C**, radar with **Shift + R** and radar flags with **H**. Radar arrows point toward distant objectives. A diamond points up or down for tanks above or below you. Adjust **Radar size** independently of zoom in Settings. Choose **Controls** to reassign the keys.

**Choose a bot** · Every bot drives a Sentry. Look for twin antennae, a cyan visor and “00” on the turret. The Sentry shares the standard hitbox and stays out of the player Garage. Open the mode and map strip under **Flag Guide**, choose **Bot difficulty** and press **Play now** or **Save choice**. Pilot is the default. Ace uses the improved scripted driver. Neural uses a trained model in duels. [How the bots see, train and play](docs/BOTS.md).

**Reserve a pilot name** · Choose **Sign in** and **Create account** on the game menu. Desktop accounts always use Beezers.io. Browser accounts belong to the current website. Open [Community](https://beezers.io/community/) in a browser for forums, groups and host sharing. For a local host, use [its community page](http://127.0.0.1:4173/community/). A local test host writes verification messages to disk. See [Accounts and email](docs/ACCOUNTS.md) to enable delivery on your server.

**Garage** · Comet is free. Preview four optional supporter tanks on the home screen or in the [website Garage](https://beezers.io/community/#garage). Osprey costs $5, Badger $10, Bumble $20 and Monarch $100 when checkout is enabled. They share Comet’s hitbox and gameplay stats. Purchases belong to the signed-in pilot on the host. The server verifies ownership when you join. The separate [Donate](https://donate.stripe.com/aFa28sd199jZ5Yubdnew800) link accepts any amount allowed by Stripe and grants no unlocks. [Set up checkout](docs/ACCOUNTS.md#supporter-tanks).

**Mods** · Open **Mod Bank** on the main menu or [browse on the web](https://beezers.io/mods). Install a pack in the downloaded game and select **Create world**. Hosts can adjust gravity, Shield strength, Wings jumps, shot speed and [per-mod settings](docs/MODS.md). Verified players can submit a [ZIP with code, blueprints, art and sound](docs/MOD-PACKAGES.md) for [review](docs/MARKETPLACE.md).

**What ships** · Five models with independent team paint, eleven maps, four team colors and grey Rogue tanks, five modes, 39 power flags, bot fill, observers, 84 slash commands, private rooms and room, team and direct chat. The game supports desktop, controller and touch input. Choose **Flag Guide → Test drive** to try a flag in isolation.

**Try the new maps** · Select the mode and map strip under **Flag Guide**, choose a map, then press **Play now**. Both maps are also available under **Multiplayer → Private server**.

| [Highcross](content/maps/highcross.json) · 800 × 800 | [Ashfall Abbey](content/maps/ashfall.json) · 560 × 680 |
| --- | --- |
| ![Three tanks on a high stone viaduct above the meadow](docs/images/highcross.png) | ![Two tanks at the ramp between moonlit towers with stained glass](docs/images/ashfall.png) |
| Four hilltop bases overlook a lower circuit. Take a corner portal up to the viaducts. | Two keeps face each other across the valley. Cross the high galleries or drive through the crypts with your headlights on. |

**Change language** · Open **Settings → Gameplay → Language**. Automatic follows your browser or desktop language, with English as the fallback. Choose English, Español or Français to keep that setting on this device. See the [translation guide](docs/LANGUAGES.md).

**Report a problem privately** · Select **Report issue** after an error or use the bug icon in the game menu. Guests can send a diagnostic report and get a receipt. [Issue reports](docs/ISSUE-REPORTS.md) explains what is sent, where the desktop stores errors and how admins can review them.

**Share feedback** · Browse [player feedback](https://beezers.io/feedback), [suggest a feature](https://beezers.io/suggest) or [report a bug](https://beezers.io/bugs). Verified pilots can post and reply.

**Wade through Tidal Basin** · Pick Tidal Basin in the arena selector to drive through water and mud. The bridges preserve full speed. The radar marks water in teal and mud in ochre.

**Drive at night** · Choose **Midnight Pass** under **Choose mode and map**. The four illuminated tunnel entrances nearest the bases lead to roads beneath the raised decks. Your headlights switch on automatically. Follow the chevrons to the central plaza, or take a ramp for an exposed shortcut.

**Check smoothness** · Desktop starts in fullscreen. Switch to windowed mode or change the 60 FPS default limit in **Settings → Graphics**. The top-left counter measures rendered FPS. Open **Settings → Graphics** to check your graphics device, pacing and anti-aliasing. In a match, type `/debug 3` to see the timing graph, `/debug 4` for draw and correction peaks or `/debug 1` to return to FPS only. The [frame timing guide](docs/PACING.md) explains how to distinguish uneven rendering from movement corrections.

**Use the RTX GPU on Linux** · On a hybrid NVIDIA system, run `node Play-RTX.mjs --check` to see the adapter and `node Play-RTX.mjs` to play. The [launcher](Play-RTX.mjs) opens a separate Chromium profile with NVIDIA PRIME offload. Your regular browser settings stay unchanged. With the game built from source, `npm run play:rtx` does the same thing. Check the GPU in the game window too. [How the launcher works](docs/GRAPHICS.md#selecting-the-gpu-on-a-hybrid-linux-laptop).

**Commands** · Press **/** to type a command, or **O** to browse the list. Try `/help`, `/lagstats` or `/flaghistory`. The [command reference](docs/COMMANDS.md) covers access levels, how to extend the API and differences from the desktop game.

**Relationship to BZFlag** · The [field notes](docs/BZFLAG-RESEARCH.md) cover the reference source, the original game’s 42 super flags and its server design. Beezers includes all 28 non-penalty codes and eight additional powers. The 14 adverse effects are excluded from the playable pack. It has its own map formats, network protocol, scoring, visuals and interface. The packaged audio includes 34 BZFlag recordings. It cannot join a BZFlag server or load BZFlag maps. The controls and driving share many conventions, with deliberate differences such as the driveable ramps. The [playable index](docs/POWERS.md) describes what this build actually supports.

**Explore the rendering** · In [Graphics comparison](http://127.0.0.1:4173/graphics.html) drag the divider or choose a full-frame view. Compare the 8K horizons on [Windward](http://127.0.0.1:4173/graphics.html#ridge), [Frostfall](http://127.0.0.1:4173/graphics.html#frost) and [Red Rock](http://127.0.0.1:4173/graphics.html#dune), then inspect [team colors](http://127.0.0.1:4173/graphics.html#superpaint), [Super Bullet](http://127.0.0.1:4173/graphics.html#superSide), [glowing debris](http://127.0.0.1:4173/graphics.html#breakup43), [Dimension Door](http://127.0.0.1:4173/graphics.html#aperture), [Machine Gun](http://127.0.0.1:4173/graphics.html#tracerSidePeak), [Gruesome Killer](http://127.0.0.1:4173/graphics.html#mushroom52), [Wings](http://127.0.0.1:4173/graphics.html#plate-osprey-air), [explosions](http://127.0.0.1:4173/graphics.html#fire), [incineration](http://127.0.0.1:4173/graphics.html#incinerate18), [fire-free breakage](http://127.0.0.1:4173/graphics.html#fracture14), [distant lighting](http://127.0.0.1:4173/graphics.html#farLamps), [Laser and Thief](http://127.0.0.1:4173/graphics.html#beams), [shot trails](http://127.0.0.1:4173/graphics.html#shots), [Shock Wave](http://127.0.0.1:4173/graphics.html#waveSky), [reflections](http://127.0.0.1:4173/graphics.html#pane), [lamps](http://127.0.0.1:4173/graphics.html#doorway) and [track detail](http://127.0.0.1:4173/graphics.html#rubber). An offline copy is available as `Beezers-graphics.html`.

**View the models offline** · Open `Beezers-garage.html` from the models package in a browser with WebGL 2. Drag to orbit, scroll or pinch to zoom, and use the arrow keys or tank buttons to change models. Try **Idle** and **Drive**. Each **Download GLB** button saves the selected model with both looping animation clips. The gallery needs no running server. With the supplied game archive running, the [same gallery is available here](http://127.0.0.1:4173/garage.html). A source build includes this route when the standalone gallery has been generated with `npm run models` before the build.

## Start playing

Starting with version 2.4.2, the desktop game checks for [updates](docs/UPDATES.md) on launch. Select **Update now** or **Later**. Earlier versions need a one-time install from [Downloads](https://beezers.io/downloads/).

[Play online](https://beezers.io/) or open **Multiplayer → Public lobby** in the [desktop game](native/README.md). Select a preview to inspect the world and required mods. **Harbor League** seats four teams of ten on Windward Isle XL. **Night Shift** seats two teams of twenty and uses the Moonrise pack. **Red Rock Rumble** seats 40 independent drivers in Free-for-All on Red Rock Ridge. In [Apocalypse](docs/APOCALYPSE.md), Red and Green each have 20 drivers defending rooftop flags at dusk. A capture knocks out the defending side by default. Install the game to play or observe rooms that use mods. All four public rooms are human-only and run without time or score limits. Choose **Join**, pick a side if prompted and press **Spawn** when ready. Use **Private server** for a custom match with friends. [Host and publish a server](docs/MODS.md).

The separate [browser practice edition](https://skytreads.sarevok222.chatgpt.site) runs matches on your device. You can share rooms with other tabs in the same browser profile where shared workers are supported. Other browsers get a bot match in one tab. Sound works without a local library. Registration, forums and groups require a dedicated host. To host your own game for browsers and the [native Vulkan client](native/README.md), run the dedicated host below.

Use Node.js 22.13 or newer and a current browser with WebGL 2 enabled. Hardware acceleration is recommended.

**From the ready-to-run archive** · Extract the complete `Beezers.zip`, open a terminal in the extracted `Beezers` directory and run

```sh
node Beezers.mjs
```

Open [the local game](http://127.0.0.1:4173/) and choose **Quick Play**. Quick Play creates an isolated match with bots. You have owner access to all commands for that match. Choose **Multiplayer** to join a listed server or create a private match and share its code. Switch mode or map with the control below the main buttons. **Garage** changes appearance without conferring a handling advantage. **Flag Guide** lets you test any power in an isolated practice room.

**From source** · Install the locked dependencies, then start the development host.

```sh
npm ci
npm run dev
```

**Watch the bots** · Run `npm run bots:watch` from the source checkout and open `artifacts/Beezers-tactics.html`. Follow a tank through a match or replay a rooftop shot, a Cloaking counter, a ground dodge or a jump to safety. The [bot guide](docs/BOTS.md) explains the roles and what each driver can see.

Open [the development game](http://127.0.0.1:5173/). The development process watches TypeScript and JSON. Changing host code or blueprints restarts the host and ends active rooms. Reload the browser to receive a new content catalog after an edit.

For a production build from source, run

```sh
npm run build
npm start
```

Stop the host with Ctrl+C. The production server binds to `127.0.0.1:4173` by default.

## Play with friends

Room codes work on the server where the room was created. **This computer only** keeps a room local.

1. For internet games, open [Beezers.io](https://beezers.io/?multiplayer=host) or choose **Multiplayer → Private server → Host on Beezers.io** from a local game. On a shared network, choose **Set up LAN sharing → Share on LAN** on the host computer. You can also run `node Beezers.mjs --lan` from the archive or `npm run lan` from a built source checkout.
2. Choose **Multiplayer → Private server**. Choose the map and mode. Use **Create team** for each side. Select Red, Blue, Purple or Green and optionally give the team a name. Castle Scarwall and Ashfall Abbey have two bases each. The other maps can host up to four teams. Set the time, goal, player limit and bot fill. Choose **Create private room**, then select a team.
3. Copy the invite from the lobby or match menu. Friends can open it or paste it into **Multiplayer → Join by code** and confirm the server with **Connect**. For online rooms they can also enter the six-character code and choose **Find room on Beezers.io** if they started locally. Select **Join** to pick a team or **Join as observer** to follow the leading driver. Select a driver on either scoreboard to stay with them. Choose **Follow leader** to return to automatic switching.
4. With **Wait in lobby** on, drivers chat and choose **Ready up**. The host presses **Start match**. Turn this option off to start immediately. Only operator-configured servers appear in the public lobby.

Private rooms are unlisted. Guests can join with the code unless the host restricts access to groups. A [deployment with HTTPS](deploy/README.md) supports internet play, accounts and community pages. See [hosting and networking](docs/HOSTING.md) for the Docker build, reverse proxy requirements, limits and measurements.

![Choosing a team color and optional room name](docs/images/create-team.png)

## Learn the game

| Mode | Example goal | How to score |
| --- | ---: | --- |
| Capture the Flag | 5 captures | Bring a rival team flag to your base and touch down. Your own team flag may be away. Pick up your own team flag and carry it back to base to return it. |
| Sky Relay | 3 deliveries | Take the central baton through any beacon, then return it home. A pass keeps the charge. |
| Team Battle | 20 knockouts | Knock out opponents to earn team points. A self-hit or friendly knockout can cost a point. |
| Free-for-All | 12 knockouts | Rogues have grey hulls and yellow names, radar marks and shots. Each knockout counts toward your own total. |
| Crown Run | 60 seconds | Carry the crown for full seconds. A drop resets the fractional second. |

By default, capturing a flag explodes every surviving tank on the team whose flag was taken. They drop their flags and restart normally. The capture adds one point and awards no extra knockouts or losses. Private hosts can turn this off.

In Capture the Flag, the Captures column shows captures made and conceded. Each rival row puts your captures against them first and their captures against you second. Your own row shows totals. Stock rooms and Quick Play run continuously. A host can set a score goal or time limit in [world settings](docs/MODS.md#configure-a-world). A tied lead when time expires is a draw. Results stay up for 12 seconds before another round. The match continues while the menu is open.

## Driving and controls

The only driving view is the cockpit. It tilts with the slope and returns to level over the crest. Drive straight up a ramp to get onto a roof. At full speed a level jump lasts about 3.88 seconds and covers about 97 units. A normal jump carries the velocity and rotation you had at takeoff. Hold jump to jump again on landing. **Wings** permits steering in flight and an extra jump with a fresh press. A hit normally ends a life. Right click or **U** during the two-second wait to queue a restart.

| Action | Keyboard and mouse | Standard controller |
| --- | --- | --- |
| Drive and steer | I and K for forward and reverse, J and L to turn. The arrows work too. Mouse steering starts when you move the mouse after spawning. Center the pointer to stop. A toggles half speed | Left stick |
| Fire | F, E or left click. Tap for each shot unless holding Machine Gun | Right trigger |
| Use flag (guided lock, portal or one-floor drop) | D | Right bumper |
| Identify | R or right click | B |
| Spawn or queue a restart | U or right click | B |
| Jump | Space or Tab. Hold to jump again on landing | A |
| Drop a flag or objective | Q or middle click | X |
| Pass an objective | X | Y |
| Toggle the roster, open the menu | S, Esc or P | View, Start |
| Radar, console | Shift + R, C | Use settings |
| Radar range and fine adjustment | 1, 2, 3 for presets. 4, 5 or Shift + wheel for fine zoom | Use settings |
| Loose flags on radar, flags in the world | H, Shift + V | Use settings |
| Flag help, player names | Shift + E, Y | Use settings |
| Binoculars and view zoom | B, Ctrl + wheel or F9 and F10. F11 resets | — |
| Room, team, direct message, nemesis | N, M, period, comma | Use on-screen chat |
| Type or browse commands | / or O, Tab completes, arrow keys recall commands or choose a player | Match menu → Commands |
| Console history and tabs | Wheel, Page Up, Page Down, End. Shift + F1 through F4 selects a tab | — |
| Observer target | F6 and F7 | Select a driver on the scoreboard or use the arrows |
| Practice refill | G | Use the on-screen button |
| Headlights | Z for manual on or off | Choose Auto or a manual setting in Controls |
| Fast quit | F12 closes the desktop game or returns to Home on the web | — |
| Sound, full screen, scene snapshot | Shift + Z, F1, F5 | Use the interface for sound and full screen |

A browser or operating system may reserve some function keys. **Controls** on the home screen has an in-game reference. Touch devices get a virtual stick and action buttons in either orientation. Settings include pointer lock, keyboard-only driving, sensitivity, display scale, panel opacity, detail, reduced motion and audio. The profile stays in browser storage.

**Driving and firing** · The cockpit follows your controls immediately. Press F or E to see the shot on your next frame. The host validates the launch and handles its flight, collisions and damage. [How the clients and host stay in sync](docs/ARCHITECTURE.md#latency-and-network-representation)

**Aim** · Regular shots start on the center line, 4.42 units ahead of a normal-sized tank and 1.57 above its base on flat ground. The server also checks the short gap from the cockpit to that point. On a ramp, the shot follows the pitch of the view. A Shock Wave expands from the position of the chassis at the instant of firing. Ricochets are enabled by default and a returning shot can hit you. See [where a shot starts](docs/BZFLAG-RESEARCH.md#where-a-shot-actually-starts).

**Set up your cockpit** · **Controls** lets you bind up to two keys per action. Direct is the default. Smooth eases into a press. Releasing a movement key returns that axis to neutral in both settings. Airborne motion follows takeoff speed unless a movement power changes it. Use **Settings → Gameplay** for radar range and **Settings → HUD** for panel layout and flag visibility. If flags are hidden, press **Show flags** in the match controls.

**Graphics and sound** · New browser profiles start on **Low**. Low and Auto can reduce 3D resolution on slow devices while keeping the HUD and text at display resolution. Desktop starts in fullscreen on **Auto**. Press **F1** or select **Windowed** under **Settings → Graphics** to change the saved mode. Both clients default to **60 FPS**. Choose Auto, Low, Medium, High or Ultra. Low keeps flags still, uses sprite explosions and reduces debris and sparks. Open **Advanced** for frame pacing, anti-aliasing, raymarched explosions and lighting. Choose Regular or Ray-traced sound there or under **Audio**. See the [graphics guide](docs/GRAPHICS.md#quality-levels) for preset details.

**Read the field** · Your callsign and score sit at the upper left. Look to the upper right for the power you hold, or the clock when the slot is empty. A shield counts remaining hits and a lightning bolt counts remaining uses. The driver list on the left shows scores, head-to-head results and flag codes. The team scoreboard sits on the right. Three independent reload bars sit just to the right of the aiming box. The square radar turns with you. Small white crosses mark pickups and large colored crosses mark objectives. A cross beneath a tank marks a carried power. A team-colored cross marks a team flag carrier. The altitude marker grows with the difference in height. The bottom console separates chat, server news and match events.

**Try the rays** · Open **Flag Guide**, search for **beam** and choose **Test drive**. A bot waits in front of you for ten seconds. Press **F** to try Laser and watch the team-colored line continue through the knockout. In Thief, the short cyan ray has a soft white core and a refractive halo. It takes the bot’s Shield. Check the **SH** code and shield icon at the upper right. Both rays show their paths on the radar. Press **G** or tap **Refill** to set up another try.

**Choose what to carry** · Each stock map starts a normal round with all 39 powers. Invisible Bullet hides shots from radar. Cloaked Bullet hides them from sight while leaving a radar trail. Seer reveals both. Loose power flags are white. Carry Identify to see each visible flag’s name above it and its code on the cloth. Team flags match their tanks. Each tank has color plates on both sides and the front bumper. You have one slot, so drop your power before picking up a rival team flag. Powers last until dropped, lost or spent. Useless (US) is the intentional no-effect flag. The [power index](docs/POWERS.md) comes from the same JSON as the guide.

**Use a flag** · When a flag has an action, the upper-right HUD shows the action and your bound key, **RB** on a controller or **◇** on touch. Press **D** with Guided Missile to lock or switch targets. With Dimension Door, the first press sends a glowing portal through buildings at 2.5× normal shot speed. Follow its solid cyan dot on the radar. The portal inherits your movement, even during a jump. Press again before the timer runs out to warp without using a shot or resetting speed. The portal keeps flying through walls, the ground and the map edge for up to 3.5 seconds. If your tank cannot fit at the destination, you stay in place and see **Portal blocked**. Either attempt closes the portal. With Oscillation Overthruster, press **D** on a raised surface to sink through one floor. Press again after landing to descend another level.

![The cyan Dimension Door portal with the warp timer in the upper right](docs/images/match.png)

**Try a chain reaction** · In **Flag Guide → Gruesome Killer → Test drive**, shoot the first bot. Each knockout sends a ring out to 36 meters. A tank caught at the edge starts another blast. A ricochet that knocks out its own shooter starts the same chain. Friendly fire, shields and spawn protection still apply.

**Audio** · All builds include the [game sounds and credits](public/sounds/NOTICE.txt). Click or press a key once to enable browser audio. In **Settings → Audio**, adjust volume and sound mode and check the output meter.

![The expanding cloud of a Gruesome Killer knockout, seen from the cockpit](docs/images/blast.png)

## Architecture and content

- [How the engine works](docs/ARCHITECTURE.md) covers the authoritative simulation, client prediction, rendering and model pipeline.
- [Blueprint guide](docs/BLUEPRINTS.md) explains how to add a flag, tank, palette, team or map with JSON and how to verify a pack.
- [Local BZW imports](docs/BZW.md) covers map conversion, texture mappings, collision checks and optional public rooms.
- [Hosting and networking](docs/HOSTING.md) covers room discovery, deployment, traffic and operational limits.
- [Research](docs/BZFLAG-RESEARCH.md) separates upstream mechanics from this implementation.
- [Graphics and rendering](docs/GRAPHICS.md) explains PBR materials, lights, ray tracing, hardware support and the benchmark scenes.
- [Art notes](docs/ART.md) describe how the 20 landscape paintings form the four continuous skies. The tank models and arenas are built in 3D.
- [Verification record](docs/VERIFICATION.md) reports the simulation, network, browser and 3D asset checks.

## Verify and package

```sh
npm run validate
npm run check
npm test
npm run playtest
npm run soak
npm run benchmark
npx playwright install chromium
npm run build
npm run test:browser
npm run test:practice
npm run test:accounts
npm run test:issues
npm run test:languages
npm run test:browser:budget
npm run phone:build
npm run test:marketplace -- --play
npm run test:mods
npm run test:lan
npm run test:ramps
GPU=1 npm run test:terrain
GPU=1 npm run test:duel
GPU=1 npm run test:steering
npm run test:pacing
GPU=1 npm run test:cadence
GPU=1 npm run test:commands
GPU=1 npm run test:hud
GPU=1 npm run test:audio
GPU=1 RESET=1 npm run test:render
GPU=1 npm run test:graphics
GPU=1 npm run test:skies
GPU=1 npm run test:load
GPU=1 VERIFY_GPU=1 BLASTS=1 TRACE=1 QUALITY=ultra,auto npm run test:load
npm run models
GPU=1 npm run comparison
GPU=1 npm run reel
npm run package
npm run check:package
```

The simulation and network tests use the bundled pack. The playtest runs eight bots through 55 map and mode combinations. The soak test uses 24 seats on each map for six simulated minutes with join and leave cycles, checks geometry and verifies compressed snapshots. Use `npm run soak -- 42` to change the seed. The loopback benchmark creates a disposable local host. Browser testing exercises the live UI with separate player and spectator sessions, then runs phone controls. Browser screenshots go to `artifacts/checks/`. The browser and model tests default to software rendering. Use `GPU=1` on a compatible Linux graphics host to run them with hardware acceleration.

The [steering check](scripts/steering.ts) measures a real browser driven by key events. The [camera test](scripts/cadence.ts) records height changes during pickup and drop, parked behavior and motion between snapshots. The [HUD check](scripts/hud.ts) includes a full room on laptop, desktop, ultrawide and touch layouts. The [audio check](scripts/audio.ts) identifies playback by decoded sample and tests silence with automatic loading disabled. Use `REQUIRE_ALL=1 GPU=1 npm run test:audio` where a complete installation is available. The [graphics checks](docs/GRAPHICS.md#reproducing-the-checks) include context restoration, changing quality while driving, visual comparisons and frame timing. The optional comparison and motion reel use FFmpeg with WebP, drawtext and H.264 support.

`npm run models` exports each high-detail model with one team livery, validates the GLB, checks two animation loops and visible pixel coverage in an independent viewer, then saves a PNG beside it in `artifacts/models/`. Pass a team ID such as `npm run models -- rays` for a single livery across the fleet. The same command creates the single-file `artifacts/Beezers-garage.html` and checks it offline. The game itself needs neither Blender nor those files.

`npm run package` builds the ready-to-run `artifacts/Beezers.zip` and a separate `artifacts/Beezers-source.zip`. It also makes `artifacts/Beezers-models.zip` if model exports are present. The optional `artifacts/Beezers-sky-art.zip` contains original panorama inputs when they are available. The game and source packages both include the finished skies. `npm run check:package` extracts the game to a temporary directory, starts it independently, checks the assets, joins a match and reads a live update. The portable build includes the dependency notices in `THIRD-PARTY.txt`.

## License

Beezers’ original code and assets are available under the [MIT License](LICENSE). Include the copyright and permission notice in copies or substantial portions of the software.

Third-party material keeps its own terms. These include the [BZFlag recordings](public/sounds/NOTICE.txt) under [MPL 2.0](public/sounds/MPL-2.0.txt), the [Barlow fonts](public/downloads/OFL.txt), dependencies, and any separately licensed maps or mods. The portable and desktop packages include their respective notices in `THIRD-PARTY.txt` and `LICENSES.txt`.
