import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Ray, Vector3 } from 'three'
import { traceSound } from '../src/client/propagation.js'
import { quickRules } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import { warpHeight } from '../src/shared/flag-flight.js'
import { cast, clear, randomSeed, support } from '../src/shared/geometry.js'
import { currentFloor, hullClear, hullSupport, outline } from '../src/shared/hull.js'
import { extents, initialMotion, move } from '../src/shared/motion.js'
import { flightLeg, redirect } from '../src/shared/surfaces.js'
import { triangulate } from '../src/shared/triangulate.js'
import { CONTACT_RADIUS, HEIGHT, HZ, neutral, pos } from '../src/shared/types.js'
import { catalog, step } from './fixture.js'

const map = catalog.maps.apocalypse
const rules = quickRules(catalog, map.id, 'capture', 0)
const arena = { map, rules, catalog }
const hull = outline(0, extents())
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, actual + ' != ' + expected)

function pilot(x: number, z: number, y = 0, yaw = 0) {
  const g = new Match(catalog, { ...rules, fill: 0 })
  const p = g.add('p', 'Pilot', rules.teams[0], 'comet')
  Object.assign(p, initialMotion(pos(x, z, y), yaw))
  return p
}

test('Apocalypse ground, base roof, overhead clearance and acoustics use the same physical deck', () => {
  for (const team of [-1, 1]) {
    const x = team * 103.5
    const floor = pos(x, 0, 0),
      deck = pos(x, 0, 30)
    close(support(map, deck), 30)
    close(support(map, floor), 0)
    assert.ok(clear(map, deck, 1.4, 2.05))
    assert.ok(!clear(map, pos(x, 0, 28.3), 1.4, 1))
    assert.ok(!hullClear(map, pos(x, 0, 28.2), hull))
    const above = pos(x, 0, 35),
      below = pos(x, 0, 20)
    const roof = cast(map, above, below, 0, 'shot')!
    const ceiling = cast(map, below, above, 0, 'shot')!
    close(roof.t, 5 / 15)
    close(roof.ny, 1)
    close(ceiling.t, 8 / 15)
    close(ceiling.ny, -1)
    assert.equal(cast(map, above, below, 0, 'boundary'), null)
    assert.ok(traceSound(map, above, below, 0)[0].gain < 1)
    const p = pilot(x, 0, 20)
    p.grounded = false
    p.vy = 22
    let high = 0
    for (let i = 0; i < HZ; i++) {
      move(p, neutral(), arena)
      high = Math.max(high, p.y)
      assert.ok(hullClear(map, p, hull))
    }
    close(high, 28 - hull.h)
    const skip = currentFloor(map, deck, hull)
    assert.ok(skip.length)
    close(hullSupport(map, deck, hull, skip), 0)
  }
})

test('a 45° world limit permits driving over the ridge and following both planes', () => {
  const climbable = new Match(catalog, { ...rules, fill: 0, world: { maxSlope: 45 } })
  for (const [x, expected] of [
    [210, 12],
    [215, 7],
    [220, 2],
  ]) {
    const p = pilot(x, -305)
    let peak = 0
    for (let i = 0; i < 115; i++) {
      move(p, { ...neutral(), drive: 1 }, climbable)
      const y = Math.max(0, Math.min(expected, 12 - Math.abs(p.z + 330)))
      close(p.y, y)
      assert.ok(p.grounded && hullClear(map, p, hull))
      peak = Math.max(peak, p.y)
      if (x === 210 && Math.abs(p.z + 326) < 0.12) assert.ok(p.pitch > 0.74)
    }
    close(peak, expected)
    close(p.z, -305 - (115 * catalog.physics.speed) / HZ)
  }
  const slope = cast(map, pos(210, -315, 4), pos(210, -335, 4), 0, 'shot')!
  close(slope.t, 7 / 20)
  close(slope.ny, Math.SQRT1_2)
  close(slope.nz, Math.SQRT1_2)
})

