import { build } from 'esbuild'
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const here = dirname(fileURLToPath(import.meta.url))
const origin = resolve(here, '../..')
const dry = process.argv.includes('--check')
const stage = resolve(process.argv.slice(2).find((arg) => arg !== '--check') ?? 'dist')
const host = join(stage, 'host'),
  web = join(stage, 'web')
const content = existsSync(join(stage, 'content')) ? join(stage, 'content') : resolve('content')
const site = resolve(origin, dry ? 'artifacts/practice' : 'sites/skytreads'),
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
if (!dry && !existsSync(join(site, '.openai/hosting.json'))) throw Error('Missing Site project')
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
  if (!/^community-/.test(file)) cpSync(input, join(assets, file))
}
assert.match(home, /<head>/)
home = home
  .replace('<head>', '<head><meta name="beezers-preview" content="/' + adapter + '">')
  .replace('Play Beezers online with friends or bots.', 'Play Beezers with bots in your browser.')
  .replace('</head>', '<link rel="license" href="/licenses"></head>')
for (const [, asset] of home.matchAll(/(?:href|src)="\/(assets\/[^"]+)"/g)) {
  assert.ok(existsSync(join(client, asset)), 'Missing entry point asset ' + asset)
}
assert.match(home, /name="beezers-preview" content="\/link-[a-f0-9]{12}\.js"/)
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
