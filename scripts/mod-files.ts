import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'
import { MAX_MOD_FILES, MAX_SUBMISSION_BYTES } from '../src/shared/mod-limits.js'

export function modFiles(root: string) {
  if (!lstatSync(root).isDirectory()) throw Error('Choose a mod directory.')
  const files: Record<string, Buffer> = Object.create(null)
  let total = 0
  function collect(relative: string, depth: number) {
    if (depth > 8) throw Error('Too many subdirectories.')
    for (const name of readdirSync(join(root, relative)).sort()) {
      const file = relative + name
      const path = join(root, file)
      const entry = lstatSync(path)
      if (entry.isDirectory()) collect(file + '/', depth + 1)
      else {
        if (!entry.isFile()) throw Error('Use regular files only. Check ' + file)
        total += entry.size
        if (Object.keys(files).length >= MAX_MOD_FILES || total > MAX_SUBMISSION_BYTES)
          throw Error('A mod package must fit within 48 files and 2 MiB.')
        files[file] = readFileSync(path)
      }
    }
  }
  collect('', 0)
  return files
}

export function zipMod(files: Record<string, Uint8Array>) {
  return zipSync(files, { level: 6, mtime: new Date(2020, 0, 1) })
}

// Keep the offline creator reference separate from the uploadable ZIP.
// Only ship the listed guides, examples and schemas, never a directory tree.
export function referenceZip() {
  const paths = [
    'docs/MOD-PACKAGES.md',
    'docs/MOD-SCRIPTS.md',
    'docs/MODS.md',
    'docs/MARKETPLACE.md',
    'content/mods/mirage.json',
    'content/mods/tremors.json',
    ...['mod-manifest', 'mods', 'flags', 'maps', 'models', 'palettes', 'teams', 'server'].map(
      (type) => 'docs/schemas/' + type + '.json',
    ),
  ]
  const readme = [
    '# Beezers mod reference',
    '',
    'Open [Building a mod package](docs/MOD-PACKAGES.md) first.',
    'For a working project, download the example ZIP from Submit a mod and unpack it here. It includes AGENTS.md and examples/afterglow/.',
    'The [script guide](docs/MOD-SCRIPTS.md) lists the supported events and actions.',
    'See content/mods for two examples of changing the rules of a match.',
    '',
    'Configure your JSON editor to use docs/schemas/mod-manifest.json for manifest.json.',
    'Use docs/schemas/flags.json for each flag file and docs/schemas/mods.json for an inline pack.',
    'The server also checks references, assets, scripts and gameplay limits.',
    'The pack command and source links in the guides refer to the full Beezers source tree.',
    '',
    'Submit only your own mod ZIP or JSON file. Keep this reference outside your mod folder.',
    '',
  ].join('\n')
  return zipMod({
    'README.md': Buffer.from(readme),
    ...Object.fromEntries(paths.map((path) => [path, readFileSync(path)])),
  })
}

// One auditable, repeatable download on the site, in desktop hosting and
// in the standalone server. Never include an author's local extras.
function exampleFiles() {
  const files = modFiles('examples/afterglow')
  const names = [
    'art/cover.png',
    'art/gameplay.png',
    'art/prism.png',
    'flags/prism.json',
    'manifest.json',
    'readme.md',
    'scripts/main.js',
    'sounds/prism.wav',
  ]
  if (Object.keys(files).length !== names.length || names.some((name) => !files[name]))
    throw Error('Review the files in examples/afterglow before publishing the example.')
  if (
    createHash('sha256').update(files['sounds/prism.wav']).digest('hex') !==
    'b1dc218d90fc0ea6c610212ba0ae9cdb78ab3653b2aedee903a526a086593bfb'
  )
    throw Error('The example pickup chime has changed.')
  return files
}

export function exampleZip() {
  return zipMod(exampleFiles())
}

// Keep agent instructions outside the uploadable pack. The importer rejects
// any file that isn't referenced by the manifest.
export const agentGuide = () => readFileSync('docs/MOD-AGENTS.md')
export function starterZip() {
  const files = exampleFiles()
  return zipMod({
    'AGENTS.md': agentGuide(),
    ...Object.fromEntries(Object.entries(files).map(([name, data]) => ['examples/afterglow/' + name, data])),
  })
}
