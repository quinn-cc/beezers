import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, place } from './fixture.js'
import { checkLayout, quickRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { move, extents } from '../src/shared/motion.js'
import { outline, hullClear } from '../src/shared/hull.js'
import { at, CONTACT_RADIUS, HEIGHT, HZ, neutral } from '../src/shared/types.js'
import { basePosition, gateSide, halfGate, gateHeight } from '../src/shared/layout.js'
import { clear, DEG, local, support, travelGate, world, wrap, joinsCrest } from '../src/shared/geometry.js'

const map = catalog.maps.scarwall
const rules = {
  ...quickRules(catalog, map.id, 'capture', 5),
  flags: 'none' as const,
  fill: 0,
  jump: false,
  randomSpawn: false,
}

test('the parallel bridge supports the driver at the ramp lip without a sideways kick', () => {
  const g = new Match(catalog, rules)
  const p = g.add('driver', 'April', rules.teams[0], 'comet')
  const ramps = map.blocks.filter((b) => b.kind === 'ramp')
  assert.equal(ramps.length, 4)
  for (const ramp of ramps) {
    const decks = map.blocks.filter((d) => joinsCrest(ramp, d))
    assert.equal(decks.length, 1)
    assert.equal(decks[0].size[0], ramp.size[0])
  }
  // A turn from the landing onto the adjacent deck exposed a one-tick
  // lateral jump of over two metres. Exercise both ends of the bridge.
  for (const sign of [1, -1]) {
    place(p, 27.5, -61.4 * sign, sign === 1 ? -0.55 : Math.PI + 0.55, 25)
    for (let tick = 0; tick < 22; tick++) {
      const { x, z } = p
      move(p, { ...neutral(), drive: 0.68, turn: sign * 0.5 }, g)
      assert.ok(Math.abs(Math.hypot(p.x - x, p.z - z) - (0.68 * catalog.physics.speed) / HZ) < 1e-5)
      assert.equal(p.y, 25)
      assert.equal(Math.abs(p.bank), 0)
      assert.equal(Math.abs(p.pitch), 0)
      assert.ok(p.grounded && clear(map, p, CONTACT_RADIUS, HEIGHT))
      assert.ok(hullClear(map, p, outline(p.yaw, extents())))
    }
    assert.ok(p.x < 25)
  }
})

test('raised map bases restore and score on their own level only', () => {
  assert.deepEqual(rules.teams, ['kites', 'finches'])
  assert.deepEqual(map.size, [1000, 1000])
  const m = new Match(catalog, rules)
  const p = m.add('human', 'April', rules.teams[0], 'comet')
  assert.deepEqual([p.x, p.y, p.z], [0, 25, 56])
  const b = m.frame.teamFlags[1]
  place(p, 0, -30)
  m.goals.update()
  assert.equal(p.teamFlag, '')
  place(p, 0, -30, 0, 25)
  m.goals.update()
  assert.equal(p.teamFlag, rules.teams[1])
  place(p, 0, 30)
  m.goals.update()
  assert.equal(m.frame.scores[p.team], 0)
  place(p, 15.25, 44, 0, 25)
  m.goals.update()
  assert.equal(m.frame.scores[p.team], 0)
  place(p, 14.92, 44, 0, 25)
  m.goals.update()
  assert.equal(m.frame.scores[p.team], 1)
  assert.equal(p.teamFlag, '')
  assert.deepEqual({ x: b.x, y: b.y, z: b.z }, basePosition(map, 1))
  assert.equal(b.owner, '')
  assert.throws(
    () => checkLayout({ ...map, basePlatforms: map.basePlatforms!.slice(1) }, catalog.flags),
    /platform/,
  )
})

test('all ten portals respect aperture, entry and exit faces, relative height and heading', () => {
  assert.equal(map.gates.length, 5)
  let count = 0
  for (const pair of map.gates)
    for (const [i, a] of pair.entries()) {
      const b = pair[1 - i],
        floor = a.floor ?? 0
      for (const sign of [-1, 1]) {
        const cross = (x: number, y: number) =>
          travelGate(map, { ...world(x, sign * 2, a), y }, { ...world(x, -sign * 2, a), y }, 0)
        const gate = cross(halfGate(a) * 0.5, floor + gateHeight(a) * 0.6)
        if (a.entry && gateSide(a.entry) !== sign) {
          assert.equal(gate, null)
          continue
        }
        count++
        assert.ok(gate)
        assert.equal(gate.exit, b)
        assert.ok(Math.abs(gate.next.y - (b.floor ?? 0) - 0.6 * gateHeight(b)) < 1e-6)
        const q = local(gate.next, b),
          out = gateSide(b.exit!)
        assert.equal(Math.sign(q.z), out)
        assert.ok(Math.abs(q.x - halfGate(b) * 0.5 * (sign === out ? -1 : 1)) < 1e-6)
        assert.equal(cross(0, floor + gateHeight(a) + 0.1), null)
        assert.equal(cross(halfGate(a) + 0.02, floor), null)
        if (floor) assert.equal(cross(0, floor - 1), null)
        const m = new Match(catalog, rules),
          p = m.add('human', 'Zone', rules.teams[0], 'comet')
        const start = world(0, 0.14 * sign, a)
        place(p, start.x, start.z, wrap(a.yaw * DEG + (sign < 0 ? Math.PI : 0)), floor)
        move(p, { ...neutral(), drive: 1 }, m)
        assert.ok(p.gateCd > 0, JSON.stringify(a))
        assert.equal(p.y, b.floor ?? 0)
        assert.ok(p.grounded && clear(map, p, CONTACT_RADIUS, HEIGHT))
        assert.ok(Math.abs(wrap(p.yaw - (b.yaw * DEG + (out > 0 ? Math.PI : 0)))) < 1e-6)
      }
    }
  assert.equal(count, 14)
})

test('shots cross a gatehouse, then depart above the parapet in the intended direction', () => {
  for (const side of [-1, 1]) {
    const m = new Match(catalog, rules),
      p = m.add('human', 'Arrow', rules.teams[0], 'comet')
    m.frame.stage = 'play'
    place(p, side * 268, 0, (side * Math.PI) / 2)
    m.combat.fire(p)
    for (let i = 0; i < 5; i++) m.advance()
    const shot = m.frame.shots[0]
    assert.ok(shot && shot.gateCd > 0)
    assert.ok(shot.y > 30 && side * shot.x < 368 && side * shot.x > 350)
    assert.ok(Math.abs(wrap(shot.yaw + (side * Math.PI) / 2)) < 1e-6)
  }
})

test('elevated flag pads stay on the same deck through pickup and redistribution', () => {
  const m = new Match(catalog, { ...rules, flags: 'boosts' })
  const p = m.add('human', 'Survey', rules.teams[0], 'comet')
  assert.equal(m.frame.pickups.length, 68)
  assert.equal(new Set(m.frame.pickups.map((q) => q.flag)).size, Object.keys(catalog.flags).length)
  for (const item of [...m.frame.pickups]) {
    const site = map.pickups[item.id]
    if (!site.floor) continue
    Object.assign(p, at([item.x, item.z], item.y))
    m.flags.update(p, false, false)
    assert.ok(p.flag)
    m.flags.clear(p)
    assert.ok(item.flight)
    assert.equal(item.flight.landing, site.floor)
    assert.equal(support(map, item), site.floor)
  }
})

test('bots starting under or outside the bridge drive up the ramps and complete a capture without jumping', () => {
  for (const team of rules.teams) {
    for (const [x, z] of [
      [45, 191],
      [-147, -200],
      [0, 31],
      [210, -5],
    ]) {
      const m = new Match(catalog, rules, 2521)
      const p = m.addBot('q', 'Racer', team)
      place(p, x, z, Math.atan2(-x, z))
      let climb = 0
      for (let i = 0; i < 42 * HZ && !m.frame.scores[p.team]; i++) {
        m.advance()
        m.drainEvents()
        if (p.y > 0 && p.y < 25) climb++
      }
      assert.ok(climb > 180)
      assert.equal(m.frame.scores[p.team], 1)
    }
  }
})