test('the 24 new Apocalypse pickup sites have matching positions, pools and clearance across the map', () => {
  assert.equal(map.pickups.length, 76)
  const added = map.pickups.slice(52)
  for (const {
    at: [x, z],
    floor,
    pool,
  } of added) {
    const other = added.find((site) => site.at[0] === -x && site.at[1] === -z)
    assert.ok(other)
    assert.equal(other.floor, floor)
    assert.deepEqual(other.pool, pool)
    const at = pos(x, z, floor)
    close(support(map, at), at.y)
    assert.ok(clear(map, at, 3.4, HEIGHT + warpHeight))
  }
})

test('roof pickups, dropped flags, captured flags and respawns stay on the correct deck', () => {
  const g = new Match(catalog, { ...rules, fill: 0, randomSpawn: false })
  const a = g.add('a', 'April', rules.teams[0], 'comet')
  const b = g.add('b', 'Brook', rules.teams[1], 'comet')
  g.advance()
  const [home, target] = g.frame.teamFlags
  for (const p of [a, b]) {
    close(p.y, 30)
    assert.equal(p.teamFlag, '')
  }
  for (const site of g.frame.pickups) {
    close(support(map, site), site.y)
    assert.ok(clear(map, site, CONTACT_RADIUS, HEIGHT + warpHeight))
  }
  const site = g.frame.pickups.find((p) => p.y === 30)!
  Object.assign(a, initialMotion(site))
  g.flags.update(a, false, false)
  assert.equal(a.flag, site.flag)
  assert.equal(site.flight?.path, 'arrive')
  assert.equal(site.flight?.landing, 30)
  g.flags.clear(a, true)
  const dropped = g.frame.pickups.at(-1)!
  assert.equal(dropped.flight?.path, 'drop')
  assert.equal(dropped.flight?.landing, 30)
  // Driving underneath the enemy flag does not steal it.
  Object.assign(a, initialMotion(pos(target.x, target.z)))
  g.goals.update()
  assert.equal(a.teamFlag, '')
  Object.assign(a, initialMotion(target))
  g.goals.update()
  assert.equal(a.teamFlag, target.team)
  g.goals.release(a)
  assert.equal(target.flight?.landing, 30)
  g.goals.assign(target, a)
  Object.assign(a, initialMotion(home))
  g.goals.update()
  assert.equal(g.frame.scores[a.team], 1)
  assert.equal(b.hp, 0)
  assert.equal(target.y, 30)
  b.queued = true
  step(g, Math.ceil(Math.max(site.cooldown, b.respawn) * HZ) + 1)
  assert.ok(b.hp && b.grounded)
  assert.equal(b.y, 30)
  assert.equal(b.teamFlag, '')
  assert.equal(site.flight, undefined)
  assert.equal(site.y, 30)
  assert.equal(site.cooldown, 0)
})

test('a full-speed flag carrier can coast into either suspended portal at any tick offset', () => {
  const speed = catalog.physics.speed
  const expectedY = (1 - 0.5 * map.gravity * (11 / speed) ** 2) * 2
  for (const side of [-1, 1]) {
    const p = pilot(0, 0)
    p.teamFlag = rules.teams[side === 1 ? 1 : 0]
    for (let i = 0; i <= 16; i++) {
      const x = 370 + (i * speed) / (16 * HZ)
      Object.assign(p, initialMotion(pos(side * x, side * -200, 30), (side * Math.PI) / 2))
      let warped = false
      for (let tick = 0; tick < HZ; tick++) {
        if (!move(p, { ...neutral(), drive: 1 }, arena).warp) continue
        warped = true
        close(p.x, side * 103.5)
        assert.ok(Math.abs(p.y - expectedY) < 0.001)
        assert.ok(hullClear(map, p, outline(p.yaw, extents())))
        break
      }
      assert.ok(warped)
    }
    // A slower carrier genuinely passes below the opening.
    Object.assign(p, initialMotion(pos(side * 370, side * -200, 30), (side * Math.PI) / 2))
    for (let i = 0; i < HZ; i++) assert.ok(!move(p, { ...neutral(), drive: 0.94 }, arena).warp)
    assert.ok(p.x * side > 390.5 && p.y < 29)
  }
})

