import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog, equip, game, place, step } from './fixture.js'
import { lineupFor } from '../src/shared/layout.js'
import { roomFlags } from '../src/shared/flag-settings.js'
import { Match } from '../src/server/match.js'
import { visible } from '../src/shared/vision.js'
import { blockSchema } from '../src/shared/content.js'
import { clear } from '../src/shared/geometry.js'
import { CONTACT_RADIUS, HEIGHT } from '../src/shared/types.js'
const barrier = blockSchema.parse({ at: [0, 0], size: [20, 1], height: 8 })
test('every stock field places all enabled powers, including the restricted opening lanes', () => {
  for (const map of Object.values(catalog.maps))
    for (const flags of ['all', 'boosts', 'none'] as const) {
      const expected = Object.values(catalog.flags).filter(
        (f) => flags === 'all' || (flags === 'boosts' && !f.sticky),
      )
      assert.equal(expected.length, flags === 'none' ? 0 : 36)
      for (let seed = 1; seed <= 25; seed++) {
        const g = new Match(
          catalog,
          { ...catalog.defaults, map: map.id, teams: lineupFor(catalog, map), flags },
          seed,
        )
        assert.equal(g.frame.pickups.length, flags === 'none' ? 0 : map.pickups.length)
        assert.deepEqual(
          new Set(g.frame.pickups.map((item) => item.flag)),
          new Set(expected.map((f) => f.id)),
        )
        for (const item of g.frame.pickups) {
          const site = map.pickups[item.id]
          assert.ok(!site.pool || site.pool.includes(item.flag))
          assert.ok(clear(map, item, CONTACT_RADIUS, HEIGHT))
          const id = item.flag
          item.cooldown = 0.01
          g.flags.time()
          assert.equal(item.cooldown, 0)
          assert.equal(item.flag, id)
        }
      }
    }
})
test('room defaults reflect a shot, off absorbs it, explicit Ricochet still takes priority', () => {
  assert.ok(catalog.defaults.ricochet)
  for (const [rule, flag, count] of [
    [true, '', -1],
    [false, '', 0],
    [false, 'ricochet', -1],
    [true, 'rapid-fire', -1],
    [true, 'guided-missile', 0],
    [true, 'invisible-bullet', -1],
  ] as const) {
    const { g, a } = game({ ricochet: rule }, { blocks: [barrier] })
    if (flag) equip(g, a, flag)
    g.combat.fire(a)
    assert.equal(g.frame.shots[0].bounces, count)
    step(g, 25)
    assert.equal(a.hp, count !== 0 ? 0 : 1, flag)
  }
  const { g, a } = game({}, { blocks: [barrier] })
  equip(g, a, 'laser')
  g.combat.fire(a)
  assert.equal(a.hp, 0)
})
test('Super Bullet passes through mirrors and stops on all four outer walls without ricocheting', () => {
  for (const ricochet of [true, false]) {
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const x = Math.sin(yaw),
        z = -Math.cos(yaw)
      const { g, a } = game(
        { ricochet },
        { blocks: [blockSchema.parse({ at: [x * 204, z * 204], size: [4, 4], height: 6, reflect: true })] },
      )
      place(a, x * 192, z * 192, yaw)
      equip(g, a, 'super-bullet')
      g.combat.fire(a)
      const q = g.frame.shots[0]
      assert.equal(q.bounces, 0)
      step(g, 20)
      assert.equal(g.frame.shots.length, 0)
      assert.equal(a.hp, 1)
      assert.ok(!g.frame.events.some((e) => e.kind === 'bounce'))
      const impact = g.frame.events.find((e) => e.kind === 'spark' && e.shot === q.id)
      assert.ok(impact && impact.x * x + impact.z * z > 215)
    }
  }
  assert.throws(() => roomFlags(catalog.flags, { 'super-bullet': { shot: { bounces: 1 } } }))
})
test('sight, contact, cover and transfer powers have distinct game effects', () => {
  const { g, a, b } = game({}, { blocks: [barrier] })
  equip(g, b, 'cloaking')
  assert.equal(visible(a, b, g, 'scene'), false)
  equip(g, a, 'seer')
  assert.ok(visible(a, b, g, 'scene'))
  equip(g, b, 'stealth')
  assert.ok(visible(a, b, g, 'radar'))
  equip(g, a, 'super-bullet')
  g.combat.fire(a)
  step(g, 21)
  assert.equal(b.hp, 0)
  const duel = game()
  equip(duel.g, duel.a, 'steamroller')
  place(duel.b, 0, 7)
  step(duel.g, 9, duel.a, { drive: 1 })
  assert.equal(duel.b.hp, 0)
  const swap = game()
  equip(swap.g, swap.b, 'wings')
  equip(swap.g, swap.a, 'thief')
  swap.g.combat.fire(swap.a)
  step(swap.g, 13)
  assert.equal(swap.a.flag, 'wings')
  assert.equal(swap.b.flag, '')
  assert.ok(swap.b.hp)
})
test('Agility grants a short burst. Narrow slips through a smaller gap.', () => {
  const { g, a } = game()
  equip(g, a, 'agility')
  step(g, 2, a, { drive: 1 })
  assert.ok(-a.vz > 30)
  step(g, 38, a, { drive: 1 })
  assert.equal(-a.vz, 25)
  const gap = game(
    {},
    { blocks: [-1, 1].map((x) => blockSchema.parse({ at: [6 * x, 0], size: [10, 1], height: 8 })) },
  )
  step(gap.g, 40, gap.a, { drive: 1 })
  assert.ok(gap.a.z > 0)
  equip(gap.g, gap.a, 'narrow')
  step(gap.g, 22, gap.a, { drive: 1 })
  assert.ok(gap.a.z < 0)
})
test('explicit zero rebounds overrides reflective blocks and the room default', () => {
  for (const ricochet of [true, false]) {
    const { g, a } = game({ ricochet }, { blocks: [{ ...barrier, reflect: true }] })
    equip(g, a, 'guided-missile')
    g.combat.fire(a)
    step(g, 10)
    assert.equal(g.frame.shots.length, 0)
    assert.ok(!g.frame.events.some((e) => e.kind === 'bounce'))
    assert.ok(g.frame.events.some((e) => e.kind === 'spark'))
  }
})
