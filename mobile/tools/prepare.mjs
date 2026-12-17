// Package only the practice game's web assets and local simulation. Nothing
// from the desktop runtime, local sound folders or server keys belongs here.
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'

const output = 'artifacts/phone'
const src = 'artifacts/practice/dist/client'
const game = join(output, 'Game')
const version = JSON.parse(readFileSync('package.json')).version
const run = Number(process.env.GITHUB_RUN_NUMBER || 0)
const attempt = Number(process.env.GITHUB_RUN_ATTEMPT || 1)
assert.ok(attempt > 0 && attempt < 100)
const buildNumber = Number(process.env.BEEZERS_BUILD_NUMBER || run * 100 + attempt)
assert.match(version, /^\d+\.\d+\.\d+$/)
assert.ok(Number.isSafeInteger(buildNumber) && buildNumber > 0 && buildNumber < 99990000)
// Apple's first component must stay positive, even in the first CI runs.
const ios = [
  1 + Math.floor(buildNumber / 10000),
  Math.floor(buildNumber / 100) % 100,
  buildNumber % 100,
].join('.')
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex')
const read = (file) => readFileSync(file, 'utf8')
function put(path, bytes) {
  const name = join(output, path)
  mkdirSync(join(name, '..'), { recursive: true })
  writeFileSync(name, bytes)
}
function json(path, data) {
  put(path, JSON.stringify(data, null, 2) + '\n')
}
rmSync(output, { recursive: true, force: true })
const simulation = readdirSync(src).filter((file) => /^arena-[0-9a-f]{12}\.js$/.test(file))
assert.equal(simulation.length, 1)
const body = read(join(src, simulation[0]))
assert.equal('arena-' + sha(body).slice(0, 12) + '.js', simulation[0])
// A blob URL inherits the page's security origin on WebKit. A new private
// worker is used on each phone, even on systems offering shared workers.
const adapter = await build({
  entryPoints: ['scripts/site/adapter.js'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  minify: true,
  target: ['ios17', 'chrome119'],
  write: false,
  define: { HOST_SCRIPT: 'workerURL', SharedWorker: 'undefined' },
  banner: {
    js:
      'const workerURL=URL.createObjectURL(new Blob([' +
      JSON.stringify(body) +
      '],{type:"text/javascript"}));',
  },
})
const module = adapter.outputFiles[0].contents
const link = 'link-' + sha(module).slice(0, 12) + '.js'
put('Game/' + link, module)
for (const path of ['assets', 'sounds', 'art', 'crest.svg', 'beezers.svg', 'sky-worker.js'])
  cpSync(join(src, path), join(game, path), { recursive: true })
const policy = [
  "default-src 'none'",
  "script-src 'self'",
  "connect-src 'self' blob: https://beezers.io wss://beezers.io",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data: https://beezers.io/api/mod-art/",
  "font-src 'self' data:",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'none'",
].join('; ')
let page = read(join(src, 'index.html'))
page = page
  .replace(
    /<meta name="beezers-preview" content="\/link-[a-f0-9]{12}\.js">/,
    '<meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '"><meta name="beezers-phone" content="/' +
      link +
      '">',
  )
  .replace('href="/licenses"', 'href="/licenses.txt"')
  .replace('Play Beezers with bots in your browser.', 'Play offline or join friends online.')
assert.match(page, /name="beezers-phone"/)
assert.doesNotMatch(page, /beezers-preview|<script[^>]*https?:|library\.js/)
for (const [, asset] of page.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g))
  assert.ok(existsSync(join(game, asset)), asset)
put('Game/index.html', page)
const licenses = read(join(src, 'licenses.txt'))
const first = licenses.indexOf('\n\nthree\n')
assert.ok(first > 0)
put('Game/licenses.txt', 'Beezers ' + version + '\n' + licenses.slice('Beezers'.length))

