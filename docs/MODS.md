# Hosting Beezers and creating mods

Quick Play runs a private bot match with local match commands. Multiplayer opens the Beezers.io public lobby. Use the separate LAN and private room controls for a local host. Private server lets a player pick a map, teams, rules and packs. Send friends the six-character code or the invite URL. A code works on the host that issued it. A private match stays out of the public list and ends when its last player leaves.

You can play and observe modded rooms in a browser or an installed client. Choose **Download & join** to approve the required packs, or install them ahead of time from **Mod Bank**. Each client checks the bytes against the exact versions required by the host.

In the browser, the bank lists the current game's host. **Downloaded** shows locally installed packs from that bank. IndexedDB keeps them with the browser profile for that site, independent of the signed-in pilot. Clearing site data removes them. If persistent storage is unavailable, the game can keep a room's packs in memory for the current page. The offline practice site includes its own local bank.

## Configure a world

Open **Multiplayer → Private server**, choose a map and add at least two teams for team play. In Free-for-All every driver is a grey Rogue, including bots. Turn on **Allow Rogues** to offer an independent seat alongside the teams. Rogues can fight anyone, including each other. They have no base or team chat. They can collect power flags and the Crown, but only team members can carry a team flag or relay baton.

In room settings, `rogues` defaults to `false` except in Free-for-All (`mode: "solo"`), which always uses `teams: []`. A Rogue uses one of the world’s driver slots and is exempt from `maxPerTeam`. In Capture the Flag, `captureWipe` defaults to `true`. Set it to `false` to keep defenders alive after a capture.

The default time and score limits are both off. A timer can run from 1 to 30 minutes and a goal can run from 1 to 200 scoring units. With both enabled, whichever limit the room reaches first ends the round.

**World settings** applies to the whole room. Set gravity here for low-gravity jumps on any map. **Flag settings** shows the controls for one power at a time. Changing the selected flag keeps edits made to earlier flags. **Reset** restores the current group or flag. Installed packs can add more flags, each identified by its pack name, and a separate group of mod controls.

The same fields are available in `content/lobby.json`. For example, this server runs a stock world with low gravity, a three-hit Shield, three extra Wings jumps and a faster High Speed power.

```json
{
  "version": 1,
  "servers": [{
    "code": "GLIDE2",
    "title": "Glider Club",
    "rules": {
      "map": "windward",
      "minutes": 0,
      "goal": 0,
      "world": { "gravity": 6.5, "speed": 23 },
      "flagSettings": {
        "shield": { "chassis": { "shield": 3 } },
        "wings": { "motion": { "jumps": 3, "gravity": 0.75 } },
        "high-speed": { "motion": { "speed": 2 } }
      }
    }
  }]
}
```

### World fields

Use the following keys inside `rules.world`. Omitted fields inherit the physics and map settings supplied by the host and enabled packs. Changes apply to drivers and bots in this room. The map file and other rooms keep their original values.

| Controls | Keys and units |
| --- | --- |
| Driving | `speed` in m/s, `turn` in rad/s, `reverse` as a fraction of top speed |
| Slopes | `maxSlope` in degrees from 0 to 90, default 30. Gold radar arrows point uphill on climbable slopes. Tanks landing on steeper faces slide downhill under gravity. |
| Momentum | `acceleration` in m/s², `turnAcceleration` in rad/s². Zero gives immediate response on normal ground. |
| Jump and dash | `gravity` as positive m/s², `jump` in m/s, `dashCooldown` in seconds. Zero disables dash. |
| Weapons | `shotSpeed` in m/s, `shotRange` and `shotRadius` in meters, `slots` for concurrent reloads, `reload` in seconds, `inheritVertical` to add the pilot’s vertical velocity to ordinary shots |
| Life and restart | `health` in hits, `protection` and `respawn` in seconds, `manualRestart` for pressing Spawn after a knockout |
| Objectives | `returnTime` in seconds and `carrySpeed` as a multiplier |

`shotRadius` changes the drawn bolt width and its contact with blade-shaped hulls such as Narrow. Standard tanks keep the same round hit volume.

