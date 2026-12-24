import { lineupFor } from '../src/shared/layout.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MODES, blockSchema, flagSchema } from '../src/shared/content.js'
import { sceneTeam, aimPoint } from '../src/shared/vision.js'
import { HEIGHT, WIDTH, EYE_HEIGHT } from '../src/shared/types.js'
import { extents, insideCover } from '../src/shared/motion.js'
import { Match } from '../src/server/match.js'
import { catalog, game, step, place, equip } from './fixture.js'

test('every arena, mode and default restart has the full non-penalty roster', () => {
  const ids = Object.keys(catalog.flags)
  assert.ok(ids.includes('cloaked-bullet'))
  assert.equal(catalog.defaults.flags, 'boosts')
  assert.ok(Object.values(catalog.flags).every((f) => !f.sticky))
  for (const mode of MODES)
    for (const map of Object.keys(catalog.maps)) {
      const m = new Match(
        catalog,
        { ...catalog.defaults, mode, map, teams: lineupFor(catalog, catalog.maps[map]) },
        784,
      )
      for (let i = 0; i < 16; i++) {
        assert.deepEqual(new Set(m.frame.pickups.map((s) => s.flag)), new Set(ids))
        m.flags.reset()
      }
    }
})
test('a lowered hull can evade a level shot but can still be run over', () => {
  const { a, b, g } = game()
  equip(g, b, 'burrow')
  step(g, 30)
  assert.ok(aimPoint(b, g).y < 0.6 && b.y === 0 && b.buried > 1)
  g.combat.fire(a)
  step(g, 21)
  assert.ok(b.hp > 0)
  step(g, 93, a, { drive: 1 })
  assert.equal(b.hp, 0)
  assert.ok(g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id && e.info === 'contact'))
})
test('a low cab reduces handling and returns to full height on release', () => {
  const { a, g } = game()
  equip(g, a, 'burrow')
  step(g, 30)
  step(g, 1, a, { drive: 1, turn: 1 })
  assert.ok(Math.hypot(a.vx, a.vz) < 15 && a.spin < 0.5)
  step(g, 1, a, { drop: true })
  assert.equal(a.buried, 0)
  assert.equal(a.y, 0)
  assert.equal(aimPoint(a, g).y, 1.57)
})
const block = blockSchema.parse({ at: [0, 0], size: [12, 7], height: 8 })
test('directional traversal prevents reverse, jump, firing and dropping until clear', () => {
  const { a, g } = game({}, { blocks: [block] })
  equip(g, a, 'overthruster')
  step(g, 28, a, { drive: 1 })
  assert.ok(insideCover(a, g))
  const z = a.z
  step(g, 6, a, { jump: true, drive: -1, fire: true })
  assert.equal(a.z, z)
  assert.equal(a.y, 0)
  assert.ok(!g.frame.shots.length)
  step(g, 1, a, { drop: true })
  assert.equal(a.z, z)
  assert.equal(a.flag, 'overthruster')
  assert.ok(!g.frame.events.some((e) => e.kind === 'drop'))
  step(g, 30, a, { drive: 1 })
  assert.ok(a.z < -6)
  assert.ok(!insideCover(a, g))
  g.combat.fire(a)
  assert.equal(g.frame.events.filter((e) => e.kind === 'fire').length, 1)
  assert.equal(a.flag, 'overthruster')
  step(g, 1, a, { drop: true })
  assert.equal(a.flag, '')
})
test('gate traversal changes interaction plane, persists per projectile and restores on drop', () => {
  const { a, b, g } = game(
    {},
    {
      gates: [
        [
          { at: [0, 0], yaw: 0 },
          { at: [30, 0], yaw: 0 },
        ],
      ],
      blocks: [blockSchema.parse({ at: [0, -6], size: [12, 2], height: 8 })],
    },
  )
  equip(g, a, 'phantom-zone')
  step(g, 34, a, { drive: 1 })
  assert.ok(a.zoned && Math.abs(a.x) < 0.1)
  g.combat.fire(a)
  assert.ok(g.frame.shots[0].zoned)
  step(g, 12, a, { drop: true })
  assert.ok(!a.zoned && b.hp > 0)
  equip(g, a, 'phantom-zone')
  place(a, 0, 12)
  step(g, 34, a, { drive: 1 })
  equip(g, b, 'phantom-zone')
  b.zoned = true
  g.combat.fire(a)
  step(g, 12)
  assert.equal(b.hp, 0)
  step(g, 45, a, { drive: -1 })
  assert.ok(!a.zoned)
})
test('only configured cross-plane effects reach a zoned target', () => {
  for (const id of ['super-bullet', 'shock-wave', 'laser', 'rapid-fire']) {
    const { a, b, g } = game()
    equip(g, b, 'phantom-zone')
    b.zoned = true
    equip(g, a, id)
    g.combat.fire(a)
    step(g, 25)
    assert.equal(!b.hp, !!catalog.flags[id].shot.crossZone)
  }
})
test('team cascade is finite, respects protection, and leaves individual rivals alone', () => {
  for (const mode of ['capture', 'solo', 'crown'] as const) {
    const { a, b, g } = game({ mode })
    const c = g.add('c', 'Cam', b.team, b.model)
    const d = g.add('d', 'Dev', b.team, b.model)
    place(c, 18, 32)
    place(d, 30, 70)
    c.protected = 0
    d.protected = 2
    equip(g, a, 'genocide')
    g.combat.fire(a)
    step(g, 19)
    assert.ok(!b.hp)
    assert.equal(!c.hp, mode === 'capture')
    assert.ok(d.hp)
    assert.equal(a.kills, mode === 'capture' ? 2 : 1)
  }
})
test('the disguise alters scene colors alone and a revealing sensor sees the real team', () => {
  const { a, b, g } = game()
  equip(g, b, 'masquerade')
  assert.equal(sceneTeam(a, b, g.catalog), a.team)
  assert.notEqual(a.team, b.team)
  equip(g, a, 'seer')
  assert.equal(sceneTeam(a, b, g.catalog), b.team)
  equip(g, a, 'useless')
  step(g, 1, a, { drive: 1 })
  assert.equal(a.vz, -25)
  assert.equal(a.flag, 'useless')
})
test('special defeats follow the attacking shot or ram, never a normal shot from a ram chassis', () => {
  for (const [id, contact, style] of [
    ['shock-wave', false, 'incinerate'],
    ['steamroller', true, 'fracture'],
    ['steamroller', false, undefined],
    ['laser', false, 'melt'],
  ] as const) {
    const { a, b, g } = game()
    equip(g, a, id)
    if (contact) {
      place(b, 0, 9)
      step(g, 1, a, { drive: 1 })
    } else {
      g.combat.fire(a)
      step(g, 24)
    }
    const blast = g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)
    assert.ok(blast)
    assert.equal(blast.defeat, style)
  }
  const { a, b, g } = game()
  const custom = flagSchema.parse({
    ...catalog.flags.laser,
    id: 'split',
    shot: { kind: 'beam', defeat: 'fracture' },
  })
  g.catalog.flags[custom.id] = custom
  equip(g, a, custom.id)
  g.combat.fire(a)
  assert.equal(g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)?.defeat, 'fracture')
})
test('paper-thin width and a small footprint are independent of height and aim', () => {
  const thin = extents(catalog.flags.narrow.motion)
  assert.ok(thin.width * WIDTH < 0.02 && thin.r > 0)
  assert.equal(thin.scale, 1)
  assert.equal(thin.h, HEIGHT)
  const small = extents(catalog.flags.tiny.motion)
  assert.equal(small.scale, 0.4)
  assert.equal(small.h, HEIGHT)
  assert.equal(extents({ size: 0.62 }).h, HEIGHT * 0.62)
  const { g, a, b } = game()
  equip(g, b, 'tiny')
  assert.equal(aimPoint(b, g).y, EYE_HEIGHT)
  g.combat.fire(a)
  step(g, 20)
  assert.equal(b.hp, 0, 'a level shot still intersects the small vehicle')
})

test('burial rejects a jumping command from pickup to release even with jumping enabled', () => {
  const { g, a } = game({ jump: true })
  equip(g, a, 'burrow')
  step(g, 32, a, { jump: true })
  assert.ok(a.grounded && a.buried > 1)
  assert.equal(a.y, 0)
  assert.equal(a.vy, 0)
  g.flags.clear(a)
  step(g, 1, a, { jump: true })
  assert.ok(!a.grounded && a.vy > 0)
})
