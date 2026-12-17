# Hosting a Beezers game

One process serves the page, its local assets, the room directory and the live simulation. Everyone who wants to meet must connect to the same host. The default process listens only on its own computer.

## Public service

Open [beezers.io](https://beezers.io/?multiplayer) or choose **Multiplayer** in the installed game. The public list comes from Beezers.io. Selecting a public room connects you to its host. Use **LAN & hosts** for local games. See [the single-host instructions](../deploy/lightsail/README.md) to operate this deployment.

## Local and LAN play

Use Node.js 22.13 or newer. Extract the entire portable archive and run the following in the folder that contains `Beezers.mjs`.

```sh
node Beezers.mjs
```

Open [the game](http://127.0.0.1:4173/) and select **Quick Play**. On a trusted network, choose **Multiplayer → Servers → Share on LAN**. Select a private interface and give friends the displayed address. This adds a temporary listener for the current game. **Stop sharing** closes LAN connections while local sessions continue. To run a dedicated LAN host instead, stop the first process and run

```sh
node Beezers.mjs --lan
```

The host prints its non-loopback IPv4 addresses. Choose the one for your shared network. Use that address on every device, including the computer running the host, so that copied invitation links work. The LAN option listens on all IPv4 interfaces. The game uses one TCP port for the page and WebSocket connection. Discovery uses the [Node UDP socket API](https://nodejs.org/api/dgram.html) on multicast group `239.255.41.73` and UDP port 41735. **Find servers** sends a short-lived query with a one-hop limit. Replies include the chosen server label, public room and player counts, protocol number and TCP port. No player names, private rooms or passwords are advertised. Set `BEEZERS_SERVER_NAME` to label this host. A LAN that blocks multicast can still use direct addresses and invites. A browser can request discovery through its local Beezers process. A remote website has no access to this control.

From a source checkout, run `npm ci` and `npm run build` first. Then use `npm start` for local play or `npm run lan` for LAN play. The development command `npm run dev` runs a watched host and Vite middleware on loopback port 5173. A watched restart ends current rooms.

| Setting | Default | What it controls |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | The address to bind. An explicit value takes priority over `--lan`. |
| `PORT` | `4173` | TCP port. Set it to `0` to request a free port and read the printed address. |
| `CONTENT_DIR` | `content` | Complete blueprint pack loaded at boot. Use an absolute path to keep custom packs separate from build output. |
| `BEEZERS_SOUND_DIR` | Automatic lookup | Absolute path to a local data directory. Set `off` to disable automatic lookup. |
| `BEEZERS_RELEASES_DIR` | `artifacts/releases` | Folder of [installer assets and checksums](RELEASES.md). |
| `BEEZERS_ACCOUNTS` | Automatic | Set `off` for guest play only. See [account and mail configuration](ACCOUNTS.md). |
| `BEEZERS_OWNER_KEY` | Unset | Optional host operator credential for `/password`. Keep it private. |
| `BEEZERS_OWNER_NAME` | Local host | Display name for `/owner`. Pair with the owner email to reserve an initial account. |
| `BEEZERS_OWNER_EMAIL` | Unset | Reserved mailbox. [Owner verification and admin grants](ACCOUNTS.md#site-access) require a verified account. |
| `BEEZERS_SES_URL`, `BEEZERS_SES_PRIVATE_KEY` | Unset | Optional signed [transactional relay](../deploy/mail-relay/README.md) instead of SMTP. |
| `BEEZERS_SUPPORT_MODE`, `BEEZERS_STRIPE_KEY` | Off | [Optional website tips](ACCOUNTS.md#optional-support-payments). Keep keys in the private host environment. |
| `BEEZERS_STRIPE_WEBHOOK_SECRET` | Off | Enables [supporter tank checkout](ACCOUNTS.md#supporter-tanks) alongside the Stripe key and public HTTPS address. Keep it on the host. |
| [server.json](../content/server.json) | Bundled rules | Public game defaults, physics, room and connection limits. |

An example for a POSIX shell uses a second port and a separate pack.

```sh
PORT=4200 CONTENT_DIR="$HOME/beezers-pack" node Beezers.mjs
```

In PowerShell set `$env:PORT = "4200"` on its own line before starting Node. Stop the host with Ctrl+C. Always reload clients after a catalog change.

## Bundled sound and local overrides

The browser, practice site, phones and desktop installers include 34 original recordings and [license notices](../public/sounds/NOTICE.txt). Builds validate file hashes before packaging. Public deployments serve the fixed assets at `/sounds/`. Click or press a key once to start browser playback. On a loopback host, the [optional library](../src/server/sound-library.ts) can also find local recordings.

The private `/api/sounds` index and `/api/sounds/{cue}` routes require a loopback-bound host, loopback peer, local host name and game request header. They reject forwarded and cross-origin requests. Responses forbid caching. The host accepts cue IDs only. It checks the identity, size and WAV header of the open file before sending it. A replaced installation may require a host restart. **Keep these routes private.** For a deployment behind a proxy, set `BEEZERS_SOUND_DIR=off` and exclude `/api/sounds` and its subpaths from forwarding.

Keep `BEEZERS_SOUND_DIR=off` on public hosts. Browser overrides under **Settings → Audio** stay on the current device. Resetting an override restores the installed or bundled sound.

## Room lifecycle

The [bot levels](BOTS.md) are `rookie`, `pilot`, `ace` and `neural`. To change the host default, edit `defaults.difficulty` in `content/server.json`. Pilots can select a level for Quick Play and for a new room with bot fill. Joining a room keeps its settings.

- **Quick Play** opens an isolated match with bots. The driver has owner permissions for all room commands there. No other driver or observer can join.
- **Multiplayer → Public lobby** lists the official worlds even when empty. Harbor League has four teams of ten on Windward Isle XL. Night Shift seats twenty drivers per side in Moonrise Pass. Red Rock Rumble admits 40 independent Rogues on Red Rock Ridge. Apocalypse has 20 Red and 20 Green drivers fighting for the two elevated flags. All four run without bots, score caps or round timers. Select a preview for gravity, rules and required packs. Installed clients ask before fetching a missing pack. See [server publication and mods](MODS.md).
- **Multiplayer → Private server** lets the host pick packs and a map and add teams with **Create team**. Each color can appear once. Names are optional. Castle Scarwall and Ashfall Abbey support two teams. The other stock maps allow two to four. Use [world and flag settings](MODS.md#configure-a-world) to tune movement, shots, flag effects and any enabled mods. **Create private room** validates the choices on the host. Share the invitation link or six-character code. Group restrictions still apply.
- **Wait in lobby** is on by default for created rooms. The server holds the simulation clock and bot fill while drivers join and chat. The host can start once all other drivers are ready. Observers have separate slots and no ready requirement. If the host leaves the next driver can start without inheriting admin commands. An idle lobby closes after 15 minutes or when the last driver leaves. Disable this switch to go directly from team selection to the spawn prompt. Neither path adds an opening countdown.
- **Flag Guide → Test drive** starts an isolated practice room with rookie bots and a refill action for the selected power. Other visitors cannot join practice rooms.
- **Join as observer** does not use a driver seat. Public worlds have no per-room observer limit. Observers can read room chat and select a driver on either scoreboard. They start in the highest-scoring cockpit and can opt back into automatic switching with **Follow leader**. They do not drive or send ordinary match chat. Admin communication is separate. Team messages go to drivers of that color. A direct message is delivered to the sender and chosen driver.
- A match restarts after results. The process removes its room when the last participant leaves. A connection loss removes a driver, including their running score. A return creates a new seat. Accounts, groups and forums persist separately from scores and matches.

The stock host allows 24 rooms and 240 WebSocket connections in aggregate, including pending joins and observers. Private rooms default to 12 drivers and eight observers. A room can request up to 40 drivers. Private hosts can fill up to 24 seats with bots. Measure actual capacity on the machine and connection you plan to use.

## Host access and room roles

The private room creator and practice driver have owner privileges in their rooms. Public players join without administration rights. An operator can use `/password` with the configured key over a local or encrypted connection. See [commands and extensions](COMMANDS.md) for the role boundaries, room policy and plugin API.

By default the [command pack](../src/server/commands/pack.ts) issues a random HttpOnly, SameSite=Strict cookie and hashes it with a per-process salt to obtain a temporary ID. Clearing cookies or restarting the host can change this ID. An embedding host can pass `commands.identify(req)` to supply a trusted account, hostname and transport security decision. A proxy on the same machine can appear to be a loopback peer. Restrict access to the backend and require authenticated TLS at the gateway before enabling operator login there. Accept identity information only from a trusted integration.

## Registered names

The same service hosts the browser, gameplay, registered accounts and the community pages. See [Accounts and email](ACCOUNTS.md) for SMTP, storage, HTTPS proxy configuration, access groups and the difference between the local test inbox and live email.

![The host has enabled a shared admin group and chosen to restrict entry to members.](images/group-settings.png)

## Container

For a full HTTPS service, follow the [Compose deployment guide](../deploy/README.md). The simpler container below starts a guest game behind a loopback port.

The [Dockerfile](../Dockerfile) builds and tests the portable package in a build stage. Its runtime uses the unprivileged `node` user. From the source root run

```sh
docker build -t beezers:local .
docker run --rm --name beezers -p 127.0.0.1:4173:4173 beezers:local
```

The container listens on its internal interfaces. The example publishes only to the host’s loopback address. For LAN play, replace `127.0.0.1` with the host’s LAN address. To supply an entire external pack, add `--mount "type=bind,src=$PWD/content,dst=/srv/beezers/content,readonly"` before the image name. Restart the container after changing the pack.

## Health and transport

| Path | Use |
| --- | --- |
| [`/health`](http://127.0.0.1:4173/health) | Status, protocol, blueprint revision, configured tick rate, active rooms and current WebSocket connections. The included Docker health check reads this route. |
| [`/api/catalog`](http://127.0.0.1:4173/api/catalog) | Public teams, palettes, models, flags, maps, default rules and physics. Map pickup pools stay on the host. |
| [`/api/commands`](http://127.0.0.1:4173/api/commands) | Command names, syntax, help and required access from the active registry. |
| [`/api/rooms`](http://127.0.0.1:4173/api/rooms) | Listed rooms, occupancy, rules and round time. |
| `/api/rooms/{code}` | Looks up a known room, including unlisted games. Returns 404 for absent codes and practice. |
| [`/community/`](http://127.0.0.1:4173/community/) | Website for forum topics, invitations and shared rosters. |
| [`/downloads/`](http://127.0.0.1:4173/downloads/) | Installers and server package when present on this host. |
| `/arena` | WebSocket for browser and desktop players. A matching protocol and blueprint revision are required. |

For HTTPS hosting, terminate TLS at a proxy and route the entire origin to the production process. Preserve the public Host header including any nonstandard port. Forward WebSocket upgrades and keep the original browser Origin header. The client picks `ws` or `wss` from the page URL. Leave idle timeouts above the 30-second heartbeat timeout. Serve the game at the root path. For multiple hosts use separate origins or arrange consistent routing to one process for both the directory and all connections to a match. There is no shared room directory across processes.

The host checks browser Origin against Host when Origin is present. It accepts an initial room definition up to 32 KiB to fit world, flag and mod settings. After joining, the inbound packet limit is 4,096 bytes. The host requires an initial join within eight seconds and allows 90 messages per second with a burst of 120. A driver may send a chat message every 650 ms. The server pings every 2.5 seconds and removes a peer after 30 seconds without a heartbeat. It skips snapshots while an outbound queue has at least 125,000 bytes pending and terminates a connection over 2,000,000 bytes.

**Trust boundary** · Drivers submit controls. The host simulates movement, hits and scoring. Snapshots include concealed positions, with the normal client applying the visibility rules. Verified accounts and group membership persist. Room moderation actions and operator credentials have their own scope. Anyone able to reach the host can attempt to create rooms, and invite codes can be shared. Use a trusted network or an access-controlled gateway for private games. Sharing a portable archive or copying a loopback link does not publish a server on the internet.

## Measured traffic

`npm run benchmark` starts a separate temporary host on loopback. Synthetic WebSocket drivers send changing inputs at about 30 Hz and receive complete compressed frames. The examples below are two 10-second measurement windows after the countdown, on the development machine.

| Connected drivers | Bots | Ticks/s | Snapshots/s per driver | Input KiB/s per driver | Downstream KiB/s per driver | Host snapshot traffic | 95th percentile ping |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 6 | 60 | 20 | 3.67 | 25.51 | 0.42 Mbit/s | 0.60 ms |
| 24 | 0 | 60 | 20 | 3.66 | 75.40 | 14.82 Mbit/s | 0.88 ms |

These numbers count application payloads. They exclude HTTP assets, WebSocket framing, TCP and TLS overhead. More shots, observers or rooms raise bandwidth. Ping is a local round trip. Only a test with remote players can establish internet latency and quality on a particular connection.

Run `node --import tsx scripts/profile-worlds.ts` to compare 40 simulated drivers under stock rules, Mirage and Tremors, rapid fire and a heavy scripted workload. Each case measures 20 seconds after a four-second warmup. Tick times include input, simulation and periodic snapshot compression. The payload fields estimate transfer volume for all drivers. This test runs in memory and opens no sockets. Compare snapshot hashes on the same Node version to check that an optimization preserves the gameplay results.

## Troubleshooting

- **A friend opens an empty game.** Check that both browsers use the same machine and port. A new process has a separate room list. A loopback URL always refers to the visitor’s own device.
- **The page loads but a join fails.** Check `/health`, the WebSocket upgrade, protocol version, room capacity and exact Origin and Host values at the proxy. Reload both browsers after a release.
- **The host exits during startup.** Run `npm run validate` against the selected content directory in the source project. A malformed blueprint, unknown ID or obstructed placement is reported before the port opens. If the port is already occupied, choose another `PORT`.
- **The frame rate drops.** Confirm the active GPU under **Settings → Graphics**. Type `/debug 4` in play and compare GPU time, draw intervals and corrections. Check [hybrid NVIDIA selection](GRAPHICS.md#selecting-the-gpu-on-a-hybrid-linux-laptop) and [pacing](PACING.md) before reducing quality.
