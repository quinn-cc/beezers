import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalog } from './fixture.js'
import { setup, pilot } from './network-fixture.js'
import { teamDesignSchema, teamSchema, type TeamDesign } from '../src/shared/content.js'
import { paletteFor } from '../src/shared/types.js'
import { loadCatalog, quickRules, validateRules } from '../src/server/catalog.js'
import { designRules, roomCatalog, teamId } from '../src/shared/teams.js'
import { shotTint } from '../src/shared/shots.js'
import { fleetModels } from '../src/shared/garage.js'
const choices: TeamDesign[] = [{ palette: 'coral' }, { palette: 'cobalt', name: 'Pacific' }]
const room = { ...catalog.defaults, ...designRules(catalog, choices), fill: 0 }

test('only the four stock colors can be selected and names are scoped to one room', () => {
  const rules = validateRules(catalog, room)
  const c = roomCatalog(catalog, rules)
  assert.equal(c.teams.kites.name, 'Red Team')
  assert.deepEqual(rules.teams, ['kites', 'rays'])
  assert.equal(c.teams.rays.name, 'Pacific')
  assert.equal(catalog.teams.rays.name, 'Blue Team')
  assert.equal(shotTint(c, 'rays', 'super-bullet'), catalog.palettes.cobalt.body)
  assert.deepEqual(
    Object.values(c.palettes)
      .map((p) => p.name)
      .sort(),
    ['Blue', 'Green', 'Purple', 'Red'],
  )
  assert.deepEqual(teamDesignSchema.parse({ palette: 'coral' }), { palette: 'coral' })
  assert.equal(Object.keys(c.teams).length, 4)
  for (const t of Object.values(catalog.teams)) {
    teamSchema.parse(t)
    assert.equal(teamId(catalog, { palette: t.palette }), t.id)
    assert.equal(t.name, paletteFor(catalog, t.id).name + ' Team')
  }
})
test('the host rejects inconsistent room team definitions and non-library artwork', () => {
  for (const changes of [
    { teams: ['rays', 'kites'] },
    { teamDesigns: [choices[0]] },
    { teamDesigns: [...choices, choices[1]] },
    ...[
      { name: ' red   TEAM ' },
      { name: 'z'.repeat(29) },
      { name: 'two\nlines' },
      { name: '\u202eevil' },
      { palette: 'missing' },
      { palette: '#abc' },
      { palette: '#cf392a' },
      { palette: 'coral' },
      { palette: '#087ceb' },
      { flag: 'star' },
      { flag: 'gb' },
      { flag: '../../secret' },
      { flag: 'https://example.com/remote.png' },
      { url: 'data:source' },
    ].map((patch) => ({ teamDesigns: [choices[0], { ...choices[1], ...patch }] })),
  ])
    assert.throws(() => validateRules(catalog, { ...room, ...changes }))
})
test('a custom server lineup works in quick play and respects the map ordering', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'teams-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  cpSync('content', path, { recursive: true })
  const config = JSON.parse(readFileSync(join(path, 'server.json'), 'utf8'))
  config.defaults = room
  writeFileSync(join(path, 'server.json'), JSON.stringify(config))
  const c = loadCatalog(path).catalog
  const id = room.teams[1]
  assert.equal(c.teams[id].name, 'Pacific')
  assert.deepEqual(quickRules(c, 'windward', 'capture', 5).teams, room.teams)
  c.maps.windward.lineup = [id, 'kites']
  const changed = quickRules(c, 'windward', 'capture', 5)
  assert.deepEqual(changed.teamDesigns, [choices[1], choices[0]])
  assert.equal(roomCatalog(c, changed).teams[id].name, 'Pacific')
})
test('the four team colors are unique and no room can add a fifth', () => {
  const four = Object.values(catalog.teams).map((t) => ({ palette: t.palette }))
  const ids = designRules(catalog, four)
  assert.equal(new Set(ids.teams).size, 4)
  assert.deepEqual(Object.keys(roomCatalog(catalog, ids).palettes).sort(), [
    'cobalt',
    'coral',
    'mint',
    'violet',
  ])
  assert.throws(() => designRules(catalog, [...four, { palette: 'amber' }]))
  assert.throws(() => roomCatalog(catalog, designRules(catalog, [...four, four[0]])))
})
test('every supplied chassis reserves two side flags with a serial and a smaller front flag', () => {
  for (const m of fleetModels(catalog)) {
    const plates = m.parts.filter((p) => p.shape === 'flag-plate')
    const marks = plates.find((p) => p.mirror && p.numbered)
    const front = plates.find((p) => !p.mirror && p.at[2] < -2)
    assert.ok(marks && front && marks.size[0] > front.size[0] && marks.size[1] > front.size[1], m.id)
  }
})
test('a host, invited player and observer receive the same names and colors without changing public teams', async (t) => {
  const { host, join, base } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'create', rules: room, team: room.teams[1] })
  const first = await a.next('welcome')
  const b = await join({ ...pilot, action: 'join', code: first.code })
  const v = await join({ ...pilot, action: 'watch', code: first.code })
  for (const msg of [first, await b.next('welcome'), await v.next('welcome')]) {
    assert.deepEqual(msg.rules.teamDesigns, choices)
    assert.equal(msg.frame.pilots[0].team, room.teams[1])
    assert.deepEqual(
      msg.frame.teamFlags.map((b) => b.team),
      room.teams,
    )
    const copy = roomCatalog(catalog, msg.rules)
    assert.equal(paletteFor(copy, room.teams[1]).body, catalog.palettes.cobalt.body)
    assert.equal(copy.teams[room.teams[1]].name, 'Pacific')
  }
  const info = await fetch(base + '/api/rooms/' + first.code).then((r) => r.json())
  assert.deepEqual(info.rules.teamDesigns, choices)
  const other = await join(pilot)
  const pub = await other.next('welcome')
  assert.equal(pub.rules.teamDesigns, undefined)
  assert.equal(host.rooms.rooms.get(pub.code)!.match.catalog.teams.rays.name, 'Blue Team')
  for (const c of [a, b, v, other]) c.socket.close()
})
test('Super Bullet cores retain their source paint on the flight mesh and wall flash', async () => {
  const { game, equip } = await import('./fixture.js')
  const { blockSchema } = await import('../src/shared/content.js')
  const { Bolts } = await import('../src/client/render/gpu/bolts.js')
  const THREE = await import('three')
  const { g, a } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], size: [10, 2], height: 5 })] })
  equip(g, a, 'super-bullet')
  g.combat.fire(a)
  const q = g.frame.shots[0],
    pack = roomCatalog(catalog, room)
  for (const team of catalog.defaults.teams) {
    q.team = team
    q.y = 1
    q.x = 0
    const color = shotTint(pack, q.team, q.flag)
    const expected = new THREE.Color(paletteFor(pack, team).body)
    const shots = new Bolts()
    for (const z of [3, 0.75]) {
      q.z = z
      q.life -= 0.03
      shots.begin(0.03)
      shots.add(q, pack.flags[q.flag].shot, color, false, () => {}, g.map)
      shots.end()
    }
    assert.equal(shots.mesh.instanceMatrix.array[3], 1)
    const tint = new THREE.Color().fromArray(shots.mesh.instanceMatrix.array, 8)
    assert.equal(tint.getHex(), expected.getHex())
    const flash = shots.crossings.mesh
    assert.equal(flash.count, 1)
    flash.getColorAt(0, tint)
    assert.equal(tint.getHex(), expected.getHex())
  }
})
