import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { generateKeyPairSync } from 'node:crypto'
import { cpSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { catalog } from './fixture.js'
import { setup, pilot } from './network-fixture.js'
import { announcement, Directory, directoryPath, publisher } from '../src/server/directory.js'
import { loadLobby, lobbySchema } from '../src/server/lobby.js'
import type { RoomInfo } from '../src/shared/types.js'
import { communityOrigin } from '../src/shared/lan.js'

const origin = 'https://games.example.org'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const partner = {
  origin,
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
  title: 'Independent',
  author: 'Casey',
  publicIPs: ['8.8.4.4', '2606:4700:4700::1111'],
  code: 'WINDCT',
  rules: { map: 'windward-xl', minutes: 0, capacity: 40, maxPerTeam: 10 },
}
function draft() {
  const folder = mkdtempSync(join(tmpdir(), 'bee-listing-'))
  const content = join(folder, 'content')
  cpSync('content', content, { recursive: true })
  writeFileSync(
    join(content, 'lobby.json'),
    JSON.stringify({ version: 1, servers: [], community: [partner] }),
  )
  const file = join(folder, 'listing.pem')
  writeFileSync(file, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
  return { content, file, clean: () => rmSync(folder, { recursive: true }) }
}
test('public definitions ignore inherited and legacy fill without changing private defaults', (t) => {
  const { content, clean } = draft()
  t.after(clean)
  const preset = { code: 'LEGACY', title: 'Legacy', rules: { fill: 8 } }
  writeFileSync(
    join(content, 'lobby.json'),
    JSON.stringify({
      version: 1,
      servers: [preset, { code: 'EMPTY2', title: 'Unspecified' }],
      community: [{ ...partner, rules: { fill: 6 } }],
    }),
  )
  const original = catalog.defaults.fill
  assert.ok(original > 0)
  const lobby = loadLobby(catalog, 8, content)
  assert.deepEqual(
    [...lobby.servers.values()].map((s) => s.rules.fill),
    [0, 0],
  )
  assert.deepEqual(
    [...lobby.community.values()].map((p) => p.slot.rules.fill),
    [0],
  )
  assert.equal(catalog.defaults.fill, original)
})

test('only exact canonical HTTPS hostnames can be listed', () => {
  assert.ok(communityOrigin(origin))
  for (const input of [
    'https://name:secret@games.example.org',
    'http://games.example.org',
    origin + '/?room=WINDCT',
    'https://10.0.0.4',
    'https://localhost',
    'https://play.local',
    'https://[::1]',
    origin + '/path',
    origin + '#fragment',
    'file:///a',
  ]) {
    assert.equal(communityOrigin(input), false)
  }
})
test('only public IP aliases are allowed for directory search', () => {
  const allowed = (publicIPs: string[]) =>
    lobbySchema.safeParse({ version: 1, servers: [{ code: 'WINDCT', title: 'Test', publicIPs }] }).success
  assert.ok(allowed(partner.publicIPs))
  for (const input of [
    '127.0.0.1',
    '127.1',
    '127.0.0.1:4173',
    '0.0.0.0',
    '10.5.3.4',
    '172.31.0.1',
    '192.168.0.1',
    '169.254.0.1',
    '100.64.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '8.8.8.8/24',
    'host.local',
    '::1',
    '::ffff:10.0.0.1',
    'fc00::1',
    'fe80::1',
    '2001:db8::1',
    '2002:0a00:0001::1',
    'ff02::1',
  ])
    assert.equal(allowed([input]), false, input)
  assert.equal(allowed(new Array(9).fill('8.8.4.4')), false)
})
test('published credits and IP aliases survive a room starting and never come from request addresses', async (t) => {
  const { content, clean } = draft()
  t.after(clean)
  const { title, code, author, publicIPs } = partner
  writeFileSync(
    join(content, 'lobby.json'),
    JSON.stringify({
      version: 1,
      servers: [
        { title, code, author, publicIPs },
        { title: 'Other', code: 'UNLIST' },
      ],
    }),
  )
  const { host, base, join: connect } = await setup({ content })
  t.after(() => host.close())
  async function listed(active: boolean) {
    const [first, second] = (await (await fetch(base + '/api/rooms')).json()) as RoomInfo[]
    assert.equal(first.humans, active ? 1 : 0)
    assert.equal(first.author, author)
    assert.deepEqual(first.publicIPs, publicIPs)
    assert.equal(second.publicIPs, undefined)
    assert.equal(second.author, undefined)
  }
  await listed(false)
  const client = await connect({ ...pilot, action: 'join', code })
  await client.next('welcome')
  await listed(true)
})
test('the operator pins the destination, key and room. Stale, altered, unapproved or repeated messages are ignored', async (t) => {
  const { content, clean } = draft()
  t.after(clean)
  const { host, base } = await setup()
  t.after(() => host.close())
  const directory = new Directory(catalog, loadLobby(catalog, 10, content).community)
  const room = host.rooms.lookup('WINDCT')!
  const stamp = Date.now()
  const ad = announcement(room, origin, privateKey, stamp)
  assert.equal((await fetch(base + directoryPath, { method: 'POST', body: ad })).status, 404)
  assert.ok(!directory.accept(ad, stamp + 40000))
  assert.ok(!directory.accept(ad, stamp - 40000))
  assert.ok(
    !directory.accept(
      announcement({ ...room, rules: { ...room.rules, goal: 71 } }, origin, privateKey, stamp),
      stamp,
    ),
  )
  assert.ok(!directory.accept(announcement({ ...room, revision: 'wrong' }, origin, privateKey, stamp), stamp))
  assert.ok(!directory.accept(announcement(room, 'https://unrelated.example.org', privateKey, stamp), stamp))
  assert.ok(
    !directory.accept(announcement(room, origin, generateKeyPairSync('ed25519').privateKey, stamp), stamp),
  )
  assert.ok(!directory.accept(ad.replace('"viewers":0', '"viewers":6'), stamp))
  assert.deepEqual(directory.list(stamp), [])
  assert.ok(directory.accept(ad, stamp))
  assert.ok(!directory.accept(ad, stamp))
  assert.equal(directory.list(stamp)[0].remote, origin)
  assert.equal(directory.list(stamp)[0].author, partner.author)
  assert.deepEqual(directory.list(stamp)[0].publicIPs, partner.publicIPs)
  assert.equal(ad.includes('publicIPs'), false)
  assert.equal(ad.includes('author'), false)
  assert.equal(directory.list(stamp + 89999)[0].title, 'Independent')
  assert.equal(directory.list(stamp + 90000).length, 0)
  assert.throws(() => announcement({ ...room, idle: false, bots: 1 }, origin, privateKey))
  assert.throws(() => announcement({ ...room, private: true }, origin, privateKey))
  assert.throws(() => announcement({ ...room, remote: origin }, origin, privateKey))
})
test('operator-approved publishing goes over HTTP without a player session and never creates a proxy match', async (t) => {
  const { content, file, clean } = draft()
  t.after(clean)
  const a = await setup({ content })
  const b = await setup()
  t.after(() => Promise.all([a.host.close(), b.host.close()]).then(() => {}))
  const client = await b.join({ ...pilot, action: 'join', code: 'WINDCT' })
  await client.next('welcome')
  const api = a.base + directoryPath
  const list = async () => (await (await fetch(a.base + '/api/rooms')).json()) as RoomInfo[]
  assert.equal((await list()).length, 0)
  const headers = { 'Content-Type': 'application/json' }
  for (const [body, status] of [
    ['{}', 403],
    ['x'.repeat(2048), 413],
  ] as const) {
    assert.equal((await fetch(api, { headers, method: 'POST', body })).status, status)
  }
  const env = {
    BEEZERS_PUBLIC_ORIGIN: origin,
    BEEZERS_LISTING_KEY: file,
    BEEZERS_ANNOUNCE_CODES: 'WINDCT',
    BEEZERS_ANNOUNCE_TO: 'https://directory.example.org',
  }
  assert.throws(() => publisher(b.host.rooms, { ...env, BEEZERS_ANNOUNCE_CODES: 'PRIVAT' }))
  let resolve!: (n: number) => void, reject!: (e: unknown) => void
  const promise = new Promise<number>((ok, fail) => {
    resolve = ok
    reject = fail
  })
  const stop = publisher(b.host.rooms, env, async (url, options) => {
    try {
      assert.equal(url, env.BEEZERS_ANNOUNCE_TO + directoryPath)
      assert.equal(options!.redirect, 'error')
      assert.equal(options!.credentials, 'omit')
      assert.ok(!String(options!.body).includes(pilot.name))
      const res = await fetch(api, options)
      resolve(res.status)
      return res
    } catch (e) {
      reject(e)
      throw e
    }
  })
  t.after(() => stop?.())
  assert.equal(await promise, 204)
  const cards = await list()
  assert.equal(cards.length, 1)
  assert.equal(cards[0].remote, origin)
  assert.equal(cards[0].humans, 1)
  assert.equal(cards[0].world.name, 'Windward Isle XL')
  assert.equal((await fetch(a.base + '/api/rooms/WINDCT')).status, 404)
  assert.equal(a.host.rooms.rooms.size, 0)
})
