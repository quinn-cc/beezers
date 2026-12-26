import { verifyArchiveAudio, verifyServedAudio } from './sound-assets.js'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { unzipSync } from 'fflate'
import { exampleZip, referenceZip } from './mod-files.js'
import { WebSocket } from 'ws'
import { loadCatalog } from '../src/server/catalog.js'
import { starterModel } from '../src/shared/garage.js'
import { PROTOCOL } from '../src/shared/types.js'
import { decode } from '../src/shared/wire.js'

const dir = mkdtempSync(join(tmpdir(), 'beezers-release-'))
try {
  // Exercise the standalone source distribution as well as the bundled server.
  const expected = new Set([
    'LICENSE',
    'deploy/mail-relay/notice.json',
    'native/desktop-build.mjs',
    'native/desktop-build.d.mts',
    'src/shared/models/sentry.json',
    'src/shared/version.mjs',
    'src/shared/version.d.mts',
    'src/shared/build.json',
    'training/bots/runner.json',
    'deploy/lightsail/site.caddy',
    'mobile/android/gradlew',
    'mobile/tools/android.sh',
  ])
  const sources = unzipSync(readFileSync('artifacts/Beezers-source.zip'), {
    filter: ({ name }) => expected.has(name.slice('Beezers-source/'.length)),
  })
  for (const file of expected)
    assert.deepEqual(Buffer.from(sources['Beezers-source/' + file] ?? []), readFileSync(file), file)
  const entries = unzipSync(readFileSync('artifacts/Beezers.zip'))
  verifyArchiveAudio(entries)
  assert.deepEqual(Buffer.from(entries['Beezers/LICENSE']), readFileSync('LICENSE'))
  const notices = Buffer.from(entries['Beezers/dist/web/licenses.txt']).toString()
  assert.ok(notices.includes(readFileSync('LICENSE', 'utf8')))
  assert.ok(notices.includes(readFileSync('public/sounds/NOTICE.txt', 'utf8')))
  assert.ok(entries['Beezers/Play-RTX.mjs'])
  assert.ok(entries['Beezers/mod-worker.cjs'])
  const stock = JSON.parse(readFileSync('content/commands.json', 'utf8')) as { name: string }[]
  for (const [name, file] of Object.entries(entries)) {
    const path = resolve(dir, name)
    assert.ok(path.startsWith(dir + sep))
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, file)
  }
  // Intentionally run with no installed packages and a different working directory.
  const server = spawn(process.execPath, [join(dir, 'Beezers', 'Beezers.mjs')], {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('BEEZERS_'))),
      HOST: '127.0.0.1',
      PORT: '0',
      BEEZERS_DATA_DIR: join(dir, 'data'),
      BEEZERS_PUBLIC_ORIGIN: undefined,
      BEEZERS_ACCOUNTS: undefined,
      BEEZERS_OWNER_ID: undefined,
      BEEZERS_PROXY_IP: undefined,
      BEEZERS_SMTP_HOST: undefined,
      CONTENT_DIR: undefined,
      NODE_PATH: undefined,
    },
  })
  try {
    const signal = AbortSignal.timeout(30000)
    const [line] = await once(server.stdout, 'data', { signal })
    const port = String(line).match(/127\.0\.0\.1:(\d+)/)?.[1]
    assert.ok(port)
    const url = 'http://127.0.0.1:' + port
    const get = (path: string) => fetch(url + path, { signal })
    await verifyServedAudio(get)
    const health = await get('/health').then((r) => r.json())
    assert.equal(health.protocol, PROTOCOL)
    assert.equal(health.rooms, 0)
    assert.equal(health.clients, 0)
    assert.equal(health.community, true)
    assert.match(await (await get('/community/')).text(), /<title>Community/)
    assert.equal((await get('/api/community/groups')).status, 401)
    assert.deepEqual((await get('/api/community/forum').then((r) => r.json())).topics, [])
    assert.equal((await get('/api/account/session').then((r) => r.json())).delivery, 'local')
    // Test the packaged validation worker with no source checkout beside it.
    const post = (path: string, body: object) =>
      fetch(url + '/api/account/' + path, {
        method: 'POST',
        headers: { Origin: url, 'X-Beezers': 'account', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
    const registration = await post('register', {
      name: 'Juniper',
      email: 'juniper@beezers.test',
      password: 'Juniper mountain trail',
    }).then((r) => r.json())
    const mail = join(dir, 'data', 'local-mail')
    const code = readFileSync(join(mail, readdirSync(mail)[0]), 'utf8').match(/\b[0-9]{8}\b/)?.[0]
    assert.ok(code)
    const verified = await post('verify', { challenge: registration.challenge, code })
    const cookie = verified.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    const response = await get('/examples/afterglow.beezers.zip')
    assert.equal(response.headers.get('content-type'), 'application/zip')
    const pack = new Uint8Array(await response.arrayBuffer())
    assert.deepEqual(pack, exampleZip())
    const guide = await get('/examples/AGENTS.md')
    assert.match(guide.headers.get('content-type') ?? '', /^text\/plain/)
    const starter = await get('/examples/afterglow-starter.zip')
    const contents = unzipSync(new Uint8Array(await starter.arrayBuffer()))
    assert.deepEqual(contents['AGENTS.md'], new Uint8Array(await guide.arrayBuffer()))
    for (const [name, data] of Object.entries(unzipSync(pack)))
      assert.deepEqual(contents['examples/afterglow/' + name], data)
    const reference = await get('/examples/beezers-mod-reference.zip')
    assert.equal(reference.headers.get('content-type'), 'application/zip')
    assert.deepEqual(new Uint8Array(await reference.arrayBuffer()), referenceZip())
    const review = await fetch(url + '/api/community/mods/submit', {
      method: 'POST',
      signal,
      body: Buffer.from(pack),
      headers: { Origin: url, cookie, 'X-Beezers': 'account', 'Content-Type': 'application/zip' },
    })
    assert.equal(review.status, 201, await review.text())
    const listing = (await get('/api/mods').then((r) => r.json())) as { id: string; preview?: string }[]
    assert.ok(!listing.some((info) => info.id === 'afterglow'))
    for (const info of listing)
      if (info.preview) assert.equal((await get('/art/mods/' + info.preview + '.webp')).status, 200)
    console.log('The standalone validator accepted the example package and kept it private for review.')
    const menu = (await get('/api/commands').then((r) => r.json())) as { name: string }[]
    assert.deepEqual(menu.map((d) => d.name).sort(), stock.map((d) => d.name).sort())
    for (const file of ['coast', 'alpine', 'blossom', 'mesa']) {
      for (const resolution of ['4k', '8k']) {
        const path = '/art/sky/' + file + '-' + resolution + '.webp'
        const response = await get(path)
        assert.equal(response.headers.get('content-type'), 'image/webp')
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), readFileSync('public' + path))
      }
    }
    const html = await get('/').then((r) => r.text())
    assert.ok(html.includes('Beezers'))
    for (const match of html.matchAll(/(?:href|src)="(\/[^"]+)"/g))
      assert.equal((await get(match[1])).status, 200)
    const worker = await get('/sky-worker.js')
    assert.match(worker.headers.get('content-type') ?? '', /javascript/)
    assert.deepEqual(Buffer.from(await worker.arrayBuffer()), readFileSync('public/sky-worker.js'))
    const plume = await get('/art/plume.bin')
    assert.equal(plume.status, 200)
    assert.equal(plume.headers.get('content-type'), 'application/octet-stream')
    assert.deepEqual(Buffer.from(await plume.arrayBuffer()), readFileSync('public/art/plume.bin'))
    for (const page of ['garage', 'graphics'])
      if (entries['Beezers/dist/web/' + page + '.html']) {
        const gallery = await get('/' + page + '.html').then((r) => r.text())
        assert.ok(gallery.includes('<script src="/' + page + '.js"></script>'))
        assert.equal((await get('/' + page + '.js')).status, 200)
      }
    assert.equal((await get('/api/sounds')).status, 404)
    assert.equal((await get('/api/sounds/fire')).status, 404)
    const c = await get('/api/catalog').then((r) => r.json())
    assert.equal(health.revision, c.revision)
    assert.deepEqual(Object.keys(c.maps).sort(), Object.keys(loadCatalog().catalog.maps).sort())
    assert.equal(c.flags['cloaked-bullet']?.code, 'CB')
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/arena')
    try {
      await once(ws, 'open', { signal })
      ws.send(
        JSON.stringify({
          op: 'join',
          action: 'quick',
          name: 'Ready',
          team: c.defaults.teams[0],
          model: starterModel(c.models),
          version: PROTOCOL,
          revision: c.revision,
        }),
      )
      const [welcome] = await once(ws, 'message', { signal })
      const handshake = decode(welcome.toString())
      assert.ok(handshake.op === 'welcome')
      assert.deepEqual(handshake.console?.commands, menu)
      assert.ok(handshake.console?.completions?.help?.values.includes('flag'))
      assert.ok(handshake.console?.completions?.set?.values.includes('_tankSpeed'))
      assert.equal(handshake.console?.completions?.password, undefined)
      assert.equal(handshake.console?.level, 'owner')
      assert.equal(handshake.quick, true)
      const [bytes, isBinary] = await once(ws, 'message', { signal })
      assert.ok(isBinary)
      const frame = decode(bytes)
      assert.ok(frame.op === 'frame' && frame.frame.pilots.some((p) => p.name === 'Ready'))
      const active = await get('/health').then((r) => r.json())
      assert.equal(active.rooms, 1)
      assert.equal(active.clients, 1)
      console.log(
        'Fresh extraction passed. Both sky resolutions, command index, catalog, room, handshake and compressed live update verified.',
      )
    } finally {
      ws.terminate()
    }
  } finally {
    if (server.exitCode === null) {
      const stopped = once(server, 'exit')
      server.kill('SIGTERM')
      await stopped
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