test('one-way pillar steps permit a jump from below and apply their vertical driver on takeoff', () => {
  const p = pilot(80, -15)
  for (const [base, driver] of [
    [0, 0],
    [10, -5],
    [20, -11],
  ]) {
    close(p.y, base)
    assert.ok(move(p, { ...neutral(), jump: true }, arena).jump)
    close(p.vy, catalog.physics.jump + driver - map.gravity / HZ)
    for (let i = 0; i < 5 * HZ && !p.grounded; i++) {
      move(p, neutral(), arena)
      assert.ok(hullClear(map, p, hull))
    }
    assert.ok(p.grounded)
  }
  close(p.y, 20)
})

test('drive-through awnings, shot-through screens and the perimeter mirror retain distinct masks', () => {
  const a = pos(103.5, -39, 29),
    b = pos(103.5, -42, 29)
  assert.equal(cast(map, a, b), null)
  close(cast(map, a, b, 0, 'shot')!.t, 1 / 3)
  // End inside the thin gap between the screen and the next solid face.
  const c = pos(319.3, -28, 1.7),
    d = pos(319.3129, -28, 1.7)
  assert.equal(cast(map, c, d, 0, 'shot'), null)
  assert.ok(cast(map, c, d))
  const shot = { ...pos(390, 0, 5), yaw: Math.PI / 2, pitch: 0, gateCd: 0, bounces: 0 }
  const leg = flightLeg(map, shot, 20, false, false)
  assert.ok(leg.wall?.reflect)
  close(leg.contact, (10 - 0.09) / 20)
  assert.equal(redirect({ ...shot }, leg, false, false), 'stop')
  assert.equal(redirect(shot, leg, true, false), 'bounce')
  close(shot.yaw, -Math.PI / 2)
})

test('spatial index finds the first exact surface on the same rays as a full render-triangle scan', () => {
  const triangles = apocalypse().faces.flatMap((face) => {
    if (face.driveThrough && face.shootThrough) return []
    const ids = triangulate(face)
    return Array.from({ length: ids.length / 3 }, (_, i) => {
      const read = (j: number) => new Vector3(...face.vertices[ids[3 * i + j]])
      return { face, a: read(0), b: read(1), c: read(2) }
    })
  })
  const r = randomSeed(97),
    point = () => new Vector3(r() * 798 - 399, r() * 75 + 0.05, r() * 798 - 399)
  const p = new Vector3()
  let contacts = 0
  for (let i = 0; i < 120; i++) {
    const from = point(),
      to = point(),
      shot = i % 2 === 0
    const ray = new Ray(from, to.clone().sub(from).normalize())
    const d = from.distanceTo(to)
    let expected = Infinity
    for (const { face, a, b, c } of triangles) {
      if (shot ? face.shootThrough : face.driveThrough) continue
      if (ray.intersectTriangle(a, b, c, false, p)) {
        const time = from.distanceTo(p) / d
        if (time <= 1) expected = Math.min(expected, time)
      }
    }
    const hit = cast(map, from, to, 0, shot ? 'shot' : 'solid')
    if (Number.isFinite(expected)) {
      contacts++
      close(hit!.t, expected)
    } else assert.equal(hit, null)
  }
  assert.ok(contacts > 20)
})

test('a bot can reach either enemy flag from ground level and deliver it without a power or teleport', () => {
  for (const side of [1, -1]) {
    const g = new Match(
      catalog,
      { ...rules, fill: 0, flags: 'none', difficulty: 'ace', world: { jump: side === 1 ? 20.1 : 19 } },
      55,
    )
    const team = rules.teams[side === 1 ? 0 : 1]
    const p = g.addBot('b1', 'Mochi', team)
    Object.assign(p, initialMotion(pos(side * 255, side * -170), (side * Math.PI) / 2))
    const decks = new Set<number>()
    let taken = false
    for (let i = 0; i < 90 * HZ && !p.points; i++) {
      g.advance()
      if (p.grounded) decks.add(Math.round(p.y))
      if (p.teamFlag) taken = true
      assert.ok(hullClear(map, p, outline(p.yaw, extents())))
      assert.equal(p.gateCd, 0)
      if (i % 3 === 0) g.drainEvents()
    }
    assert.deepEqual([...decks], [0, 13, 30])
    assert.ok(taken)
    assert.equal(g.frame.scores[team], 1)
  }
})
