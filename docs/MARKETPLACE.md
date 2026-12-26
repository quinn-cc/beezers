# Beezers Mod Bank

Everyone can browse the catalog at [Mod Bank](https://beezers.io/mods) or on [a local host](http://127.0.0.1:4173/mods). Open **Mod Bank** in the browser game to download packs from that host. The installed game opens the Beezers.io catalog from the main menu. You can read the description, see the creator, page through screenshots, open the creator’s readme and license, inspect adjustable settings and check the version, size and file digest before downloading. Browsing does not install a mod.

## Submit a package

1. Go to **Community → Mod Bank → Submit a mod**. Select **Download example ZIP** for a working mod with a custom flag, artwork, sound, script and room settings. **Download creator reference** gives you the guides and editor schemas. Both are public. To submit, sign in or create a verified pilot account.
2. Follow the [package guide](MOD-PACKAGES.md) and [gameplay script reference](MOD-SCRIPTS.md). Use a new ID for a new mod and increase the version for updates. Export a single JSON file from the browser’s **Community → Mod Bank → Submit a mod → Blueprint editor** editor or build a ZIP.
3. Select your file, confirm you may share its contents publicly and submit. The service assigns your verified pilot name. Remove personal information, credentials and files you do not have permission to distribute.
4. Open **My submissions** to check the status, inspect the normalized file or withdraw a pending release. After a rejection, read the reviewer’s note, make changes and submit a revised package. Reviewers cannot edit the file you sent.

A pending update leaves the previous release available. Approval replaces that release. A revoked release no longer appears in the catalog and the host stops serving its artwork, notes and package. It rejects new joins that require the retired hash. A running match keeps its existing content until it closes. Copies already on a player’s device are not remotely erased.

## Review and publish

The [site owner](ACCOUNTS.md) can open **Mod Bank → Reviewers** to add or remove another verified pilot. The owner can review by default. Site administration and mod review use separate grants. Even the owner needs a different reviewer for their own submissions.

1. Open **Review queue**, oldest first. Select a release and check the creator, listed changes, version, file size and SHA-256.
2. Inspect the cover, screenshots, flag prints, manifest, blueprints, script, readme and license. Play each sound at a comfortable volume. The review page displays plain text, still images and audio controls. It never runs the script. Check for impersonation, misleading descriptions, inappropriate content, rights to redistribute, hidden costs, extreme balance changes and excessive effects. Review the complete package again for each version.
3. Choose **Approve** to publish exactly that release or **Reject** and explain what the author should change. Confirm the decision. The author sees the decision and note.
4. Use **Published → Revoke** and include a reason to take a release down. The original author keeps the ID. A new release needs a higher version and another review.

## Architecture and safeguards

The design combines the review stage of [Steam Workshop’s curated model](https://partner.steamgames.com/doc/features/workshop/curated?l=english), the versioned single-package layout of [Factorio mods](https://lua-api.factorio.com/latest/auxiliary/mod-structure.html) and the explicit resource and behavior declarations in [Minecraft pack manifests](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/addonsreference/packmanifest?view=minecraft-bedrock-stable). Beezers uses one self-contained manifest, no dependency downloads and a fixed set of game actions. Like [mod.io’s automated review pipeline](https://docs.mod.io/moderation/automated-scanning/), the service checks uploads before they reach people. Here those automated checks cover archive structure, resource limits, content formats and the gameplay language. There is no antivirus integration or automatic approval. A reviewer still checks the actual content. No external marketplace account is required.

| Stage | Beezers implementation |
| --- | --- |
| Ingress | The [portal](../src/server/community/portal.ts) checks the web session, host, origin, custom header, media type and rate limits before reading the upload. Use HTTPS for a public host. The body is raw ZIP or JSON. |
| Quarantine | A [validator worker](../src/server/community/validate-mod.ts) on the standalone host receives bytes and a catalog copy. It has a time and heap budget. No account database or secrets are sent to it. The worker is for resource isolation. The script language itself limits behavior. |
| Archive and art | The [ZIP reader](../src/server/community/archive.ts) checks local and central records, paths, CRCs, compression and expanded sizes in memory. Files are never extracted to disk. The [PNG importer](../src/server/community/mod-image.ts) validates dimensions, format, chunks and bounded scanlines, then strips optional chunks and rebuilds the image. These checks follow [OWASP upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) and the [PNG specification](https://www.w3.org/TR/png-3/). |
| Audio | The [WAV importer](../src/server/community/mod-audio.ts) verifies each [RIFF chunk](https://learn.microsoft.com/en-us/windows/win32/xaudio2/resource-interchange-file-format--riff-) and [PCM format field](https://learn.microsoft.com/en-us/windows/win32/api/mmeapi/ns-mmeapi-waveformatex). It removes metadata and writes a bounded mono clip. Game clients validate the canonical format again before decoding. |
| Behavior | [Acorn parses source](../src/shared/mod-script.ts) into a syntax tree. Beezers accepts a small set of event handlers, conditions, constants, settings and game actions. No source is evaluated, imported or executed by a JavaScript runtime. The server applies the approved actions during a match. |
| Review | [SQLite records](../src/server/community/db.ts) store the normalized document and SHA-256, status, author, reviewer and notes. The original upload is discarded. [Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) is enforced on each request. The [review service](../src/server/community/marketplace.ts) checks ownership and the pending hash in a transaction, recompiles against the active base and records the decision. |
| Distribution | Approval immediately adds a hash-pinned entry to the host’s bank. The host checks approved packages again on restart. Shipped content comes from the operator’s trusted content folder. The [game client](../src/client/mod-bank.ts) verifies size, digest and schema before mounting. The host checks the exact ordered hash list required by the room. A digest detects a content change. The trusted server connection and reviewer decision establish the source. |

The official game host uses the same [account database](ACCOUNTS.md) for reviewer permissions, release history and the audit log. Back it up as a unit. A host without accounts can serve operator-provided packs and public listings. A host with accounts can run its own review queue. A private host’s approval does not publish to Beezers.io. Only upload to the site on which you want to publish.

The host reserves up to two upload and validation slots combined, with 30 seconds to finish the upload and eight seconds for validation. There are 96 pending slots across the host, four per creator and up to twelve submissions per creator over 24 hours.

The bank accepts up to 64 active packages including operator content, 24 MiB of normalized package data and a 512 KiB public index. If an approved pack cannot load after restart, **Published** and **My submissions** show it as inactive and explain why. Removing that release cannot unmount an operator’s copy.

The service limits retained package bodies in SQLite to 128 MiB. Withdrawn, rejected, superseded and revoked bodies expire after 30 days, or earlier, oldest first, if new submissions require space. Cleanup runs at startup and on submission. It preserves approved and pending packages, metadata and the audit log. If those protected bodies fill the budget, new uploads pause.

## Routes and verification

| Route | Access and behavior |
| --- | --- |
| `GET /api/mods` | Public metadata for current releases |
| `GET /api/mod-art/<sha256>` | Public normalized PNG cover of a current release |
| `GET /api/mod-art/<sha256>/<1–3>` | Additional published screenshots |
| `GET /api/mod-notes/<sha256>` | Public readme and license text for a current release |
| `GET /api/mods/<sha256>` | Browser or installed game download of an active package |
| `POST /api/community/mods/submit` | Signed-in web author, raw `application/zip` or `application/json` |
| `GET /api/community/mods?view=mine` | Own submission history. Reviewers can select `queue` or `published`, and the owner can select `reviewers`. Lists use zero-based `page`. |
| `GET /api/community/mods?submission=<id>` | Author or designated reviewer only |
| `POST /api/community/mods` | Author withdrawal, reviewer decision or owner change to reviewer access |

Run `npm test` for archive, script, lifecycle, room and permission checks. After `npm run build`, use `npm run test:marketplace` to review and install a package, create a private game and trigger the scripted jump in Chromium. This test uses temporary accounts, local email delivery and simulated checkout.

Run `npm run test:mods -- --web` to verify the browser download prompt, joining by code, observing, cache reuse, removal and the blueprint editor.

After `npm run phone:build`, run `npm run test:marketplace -- --play` to install the just-approved release in a simulated phone WebView. The test creates a private match, changes the flag and mod settings, gives the player the new flag and checks the artwork and scripted jump. Run `npm run test:mods` for cache, room setup and download checks. The [HTTPS deployment test](../scripts/deployment.mjs) downloads the actual example ZIP from a disposable local site, submits it, verifies review permissions and checks persistence across a server restart.
