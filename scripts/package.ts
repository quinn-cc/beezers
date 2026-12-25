import { readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { build } from 'esbuild'
import { zipSync, type Zippable } from 'fflate'
import { loadCatalog } from '../src/server/catalog.js'

loadCatalog('content')
const folder = 'artifacts/Beezers'
const license = readFileSync('LICENSE')
const manifest = JSON.parse(readFileSync('package.json', 'utf8'))
const licenses = ['Beezers · Third-party software notices']
for (const name of Object.keys(manifest.dependencies)) {
  licenses.push(
    '\n' + name + ' ' + manifest.dependencies[name] + '\n',
    readFileSync('node_modules/' + name + '/LICENSE', 'utf8'),
  )
}
const source = (root: string, match: RegExp = /.*/) => {
  const entries: Record<string, Uint8Array> = {}
  function gather(path: string) {
    if (statSync(path).isDirectory()) {
      for (const f of readdirSync(path).sort()) gather(join(path, f))
    } else if (match.test(path)) entries[path.replaceAll('\\', '/')] = new Uint8Array(readFileSync(path))
  }
  gather(root)
  return entries
}
const directory = (root: string, files: Record<string, Uint8Array>) => {
  const out: Zippable = {}
  for (const [name, data] of Object.entries(files)) {
    // Keep checkout entry points such as ./gradlew runnable after unzip.
    const executable = root === 'Beezers-source' && (statSync(name).mode & 0o111) !== 0
    out[root + '/' + name] = executable ? [data, { os: 3, attrs: 0o100755 << 16 }] : data
  }
  return out
}
function archive(name: string, files: Record<string, Uint8Array>) {
  const zipped = zipSync(directory(name, files), { level: 6 })
  const path = 'artifacts/' + name + '.zip'
  writeFileSync(path, zipped)
  console.log(path, (zipped.length / 1048576).toFixed(1) + ' MiB')
}
const skyArt = 'artifacts/art/sky'
const hostSetup =
  [
    "import { createRequire as nodeRequire } from 'node:module'",
    "import { fileURLToPath as localPath } from 'node:url'",
    'const require = nodeRequire(import.meta.url)',
    "process.chdir(localPath(new URL('.', import.meta.url)))",
  ].join('\n') + '\n'
const host = await build({
  entryPoints: ['src/server/main.ts'],
  platform: 'node',
  target: 'node22',
  bundle: true,
  format: 'esm',
  external: ['vite', 'bufferutil', 'utf-8-validate'],
  write: false,
})
const encode = (v: string) => new TextEncoder().encode(v)
const validator = await build({
  entryPoints: ['src/server/community/mod-worker.ts'],
  platform: 'node',
  target: 'node22',
  bundle: true,
  format: 'cjs',
  write: false,
})
const files = {
  ...source('dist/web'),
  ...source('content', /\.json$/),
  'Beezers.mjs': encode(hostSetup + host.outputFiles[0].text),
  'mod-worker.cjs': validator.outputFiles[0].contents,
  'Play-RTX.mjs': readFileSync('Play-RTX.mjs'),
  'ACCOUNTS.md': readFileSync('docs/ACCOUNTS.md'),
  'ISSUE-REPORTS.md': readFileSync('docs/ISSUE-REPORTS.md'),
  'MODS.md': readFileSync('docs/MODS.md'),
  'MOD-PACKAGES.md': readFileSync('docs/MOD-PACKAGES.md'),
  'MOD-SCRIPTS.md': readFileSync('docs/MOD-SCRIPTS.md'),
  'MARKETPLACE.md': readFileSync('docs/MARKETPLACE.md'),
  'START HERE.txt': encode(
    [
      'Beezers  ' + manifest.version,
      '',
      'Requires Node.js 22.13 or newer and a browser with WebGL 2.',
      'Extract the entire folder. In a terminal in this folder run',
      '',
      '    node Beezers.mjs',
      '',
      'Visit http://127.0.0.1:4173/ and choose Quick Play.',
      'Choose a map, mode and bot level below Flag Guide. Neural is optional.',
      'Visit https://beezers.io/?multiplayer for the public game lobby.',
      'On Linux with NVIDIA PRIME, node Play-RTX.mjs opens a separate Chromium profile.',
      'Use node Play-RTX.mjs --check to test the graphics adapter without starting a match.',
      'The launcher starts a local game for that window if port 4173 is free.',
      'For accounts, groups and forums, open http://127.0.0.1:4173/community/ in a browser.',
      'Local test verification messages go to Beezers/local-mail in your user data folder.',
      'Read ACCOUNTS.md for production email delivery, trusted HTTPS and backups.',
      'See ISSUE-REPORTS.md for private reports, the admin inbox and read-only tools.',
      'Open /mods to browse the Mod Bank. See MARKETPLACE.md for submissions and review.',
      'Download the Afterglow example from Submit a mod or open dist/web/examples/afterglow.beezers.zip.',
      'Keep mod-worker.cjs beside Beezers.mjs for package validation.',
      'For a LAN match, stop the server with Ctrl+C and run',
      '',
      '    node Beezers.mjs --lan',
      '',
      'Open the printed Network address on each device.',
      'For an unlisted match, choose Multiplayer, Private server. For internet play, select Host on Beezers.io.',
      'Add two or more teams, then Create private room. Share the invite or the six-character code.',
      'Room codes work on the same server. In Join by code, paste the full invite or enter the code.',
      'For online games from a local copy, choose Find room on Beezers.io.',
      'Drivers choose Ready up and the host chooses Start match.',
      'Choose Multiplayer, LAN & hosts to connect to a server, paste an invite or share a local game on a LAN.',
      '',
      'The camera stays in the cockpit. Move with I J K L, arrows or mouse.',
      'F, E or left click fires. Space jumps. Q or middle click drops a flag.',
      'D uses the flag. R identifies. U or right click spawns and restarts. Hold jump to jump again on landing.',
      'C toggles the console. S toggles scores. Shift + R toggles the radar. H shows or hides radar flags.',
      'X passes an objective. Esc opens the menu. F12 returns home. N and M open room and team chat.',
      'Press O to browse commands or / to start one. Try /help, /lagstats and /flaghistory.',
      'Use /debug 4 for performance details and /debug 1 to return to the FPS counter.',
      'Change keys in Controls. Check the active GPU in Settings, Graphics.',
      'High and Ultra use volumetric fire up close on capable devices.',
      'Low uses fixed flags, sprite explosions, fewer sparks and 4K skies.',
      'Sounds are bundled with the game. See dist/web/sounds/NOTICE.txt for credits and licensing.',
      'Identify shows flag names and codes. G refills a practice flag.',
      'The Flag Guide offers a test drive for every power.',
      ...(statSync('dist/web/garage.html', { throwIfNoEntry: false })
        ? ['Open http://127.0.0.1:4173/garage.html to inspect and download the animated GLBs.']
        : []),
      '',
      ...(statSync('dist/web/graphics.html', { throwIfNoEntry: false })
        ? ['Open http://127.0.0.1:4173/graphics.html to compare the rendering settings.', '']
        : []),
      'Keep the content folder beside the server. Restart after changing blueprints.',
      'Existing rooms and scores live in memory and end when the process stops.',
      'The development tools and full documentation are in the separate source package.',
    ].join('\n') + '\n',
  ),
  LICENSE: license,
  'THIRD-PARTY.txt': encode(licenses.join('\n')),
}
mkdirSync('artifacts', { recursive: true })
// Replace only the generated distribution tree. User packs can live anywhere via CONTENT_DIR.
rmSync(folder, { recursive: true, force: true })
for (const [name, bytes] of Object.entries(files)) {
  const path = join(folder, name)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, bytes)
}
archive(basename(folder), files)
const code: Record<string, Uint8Array> = {}
for (const path of [
  '.gitignore',
  '.gitattributes',
  'LICENSE',
  'deploy/mail-relay/index.js',
  'deploy/mail-relay/notice.json',
  'deploy/mail-relay/verify.js',
  'deploy/mail-relay/README.md',
  'mobile/README.md',
  'mobile/tools',
  'mobile/ios/Beezers',
  'mobile/ios/Beezers.xcodeproj/project.pbxproj',
  'mobile/ios/Beezers.xcodeproj/xcshareddata',
  'mobile/android/app/src',
  'mobile/android/app/build.gradle',
  'mobile/android/build.gradle',
  'mobile/android/gradle.properties',
  'mobile/android/gradlew',
  'mobile/android/gradlew.bat',
  'mobile/android/gradle/wrapper',
  'mobile/android/settings.gradle',
  '.vscode/settings.json',
  'tsconfig.json',
  'tsconfig.server.json',
  'index.html',
  'community.html',
  'package.json',
  'package-lock.json',
  'Play-RTX.mjs',
  'vite.config.ts',
  'README.md',
  'Dockerfile',
  'deploy/compose.yaml',
  'deploy/.env.example',
  'deploy/Caddyfile',
  'deploy/README.md',
  'deploy/lightsail/Caddyfile',
  'deploy/lightsail/beezers.service',
  'deploy/lightsail/beezers-nightly.service',
  'deploy/lightsail/nightly.caddy',
  'deploy/lightsail/site.caddy',
  'deploy/lightsail/nightly.mjs',
  'deploy/lightsail/activate.sh',
  'deploy/lightsail/README.md',
  'training/bots/requirements.txt',
  'training/bots/README.md',
  'training/bots/runner.json',
  'training/bots/train.py',
  'training/bots/combine.py',
  'training/bots/verify.py',
  '.dockerignore',
  '.prettierrc.json',
  'content',
  'examples/afterglow',
  '.github/workflows',
  '.github/actions',
  'native/installers',
  ...readdirSync('native/panel-runtime')
    .filter((name) => /\.(cjs|json)$/.test(name))
    .map((name) => 'native/panel-runtime/' + name),
  'native/src',
  'native/shaders',
  'native/gpu',
  ...readdirSync('native')
    .filter((name) => /\.(m?ts|mjs|json|py|md|cpp)$/.test(name))
    .map((name) => 'native/' + name),
  'public',
  'scripts',
  'src',
  'tests',
  'docs',
]) {
  if (statSync(path, { throwIfNoEntry: false })) Object.assign(code, source(path))
}
archive('Beezers-source', code)
if (statSync('artifacts/models', { throwIfNoEntry: false })) {
  const models = source('artifacts/models', /\.(glb|png)$/)
  models.LICENSE = license
  const garage = 'artifacts/Beezers-garage.html'
  if (statSync(garage, { throwIfNoEntry: false })) models[garage] = readFileSync(garage)
  archive(
    'Beezers-models',
    Object.fromEntries(Object.entries(models).map(([name, data]) => [basename(name), data])),
  )
}
if (statSync(skyArt, { throwIfNoEntry: false })) {
  const inputs = source(skyArt, /[\\/](?:wind|ice|red|petal)-(?:north|east|south|west|ridge)\.png$/)
  if (Object.keys(inputs).length === 20) {
    archive('Beezers-sky-art', {
      LICENSE: license,
      ...inputs,
      ...Object.fromEntries(
        ['highlands', 'summit', 'canyon', 'spring'].flatMap((stem) => {
          const reference = 'artifacts/art/' + stem + '.png'
          return statSync(reference, { throwIfNoEntry: false }) ? [[reference, readFileSync(reference)]] : []
        }),
      ),
      'docs/sky-prompts.json': readFileSync('docs/sky-prompts.json'),
      'docs/ART.md': readFileSync('docs/ART.md'),
    })
  }
}