// Reuse the game's existing vector crest. Encode the store icon as true
// RGB. Store validation rejects even a fully opaque alpha channel.
const { createCanvas, loadImage } = createRequire(new URL('../../native/package.json', import.meta.url))(
  '@napi-rs/canvas',
)
const svg = read('public/crest.svg').replace('width="256" height="256"', 'width="1024" height="1024"')
const art = await loadImage(Buffer.from(svg))
function icon(size, extent, background) {
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  if (background) {
    ctx.fillStyle = '#102734'
    ctx.fillRect(0, 0, size, size)
  }
  const pad = (size - extent) / 2
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(art, pad, pad, extent, extent)
  return canvas
}
const { crc32 } = await import('node:zlib')
function chunk(type, bytes) {
  const result = Buffer.alloc(12 + bytes.length)
  result.writeUInt32BE(bytes.length)
  result.write(type, 4)
  bytes.copy(result, 8)
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4)
  return result
}
function rgb(canvas) {
  const n = canvas.width
  const rgba = canvas.getContext('2d').getImageData(0, 0, n, n).data
  const rows = Buffer.alloc(n * (1 + 3 * n))
  for (let i = 0; i < n * n; i++) {
    const j = i * 3 + Math.floor(i / n) + 1
    rows[j] = rgba[i * 4]
    rows[j + 1] = rgba[i * 4 + 1]
    rows[j + 2] = rgba[i * 4 + 2]
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(n)
  head.writeUInt32BE(n, 4)
  head[8] = 8
  head[9] = 2
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const meta = { info: { author: 'xcode', version: 1 } }
json('Assets.xcassets/Contents.json', meta)
json('Assets.xcassets/Enamel.colorset/Contents.json', {
  ...meta,
  colors: [
    {
      idiom: 'universal',
      color: {
        'color-space': 'srgb',
        components: { alpha: '1.000', red: '0.063', green: '0.153', blue: '0.204' },
      },
    },
  ],
})
const launchImages = [1, 2, 3].map((scale) => {
  const filename = 'Beezers-' + scale + '.png'
  put(
    'Assets.xcassets/Insignia.imageset/' + filename,
    icon(104 * scale, 104 * scale, false).toBuffer('image/png'),
  )
  return { filename, idiom: 'universal', scale: scale + 'x' }
})
json('Assets.xcassets/Insignia.imageset/Contents.json', { ...meta, images: launchImages })
json('Assets.xcassets/AppIcon.appiconset/Contents.json', {
  ...meta,
  images: [{ filename: 'Beezers.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
})
put('Assets.xcassets/AppIcon.appiconset/Beezers.png', rgb(icon(1024, 1008, true)))
put('Play-Icon.png', rgb(icon(512, 502, true)))
put('android/drawable-xxxhdpi/ic_bee.png', icon(432, 260, false).toBuffer('image/png'))
const mono = icon(432, 280, false)
const mask = mono.getContext('2d')
const pixels = mask.getImageData(0, 0, 432, 432)
for (let i = 0; i < pixels.data.length; i += 4) {
  pixels.data[i + 3] = pixels.data[i + 3] * Math.max(0, Math.min(1, (pixels.data[i] - 175) / 63))
}
mask.putImageData(pixels, 0, 0)
put('android/drawable-xxxhdpi/ic_mono.png', mono.toBuffer('image/png'))
const hashes = {}
for (const p of readdirSync(game, { recursive: true, withFileTypes: true })) {
  if (p.isDirectory()) continue
  const name = join(p.parentPath, p.name)
    .slice(game.length + 1)
    .replaceAll('\\', '/')
  assert.ok(p.isFile() && /^[\w./-]+\.(svg|png|webp|wav|woff2?|bin|js|css|html|txt)$/.test(name), name)
  hashes[name] = sha(readFileSync(join(game, name)))
}
json('build.json', { version, build: buildNumber, ios, hashes })
put('Version.xcconfig', 'MARKETING_VERSION = ' + version + '\nCURRENT_PROJECT_VERSION = ' + ios + '\n')
console.log('Beezers', version, 'build', buildNumber, 'iOS', ios, Object.keys(hashes).length, 'bundled files')
