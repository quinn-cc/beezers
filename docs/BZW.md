# Importing local BZW worlds

Use original maps and artwork you have permission to distribute with your build. Keep the source directory separate from the project. The converter reads local files only. A URL in a material is a lookup key for a local asset. The converter never contacts the URL or a game server.

## Preview

From the project root with dependencies installed, run the following commands. The first accepts one map, and the second finds all regular `.bzw` files in a directory tree.

```sh
npm run import:bzw -- /path/to/field.bzw
npm run import:bzw -- /path/to/worlds --textures /path/to/art --lobby --output /tmp/new-worlds
```

The default output is a new directory under `artifacts/`. Each preview is an overlay containing the proposed changes. Choose a new directory for `--output`. The converter validates the proposed catalog and public rooms in a temporary copy before writing the overlay.

Review each `content/imports/*.json` record. It includes the original name, description, source hash, object and pickup counts, game rules, texture references and conversion warnings. The converter uses an optional adjacent file named e.g. `field.bzw.json` to specify metadata and texture names. Leading `# Name`, `# Title`, `# Author`, `# Description` and `# License` comments with a colon also work. A sidecar overrides these headers. A missing name falls back to the world name or filename.

```json
{
  "name": "Orchard Field",
  "author": "Field designers",
  "description": "Capture in a walled orchard.",
  "license": "CC0-1.0",
  "textures": {
    "courtyard.png": "stone/courtyard.webp",
    "@ground": "fields/soil.jpg",
    "@brick": "walls/brown.png",
    "@roof": "walls/parapet.png",
    "@pyramid": "stone/marble.webp"
  }
}
```

Other primitive keys include `@mesh`, `@frame` and `@base-1` through `@base-4`. Paths are relative to `--textures`. The index matches names case-insensitively. Use a specific relative path when two files have the same name. PNG, JPEG and static WebP files up to 4096 pixels on each side and 16 MiB each are stored byte for byte under `public/art/bzw/`, once per SHA-256 digest. Missing explicit textures and ambiguous matches stop the batch. Missing primitive art uses a built-in material.

## Install and play

```sh
npm run import:bzw -- /path/to/worlds --textures /path/to/art --install --lobby
npm run validate
npm run native:build
npm run native:run
```

`--install` updates the project. Omit `--lobby` for local and custom room selection alone. With `--lobby`, each world also gets a unique six-character room code in `content/lobby.json`. A batch that exceeds the configured room limit fails before installation. Existing maps are never overwritten. Review all changes together, including new assets and `src/shared/maps/imported.json`. Rebuild clients and the game server from that same revision. The lobby only sends the surface identifier. Geometry and art must already be present in each client.

## Conversion limits

- A source point `(x, y, z)` becomes `(x, z, -y)` in game units. The world size field is a half-width. Supported spans run from 50 to 1000 units. Boxes, pyramids, meshes, bases, nested groups and supported curved solids share a triangle surface for driving, shots and display. Texture coordinates retain corner order and fixed texture transforms.
- Teleporters need deterministic routes representable by up to eight oriented pairs. Random destinations and incompatible routes fail conversion. The converter rejects degenerate faces, invalid transforms and recursive groups.
- The importer reads game options including mode, team seats, jumping, ricochet, shot count, limits and supported physics variables. It applies named and random flag counts, exclusions, shot limits and zone placements where supported. Up to 256 power pickups can be installed. Random counts specified with `-s` use their upper limit. Team flags follow active bases.
- Beezers retains its own spawning, vehicle clearances and game rules. Some source features have no equivalent. Animated materials use static values, multiple texture layers display the last layer, and source server plugins and world weapons do not run. Review warnings and play the map before publishing.
- Source and art metadata come from the supplied files. Verify attribution and licensing separately. A public lobby listing does not supply these records. In particular the [BZFlag image archive](https://images.bzflag.org/author.txt) describes differing reuse terms.

The [BZW reference](https://manpages.debian.org/experimental/bzflag-server/bzw.5.en.html) and [server option reference](https://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/man/bzfs.6.in) describe the source formats. See [the two original fixtures](../tests/bzw.test.ts) for executable examples and [Apocalypse](APOCALYPSE.md) for the separately maintained stock surface.
