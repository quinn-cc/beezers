# Hosting Beezers and creating mods

Quick Play runs a private bot match with local match commands. Multiplayer opens the configured public lobby. Private server lets a player pick a map, teams, rules and packs. Send friends the six-character code or the invite URL. A code works on the host that issued it. A private match stays out of the public list and ends when its last player leaves.

Rooms with mods require an installed client to play or observe. Browser players can inspect the required packs, build a draft and export their own work. A room card or invitation that requires a mod links to [desktop downloads](https://beezers.io/downloads/). The browser cannot install a server pack, even if old pack data is cached locally.

## Build a pack

1. In the browser, choose **Multiplayer → Mod bank → Create mod**. Edit the sample, inspect the map preview and save a local draft. Export the validated JSON. Saving a draft and exporting a pack both stay on the device.
2. A host operator reviews the pack and places it in `content/mods/`. Choose a unique ID and a three-part version. In a source checkout run `npm run validate`. In the server ZIP, startup validates the catalog before opening the listener.
3. Restart the host. In the installed game, go to **Private server** and open **Server mods**, enable the pack and choose a world. Players can inspect the same pack in the mod bank and uninstall it later.
4. For an operator-run room, reference the pack by ID in `content/lobby.json`. The unmodified game includes the Moonrise variant and two official presets.

```json
{
  "api": 1,
  "id": "orchard",
  "version": "1.0.0",
  "name": "Orchard",
  "author": "Local host",
  "description": "Higher jumps and copper trim.",
  "variants": [{
    "from": "windward",
    "id": "orchard-heights",
    "name": "Orchard Heights",
    "description": "Jump over the inner courtyard.",
    "gravity": 7.2,
    "colors": { "trim": "#b57445" }
  }]
}
```

The [mod schema](schemas/mods.json) covers maps, variants, tanks, team definitions, palettes, flags and physics tuning. The [blueprint guide](BLUEPRINTS.md) describes the building blocks. A new blueprint needs a fresh ID. Variants start from a base map. Flag pickup pools stay on the server. Each pack must work on its own, and the resulting combination must also validate. No scripts, arbitrary URLs, binary payloads or direct public uploads are accepted.

Each server can offer up to 64 packs. A room uses up to six, in order. A pack is limited to 512 KiB. The server publishes a normalized JSON payload and a SHA-256 digest. Clients check the exact size, digest, fields and compatibility. The digest identifies the bytes. Operators still review every pack they offer.

## Run your own host

Extract the server ZIP, use Node.js 22.13 or newer, and run `node Beezers.mjs`. The default listener is loopback on port 4173. Use `--lan` for LAN play. For internet hosting, configure a public HTTPS origin, a reverse proxy with WebSocket support and persistent account storage. See [hosting](HOSTING.md) and [accounts](ACCOUNTS.md) for details. Keep account databases and private keys outside the content tree.

Only the operator defines public slots. The [lobby schema](schemas/lobby.json) controls them. An empty `servers` array allows only private rooms. A slot is discoverable when idle and starts its simulation on demand. Set `rules.minutes` to `0` to play until the score goal, or to a whole number from 1 to 30 for timed rounds. Every published room is human-only. The host ignores legacy bot fill settings in public slots, and the directory rejects listings that report bots. For example, with the Orchard pack installed, use the following file.

```json
{
  "version": 1,
  "servers": [
    {
      "code": "TREES2",
      "title": "Orchard Club",
      "mods": ["orchard"],
      "rules": { "map": "orchard-heights", "mode": "capture", "minutes": 8 }
    }
  ]
}
```

Client-created matches cannot change these presets. Codes use six uppercase letters or digits 2 through 9. After updating rules or packs restart the server and check `GET /api/rooms` before distributing the public URL.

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
| `GET /api/mods/{sha256}` | Immutable normalized pack bytes for installed clients |
| `POST /api/directory/presence` | Short-lived signed status updates, disabled until an operator approves a partner |

The WebSocket join request includes the current protocol, catalog revision and ordered `mods` hashes. This applies to observers too. Each simulation owns its rules and physics. Modded rooms never write to the base catalog or the private Quick Play instance.
