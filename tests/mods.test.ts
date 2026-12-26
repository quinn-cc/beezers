import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import { readFileSync } from 'node:fs'
import { catalog } from './fixture.js'
import { setup, pilot } from './network-fixture.js'
import {
  applyMods,
  compileMod,
  verifyMod,
  modSelection,
  MAX_MOD_BYTES,
  type ModRef,
} from '../src/shared/mods.js'
import type { RoomInfo } from '../src/shared/types.js'
import { lobbySchema } from '../src/server/lobby.js'

const source = JSON.parse(readFileSync('content/mods/moonrise.json', 'utf8'))
const moon = compileMod(source)
const hash = moon.info.sha256
const buffer = Buffer.from(moon.payload)
test('mod digests cover the full canonical UTF-8 payload and metadata must agree', () => {
  assert.ok(buffer.length < MAX_MOD_BYTES)
  assert.equal(hash, createHash('sha256').update(buffer).digest('hex'))
  assert.deepEqual(verifyMod(moon.info, buffer), moon)
  assert.throws(() => verifyMod({ ...moon.info, author: 'Unrelated' }, buffer), /details changed/)
  assert.throws(() => verifyMod(moon.info, buffer.subarray(1)), /SHA-256/)
  const altered = Buffer.from(buffer)
  altered[45] ^= 1
  assert.throws(() => verifyMod(moon.info, altered), /SHA-256/)
  assert.equal(
    compileMod({ ...source, author: '黃蜂' }).info.bytes,
    Buffer.byteLength(compileMod({ ...source, author: '黃蜂' }).payload),
  )
})
test('extensions reject arbitrary code and cannot overwrite a shipped blueprint', () => {
  for (const patch of [
    { script: 'ignored' },
    { url: 'external' },
    { description: 'bad\ndisplay' },
    { variants: [{ ...source.variants[0], gravity: -1 }] },
    { tuning: { plugin: 'other' } },
  ])
    assert.throws(() => compileMod({ ...source, ...patch }))
  for (const ids of [[hash, hash], ['not a digest'], new Array(7).fill(hash)])
    assert.ok(!modSelection.safeParse(ids).success)
  assert.throws(() => applyMods(catalog, [moon.pack, moon.pack]))
  assert.throws(() =>
    applyMods(catalog, [
      compileMod({ ...source, variants: [{ ...source.variants[0], id: 'windward' }] }).pack,
    ]),
  )
  const result = applyMods(catalog, [moon.pack])
  assert.equal(result.maps['moonrise-pass'].gravity, catalog.maps.midnight.gravity)
  assert.ok(!catalog.maps['moonrise-pass'])
  assert.notEqual(result.maps.midnight.style.trim, result.maps['moonrise-pass'].style.trim)
  assert.ok(
    !lobbySchema.safeParse({
      version: 1,
      servers: [{ code: 'WINDCT', title: 'Replace', serverUrl: 'example.org' }],
    }).success,
  )
})
test('only configured public rooms show up, and the required digests apply equally to joining and spectating', async (t) => {
  const { base, host, join } = await setup()
  t.after(() => host.close())
  const list = async () => (await (await fetch(base + '/api/rooms')).json()) as RoomInfo[]
  const servers = await list()
  assert.deepEqual(
    servers.map((r) => r.code),
    ['WINDCT', 'LUNAR2', 'ROGUE2', 'APOCTF'],
  )
  const slot = servers[1]
  assert.equal(slot.world.name, 'Moonrise Pass')
  assert.deepEqual(slot.mods, [moon.info])
  assert.equal(host.rooms.rooms.size, 0)
  const bank = (await (await fetch(base + '/api/mods')).json()) as ModRef[]
  assert.deepEqual(bank.map((m) => m.id).sort(), ['mirage', 'moonrise', 'tremors'])
  assert.deepEqual(
    bank.find((m) => m.id === 'moonrise'),
    moon.info,
  )
  assert.equal(slot.rules.world?.gravity, 6.5)
  assert.equal(slot.world.gravity, 6.5)
  const path = base + '/api/mods/' + hash
  const headers = { 'X-Beezers-Client': 'desktop' }
  const webHeaders: Record<string, string>[] = [
    {},
    { ...headers, Origin: base },
    { ...headers, 'Sec-Fetch-Site': 'same-origin' },
    { 'Sec-Fetch-Dest': 'document' },
    { 'X-Beezers-Client': 'browser', 'Sec-Fetch-Dest': 'document' },
    { 'X-Beezers-Client': 'browser', 'Sec-Fetch-Site': 'cross-site' },
    { 'X-Beezers-Client': 'browser', Origin: 'https://foreign.example' },
  ]
  for (const attempted of webHeaders) {
    const blocked = await fetch(path, { headers: attempted })
    assert.equal(blocked.status, 403)
    assert.match(await blocked.text(), /Mod Bank/)
  }
  const web = await fetch(path, {
    headers: {
      'X-Beezers-Client': 'browser',
      Origin: base,
      'Sec-Fetch-Site': 'same-origin',
      'Sec-Fetch-Dest': 'empty',
    },
  })
  assert.equal(web.status, 200)
  assert.equal(await web.text(), moon.payload)
  assert.equal(web.headers.get('access-control-allow-origin'), null)
  const reply = await fetch(path, { headers })
  assert.match(reply.headers.get('Cache-Control') ?? '', /no-store/)
  assert.equal(await reply.text(), moon.payload)
  assert.equal((await fetch(path, { method: 'POST', body: moon.payload })).status, 405)
  assert.equal((await fetch(base + '/api/mods/' + '0'.repeat(64), { headers })).status, 404)
  for (const action of ['watch', 'join'] as const)
    for (const mods of [[], ['1'.repeat(64)]]) {
      const guest = await join({ ...pilot, action, code: slot.code, mods })
      assert.match((await guest.next('error')).message, /mods changed/)
    }
  assert.equal(host.rooms.rooms.size, 0)
  const conn = await join({ ...pilot, action: 'join', code: slot.code, mods: [hash] })
  const welcome = await conn.next('welcome')
  assert.equal(welcome.rules.map, 'moonrise-pass')
  assert.equal(host.rooms.rooms.get(slot.code)!.match.map.gravity, 6.5)
  const stale = await join({ ...pilot, action: 'join', code: slot.code })
  assert.match((await stale.next('error')).message, /mods changed/)
  const guest = await join({ ...pilot, action: 'create', rules: welcome.rules, mods: [hash] })
  const priv = await guest.next('welcome')
  const ref = await (await fetch(base + '/api/rooms/' + priv.code)).json()
  assert.equal(ref.private, true)
  assert.deepEqual(ref.mods, [moon.info])
  assert.ok(!(await list()).some((r) => r.code === priv.code))
  const unknown = await join({ ...pilot, action: 'create', rules: catalog.defaults, mods: ['a'.repeat(64)] })
  assert.match((await unknown.next('error')).message, /mod is unavailable/)
})
test('same-origin browsers can join, watch and host modded matches only with the required hashes', async (t) => {
  const { base, host, join } = await setup()
  t.after(() => host.close())
  const slot = host.rooms.lookup('LUNAR2')!
  for (const action of ['join', 'watch', 'public', 'create'] as const) {
    const enter = (mods: string[]) =>
      join(
        { ...pilot, action, code: action === 'create' ? undefined : slot.code, rules: slot.rules, mods },
        '',
        base,
      )
    const blocked = await enter(['1'.repeat(64)])
    await blocked.next('error')
    const allowed = await enter([hash])
    const match = await allowed.next('welcome')
    assert.equal(match.rules.map, 'moonrise-pass')
    assert.equal(match.watch, action === 'watch')
    assert.equal(match.private, action === 'create')
  }
})

