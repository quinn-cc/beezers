import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const here = dirname(fileURLToPath(import.meta.url))
const origin = resolve(here, '../..')
const stage = resolve(process.argv[2] ?? 'dist')
const host = join(stage, 'host'),
  web = join(stage, 'web')
const content = existsSync(join(stage, 'content')) ? join(stage, 'content') : resolve('content')
const site = resolve(origin, 'sites/skytreads'),
  root = join(site, 'dist'),
  client = join(root, 'client')
const read = (file) => readFileSync(file, 'utf8')
const write = (file, data) => writeFileSync(file, data)
const load = (name) => import(pathToFileURL(join(host, name)))
const { loadCatalog } = await load('server/catalog.js')
const { CommandPack } = await load('server/commands/pack.js')
const { PROTOCOL: version } = await load('shared/types.js')
const { catalog, limits } = loadCatalog(content)
const pack = new CommandPack(content, { ownerName: 'Beezers', ownerPassword: '' })
const { pages } = pack.policy()
const policy = {
  pages,
  groups: { everyone: 'player', admin: 'admin', owner: 'owner' },
  users: {},
  words: [],
  master: [],
}
const payload = { version, catalog, limits: { ...limits, rooms: 10 }, commands: pack.definitions, policy }
const virtual = (name, value) => ({
  name: 'inline-' + name,
  setup(b) {
    const id = 'sky:' + name
    b.onResolve({ filter: new RegExp('^' + id + '$') }, () => ({ path: id, namespace: name }))
    b.onLoad({ filter: /.*/, namespace: name }, () => ({ contents: JSON.stringify(value), loader: 'json' }))
  },
})
const sha = (data) => createHash('sha256').update(data).digest('hex').slice(0, 12)
const base = { bundle: true, minify: true, platform: 'browser', target: 'es2022', legalComments: 'none' }
if (!existsSync(join(site, '.openai/hosting.json'))) throw Error('Missing Site project')
if (existsSync(root)) rmSync(root, { recursive: true })
mkdirSync(client, { recursive: true })
const room = await build({
  ...base,
  entryPoints: [join(here, 'worker.js')],
  write: false,
  plugins: [
    virtual('content', payload),
    {
      name: 'worker-runtime',
      setup(b) {
        b.onResolve({ filter: /^sky:rooms$/ }, () => ({ path: join(host, 'server/rooms.js') }))
        b.onResolve({ filter: /^(ws|node:(fs|path|crypto|zlib|net))$/ }, () => ({
          path: join(here, 'port.js'),
        }))
      },
    },
  ],
})
const simulation = room.outputFiles[0].contents
const script = 'arena-' + sha(simulation) + '.js'
write(join(client, script), simulation)
const link = await build({
  ...base,
  entryPoints: [join(here, 'adapter.js')],
  define: { HOST_SCRIPT: JSON.stringify('/' + script) },
  format: 'esm',
  write: false,
})
const channel = link.outputFiles[0].contents
const adapter = 'link-' + sha(channel) + '.js'
write(join(client, adapter), channel)
for (const file of ['crest.svg', 'beezers.svg', 'sky-worker.js']) cpSync(join(web, file), join(client, file))
cpSync(join(web, 'art'), join(client, 'art'), {
  recursive: true,
  filter: (s) => /\/art$|\/sky$|\.(webp|bin)$/.test(s),
})
const assets = join(client, 'assets')
mkdirSync(assets, { recursive: true })
let home = read(join(web, 'index.html'))
for (const file of readdirSync(join(web, 'assets'))) {
  if (!/\.(woff2?|css|js)$/.test(file)) continue
  const input = join(web, 'assets', file)
  if (!/^index-.+\.js$/.test(file)) {
    cpSync(input, join(assets, file))
    continue
  }
  const src = read(input)
  assert.equal(src.split('new WebSocket(').length, 2)
  // Adapt the stable browser release without changing the default LAN client.
  const mod =
    'import {ArenaSocket as SkySocket,arenaData as apiRequest} from "/' +
    adapter +
    '";\n' +
    src
      .replace('new WebSocket(', 'new SkySocket(')
      .replace(/fetch\((?=`\/(api\/|health)|\w+,\{headers:\{"X-SkyTreads")/g, 'apiRequest(')
      .replace('`Online`', '`Local host`')
      .replace('`Public rooms`', '`Rooms in this browser`')
      .replace('`Start public match`', '`Start shared match`')
      .replace(
        'Start a public match. Bots fill empty seats as players join.',
        'Play with bots or join from another tab in this browser.',
      )
      .replace(
        'Private rooms are unlisted. Share the code from the match menu to invite friends.',
        'Use the room code in another tab of this browser. Bots fill open seats.',
      )
      .replace(
        'Enter the six characters from your host’s match menu.',
        'Use a room code from another tab of this browser.',
      )
      .replace('`Copy invite`', '`Copy tab link`')
  assert.ok(mod.includes('apiRequest(`/api/catalog`') && mod.includes('apiRequest(`/api/rooms`'))
  const name = 'game-' + sha(mod) + '.js'
  write(join(assets, name), mod)
  home = home.replace(file, name)
}
home = home
  .replace('<head>', '<head><meta name="beezers-preview" content="solo">')
  .replace('Play Beezers online with friends or bots.', 'Play Beezers with bots in your browser.')
  .replace('</head>', '<link rel="license" href="/licenses"></head>')
write(join(client, 'index.html'), home)
for (const file of ['library.css', 'library.js']) cpSync(join(here, file), join(client, file))
const manifest = JSON.parse(read(join(here, 'wav-manifest.json')))
let license =
  'Beezers\n\nThe optional sound library accepts only owner-uploaded WAVs matching BZFlag v2.4.32.\nBZFlag copyright 1993–2026 Tim Riker and contributors. These files are available unmodified in their source form under the Mozilla Public License 2.0.\nhttps://github.com/BZFlag-Dev/bzflag/tree/v2.4.32/data\nhttps://github.com/BZFlag-Dev/bzflag/blob/v2.4.32/COPYING\nhttps://www.mozilla.org/MPL/2.0/\n'
for (const name of [
  'three',
  'fflate',
  'lucide-preact',
  'preact',
  'zod',
  '@fontsource/barlow',
  '@fontsource/barlow-condensed',
  '@fontsource/cinzel',
]) {
  license += '\n\n' + name + '\n' + read(join(origin, 'node_modules', name, 'LICENSE'))
}
write(join(client, 'licenses.txt'), license)
await build({
  ...base,
  entryPoints: [join(here, 'edge.js')],
  format: 'esm',
  outfile: join(root, 'server/index.js'),
  plugins: [virtual('public', { manifest, license, home })],
})
console.log(
  'Ready',
  catalog.revision,
  Object.keys(catalog.maps).length,
  'maps',
  Object.keys(catalog.flags).length,
  'flags',
  script,
)
