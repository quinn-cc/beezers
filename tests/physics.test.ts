import { hullClear, outline } from '../src/shared/hull.js'
import { lineupFor } from '../src/shared/layout.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Match } from '../src/server/match.js'
import { blockSchema } from '../src/shared/content.js'
import {
  cast,
  clear,
  DEG,
  hitVehicle,
  local,
  rampContact,
  support,
  world,
  wrap,
} from '../src/shared/geometry.js'
import { extents, move, unstick } from '../src/shared/motion.js'
import { CONTACT_RADIUS, HEIGHT, neutral, pos } from '../src/shared/types.js'
import { catalog, equip, game, place, step } from './fixture.js'

for (const map of Object.values(catalog.maps)) {
  const ramps = map.blocks.filter((b) => b.kind === 'ramp')
  if (!ramps.length) continue
  test(map.name + ' · all ' + ramps.length + ' ramps join their roofs in both directions', () => {
    const g = new Match(catalog, {
      ...catalog.defaults,
      map: map.id,
      teams: lineupFor(catalog, map),
      flags: 'none',
      jump: false,
    })
    const p = g.add('a', 'April', 'kites', 'comet')
    for (const ramp of ramps) {
      const d = ramp.size[1] / 2
      const x = map.id === 'windward' ? Math.sign(local(pos(0, 0), ramp).x) * 2 : 0
      const origin = world(x, d + 0.15, ramp)
      place(p, origin.x, origin.z, ramp.yaw * DEG)
      function driveTo(ascending: boolean) {
        const stop = ascending ? -d - 2 : d + 0.22
        for (let i = 0; i < 240; i++) {
          const before = p.y
          move(p, { ...neutral(), drive: 1 }, g)
          assert.ok(Math.abs(p.y - before) < 0.2, 'ramp step ' + (p.y - before))
          assert.ok(p.grounded, 'lost contact at ' + p.x + ' ' + p.z)
          assert.ok(clear(map, p, CONTACT_RADIUS, HEIGHT))
          const at = local(p, ramp)
          if (map.id === 'estuary' || map.id === 'midnight')
            assert.ok(Math.abs(at.x - x) < 0.001, 'obstruction on ' + map.id + ' ramp ' + ramp.at)
          if (ascending ? at.z < stop : at.z > stop) return
        }
        assert.fail('stalled at ' + p.x + ', ' + p.z + ' on ramp ' + ramp.at)
      }
      driveTo(true)
      assert.equal(p.y, ramp.height)
      p.yaw = wrap(p.yaw + Math.PI)
      p.vx = p.vz = 0
      driveTo(false)
      assert.equal(p.y, 0)
    }
  })
}
test('clipping a ramp corner while leaving a roof does not pitch or lower the chassis', () => {
  const { g, a } = game({ map: 'midnight' })
  // Oblique departure over the east rim. The leading corner crosses
  // the adjacent ramp while the center of mass is still over flat stone.
  place(a, 38.057, 114.714, 1.051, 9.5)
  for (let i = 0; i < 20; i++) {
    move(a, { ...neutral(), drive: 0.344, turn: 1 }, g)
    assert.equal(a.y, 9.5)
    assert.equal(a.pitch, 0)
    assert.equal(a.bank, 0)
    assert.ok(a.grounded && clear(g.map, a, CONTACT_RADIUS, HEIGHT))
  }
  assert.ok(a.x > 40)
  // The turn now brings a tread onto the ramp after the flat roof ends.
  for (let i = 0; i < 20; i++) {
    const y = a.y
    move(a, { ...neutral(), drive: 0.344, turn: 1 }, g)
    assert.ok(y >= a.y && y - a.y < 0.2)
    assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
  }
  assert.ok(a.y < 9.5)
})

test('a sideways exit from a ramp settles on the adjoining roof without a horizontal shove', () => {
  const { g, a } = game({ map: 'midnight' })
  place(a, -97.52, 40.74, 1.08, 8.6865625)
  for (let i = 0; i < 56; i++) {
    const { x, y, z } = a
    move(a, { ...neutral(), drive: 0.3, turn: 0.5 }, g)
    assert.ok(Math.abs(Math.hypot(a.x - x, a.z - z) - 0.125) < 0.0001, 'constant ground travel')
    assert.ok(a.y >= y - 0.0001 && a.y - y < 0.075)
    assert.ok(a.grounded && clear(g.map, a, CONTACT_RADIUS, HEIGHT))
    assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
  }
  assert.equal(a.y, 9.5)
  assert.ok(Math.abs(a.bank) < 0.001)
})

