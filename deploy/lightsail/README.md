# Beezers on one Linux host

The [site](https://beezers.io/), [lobby](https://beezers.io/?multiplayer), [community](https://beezers.io/community/) and [downloads](https://beezers.io/downloads/) share one HTTPS origin. The same Node process accepts browser and desktop WebSocket connections on `/arena` and simulates each room at 60 Hz. The [configured lobby](../../content/lobby.json) lists Harbor League, Night Shift, Red Rock Rumble and Apocalypse even when empty. A simulation starts on demand and stops when the last client leaves. Quick Play creates a private bot match.

The production installation uses one Ubuntu 24.04 LTS Lightsail instance in Northern Virginia (`us-east-1`) and an attached static IPv4 address. Check the [current instance prices](https://aws.amazon.com/lightsail/pricing/) and [billing FAQ](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-frequently-asked-questions-faq-billing-and-account-management.html) before resizing or detaching an address. The website and installers share the instance transfer allowance. Use `--region us-east-1` explicitly for the host. The [mail relay](../mail-relay/README.md) and sending identity remain in the original project region, Ohio (`us-east-2`). The [project Region rules](https://docs.aws.amazon.com/accounts/latest/reference/project-regions.html) apply to regional services.

## Runtime layout

- The Lightsail firewall exposes TCP 80 and 443. Keep SSH closed outside operator maintenance. During maintenance allow only the operator's current source address. The public network never needs inbound TCP 4173 or UDP discovery.
- The apex DNS-only A record points at the attached static address. The www CNAME points at the apex. Caddy manages both TLS certificates, redirects www and HTTP, serves WebSocket upgrades, blocks LAN and local audio APIs and replaces incoming client-IP headers.
- Node 22.13 or newer lives at `/usr/local/bin/node`. Caddy uses `/etc/caddy/Caddyfile`. Install [the unit](beezers.service) as `/etc/systemd/system/beezers.service`. Use a dedicated `beezers` system user and group with no login shell. Build directories are read-only to this user.
- `/opt/beezers/current` links to `/opt/beezers/builds/vX.Y.Z`. `/opt/beezers/downloads` links to `/opt/beezers/releases/vX.Y.Z`. Each versioned directory is owned by root. Keep one verified previous pair for rollback.
- `/var/lib/beezers` holds persistent community data, independent of both links. Protect this directory and maintain a consistent off-host SQLite backup before schema changes. See [accounts and backups](../../docs/ACCOUNTS.md). Live rooms are in memory. A service restart ends them.
- `/etc/beezers/server.env` is a root-only file with mode 0600. For a guest-only service set `BEEZERS_PUBLIC_ORIGIN=https://beezers.io`. For production email, use the relay or SMTP. To reserve a new owner, supply `BEEZERS_OWNER_NAME` and `BEEZERS_OWNER_EMAIL` together before registration. Ownership starts only after the mailbox is verified. For a verified existing account, configure `BEEZERS_OWNER_ID` alone. See [site access](../../docs/ACCOUNTS.md#site-access). Never put credentials in the web root, source archive, release artifacts or game client. Keep local audio import on the player device.

For initial provisioning point the two links at the first verified matching build and releases directory, then enable the services.

```sh
sudo systemctl daemon-reload
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable --now beezers caddy
curl --fail https://beezers.io/health
```

## Promote a build

1. Use the matching [GitHub build](../../docs/RELEASES.md) for the server and all four installers. Confirm its commit, the CI result and the release asset digests. The unsigned installers have SHA-256 checksums. A checksum alone does not verify the publisher.
2. Copy only `manifest.json`, `SHA256SUMS` and the five listed downloads into a fresh staging directory on the host. Verify the checksums there. Extract `Beezers-Server.zip` as the unprivileged operator. Use the enclosed `Beezers/` directory as the build. This keeps the running server byte-for-byte identical to the downloadable host. The sample commands assume `stage/releases/` is the staged download directory. Install the reviewed activation script as `/usr/local/sbin/beezers-activate` with mode 0755 and owner root.

```sh
set -eu
version=v2.5.0
(cd stage/releases && sha256sum --check SHA256SUMS)
python3 -m zipfile -e stage/releases/Beezers-Server.zip "stage/$version"
sudo mkdir "/opt/beezers/builds/$version" "/opt/beezers/releases/$version"
sudo rsync -rt --chown=root:root --chmod=D755,F644 "stage/$version/Beezers/" "/opt/beezers/builds/$version/"
sudo rsync -rt --chown=root:root --chmod=D755,F644 stage/releases/ "/opt/beezers/releases/$version/"
sudo beezers-activate "$version"
```

3. [Activation](activate.sh) checks every asset hash and byte count, the extracted server, and that the running instance has zero rooms and clients. It switches each link with a rename, restarts the game and checks local health and the versioned manifest. Failure after switching invokes rollback. Promotion requires a short restart. To roll back a working deployment manually, pass the previous version after checking data compatibility. The script expects the current host to be up.
4. From the repository, check live gameplay and download range requests. The smoke test opens one temporary unlisted room and closes both connections. The optional full room test uses 22 bots and two clients for about 15 seconds on an idle server. Run it only on a host you operate.

```sh
npm run test:public -- https://beezers.io --release 2.5.0 --neural --nightly
npm run test:public -- https://beezers.io --release 2.5.0 --neural --full-room
```

The first command checks the checksum lists and byte ranges on both channels. Omit `--nightly` on hosts with only Stable downloads. Add `--full-downloads` to stream every selected file and compare its SHA-256 digest. Both channels together transfer about 1.1 GB for this release.

5. Check `systemctl status beezers caddy`, `journalctl -u beezers`, disk space, CPU burst capacity and transfer. Close the temporary SSH rule and confirm the firewall. Stable builds stay private in GitHub until promoted explicitly to the public host. No GitHub or AWS token is needed by the serving process.

## Website updates between game releases

The optional [site handler](site.caddy) serves page changes without modifying the signed downloads or restarting live rooms. Install it as `/etc/caddy/beezers-site.caddy`, validate the Caddyfile and reload Caddy. Keep the page files in a root-owned `site/` folder under the active release directory. The handler only serves the listed public routes when a matching file exists. The next version automatically uses its own bundled website.

Build the pages from the deployed game revision with just the website changes. Copy the changed files from `dist/web` and their matching hashed assets, with `community.html` also at `community/index.html`. Verify the page and asset hashes before renaming the staged folder to `site`. To roll back, rename the folder out of the serving path. Never put manifests, installers, private settings or server files there.

## Nightly downloads

The [Caddyfile](Caddyfile) imports [nightly.caddy](nightly.caddy) as `/etc/caddy/beezers-nightly.caddy`. Caddy serves `/downloads/nightly/` from `/var/lib/beezers-nightly/public/`. It passes only PUT requests on `/api/nightly-publish` to the separate loopback listener at port 4174.

1. Provision a dedicated system user and group named `beezers-nightly` with no login shell. Install [nightly.mjs](nightly.mjs) as `/usr/local/lib/beezers-nightly/nightly.mjs` and [beezers-nightly.service](beezers-nightly.service) under `/etc/systemd/system/`. Keep the script, service unit and public key owned by root. The unit creates the state directory. Its process has no access to game data or release links.
2. Generate an Ed25519 key pair for this publishing channel. Store only the PEM public key as `/etc/beezers-nightly/public.pem` on the host. Put the private PEM in the GitHub environment secret `nightly-downloads / BEEZERS_NIGHTLY_SIGNING_KEY` and restrict that environment to the main branch. Keep the production update key separate.
3. Reload systemd, enable and start `beezers-nightly`, validate the Caddy configuration and reload Caddy. An unsigned PUT must return 403. Run the [nightly workflow](../../docs/RELEASES.md#try-a-nightly-build) and check the published manifest, installer sizes and SHA-256 hashes. No inbound firewall change is needed for publication.

The receiver authenticates the manifest before reading file data. It checks the timestamp, build order, names, lengths and hashes, stores a complete build and replaces the public manifest with one rename. It keeps the latest three builds. A failed upload never changes the stable downloads or the game.