### Flag fields

Under `rules.flagSettings`, use a flag ID from the active catalog. All flags support `enabled`, `duration` in seconds and `charges` in shots. Zero gives unlimited duration or shots. Droppable flags also expose `release.height` and `release.grabs`. Other fields follow the flag’s [blueprint](BLUEPRINTS.md). The controls and numeric ranges come from the same [flag settings](../src/shared/flag-settings.ts) used for validation.

| Family | Examples |
| --- | --- |
| Motion | Wings flaps, lift, gravity and steering. High Speed and Quick Turn multipliers. Burrow depth and underground speed. Agility burst length and speed. Tiny and Thief size. |
| Defense | Shield hit count, Steamroller damage and repair intervals |
| Weapons | Guided Missile steering and arming delay. Beam and Rapid Fire speed, range and reload. Ricochets, vertical velocity, Thief recovery, shockwave radius and duration. |
| Visibility and use | Stealth radar visibility, disguise, Seer reveal and Dimension Door motion |

The host rejects unknown IDs, unrelated abilities, out-of-range values and incompatible settings. A flag mod receives controls for its own supported fields automatically. A custom gameplay mechanic can also [declare settings and handlers](MOD-SCRIPTS.md).

## Build a pack

1. In the browser, choose **Community → Mod Bank → Submit a mod → Blueprint editor**. Edit the sample, inspect the map preview and save a local draft. Export the validated JSON. Saving a draft and exporting a pack both stay on the device.
2. Choose a unique ID and a three-part version. You can also build a [ZIP package with scripts, artwork, screenshots and sound](MOD-PACKAGES.md). A self-hosting operator can review a JSON pack, place it in `content/mods/` and run `npm run validate`. For the public catalog, follow the [submission and review guide](MARKETPLACE.md).
3. Restart the host. In the game, go to **Private server** and open **Server mods**, enable the pack and choose a world. Players can inspect the same pack in the mod bank and uninstall it later.
4. For a public room, list pack IDs in `content/lobby.json`. [Moonrise](../content/mods/moonrise.json) changes a world’s palette. [Tremors](../content/mods/tremors.json) emits shockwaves on hard landings. [Mirage](../content/mods/mirage.json) leaves a decoy and grants a speed burst on power flag pickup.

```json
{
  "api": 1,
  "id": "orchard",
  "version": "1.0.0",
  "name": "Orchard",
  "author": "Local host",
  "description": "A copper-trimmed courtyard.",
  "variants": [{
    "from": "windward",
    "id": "orchard-heights",
    "name": "Orchard Heights",
    "description": "Jump over the inner courtyard.",
    "colors": { "trim": "#b57445" }
  }]
}
```

The [mod schema](schemas/mods.json) covers maps, variants, tanks, team definitions, palettes, flags, physics tuning, package art, sound and [gameplay scripts](MOD-SCRIPTS.md). Each new blueprint needs a fresh ID. Variants start from a base map. Flag pickup pools stay on the server. Each pack must work on its own, and the resulting combination must also validate.

Each server can offer up to 64 packs. A room uses up to six, in order. Submission files can be up to 2 MiB. The normalized download can be up to 3 MiB. Clients check the exact size, SHA-256 digest, fields and compatibility. Operators review the packs they offer.

## Run your own host

Extract the server ZIP, use Node.js 22.13 or newer, and run `node Beezers.mjs`. The default listener is loopback on port 4173. Use `--lan` for LAN play. For internet hosting, configure a public HTTPS origin, a reverse proxy with WebSocket support and persistent account storage. See [hosting](HOSTING.md) and [accounts](ACCOUNTS.md) for details. Keep account databases and private keys outside the content tree.

A public [Mod Bank](MARKETPLACE.md) uses verified author accounts and a separate reviewer role. Open **Mod Bank** on the main menu, download a mod and choose **Create world** to start with it enabled.