test('the public indexes are readable across origins while packs and room codes stay gated', async (t) => {
  const { base, host } = await setup()
  t.after(() => host.close())
  function cors(path: string, origin: string, domain = 'beezers.io') {
    return new Promise<string | undefined>((accept, reject) => {
      request(base + path, { headers: { Origin: origin, Host: domain } }, (r) => {
        if (path.startsWith('/api/mods/'))
          assert.equal(
            r.statusCode,
            domain === 'beezers.io' && ['https://app.beezers.io', 'beezers://app.beezers.io'].includes(origin)
              ? 200
              : 403,
          )
        r.resume()
        accept(r.headers['access-control-allow-origin'])
      })
        .on('error', reject)
        .end()
    })
  }
  for (const origin of ['https://app.beezers.io', 'beezers://app.beezers.io']) {
    for (const path of ['/api/rooms', '/api/rooms/WINDCT', '/api/mods', '/api/mods/' + hash]) {
      assert.equal(await cors(path, origin), origin)
      assert.equal(await cors(path, origin, 'localhost'), undefined)
      const isIndex = path === '/api/rooms' || path === '/api/mods'
      assert.equal(await cors(path, origin + '.example'), isIndex ? '*' : undefined)
    }
    assert.equal(await cors('/api/account/session', origin), undefined)
  }
})
