import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { exampleZip } from '../scripts/mod-files.js'
import { accountFixture } from './account-fixture.js'
import { pilot } from './network-fixture.js'
import { catalog } from './fixture.js'
import { bankSchema, verifyMod } from '../src/shared/mods.js'

const claim = { name: 'Captain', email: 'captain@beezers.test' }
const pack = {
  api: 1,
  id: 'dusk',
  author: 'Speaker',
  name: 'Dusk',
  version: '1.0.0',
  description: 'Sunset speed.',
  tuning: { speed: 19 },
}
const inbox = 'community/mods'
const submit = inbox + '/submit'
async function api(database?: string) {
  const f = await accountFixture(database, claim)
  const list = async () => bankSchema.parse(await (await fetch(f.base + '/api/mods')).json())
  const owner = await f.register(claim.name)
  const alice = await f.register('Maple')
  const bob = await f.register('Osprey')
  return { ...f, list, owner, alice, bob }
}
test('an immutable ZIP passes review, mounts in the bank and a room, survives restart and can be revoked', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'beezers-review-'))
  const database = join(dir, 'db.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const f = await api(database)
  const { call, base, list, owner, alice, bob } = f
  let active = f.host
  t.after(() => active.close())
  const bytes = exampleZip()
  assert.ok(bytes.length > 0)
  const res = await fetch(base + '/api/' + submit, {
    method: 'POST',
    headers: {
      'content-type': 'application/zip',
      'x-beezers': 'account',
      Origin: base,
      cookie: alice,
    },
    body: Buffer.from(bytes),
  })
  const entry = await res.json()
  assert.equal(res.status, 201, JSON.stringify(entry))
  const url = base + '/api/mods/' + entry.sha256
  const art = base + '/api/mod-art/' + entry.sha256
  const notes = base + '/api/mod-notes/' + entry.sha256
  const headers = { 'X-Beezers-Client': 'desktop' }
  assert.equal(
    (await list()).find((m) => m.id === 'afterglow'),
    undefined,
  )
  assert.equal((await fetch(url, { headers })).status, 404)
  assert.equal((await fetch(art)).status, 404)
  assert.equal((await fetch(art + '/1')).status, 404)
  assert.equal((await fetch(notes)).status, 404)
  assert.equal((await call(inbox + '?submission=' + entry.id, undefined, bob)).status, 404)
  assert.equal((await call(inbox + '?view=queue', undefined, bob)).status, 403)
  const grant = { op: 'reviewer', name: 'Osprey', grant: true }
  assert.equal((await call(inbox, grant, bob)).status, 403)
  assert.equal((await call(inbox, grant, owner)).status, 200)
  assert.equal((await call('session', undefined, bob)).data.player.role, undefined)
  assert.equal((await call('session', undefined, bob)).data.modReviewer, true)
  const queue = await call(inbox + '?view=queue', undefined, bob)
  assert.equal(queue.data.items.length, 1)
  assert.equal(queue.data.items[0].author, 'Maple')
  assert.equal(queue.data.items[0].payload, undefined)
  const detail = (await call(inbox + '?submission=' + entry.id, undefined, bob)).data
  assert.equal(detail.mine, false)
  assert.ok(JSON.parse(detail.payload).script.includes('decoy'))
  const publish = { op: 'approve', ...entry }
  assert.equal((await call(inbox, { ...publish, sha256: '1'.repeat(64) }, bob)).status, 409)
  await call(inbox, { ...grant, grant: false }, owner)
  assert.equal((await call(inbox, publish, bob)).status, 403)
  await call(inbox, grant, owner)
  const race = await Promise.all([call(inbox, publish, bob), call(inbox, publish, owner)])
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
  const mod = (await list()).find((m) => m.id === 'afterglow')!
  assert.equal(mod.author, 'Maple')
  assert.equal(mod.sha256, entry.sha256)
  assert.ok(mod.scripted && mod.cover)
  assert.ok(mod.notes && mod.screenshots === 1 && mod.sounds === 1)
  assert.equal((await fetch(url)).status, 403)
  const downloaded = await fetch(url, { headers })
  assert.equal(downloaded.status, 200)
  const file = verifyMod(mod, new Uint8Array(await downloaded.arrayBuffer()))
  assert.equal(file.payload, detail.payload)
  assert.equal(file.pack.flags?.[0].id, 'aurora-prism')
  assert.equal(file.pack.art?.[0].flag, 'aurora-prism')
  const image = await fetch(art)
  assert.equal(image.headers.get('Content-Type'), 'image/png')
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), file.pack.cover)
  assert.equal(
    Buffer.from(await (await fetch(art + '/1')).arrayBuffer()).toString('base64'),
    file.pack.screenshots![0],
  )
  assert.equal((await fetch(art + '/2')).status, 404)
  assert.deepEqual(await (await fetch(notes)).json(), { readme: file.pack.readme })
  const driver = await f.join({
    ...pilot,
    action: 'create',
    rules: { ...catalog.defaults, fill: 0 },
    mods: [mod.sha256],
  })
  const { code } = await driver.next('welcome')
  const game = active.rooms.rooms.get(code)!.match
  assert.equal(game.catalog.art?.['aurora-prism'], file.pack.art?.[0].image)
  assert.equal(game.catalog.sounds?.['aurora-prism']?.pickup, file.pack.sounds?.[0].wave)
  assert.ok(game.catalog.flags['aurora-prism'])
  driver.socket.close()
  await active.close()
  const restarted = await accountFixture(database, claim)
  active = restarted.host
  assert.equal(active.rooms.lobby.mods.get(mod.sha256)?.payload, file.payload)
  const cookie = bob.replace(/^beezers-\d+=/, 'beezers-' + new URL(restarted.base).port + '=')
  const revoke = { op: 'revoke', ...entry }
  const waiting = await restarted.join({
    ...pilot,
    action: 'create',
    chooseTeam: true,
    rules: { ...catalog.defaults, fill: 0 },
    mods: [mod.sha256],
  })
  const teams = (await waiting.next('teams')).state
  assert.equal((await restarted.call(inbox, revoke, cookie)).status, 400)
  assert.equal((await restarted.call(inbox, { ...revoke, note: 'Needs a fix' }, cookie)).status, 200)
  assert.equal(active.rooms.lobby.mods.has(mod.sha256), false)
  waiting.send({ op: 'lobby', action: { kind: 'team', team: teams.rules.teams[0] } })
  assert.match((await waiting.next('depart')).reason, /retired/)
  assert.ok(!waiting.messages.some((m) => m.op === 'welcome'))
  waiting.socket.close()
  assert.equal((await fetch(restarted.base + '/api/mod-art/' + mod.sha256)).status, 404)
  assert.equal((await fetch(restarted.base + '/api/mod-art/' + mod.sha256 + '/1')).status, 404)
  assert.equal((await fetch(restarted.base + '/api/mod-notes/' + mod.sha256)).status, 404)
  assert.equal((await fetch(restarted.base + '/api/mods/' + mod.sha256, { headers })).status, 404)
  assert.ok(active.community!.accounts.db.all('SELECT * FROM mod_audit WHERE target=?', entry.id).length >= 3)
})
test('review access is checked on every operation, private decisions are visible only to the author or reviewers', async (t) => {
  const { host, call, owner, alice, bob, list } = await api()
  t.after(() => host.close())
  assert.equal((await call(submit, pack)).status, 401)
  assert.equal((await call(submit, pack, alice, { Origin: 'https://invalid.test' })).status, 403)
  assert.equal((await call(submit, pack, alice, { 'X-Beezers': 'wrong' })).status, 415)
  assert.equal((await call(submit, pack, alice, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await call(submit, { ...pack, id: 'moonrise' }, alice)).status, 409)
  const entry = (await call(submit, pack, owner)).data
  const approve = { op: 'approve', ...entry }
  assert.equal((await call(inbox, approve, owner)).status, 403)
  assert.equal((await call(inbox, approve, alice)).status, 403)
  assert.equal((await call(inbox, { ...approve, op: 'withdraw' }, alice)).status, 403)
  assert.equal((await call(inbox, { ...approve, op: 'withdraw' }, owner)).status, 200)
  const submitted = (await call(submit, pack, alice)).data
  assert.equal((await call(submit, pack, alice)).status, 409)
  const decline = { op: 'reject', ...submitted, note: 'Please fix the colors' }
  assert.equal((await call(inbox, decline, owner)).status, 200)
  assert.equal((await call(inbox, decline, owner)).status, 409)
  const mine = await call(inbox, undefined, alice)
  assert.equal(mine.data.items[0].note, decline.note)
  assert.equal(mine.data.items[0].status, 'rejected')
  assert.equal((await call(inbox, undefined, bob)).data.items.length, 0)
  assert.ok(!(await list()).some((m) => m.id === pack.id))
})
test('author ownership, version ordering, digest checks, submission quotas and withdrawal', async (t) => {
  const { host, call, owner, alice, bob, list, advance } = await api()
  t.after(() => host.close())
  const original = (await call(submit, pack, alice)).data
  assert.equal((await call(inbox, { op: 'approve', ...original }, owner)).status, 200)
  const revised = { ...pack, version: '1.1.0' }
  assert.equal((await call(submit, revised, bob)).status, 409)
  assert.equal((await call(submit, { ...pack, version: '0.9.0' }, alice)).status, 409)
  const update = (await call(submit, revised, alice)).data
  assert.equal((await list()).find((m) => m.id === pack.id)?.sha256, original.sha256)
  assert.equal((await call(inbox, { op: 'approve', ...update }, owner)).status, 200)
  assert.equal((await list()).find((m) => m.id === pack.id)?.sha256, update.sha256)
  assert.equal(host.rooms.lobby.mods.has(original.sha256), false)
  const corrupt = (await call(submit, { ...pack, id: 'dawn' }, alice)).data
  host.community!.accounts.db.run(
    'UPDATE mod_submissions SET payload=? WHERE id=?',
    JSON.stringify(revised),
    corrupt.id,
  )
  assert.equal((await call(inbox, { op: 'approve', ...corrupt }, owner)).status, 409)
  advance(61000)
  for (const id of ['one', 'two', 'three'])
    assert.equal((await call(submit, { ...pack, id }, alice)).status, 201)
  assert.equal((await call(submit, { ...pack, id: 'four' }, alice)).status, 429)
})