test('a neighboring roof cannot sink through the deck when the last tread catches a lower incline', () => {
  const { g, a } = game({ map: 'estuary' })
  place(a, -57.12, 36.93, 0.577, 7)
  for (let i = 0; i < 18; i++) {
    const { x, z } = a
    move(a, { ...neutral(), drive: 0.817, turn: -1 }, g)
    assert.ok(Math.hypot(a.x - x, a.z - z) < 0.35)
    assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
    assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
    if (!i) assert.equal(a.y, 7)
  }
})

test('a steep side wall is not an entrance to the ramp', () => {
  const b = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [8, 10], height: 4 })
  const { g, a } = game({}, { blocks: [b] })
  place(a, -10, -3, Math.PI / 2)
  step(g, 65, a, { drive: 1 })
  assert.ok(a.x < -5.4)
  assert.equal(a.y, 0)
  assert.equal(rampContact(g.map, a, CONTACT_RADIUS), undefined)
})
test('solid cover slides, ceilings halt a jump, and the floor supports a landing', () => {
  const bridge = blockSchema.parse({ at: [0, 0], kind: 'bridge', size: [20, 15], floor: 4, height: 1 })
  const wall = blockSchema.parse({ at: [15, 0], size: [2, 50], height: 6 })
  const { a, g } = game({}, { blocks: [bridge, wall] })
  place(a, 0, 0)
  step(g, 1, a, { jump: true })
  step(g, 10)
  assert.ok(a.y > 1 && a.y + HEIGHT <= 4)
  assert.equal(support(g.map, a), 0)
  place(a, 0, 0, 0, 8)
  a.grounded = false
  step(g, 50)
  assert.equal(a.y, 5)
  assert.ok(a.grounded)
  place(a, 10, 0, Math.PI / 4)
  step(g, 55, a, { drive: 1 })
  assert.ok(a.z < -8 && a.x <= 14 - CONTACT_RADIUS)
})
test('paired portals rotate drive direction and transport projectiles', () => {
  const { a, b, g } = game(
    {},
    {
      gates: [
        [
          { at: [0, 0], yaw: 0 },
          { at: [25, 0], yaw: -90 },
        ],
      ],
    },
  )
  place(b, 37, 0)
  g.combat.fire(a)
  step(g, 40)
  assert.equal(b.hp, 0)
  assert.ok(g.frame.events.some((e) => e.kind === 'warp'))
  place(a, 0, 1)
  step(g, 15, a, { drive: 1 })
  assert.ok(a.x > 26 && a.gateCd > 0)
  assert.ok(Math.abs(a.yaw - Math.PI / 2) < 1e-8)
  assert.ok(a.vx > 10)
})
test('phase dash can cross thin cover and returns to safe ground when it ends inside a solid', () => {
  for (const thick of [false, true]) {
    const block = blockSchema.parse({ at: [0, thick ? -8 : 0], size: [16, thick ? 24 : 4], height: 10 })
    const { a, g } = game({}, { blocks: [block] })
    place(a, 0, 7)
    g.catalog.physics.dashCooldown = 3
    g.catalog.flags.tiny = { ...catalog.flags.tiny, motion: { phaseDash: true } }
    equip(g, a, 'tiny')
    step(g, 1, a, { dash: true })
    step(g, 20)
    assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
    assert.ok(thick ? Math.abs(a.z - 7) < 0.01 : a.z < -5)
  }
})
test('an expanding vehicle is ejected from cover when the power runs out', () => {
  const wall = blockSchema.parse({ at: [0, 0], size: [20, 3], height: 6 })
  const { a, g } = game({}, { blocks: [wall] })
  equip(g, a, 'tiny')
  place(a, 0, 2.72)
  assert.ok(hullClear(g.map, a, outline(a.yaw, extents(catalog.flags[a.flag].motion))))
  const { r, h } = extents(catalog.flags[a.flag].motion)
  assert.ok(clear(g.map, a, r, h))
  assert.ok(!clear(g.map, a, CONTACT_RADIUS, HEIGHT))
  g.flags.clear(a)
  assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
  assert.ok(a.z >= 4.5 && a.z < 4.501)
  assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
  place(a, 0, 0)
  unstick(a, g.map)
  assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
})
test('gate, wash, lift, repair and sprint triggers have independent effects and cooldowns', () => {
  for (const kind of ['wash', 'repair', 'sprint', 'lift'] as const) {
    const { g, a } = game({}, { pads: [{ at: [0, 12], kind, radius: 3 }] })
    g.catalog.physics.health = 3
    a.hp = 1
    a.marked = a.slow = a.jam = 2
    step(g, 1)
    assert.ok(a.padCd > 0)
    if (kind === 'lift') assert.ok(a.vy > 18 && !a.grounded)
    if (kind === 'repair') {
      assert.equal(a.hp, 2)
      step(g, 3)
      assert.equal(a.hp, 2)
    }
    if (kind === 'sprint') assert.ok(a.surge > 1)
    if (kind === 'wash') assert.equal(a.slow + a.jam + a.marked, 0)
  }
})
test('swept volumes hit narrow targets, rotated faces and ramps without tunneling', () => {
  const wall = blockSchema.parse({ at: [0, 0], size: [14, 1], height: 10, yaw: 45 })
  const { g } = game({}, { blocks: [wall] })
  const hit = cast(g.map, pos(0, 60, 1), pos(0, -60, 1))
  assert.ok(hit && hit.t < 0.5 && Math.abs(hit.nx + Math.SQRT1_2) < 0.001)
  const target = { ...pos(0, 0), yaw: 0 }
  assert.ok(Number.isFinite(hitVehicle(pos(0, 30, 1), pos(0, -30, 1), target, 0.51, 2, 2, 0)))
  assert.equal(hitVehicle(pos(0, 30, 4), pos(0, -30, 4), target, 0.51, 2, 2, 0), Infinity)
  assert.equal(hitVehicle(pos(0, 0, 10), pos(0, 0, 0), target, 0.51, 2, 2, 0), 0.8)
  const ramp = blockSchema.parse({ at: [0, 0], size: [10, 10], height: 5, kind: 'ramp' })
  const q = cast({ ...g.map, blocks: [ramp] }, pos(0, 12, 2.5), pos(0, -12, 2.5))
  assert.ok(q && Math.abs(q.t - 0.5) < 0.001 && q.ny > 0 && q.nz > 0)
})
// Preserve the compact corner geometry that exposed these collision bugs.
function cornerFixture() {
  const m = catalog.maps.windward
  const blocks = m.blocks.map((b) =>
    blockSchema.parse({
      ...b,
      at: b.at.map((n) => n / 3),
      size: b.size.map((n) => n / 3),
      height: b.height / 2.4,
      floor: b.floor / 2.4,
    }),
  )
  const { g } = game({}, { blocks })
  g.remove('a')
  g.remove('b')
  g.catalog.physics.dashCooldown = 3
  return g
}
test('descending beside a ramp or crate rests on the outer tread without a sideways jump', () => {
  const g = cornerFixture()
  const a = g.add('a', 'Ledge', 'kites', 'comet')
  for (const [x, z, y, vy] of [
    [44.89, -4.677, 0.358, -14.3],
    [-27.967, 4.618, 3.271, -7.1],
  ]) {
    place(a, x, z, 0, y)
    a.grounded = false
    a.vy = vy
    for (let i = 0; i < 6; i++) {
      move(a, neutral(), g)
      assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
      assert.ok(a.grounded)
      assert.ok(Math.abs(a.z - z) < 0.001)
    }
    assert.ok(a.y > 0)
  }
})
test('the empty space outside a rounded contact corner cannot support a tank', () => {
  const block = blockSchema.parse({ at: [0, 0], size: [10, 10], height: 4 })
  const { g } = game({}, { blocks: [block] })
  assert.equal(support(g.map, pos(6.25, 6.25, 4), CONTACT_RADIUS), 0)
  assert.equal(support(g.map, pos(5.98, 5.98, 4), CONTACT_RADIUS), 4)
})

