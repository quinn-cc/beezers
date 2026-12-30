# How Beezers works

Desktop and browser players can join the same match. Each driver controls their own cockpit and reports its movement. The Node.js host validates positions, simulates projectiles, resolves collisions and owns the score. Both clients use its JSON blueprints for arenas, team paint, vehicles and powers.

```mermaid
flowchart LR
  web["Browser · WebGL 2"] <--> |Inputs and snapshots| game["Room and simulation"]
  native["Desktop · Vulkan"] <--> |Inputs and snapshots| game
  web --> |Account| auth["Account service"]
  native --> |Local sign-in bridge| auth
  community["Community website"] --> |Groups and forums| auth
  auth --> |Session and room roles| game
  auth <--> db[("SQLite")]
  auth --> |Verification and reset codes| mail["Mail relay or local outbox"]
  pack["JSON blueprints"] --> game
```

This diagram shows the full host. The match, account service and website run in one server process. The [public practice edition](https://skytreads.sarevok222.chatgpt.site/) uses a browser worker for matches and omits the account service.

## A tour from the Play button to the next frame

1. [The host](../src/server/host.ts) loads [the catalog](../src/server/catalog.ts) from disk and serves the browser bundle, JSON APIs and a WebSocket endpoint. Each process owns its own rooms. Guest play works without a database. [Account storage](../src/server/community/db.ts) uses SQLite when enabled.
2. [The browser entry point](../src/client/main.tsx) reads the catalog and saved profile, mounts a Preact interface and creates a Three.js renderer. Garage choices refer to catalog IDs. A saved team preference applies to Quick Play. Multiplayer drivers choose a side from the live roster.
3. [The session](../src/client/session.ts) connects to `/arena`. [The packet schema](../src/server/protocol.ts) checks the protocol version and the shape of each message. The host compares the submitted catalog revision with the fingerprint of its validated blueprints before admitting a driver or observer. A stale tab gets a reload prompt instead of starting with different collision or physics data. [Rooms](../src/server/rooms.ts) chooses an existing match or creates one. Interactive clients send `chooseTeam: true`. Until a valid `team` action arrives, the socket receives a live roster without a simulated tank, votes, commands, chat or gameplay snapshots. The host checks access again and honors the exact team even when a friend already plays on that side. A private waiting room may follow. A welcome message contains the assigned identity, room code, rules and first full frame.
4. [The input layer](../src/client/input.ts) turns keyboard, mouse, touch and gamepad events into two normalized axes, held fire and momentary actions. A negotiated driver packet includes the local step, input sequence, position, orientation, placement number and most recently seen match tick. A press of Fire adds the cockpit center and direction at trigger time. Hits, powers, health and scores have no client input fields.
5. [The match](../src/server/match.ts) advances in 1/60-second steps. Every third step the host compresses one complete snapshot and sends it to the connections in that room. Each client displays its own movement immediately and interpolates the other drivers at display refresh rate.
6. When the last participant leaves, the host discards that room. A driver who disconnects loses their seat, drops their objective and may be replaced by a bot.

The standalone host and the [native Vulkan client](../native/README.md) share the same simulation, input packets and room rules. The practice site’s room directory is scoped to the current browser profile. Quick Play gives one human driver an isolated match and room-owner privileges in each edition.

Private room hosts select teams from the catalog, with one unique color and an optional display name per slot. [Room team resolution](../src/shared/teams.ts) applies the names to a new per-match catalog, leaving the base catalog unchanged. The server, drivers and observers use the same resolution rules. `maxPerTeam` optionally caps enrollment for each side. The server checks for an available seat again when a driver makes a selection. The reserved `rogue` identifier selects a neutral paint and a roster label. Rogues have individual scores and no allied drivers, objective base or shared chat channel. Free-for-All clears the map lineup before spawning and skips the team chooser.

Observer names arrive in the welcome packet and in a separate presence update when the roster changes. They have no physics object. The live and detailed scoreboards and [observer camera](../src/client/observer.ts) use the [same net score](../src/shared/pilots.ts). A manual choice binds to a driver ID and clears when they leave. An empty room shows an overview until a driver arrives.

## Hosting, lobbies and identity

1. [LAN sharing](../src/server/lan.ts) opens a temporary listener on an interface the host chooses. The [discovery service](../src/server/beacon.ts) helps other players find the address. The browser and native game both support joining by address and code.
2. The [account service](../src/server/community/portal.ts) handles registration, verification and sign-in on loopback or trusted HTTPS. Web sessions use an HttpOnly cookie. A [native bridge](../native/src/signin.ts) pins desktop account operations to Beezers.io, restores the session from the [OS credential store](../native/src/account-session.ts) and attaches it only to [game connections](../native/src/network.ts) on the official origin. The server resolves the verified name from the session.
3. The website alone presents [groups](../src/community/groups.tsx) and [forums](../src/community/forum.tsx). A roster owner can invite members and share the roster with hosts. Each host decides which accepted shares to enable. [Room access](../src/server/community/groups.ts) comes from the intersection of the host’s grants and a pilot’s accepted memberships. The server rechecks active rooms on changes and on its heartbeat. See [account setup](ACCOUNTS.md) for a worked example.
4. In the [waiting room](../src/server/waiting.ts), drivers can chat and mark themselves ready. The host starts play. If the host leaves, another driver can start the match without inheriting the host’s admin permissions. Empty rooms and ended matches leave the account directory intact.

## How an upload becomes a playable mod

```mermaid
flowchart TD
  creator["Verified creator"] -->|ZIP or JSON| intake["Submission limits and session checks"]
  intake --> worker["Bounded validation worker"]
  worker -->|Canonical package and SHA-256| queue[("Private review queue")]
  queue -->|Files, images and audio| reviewer["Independent reviewer"]
  reviewer -->|Reject with a reason| creator
  reviewer -->|Approve this digest| gate["Repeat compatibility and ownership checks"]
  gate --> bank["Published Mod Bank"]
  builtin["Host-provided packs"] --> bank
  bank -->|Metadata, pictures and notes| visitors["Public web and game browsing"]
  bank -->|Download with consent| install["Client verifies and caches by digest"]
  install -->|Chosen digests and settings| room["Room admission"]
  bank -->|Currently available digests| room
  room --> simulation["Host interprets allowed game actions"]
```

The [package format](MOD-PACKAGES.md) separates the creator’s project from the release. Authors can organize their work into files, and the host builds one self-contained document. It reads archives in memory and normalizes the artwork and sound. Review, publication, client verification and room matching all refer to the same normalized bytes. Each update goes through a new decision. Revocation blocks further downloads and admissions. The [review workflow](MARKETPLACE.md) describes the resource limits, role checks and external design references.

The [world configuration](MODS.md#configure-a-world) belongs to each room. Hosts can change a setting without making a new release. The server combines the base catalog, approved packs, world values and per-flag overrides for that room. It checks mod settings against the definitions in each selected pack. The [script interpreter](../src/shared/mod-script.ts) turns the allowed syntax into a bounded sequence of event checks and effects. [The host](../src/server/mods.ts) supplies the current pilot, applies cooldowns and owns the result.

The [garage](../src/server/community/garage.ts) has a separate store of optional cosmetic purchases. The host checks the authenticated pilot’s access when the driver takes a seat and during play. The model ID selects the rendering blueprint. Movement and hit detection use the same chassis for all five stock appearances. The Mod Bank cannot issue purchases.

## What happens in a server tick

The host limits catch-up to six ticks per scheduler pass. In a sustained overload, matches can slow down. The first round starts immediately. Zero values for `minutes` and `goal` disable timeouts and score limits independently. Both are zero by default. Setup and intermission timers still work. When a goal or time limit ends the round, an intermission displays results for 12 seconds. The next round keeps the same participants and room code and gives returning players a three-second countdown.

During play the host rotates the first driver each tick to share priority for contested pickups. An ordered queue preserves the duration of each input, even when a press and a release arrive together. It processes at most one driving step per host tick and ignores old sequence numbers. A steady input needs one transmission every two ticks. The host fills the intervening step only after the next timestamp confirms it. During a short network gap the host holds the last reported pose. After the wait allowance runs out, at most 450 ms, neutral controls and gravity take over. Shots, reloads and match time keep advancing during that wait.

| Module | Responsibility |
| --- | --- |
| [State](../src/server/state.ts) | Owns the mutable frame, event records and seeded random choices for one match. |
| [Bots](../src/server/bots.ts) | [Perception](../src/server/perception.ts) buffers cockpit, radar and public objective observations. [Navigation](../src/server/navigation.ts) plans routes around obstacles. [Tactics](../src/server/tactics.ts) estimates intercepts from observed motion, checks allies and evaluates visible threats. Bots submit the same controls as drivers. |
| [Motion](../src/shared/motion.ts) | Updates acceleration, turn rate, traction, gravity, air control, jumps, dashes, pads and gates. |
| [Geometry](../src/shared/geometry.ts) | Handles rotated footprints, ramps, roof support, bridge clearance, segment contact, vehicle bounds and gate transforms. |
| [Power flags](../src/server/flags.ts) | Selects eligible pennants, applies blueprints, advances timers and returns pads to use. |
| [Combat](../src/server/combat.ts) | Resolves arcade effects, moving projectiles, beams, pulses, decoys, shields, assists and knockouts. It tracks prior contacts so one wave cannot score a hit every tick. |
| [Objectives](../src/server/objectives.ts) | Tracks possession, passes, resets, relay charge, crown time and team flag delivery. |
| [Vision](../src/shared/vision.ts) | Supplies the cockpit pose, centered launch point, identification cone, visibility and ranking rules. Ordinary shots follow the sightline. |

Tanks normally have one flag slot. The `double-flags` plugin on [Apocalypse](APOCALYPSE.md#double-flags) allows two distinct powers or one objective and one power. The host keeps each pickup ID, remaining uses and reserved site separate. Two powers use an ordered `first+second` key and append individual meters to the pilot row. The host and both clients resolve that key from the room’s tuned flags. Shots keep their launch key after a drop. Derived flags never enter spawn pools or the published catalog.

The private server state tracks which power is assigned to each site. The public catalog omits site pools and neither welcome messages nor regular snapshots carry an unclaimed type. A pickup announces its power when someone claims it. Vehicle artwork is cosmetic. Changing the height of a painted fin cannot change the server’s contact bounds. A gameplay flag can explicitly change those bounds.

### Extending an effect

[The blueprint helpers](../src/shared/blueprints.ts) compose ordinary data for the pack loader. The [shared shot functions](../src/shared/shots.ts) resolve launch, lifetime, tint and visibility. The host selects a moving bolt, instantaneous beam, expanding wave or stationary pod. Motion, impact, presentation and audio are independent properties. The hit and rendering paths read the source ID carried by the shot or event, even if a power has changed hands in the meantime. The game does not dispatch on a particular flag ID, code or team name.

The host sweeps from the cockpit to the nominal launch point first. A beam then resolves its remaining path in that tick. Each segment carries the same shot ID and its own endpoints. The [beam renderer](../src/client/render/gpu/beams.ts) and radar draw the segments independently, leaving the space between paired gates empty. Only the trigger plays the launch cue. See the [blueprint guide](BLUEPRINTS.md#composing-data-in-typescript) for a working example and [tests](../tests/blueprints.test.ts) for a fully replaced pack.

The Use action is independent of Identify. Overthruster resolves Use inside [shared movement](../src/shared/motion.ts). A press on a raised surface records all supporting map blocks, including seams. Normal gravity and horizontal velocity continue. The solver ignores just those blocks until touchdown, a portal crossing or an equipment change. The wire format includes that temporary list for prediction. Guided Missile uses the same action to lock, and [Dimension Door](../src/server/doors.ts) uses it to launch and enter a portal. The shot launch calculation supplies the velocity and lifetime. An immutable flight segment lets the renderer advance the ring, lamp and radar marker together between snapshots. The ring travels unimpeded until expiry or the next Use press. That press consumes the ring and the host checks hull clearance and player occupancy at the current aperture. A blocked attempt leaves the player in place and shows “Portal blocked” without playing a warp sound.

Proximity cascades resolve on the host. For each lethal hit, [combat](../src/server/combat.ts) captures the center, owner, interaction plane, radius and a set shared across the chain. An 11-tick delay lets the dust front reach the affected distance. A reflected self-hit can start the chain. It counts as a loss for the shooter, and opponents hit later still count toward their score. Shields, invulnerability and team rules are evaluated at the instant each blast reaches full radius.

### Private test drives

The host attaches a [practice session](../src/server/practice.ts) only to a private room opened from the guide. An optional blueprint section sets the opening angle and places an existing bot in a clear lane. That bot can hold another power from the pack. Its controls pause for the configured time. Contacts, cooldowns, transfers and scoring run through the ordinary match simulation. The server validates the second flag at startup. A refill never resets the driver’s heading.

## Room commands

Each match has a [command registry](../src/shared/commands.ts). The [host](../src/server/commands/console.ts) creates a registry for each room and sends the menu and effective role on entry or a permission change. It authorizes each room command again on receipt. [Local handlers](../src/client/commands.ts) handle view, binding and download operations. The command definitions, policy, server extension points and browser adaptations are documented in the [API guide](COMMANDS.md).

The [match console](../src/client/match-console.ts) handles chat, whispers, combat reports, notices, sound cues and effect visibility for both clients. The browser session and desktop console supply network transport, clocks, audio playback and redraws. The command picker renders the first 12 options on entry. Scrolling or navigating past that page exposes the rest.

## Latency and network representation

[Prediction](../src/client/prediction.ts) runs shared movement at 60 Hz and interpolates the last local step. The browser and Vulkan clients opt into the host’s `driverPoses` capability when available. They compare the host position and aim with the saved endpoint at the acknowledged input sequence and held step. Ordinary network delay leaves the cockpit alone. If the paths diverge, the client starts from the host state and replays only later movement, without repeating any attacks. Spawns and scripted moves use `relocate` in [motion](../src/shared/motion.ts) to advance the placement number and discard the old drive.

[Driver validation](../src/server/driver.ts) checks the submitted endpoint against the shared movement result, level boundaries, floors and solid geometry. A rolling allowance for small differences replenishes on host time. The host keeps up to two seconds of its own modifier history to account for the delay between a pickup and its appearance on the driver’s screen. The client cannot name a modifier or grant itself an ability. Older hosts receive only the original commands and use the earlier prediction and reconciliation path.

[Local launches](../src/client/launches.ts) reserve a ready slot and show a shot, flash, beam or wave on the first available draw. At high refresh rates this can happen between fixed steps. The following input carries the same press and sight line. The host checks the origin, sweeps the gap from the cockpit to the tip, and applies [shared launch rules](../src/shared/launch.ts) for speed, spread, reload and special effects. Only the host resolves damage.

The host declines triggers from a previous placement or a substantially displaced tank before spending ammo. A non-aimed action such as dropping a flag can still cross a warp. [Dimension Door](../src/client/local-door.ts) previews the ring and launch sound immediately using the [shared path](../src/shared/door.ts). The ring, radar and light retain the local flight time when the host confirms the path. The second press hides the ring and waits for the host to resolve the landing. The host preserves the time between presses even when a parked driver's inputs arrive together.

The host echoes the firing sequence on both the event and the projectile. The owner maps each confirmed pellet onto the same visual ID, so trails continue and the sound plays once. The owner draws from the latest host flight extrapolated to the age already visible. A missing flight on an acknowledged snapshot ends the preview. A refused launch also frees the speculative slot. Remote drivers use [interpolated snapshots](../src/client/projectiles.ts), including real contact positions at rebounds and separate points on either side of a gate.

[Playback](../src/client/presentation.ts) measures the phase of arriving snapshots over roughly a second. It adjusts the presentation clock gradually and holds at the most recent genuine sample when the buffer runs dry. This keeps the 20 Hz snapshot cadence out of steady camera movement. Input and the authoritative match keep their own fixed clocks.

[Display pacing](../src/client/frame-rate.ts) decides which browser callbacks need a fresh scene. The client keeps sampling the predictor and controls on skipped draws. The [timing guide](PACING.md) covers the fixed simulation clock, browser cadence, graphics timer, correction measurements and test cases.

A size change refits the contact volume once. A transfer refits directly to the new size so a small tank can swap powers under a low roof. Q is predicted on the same side of the movement step as a server drop. The former holder has to leave the pickup radius before picking it up again. The cockpit eases the change in eye height over 215 ms, skipping this interpolation when a roof would obstruct the eye. This only changes the view. The driver stays on the support surface and the server uses the new launch height immediately.

Control messages are text JSON. For frequent frames, [the wire codec](../src/shared/wire.ts) packs repeated fields into ordered arrays and rounds positions to thousandths. Orientation and spin retain five decimal places. The host applies raw DEFLATE at level 1. The client uses fflate to decode. Each update is self-contained. A slow connection can skip a frame and recover from the next one, although it may miss a transient effect. Update the shared protocol version when making incompatible changes to these messages.

All viewers currently receive the same room snapshot. The renderer hides concealed opponents and the host respects visibility when identifying targets. A modified viewer can read more than the HUD shows. This design is intended for friendly matches. Read the [hosting guide](HOSTING.md) before sharing a host beyond a trusted group.

## Graphics and the model pipeline

Both clients use the same [camera planes](../src/client/render/camera.ts), [vehicle selection](../src/shared/garage.ts) and [graphics budget](../src/client/render/gpu/profile.ts). The active plan governs both event creation and frame drawing. WebGL and Vulkan translate it into their own passes. Vulkan uses reversed floating-point depth for the main view and gates. Shadow maps keep forward depth.

The [Sentry blueprint](../src/shared/models/sentry.json) is reserved for bots. The host assigns it at admission. Player and mod catalogs cannot grant it. Renderers use the bot marker to resolve the visible hull even when a flag would normally replace a model. The [version module](../src/shared/version.mjs) combines the package version and channel stamp for window titles, installers and menu labels.

The arenas combine painted mountain horizons with modeled stone buildings, glass, fabric and sunlit metal. Each model uses an independently selected livery. See the [art notes](ART.md) for image sources and the [rendering guide](GRAPHICS.md) for shadow coverage, GPU ray queries, lighting and fallbacks.

| Layer | Implementation |
| --- | --- |
| Browser | [Engine](../src/client/engine.ts) uses Three.js on WebGL 2. It shares a renderer between [the garage](../src/client/render/garage.ts) and [the arena](../src/client/render/arena.ts). The scene and HUD follow the display’s pixel density. Auto can reduce effects under load while keeping display resolution. |
| Desktop | [The native scene](../native/src/scene.ts) prepares geometry for the [C++ Vulkan renderer](../native/gpu/frame.cpp). [The HUD](../native/src/hud.ts) records radar and sight primitives alongside the same frame’s camera. Vulkan draws those primitives in a single instanced pass, with a cache for text labels. [The desktop panel](../native/src/panel.ts) reuses Preact menus with WebKitGTK on Linux and a separate Chromium process on Windows and macOS. Vulkan composites the surfaces. |
| Models | [Tank](../src/client/render/tank.ts) and [shapes](../src/client/render/shapes.ts) build a hierarchy from JSON. Static surfaces are batched by moving group. Tread instances, rotating wheels, recoil, crest decals and cloth move with their assemblies. A driver’s compact and detailed meshes share animation state. [Wreckage](../src/client/render/wreckage.ts) separates named groups on a knockout. |
| World | [Terrain](../src/client/render/terrain.ts), [signs](../src/client/render/wayfinding.ts) and [sky](../src/client/render/sky.ts) turn map data into an arena. The lobby preview, radar, server collision and scenery share the same layout. |
| Feedback | [Effects](../src/client/render/effects.ts), [markers](../src/client/render/markers.ts) and [instruments](../src/client/render/instruments.ts) supply trails, bursts, radar, aim and objective cues. [Web Audio](../src/client/sound.ts) mixes [bundled sounds](../src/client/clips.ts) and [mod flag cues](../src/client/flag-sounds.ts) with distance attenuation, stereo positioning and optional reflections. |
| Knockouts | The host sends the configured defeat effect with the event. [Incineration](../src/client/render/incineration.ts) uses the vehicle surfaces as the source of ash. A fracture separates the original parts and raises dust. Laser uses a [molten hull and pool](../src/client/render/melt.ts). A mushroom cloud adds a pressure front tied to the server radius. Other knockouts use the usual explosion. |
| Interface | [Preact views](../src/client/ui/) present the room browser, garage, guide, preferences, scores and touch controls. [Profile](../src/client/profile.ts) persists local choices. |

**Why JSON and GLB coexist** · A model blueprint is the editable source. A new team can reuse every vehicle, and the game can animate a part or change a decal without producing a new asset file for every combination. Profiles allow curved and asymmetric shapes. Blender is optional.

For interchange, `npm run models` uses the same high-detail builder. [The exporter](../scripts/studio/bake.ts) recovers individual named parts from the batches and converts instances to meshes. [The animation baker](../scripts/studio/animate.ts) turns the moving assemblies into two looping, four-second clips. The Idle clip contains gentle movement and cloth motion. Drive adds individual tread paths and wheel rotation in place. The spinning parts use whole turns to close the loops. The runtime can vary speed continuously, change pennants and react to hits. These interactive behaviors remain in the game. A GLB is an export in one livery and edits to it do not flow back into the JSON.

[The export test](../scripts/models.ts) runs Khronos validation. [A separate viewer](../scripts/studio/view.ts) loads each GLB, plays both clips, checks the moving links and cloth, and measures the seam between first and final poses. [The standalone garage](../scripts/studio/showroom.ts) uses the GLBs directly. It bundles geometry, textures, animation clips, libraries and fonts into a single offline HTML page.

## Where to change something

Start with the [blueprint guide](BLUEPRINTS.md) for a map, vehicle, team, palette, tuning value or a flag that combines existing effects. For a new behavior, add a typed setting in [the schema](../src/shared/content.ts), implement the server rule and any shared movement or visibility logic, then add its client feedback and a focused test. Regenerate the editor schemas. Adding a game mode also requires scoring, objective logic, bot priorities, HUD text and a lobby entry.

Run `npm test` for rule, input, simulation, prediction and network checks. `npm run playtest` runs bot matches for every stock island and mode. `npm run test:browser` exercises the built browser client against a real host. `npm run benchmark` measures two loopback room sizes. [The main guide](../README.md) contains setup and packaging commands.
