# Building a Beezers mod package

Use a ZIP to keep your artwork, sound effects, blueprints, scripts and documentation in separate files. A small pack can also be a single JSON document. Both formats go through the same content checks.

## Try Afterglow

[Afterglow](../examples/afterglow/) adds a flag called Aurora Prism. Carrying it improves turning, and jumping leaves a temporary decoy. A host can change the decoy lifetime and recharge time.

On the website, open **Mod Bank → Submit a mod**. You can download the example and creator reference without signing in. Unpack the starter and keep [AGENTS.md](https://beezers.io/examples/AGENTS.md) at the workspace root. Edit the files in `examples/afterglow/`, then ZIP only the contents of that directory with `manifest.json` at the root. The separate reference download includes the [manifest schema](schemas/mod-manifest.json), blueprint schemas, two sample mods and the script API. Use the schemas in your editor for suggestions and basic checks. The server also verifies the referenced files and their compatibility with the game.

From the repository root, with the project dependencies installed, run the packer.

```sh
npm run mod:pack -- examples/afterglow
```

This validates all eight files against the game catalog and writes `afterglow-1.0.0.beezers.zip` in the current directory. The command only creates a local file. Choose a fresh output name for another build. Keep the output outside the source directory so the next build sees only the source files.

```sh
npm run mod:pack -- examples/afterglow afterglow-test.zip
```

To start your own pack, copy the [example directory](../examples/afterglow/), give the pack and each new blueprint unique IDs, and update every reference to them. A new flag also needs an unused short code. Use the path to your copy in the pack command.

## Organize the files

Put `manifest.json` at the root of the ZIP. The example has this layout.

```text
manifest.json
flags/prism.json
scripts/main.js
art/prism.png
art/cover.png
art/gameplay.png
sounds/prism.wav
readme.md
```

The [example manifest](../examples/afterglow/manifest.json) connects each file to its role.

```json
{
  "api": 1,
  "id": "afterglow",
  "name": "Afterglow",
  "version": "1.0.0",
  "author": "Local creator",
  "description": "Carry the Aurora Prism and jump to leave a decoy at takeoff. The prism also tightens your turning circle.",
  "settings": [
    { "id": "duration", "label": "Decoy lifetime", "unit": "s", "min": 1, "max": 6, "default": 3 },
    { "id": "cooldown", "label": "Recharge time", "unit": "s", "min": 1, "max": 30, "default": 5 }
  ],
  "files": {
    "flags": ["flags/prism.json"],
    "script": "scripts/main.js",
    "sounds": [{ "flag": "aurora-prism", "event": "pickup", "file": "sounds/prism.wav" }],
    "art": [{ "flag": "aurora-prism", "file": "art/prism.png" }],
    "cover": "art/cover.png",
    "screenshots": ["art/gameplay.png"],
    "readme": "readme.md"
  }
}
```

Use a lowercase letter followed by up to 31 lowercase letters, digits or hyphens for each ID. Give the pack a three-part numeric version such as `1.0.0`. Each part takes up to five digits without leading zeros. Keep the name within 36 characters and the description within 240. The public submission service assigns the author from the signed-in creator.

Reference each file exactly once. Each field may appear either inline in the manifest or under `files`. All entries in `files` are optional. Include at least one blueprint, tuning value, trigger or script in the pack.

| Field under `files` | What to supply |
| --- | --- |
| `flags` | Up to 16 paths. Each JSON file contains one [flag definition](../examples/afterglow/flags/prism.json). |
| `maps`, `variants`, `models` | Up to eight paths per field, one JSON object per file. A variant needs an existing base map. |
| `palettes`, `teams` | Up to six paths per field, one JSON object per file. |
| `script` | One UTF-8 `.js` path or an array of up to five. Beezers joins them in order with one newline between each pair. Keep the combined script within 12 KiB. |
| `art` | Up to 16 `{ "flag": "id", "file": "path.png" }` entries. Each targets a different flag defined in this pack. Images must fit within 512 × 512 pixels. |
| `cover` | One PNG for the listing, up to 1280 × 720 pixels. |
| `screenshots` | An array of up to three more PNG paths, each up to 1280 × 720. Include a cover as the first gallery image. |
| `sounds` | Up to five entries like `{ "flag": "aurora-prism", "event": "pickup", "file": "sounds/prism.wav" }`. Use a different flag and event combination for each. |
| `readme`, `license` | One UTF-8 `.md` or `.txt` file each, up to 16,384 characters per file. |

Keep `settings`, `triggers` and `tuning` inline. For a single JSON submission, omit `files` and put the content directly into the [pack fields](schemas/mods.json). Encode PNG and WAV files with standard Base64, including any required padding and without spaces, line breaks or a data URL prefix. Use `cover` for the listing image and the `image` field of an `art` entry for a flag. For inline sound, give a `sounds` entry a `wave` field in place of `file`. The built-in `preview` field is reserved. A flag cannot substitute a supporter tank for the carrier’s model.

## Connect the flag to gameplay

In [prism.json](../examples/afterglow/flags/prism.json), `"motion": { "turn": 1.25 }` increases the carrier’s turn rate by 25%. The [script](../examples/afterglow/scripts/main.js) checks the same flag ID used for the artwork.

```js
function jump() {
  if (pilot.flag === 'aurora-prism') {
    decoy(settings.duration, settings.cooldown)
  }
}
```

The host runs the handler after a successful jump. With these defaults the decoy lasts three seconds and the pilot must wait five seconds before another jump can create one. Try changing `duration.default` to `4` in the manifest and repacking. Keep the entire setting range within the effect’s limits.

Beezers supports a restricted set of JavaScript statements that translate to game operations. Use the [script reference](MOD-SCRIPTS.md) for available events, conditions, effects and settings. Scripts have no access to files, browser APIs, external libraries or network requests.

## Add sound effects

For a flag defined in this pack, choose `pickup`, `jump`, `fire` or `impact`. Pickups use the flag sound when grabbed. Jump sounds play on launch, fire sounds on discharge, and impact sounds on shots hitting scenery or decoys and triggered detonations. Knockouts keep their standard cues. Players’ volume and mute settings apply to all custom effects. Missing clips use the stock sounds.

Export short mono 16-bit PCM WAVs at 22050, 44100 or 48000 Hz. Each can last up to three seconds. The importer accepts a standard format chunk and one data chunk. It discards optional LIST and JUNK metadata and rebuilds a minimal WAV. Use an uncompressed WAV exporter with metadata disabled if your tool adds other chunks.

## Check the package before submitting

- Keep the ZIP and the total unpacked files within 2 MiB each, with up to 48 files including the manifest. The normalized download must fit in 3 MiB.
- Use relative paths up to 128 characters with lowercase ASCII letters, digits, hyphens, underscores, single dots within names and forward slashes between directories. Keep nesting within eight subdirectories for the packer. Remove hidden files, nested archives, links and unused files.
- If packing by hand, choose standard stored or deflated ZIP entries. Leave out encryption, ZIP64, comments, metadata and the enclosing source folder.
- Save text as UTF-8 with ordinary whitespace. Remove invisible formatting characters. Keep JSON within 18 nesting levels, 256 entries per object or array and 32,000 total values per document.
- Export still, non-interlaced, 8-bit RGB or RGBA PNGs. Use RGBA for transparent pixels. The importer checks image dimensions, checksums and scanlines, then recompresses the pixels and drops metadata.
- Verify that a new pack works on its own with the base catalog. The installed game checks the size and SHA-256 digest of the normalized document. The ZIP file has its own, different digest.

Follow the [submission and review guide](MARKETPLACE.md) to request publication. See [hosting and creating mods](MODS.md) for enabling packs in a room and adjusting world settings.
