// Run against your own deployment. This creates a temporary, unlisted room.
import { readRelease } from '../native/src/updates.js'
import { verifyServedAudio } from './sound-assets.js'
import { bankSchema, verifyMod } from '../src/shared/mods.js'
import { starterModel } from '../src/shared/garage.js'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { WebSocket } from 'ws'
import { decode } from '../src/shared/wire.js'
import { neutral, PROTOCOL, type Frame, type JoinRequest } from '../src/shared/types.js'
import type { Catalog } from '../src/shared/content.js'

const origin = new URL(process.argv[2]).origin
assert.ok(origin.startsWith('https://'))
const get = async (path: string) => {
  const r = await fetch(origin + path, {
    headers: path.startsWith('/api/mods/') ? { 'X-Beezers-Client': 'desktop' } : undefined,
    signal: AbortSignal.timeout(10_000),
  })
  assert.ok(r.ok, path + ' returned ' + r.status)
  return r
}
const health = await (await get('/health')).json()
assert.equal(health.protocol, PROTOCOL)
assert.equal(health.status, 'up')
assert.equal(health.hz, 60)
assert.equal(health.downloads, true)
const catalog = (await (await get('/api/catalog')).json()) as Catalog
assert.equal(catalog.revision, health.revision)
for (const path of ['/', '/downloads/', '/community/']) assert.match(await (await get(path)).text(), /<html/i)
for (const path of ['/api/lan', '/api/sounds']) assert.equal((await fetch(origin + path)).status, 404)
await verifyServedAudio(get)
const lobby = await (await get('/api/rooms')).json()
const mods = bankSchema.parse(await (await get('/api/mods')).json())
const metadata = await (await get('/downloads/manifest.json')).text()
if (origin === 'https://beezers.io') {
  const account = await (await get('/api/account/session')).json()
  assert.ok(account.enabled && account.secure && account.delivery === 'ses' && !account.player)
  assert.deepEqual(
    lobby.filter((room: { remote?: string }) => !room.remote).map((room: { code: string }) => room.code),
    ['WINDCT', 'LUNAR2', 'ROGUE2', 'APOCTF'],
  )
  for (const target of ['windows', 'mac', 'linux', 'deb'] as const)
    assert.ok(readRelease(metadata, target, '0.0.0'), 'Missing signed update for ' + target)
  for (const room of lobby) {
    if (room.remote) continue
    assert.equal(room.rules.minutes, 0, room.title + ' should have no time limit')
    assert.equal(room.rules.goal, 0)
    assert.equal(room.rules.capacity, 40)
    assert.equal(room.rules.rogues, room.code === 'ROGUE2')
    if (room.rules.mode === 'capture') assert.equal(room.rules.captureWipe, true)
    if (room.code === 'APOCTF') {
      assert.equal(room.world.name, 'Apocalypse')
      assert.equal(room.rules.mode, 'capture')
      assert.deepEqual(room.rules.teams, ['kites', 'finches'])
      assert.equal(room.rules.maxPerTeam, 20)
    }
    if (room.code === 'ROGUE2') {
      assert.equal(room.rules.mode, 'solo')
      assert.deepEqual(room.rules.teams, [])
    }
    assert.equal(room.rules.fill, 0, room.title + ' should have bot fill disabled')
    assert.equal(room.bots, 0, room.title + ' should have no bots')
  }
  const entry = lobby.find((room: { code: string }) => room.code === 'LUNAR2')
  assert.equal(entry.world.name, 'Moonrise Pass')
  assert.ok(entry.mods.some((mod: { id: string }) => mod.id === 'moonrise'))
}
for (const info of mods) {
  const body = await get('/api/mods/' + info.sha256)
  verifyMod(info, new Uint8Array(await body.arrayBuffer()))
}
console.log('Public lobby and', mods.length, 'verified mod packs')
type Asset = { name: string; bytes: number; sha256: string }
const files: { version: string; files: Asset[] } = JSON.parse(metadata)
if (process.argv.includes('--release')) {
  const version = process.argv[process.argv.indexOf('--release') + 1]
  assert.equal(files.version, version)
}
async function checkFiles(assets: Asset[], build?: string) {
  const base = build ? '/downloads/nightly/' + build + '/' : '/downloads/'
  const prefix = build ? 'Beezers-Nightly-' + build + '-' : 'Beezers-'
  const expected = ['Windows-x64.exe', 'macOS-arm64.pkg', 'Linux-x64.run', 'Linux-x64.deb', 'Server.zip']
  assert.deepEqual(assets.map((f) => f.name).sort(), expected.map((s) => prefix + s).sort())
  const sums = await (await get(base + 'SHA256SUMS')).text()
  assert.equal(sums, assets.map((f) => f.sha256 + '  ' + f.name + '\n').join(''))
  for (const asset of assets) {
    assert.match(asset.sha256, /^[0-9a-f]{64}$/)
    assert.ok(Number.isSafeInteger(asset.bytes) && asset.bytes >= 32 && asset.bytes <= 1024 ** 3)
    const url = origin + base + asset.name
    const r = await fetch(url, {
      headers: { Range: 'bytes=0-31', 'Accept-Encoding': 'identity' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    assert.equal(r.status, 206, asset.name)
    assert.equal(r.headers.get('Content-Range'), 'bytes 0-31/' + asset.bytes)
    assert.equal((await r.arrayBuffer()).byteLength, 32)
    if (!process.argv.includes('--full-downloads')) continue
    const response = await fetch(url, {
      headers: { 'Accept-Encoding': 'identity' },
      redirect: 'error',
      signal: AbortSignal.timeout(180000),
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-length'), String(asset.bytes))
    assert.ok(response.body)
    let bytes = 0
    const hash = createHash('sha256')
    await response.body.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          bytes += chunk.byteLength
          assert.ok(bytes <= asset.bytes)
          hash.update(chunk)
        },
      }),
    )
    assert.equal(bytes, asset.bytes)
    assert.equal(hash.digest('hex'), asset.sha256, asset.name)
  }
  console.log(build ? 'Nightly ' + build : 'Stable', 'download checks passed')
}
await checkFiles(files.files)
if (process.argv.includes('--nightly')) {
  const nightly = await (await get('/downloads/nightly/manifest.json')).json()
  const build = nightly.nightly + '.' + nightly.attempt
  assert.equal(nightly.channel, 'nightly')
  assert.match(build, /^[1-9]\d{0,9}\.[1-9]\d{0,5}$/)
  assert.match(nightly.revision, /^[a-f0-9]{40}$/)
  await checkFiles(nightly.files, build)
}
const full = process.argv.includes('--full-room')
if (full && (await (await get('/health')).json()).clients)
  throw Error('Wait for an idle host before testing a full room')
const clients: WebSocket[] = []
const base = {
  op: 'join' as const,
  version: PROTOCOL,
  revision: catalog.revision,
  team: catalog.defaults.teams[0],
  model: starterModel(catalog.models),
}
async function join(request: JoinRequest) {
  const ws = new WebSocket(origin.replace('https:', 'wss:') + '/arena', { origin, handshakeTimeout: 8000 })
  clients.push(ws)
  const response = once(ws, 'message', { signal: AbortSignal.timeout(13000) })
  await once(ws, 'open')
  ws.send(JSON.stringify(request))
  const packet = decode((await response)[0].toString())
  if (packet.op !== 'welcome')
    throw new Error('Unexpected join response ' + JSON.stringify(packet).slice(0, 140))
  return { ws, ...packet }
}
async function until(ws: WebSocket, test: (frame: Frame) => boolean) {
  const signal = AbortSignal.timeout(12500)
  for (;;) {
    const [data, binary] = await once(ws, 'message', { signal })
    if (!binary) continue
    const packet = decode(data)
    if (packet.op === 'frame' && test(packet.frame)) return packet.frame
  }
}
const prefix = 'Test' + randomBytes(3).toString('hex')
try {
  const first = await join({
    ...base,
    action: 'create',
    name: prefix + 'A',
    rules: {
      ...catalog.defaults,
      capacity: full ? 24 : catalog.defaults.capacity,
      fill: full ? 24 : 4,
      difficulty: process.argv.includes('--neural') ? 'neural' : catalog.defaults.difficulty,
    },
  })
  const second = await join({ ...base, action: 'join', name: prefix + 'B', code: first.code })
  assert.equal(first.code, second.code)
  if (process.argv.includes('--neural')) assert.equal(first.rules.difficulty, 'neural')
  const track = (f: Frame) => f.pilots.find((p) => p.id === first.id)
  assert.equal(track(first.frame)?.hp, 0)
  for (const client of [first, second])
    client.ws.send(JSON.stringify({ ...neutral(), op: 'input', seq: 1, identify: true }))
  const start = await until(second.ws, (f) => f.stage === 'play' && !!track(f)?.hp)
  first.ws.send(JSON.stringify({ ...neutral(), op: 'input', seq: 2, turn: 1 }))
  const later = await until(second.ws, (f) => track(f)?.seq === 2 && track(f)?.yaw !== track(start)?.yaw)
  assert.ok(later.tick > start.tick)
  assert.ok(later.pilots.some((p) => p.bot))
  if (full) {
    assert.equal(later.pilots.filter((p) => p.bot).length, 22)
    first.ws.send(JSON.stringify({ ...neutral(), op: 'input', seq: 3 }))
    const begin = performance.now()
    let snapshots = 0
    let tick = later.tick
    for (let i = 0; i < 2; i++) {
      await until(second.ws, (frame) => {
        if (frame.stage !== 'play') throw Error('Test match ended early')
        tick = frame.tick
        snapshots++
        return performance.now() - begin >= 7500 * (i + 1)
      })
    }
    const elapsed = (performance.now() - begin) / 1000
    const hz = (tick - later.tick) / elapsed
    console.log(
      '22 bots and 2 clients',
      hz.toFixed(2),
      'ticks/s',
      (snapshots / elapsed).toFixed(2),
      'snapshots/s',
    )
    assert.ok(hz > 54 && snapshots / elapsed > 17, 'Simulation behind target')
  }
  console.log(
    origin,
    files.version,
    files.files.length + ' downloads. Two clients saw live input in the same game with bots.',
    later.tick,
  )
} finally {
  for (const w of clients) w.close()
}
