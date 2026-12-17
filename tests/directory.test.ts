import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { generateKeyPairSync } from 'node:crypto'
import { cpSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { catalog } from './fixture.js'
import { setup, pilot } from './network-fixture.js'
import { announcement, Directory, directoryPath, publisher } from '../src/server/directory.js'
import { loadLobby } from '../src/server/lobby.js'
import type { RoomInfo } from '../src/shared/types.js'
import { communityOrigin } from '../src/shared/lan.js'

const origin = 'https://games.example.org'
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const partner = {
  origin,
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
  title: 'Independent',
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
