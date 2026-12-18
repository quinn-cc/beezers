# Run a Beezers server with HTTPS

The Compose project runs one unprivileged game service behind [Caddy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy). The gateway handles HTTPS and WebSocket upgrades. It overwrites proxy headers and blocks local sound and LAN management requests. The game process owns the match simulation, site, forum and accounts. Only the gateway has published ports.

For the live [beezers.io](https://beezers.io/) deployment, see [the Lightsail runbook](lightsail/README.md). It uses systemd and Caddy on a single host.

## Try a private deployment

Use a current Docker Engine with Docker Compose, Node.js 22 and OpenSSL. Run from the project root.

```sh
npm ci
npm run test:deployment
```

This test builds the real image, uses temporary loopback ports, verifies the gateway certificate with the temporary Caddy CA and delivers a registration code over STARTTLS to a disposable test mailbox. It checks the authenticated website, restarts the game service, checks that the session, group and topic survived, then joins two clients over WSS. Its project name, test volumes and issuer are unique to the run. It removes them on exit.

To include the installed browser and Vulkan clients, use a Linux machine with Docker, a [desktop build](../native/README.md), Playwright Chromium and Xvfb. Run from the checkout with the same game version. The default executable is `artifacts/Beezers-Desktop/Beezers`. Set `BEEZERS_DESKTOP_DIR` to a folder containing another build to test it.

```sh
npm run test:deployment:desktop
```

This runs the same gateway checks, then creates an account from the Vulkan menu, reads the confirmation code from the private SMTP sink and signs in again. A browser host accepts a shared admin roster, restricts the match and plays with the verified desktop pilot. Removing that pilot from the roster ends their session in the restricted room. The browser test pins that run’s local gateway key. The native client receives the test CA for this process only. The system trust store stays unchanged. Screenshots go to `artifacts/checks/vulkan-tls`.

To leave a local copy running, use the [Compose configuration](compose.yaml) with its defaults.

```sh
docker compose -f deploy/compose.yaml up --build -d --wait
docker compose -f deploy/compose.yaml ps
```

The game is at [https://localhost:8443](https://localhost:8443). Local Caddy certificates use a [private certificate authority](https://caddyserver.com/docs/automatic-https). A browser needs to trust that issuer for this local HTTPS test. You can verify the server without modifying any system trust settings.

```sh
docker compose -f deploy/compose.yaml cp web:/data/caddy/pki/authorities/local/root.crt /tmp/beezers-root.crt
curl --cacert /tmp/beezers-root.crt https://localhost:8443/health
docker compose -f deploy/compose.yaml down
```

## Put it on your server

1. Point a domain at your machine. Allow inbound TCP 80 and 443. Keep the game service’s internal port 4173 private. The gateway needs outgoing access for certificate issuance. The game service needs outgoing access to your mail relay.
2. Copy `deploy/.env.example` to `deploy/.env` on the server and restrict it to the deployment account. Set `BEEZERS_BIND=0.0.0.0`, `BEEZERS_HTTP_PORT=80` and `BEEZERS_HTTPS_PORT=443`. Set `BEEZERS_DOMAIN` to the domain alone and `BEEZERS_PUBLIC_ORIGIN` to the same domain with `https://` and no trailing slash. Choose an unused private subnet if the default overlaps an existing network. Reserve a fixed address near the end of that subnet for the proxy.
3. Configure the sender and SMTP settings described in [Accounts](../docs/ACCOUNTS.md). Keep secrets out of the repository and container image. Use a private environment file or your platform’s secret provisioning. No mail credentials ship with Beezers.
4. Run the following commands and check `/health` on the real origin. Visit `/community/` to register, verify and sign in. Use the same HTTPS address under **Multiplayer → Servers** on desktop. Create a public lobby and check a second connection before sharing the address.

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml config --quiet
docker compose --env-file deploy/.env -f deploy/compose.yaml up --build -d --wait
docker compose --env-file deploy/.env -f deploy/compose.yaml ps
```

## Operations

* To update, deploy the same revision to clients and server. Run the build and deployment commands again during a break. Active matches are in memory and end when the game service restarts.
* The `accounts` volume persists login records, groups and posts. Stop the game before backing up the volume or use SQLite online backup. Protect `certificates` and its private keys. A normal `docker compose down` keeps named volumes. Do not remove volumes during an upgrade.
* The database is local to this service. Route a given arena and its sessions to one process. A different deployment has its own account and lobby directory.
* For [integrated downloads](../docs/RELEASES.md), mount the individual release assets directory as a read-only volume at `/srv/beezers/artifacts/releases` in a Compose override. Copy the manifest, SHA256SUMS and all builds together. Keep secrets and backups outside that folder.