test('a dash into a 45-degree junction resolves both wall contacts within one tick', () => {
  const g = cornerFixture()
  const p = g.add('a', 'Junction', 'kites', 'comet')
  place(p, 22.51, -9.06, Math.PI / 6)
  assert.ok(clear(g.map, p, CONTACT_RADIUS, HEIGHT))
  p.vx = 22
  p.vz = -38
  for (let i = 0; i < 22; i++) {
    move(p, { ...neutral(), drive: 1, dash: !i }, g)
    assert.ok(clear(g.map, p, CONTACT_RADIUS, HEIGHT), 'tick ' + i + ' at ' + p.x + ', ' + p.z)
  }
})

test('a wall pushing a descending tank back up a slope keeps its tracks planted', () => {
  const g = cornerFixture()
  const p = g.add('p', 'Slope', 'kites', 'comet')
  place(p, -43.529, -10.832, -1.22, 0.791)
  p.vx = -10.3
  p.vz = -4.56
  for (let t = 0; t < 8; t++) {
    move(p, { ...neutral(), drive: 1 }, g)
    const ramp = rampContact(g.map, p, CONTACT_RADIUS)
    assert.ok(ramp && p.grounded)
    assert.ok(Math.abs(p.y - ramp.center) < 0.001)
    assert.ok(clear(g.map, p, CONTACT_RADIUS, HEIGHT))
  }
})
test('driving is immediate, reversing is capped and full lock takes eight seconds', () => {
  const { a, g } = game()
  place(a, 0, 0)
  step(g, 60, a, { drive: 1 })
  assert.ok(Math.abs(a.z + 25) < 1e-9)
  step(g, 60, a, { drive: -1 })
  assert.ok(Math.abs(a.z + 12.5) < 1e-9)
  step(g, 1, a)
  assert.equal(a.vz, 0)
  step(g, 120, a, { turn: 1 })
  assert.ok(Math.abs(a.yaw - Math.PI / 2) < 1e-9)
  step(g, 360, a, { turn: 1 })
  assert.ok(Math.abs(a.yaw) < 1e-9)
  step(g, 1, a, { dash: true })
  assert.equal(a.boost, 0)
})
test('level jump follows the analytic arc and keeps the launch translation and spin', () => {
  const { a, g } = game()
  const radius = (19 * 19) / 19.6
  step(g, 1, a, { drive: 1, turn: 1, jump: true })
  const { vx, vz, spin } = a
  let count = 1,
    top = a.y
  while (!a.grounded && count < 400) {
    step(g, 1, a, { drive: -1, turn: -1 })
    if (!a.grounded) {
      assert.equal(a.vx, vx)
      assert.equal(a.vz, vz)
      assert.equal(a.spin, spin)
    }
    top = Math.max(top, a.y)
    count++
  }
  assert.equal(count, Math.ceil((60 * 38) / 9.8))
  assert.ok(Math.abs(radius - top) < 0.001)
  assert.ok(Math.abs(Math.hypot(a.x, a.z - 12) - (25 * count) / 60) < 1e-6)
  step(g, 1, a, { drive: -1, turn: -1 })
  assert.ok(a.spin < 0)
})
test('a falling driver lands on a rising face instead of sliding back to its edge', () => {
  const { g, a } = game({}, catalog.maps.windward)
  place(a, -31.5199, 136.16073, 0, 0.51975)
  a.grounded = false
  a.vy = -18.73
  a.vz = -37.5
  move(a, neutral(), g)
  assert.ok(a.grounded)
  assert.ok(Math.abs(a.z - 135.53573) < 0.0001)
  assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
})
test('jumping from a ramp gets only the vertical jump impulse, even near the roof seam', () => {
  for (const ramp of catalog.maps.frostfall.blocks.filter((b) => b.kind === 'ramp')) {
    const { g, a } = game({}, catalog.maps.frostfall)
    const point = world(0, -ramp.size[1] * 0.5 + 0.98, ramp)
    const floor = support(g.map, { ...point, y: ramp.height })
    place(a, point.x, point.z, ramp.yaw * DEG, floor)
    move(a, { ...neutral(), drive: 1, jump: true }, g)
    assert.equal(a.grounded, false)
    assert.ok(Math.abs(a.y - floor - (19 / 60 - (0.5 * g.map.gravity) / 3600)) < 0.00001)
    assert.ok(clear(g.map, a, CONTACT_RADIUS, HEIGHT))
    assert.ok(Math.hypot(point.x - a.x, point.z - a.z) < 0.418)
  }
})

test('releasing drive and turn beyond a roof keeps momentum until the first grounded tick', () => {
  const roof = blockSchema.parse({ at: [0, 0], size: [30, 16], height: 12 })
  const { g, a } = game({ flags: 'none' }, { blocks: [roof] })
  place(a, 0, 0, 0, roof.height)
  for (let i = 0; i < 55 && a.grounded; i++) move(a, { ...neutral(), drive: 1, turn: 1 }, g)
  assert.equal(a.grounded, false)
  const { vx, vz, spin } = a
  assert.ok(Math.hypot(vx, vz) > 0 && spin > 0)
  let falling = 0
  while (!a.grounded && falling < 180) {
    move(a, neutral(), g)
    assert.deepEqual([a.vx, a.vz, a.spin], [vx, vz, spin])
    falling++
  }
  assert.ok(falling > 26, 'the flight outlasts the browser stop measurement')
  assert.ok(a.grounded)
  const { x, z, yaw } = a
  move(a, neutral(), g)
  assert.deepEqual([a.vx, a.vz, a.spin], [0, 0, 0])
  assert.deepEqual([a.x, a.z, a.yaw], [x, z, yaw])
})
