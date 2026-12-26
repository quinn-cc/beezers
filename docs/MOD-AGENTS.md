# Beezers mod authoring · API 1

Help the creator turn a game idea into a playable Beezers mod. Work inside their mod project. Keep this guide, reference files, tests and generated ZIPs outside the folder submitted to the Mod Bank.

## Start here

- In the starter ZIP, open `examples/afterglow/manifest.json`. If you downloaded this guide separately, locate the creator's manifest or standalone JSON first. Preserve their existing work.
- Download the [creator reference](https://beezers.io/examples/beezers-mod-reference.zip) and unpack it beside this file. Read `docs/MOD-PACKAGES.md` and `docs/MOD-SCRIPTS.md`. Use `docs/schemas/mod-manifest.json` for manifests, the matching blueprint schemas for individual files, and `docs/schemas/mods.json` for standalone JSON. The reference contains Mirage and Tremors examples.
- For a new project, copy the example folder. Set a unique lowercase ID, name, author, description and three-part version. Give each new blueprint its own ID. A flag needs an unused one-to-three-character uppercase letter or digit code. For updates, retain the mod ID and increase its version.

## Make a change

Trace the example from `flags/prism.json` to `scripts/main.js`. The Aurora Prism flag improves steering. Jumping while carrying it creates a decoy. The duration and cooldown come from manifest settings. As a first experiment, change the duration default from 3 to 4, keep it in range, then check that jumping without the flag still produces no decoy.

- Keep IDs consistent in scripts, artwork, audio and blueprints. Use up to eight numeric or boolean settings. Write actual JSON numbers and booleans. Keep numeric defaults within their bounds.
- Prefer blueprint fields for weapons, movement, visibility and scoring. Scripts support jump, land, dash, warp and pickup. Available effects are pulse, surge, decoy, repair and mine. Check the script guide for arguments, ranges and cooldowns. Explain unsupported ideas to the creator before changing the design.
- Use only the restricted gameplay syntax. Avoid imports, external libraries, arbitrary JavaScript, network access and file access. Up to five script files share 12 KiB, including joining newlines.
- Use assets the creator can distribute. Optional PNG limits are 1280 × 720 for the cover and up to three screenshots, and 512 × 512 for flag art. Up to five mono 16-bit PCM WAV clips can each last three seconds at 22050, 44100 or 48000 Hz.

## Validate and hand off

1. Check JSON syntax, schema constraints and every file reference. Use lowercase relative paths. Include each file exactly once. Remove unused assets, hidden files, credentials and temporary output.
2. With a full Beezers checkout and dependencies installed, run `npm run mod:pack -- examples/afterglow afterglow-test.zip` from the repository root. Substitute the actual mod folder and a fresh output filename. This command checks the game catalog and writes a ZIP.
3. Without the checkout, ZIP only the contents of the mod folder. Inspect the archive. It must contain `manifest.json` at its root, with no parent directory, AGENTS.md or reference files. Limit the package to 48 files and 2 MiB each for compressed and total unpacked size. The normalized download must fit within 3 MiB. Report any checks you could not run.
4. Return the ZIP or standalone JSON and a short test plan. Include expected behavior, a negative case and checks for settings at their limits. Test modded matches in the browser or desktop game. Leave submission to the creator unless they explicitly request it. A verified creator can submit for review through [Mod Bank](https://beezers.io/community/#mods/submit).