Only the operator defines public slots. The [lobby schema](schemas/lobby.json) controls them. An empty `servers` array allows only private rooms. A slot appears while idle and starts on demand. Published rooms are human-only. The host ignores legacy bot fill settings in public slots and the directory rejects listings that report bots. This example adds the Orchard and Tremors packs, uses low gravity and sets a 16 m shockwave radius for an eight-minute match.

```json
{
  "version": 1,
  "servers": [
    {
      "code": "TREES2",
      "title": "Orchard Club",
      "mods": ["orchard", "tremors"],
      "rules": {
        "map": "orchard-heights",
        "mode": "capture",
        "minutes": 8,
        "world": { "gravity": 7.2 },
        "modSettings": { "tremors": { "radius": 16 } }
      }
    }
  ]
}
```

Client-created matches cannot change these presets. Codes use six uppercase letters or digits 2 through 9. After updating rules or packs restart the server and check `GET /api/rooms` before distributing the public URL.

For searchable credits, set `author` on a public or community slot. The directory can also publish up to eight public IPv4 or IPv6 addresses per slot in `publicIPs`. Only include addresses intended for public display. Leave this field out if the origin sits behind a proxy or changes addresses. The directory never discovers IPs from users, requests, or presence announcements. Search runs on the player's device and joining still uses the approved server origin.

## Publish to a community directory

Publication is optional. Each directory chooses its own partners. The official deployment initially hosts two local rooms and enables no partner keys. Self-hosted matches work by address and invite link without directory membership.

1. The independent operator creates a dedicated key outside all published paths. On Linux, run the following as an operator with a private working directory. Arrange for the game service to read the private key.

   ```sh
   umask 077
   openssl genpkey -algorithm ED25519 -out listing.pem
   openssl pkey -in listing.pem -pubout -outform DER | openssl base64 -A | tr '/+' '_-' | tr -d '='
   ```

2. Share the **public** output, HTTPS origin, room definition and any packs with the directory operator for review. Both hosts need the same game protocol, catalog revision, rules and ordered pack digests. After reviewing the host and its pack contents, the directory operator adds the approved room definition under the optional `community` array of `content/lobby.json`. Add `origin` (for example `https://play.example.org` without a trailing slash) and `publicKey` (the 59-character output above) alongside its code, title, rules and mods. Install reviewed packs on the directory as well. Restart and validate.
3. The independent server sets these variables and restarts in production mode. The directory must expose the presence route through HTTPS. Use a comma-separated list for multiple approved codes.

   ```sh
   BEEZERS_PUBLIC_ORIGIN=https://play.example.org
   BEEZERS_LISTING_KEY=/etc/beezers/listing.pem
   BEEZERS_ANNOUNCE_TO=https://directory.example.org
   BEEZERS_ANNOUNCE_CODES=TREES2
   ```

4. Look under **Multiplayer → Public lobby → Community servers** on the directory. **Visit host** names the destination and requires confirmation. The browser navigates to the host's own site. Desktop switches to that host's connection. Players see the current room and confirm any necessary downloads there. Sign-ins are scoped to their host. Phone clients currently use the official service only.

The server sends signed presence to `POST /api/directory/presence` every 30 seconds. Only approved origin, room, key and settings combinations appear. The payload has counts and round state, without player identities. The directory never fetches a user-supplied URL or forwards game traffic. Synchronize system clocks. If updates stop, a listing expires in 90 seconds. To delist immediately, remove its entry from the directory and restart. To rotate keys, update the pinned public key and the host's private key together.

## Discovery API

| Request | Result |
| --- | --- |
| `GET /api/rooms` | Public rooms, including idle slots and active partner invitations |
| `GET /api/rooms/{code}` | One room on this host, including private rooms with a valid code |
| `GET /api/mods` | Approved pack names, versions, authors, byte counts and hashes |
| `GET /api/mods/{sha256}` | Immutable normalized pack bytes for the same-origin browser game and installed clients |
| `POST /api/directory/presence` | Short-lived signed status updates, disabled until an operator approves a partner |

The WebSocket join request includes the current protocol, catalog revision and ordered `mods` hashes. This applies to observers too. Each simulation owns its rules and physics. Modded rooms never write to the base catalog or the private Quick Play instance.
