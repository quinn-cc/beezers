import { test } from 'node:test'
import assert from 'node:assert/strict'
import { game, step, equip, place, catalog } from './fixture.js'
import { extents } from '../src/shared/motion.js'
import { canGrab, grabReach, nearestFlag, sightSelection, shotOrigin } from '../src/shared/vision.js'
import { strike } from '../src/shared/geometry.js'
import { flight } from '../src/shared/shots.js'
import { lockAnchor } from '../src/client/render/instruments.js'
import { blockSchema } from '../src/shared/content.js'
import { hullClear, hullContact, hullSupport, outline } from '../src/shared/hull.js'
import { EYE_HEIGHT, SHOT_RADIUS } from '../src/shared/types.js'
const epsilon = 1e-6
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < epsilon, `${a} vs ${b}`)
test('a tank contacts walls at the front, side and diagonal extent of its treads', () => {
  const block = blockSchema.parse({ at: [0, 0], size: [30, 4], height: 5 })
  const { a, g } = game({}, { blocks: [block] })
  for (const yaw of [0, Math.PI / 2, Math.PI / 4, -0.8]) {
    const h = outline(yaw, extents())
    near(h.hz, Math.abs(Math.cos(yaw)) * 3 + Math.abs(Math.sin(yaw)) * 1.4)
    place(a, 0, 2 + h.hz + 0.0001, yaw)
    assert.ok(hullClear(g.map, a, h))
    a.z -= 0.0002
    assert.ok(!hullClear(g.map, a, h))
    near(hullContact(a, block, h)!.depth, 0.0001)
    assert.equal(hullSupport(g.map, { ...a, y: 5 }, h), 5)
  }
  place(a, 0, 9)
  step(g, 42, a, { drive: 1 })
  assert.ok(a.z >= 5 && a.z < 5.001)
  const before = a.z
  step(g, 60, a, { turn: 1 })
  near(a.z, before)
  assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
})
test('the hull axes reject overlapping bounding boxes at a rotated corner', () => {
  const block = blockSchema.parse({ at: [0, 0], size: [6, 6], height: 4, yaw: 0 })
  const h = outline(Math.PI / 4, extents())
  const p = { x: 4.1, z: 4.1, y: 0 }
  assert.ok(p.x < 3 + h.hx && p.z < 3 + h.hz)
  assert.equal(hullContact(p, block, h), undefined)
  const hit = hullContact({ ...p, x: 3.7, z: 3.7 }, block, h)!
  near(hit.nx, Math.SQRT1_2)
  near(hit.nz, Math.SQRT1_2)
})
test('round hits use a vertical rejection then the relative sphere, Narrow uses a thin rotated box', () => {
  const { a } = game()
  place(a, 0, 0)
  const from = { x: 0, y: EYE_HEIGHT, z: 11 },
    to = { ...from, z: -11 }
  const hits = (x: number, y = EYE_HEIGHT, flag = '') =>
    Number.isFinite(
      strike({ ...from, x, y }, { ...to, x, y }, a, extents(catalog.flags[flag]?.motion), SHOT_RADIUS),
    )
  const edge = Math.sqrt((4.32 * 0.99) ** 2 - (EYE_HEIGHT - 2.05 / 2) ** 2)
  assert.ok(hits(edge - 0.001) && !hits(edge + 0.001))
  assert.ok(!hits(0, 2.051) && hits(0, 2.049))
  assert.ok(hits(0.499, 1.57, 'narrow') && !hits(0.501, 1.57, 'narrow'))
  a.yaw = Math.PI * 0.5
  assert.ok(hits(2.99, 1.57, 'narrow') && !hits(3.01, 1.57, 'narrow'))
  assert.ok(hits(1.54, 1.57, 'tiny') && !hits(1.7, 1.57, 'tiny'))
  place(a, 6, 0)
  assert.ok(!Number.isFinite(strike(from, to, a, extents(), SHOT_RADIUS)))
  assert.ok(Number.isFinite(strike(from, to, a, extents(), SHOT_RADIUS, { x: 0, y: 0, z: 0 })))
})
test('pickups require grounded tread height and a strict horizontal overlap, ID uses 3D distance', () => {
  const { a, g } = game()
  assert.equal(grabReach(a, g), 6.82)
  const flag = { ...a, x: 6.8199 }
  assert.ok(canGrab(a, flag, g))
  assert.ok(!canGrab(a, { ...flag, x: 6.82 }, g))
  assert.ok(!canGrab(a, { ...flag, y: 0.1 }, g))
  assert.ok(!canGrab({ ...a, grounded: false }, flag, g))
  equip(g, a, 'tiny')
  near(grabReach(a, g), 2.5 + 0.4 * 4.32)
  equip(g, a, 'identify')
  const item = { id: 901, x: 30, z: a.z, y: 40, cooldown: 0, flag: 'laser' }
  g.frame.pickups = [item]
  assert.equal(nearestFlag(a, g.frame, g), undefined)
  item.y -= 0.001
  assert.equal(nearestFlag(a, g.frame, g)?.item, item)
  item.cooldown = 2
  assert.equal(nearestFlag(a, g.frame, g), undefined)
})
test('D uses forward azimuth for identification and locking, including an elevated target behind cover', () => {
  const { a, b, g } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], size: [80, 3], height: 45 })] })
  equip(g, a, 'guided-missile')
  const at = (sin: number) => {
    place(b, sin * 140, a.z - 140 * Math.sqrt(1 - sin ** 2), 0, 25)
    return sightSelection(a, g.frame, g, true)
  }
  assert.equal(at(0.1499).locked, true)
  assert.equal(at(0.1501).locked, false)
  assert.equal(at(0.2999).target, b)
  assert.equal(at(0.3001).target, undefined)
  at(0)
  g.combat.use(a)
  assert.equal(a.lock, b.id)
  equip(g, b, 'stealth')
  assert.equal(a.lock, '')
  assert.equal(at(0).target, undefined)
  equip(g, a, 'seer')
  assert.equal(at(0).target, b)
  assert.equal(at(0).locked, false)
  place(b, 0, 20)
  assert.equal(sightSelection(a, g.frame, g, false).target, undefined)
  assert.deepEqual(lockAnchor({ x: 0.4, y: 0.7 }, 65, 1, 800, 600), { x: 320, y: 420 })
  assert.deepEqual(lockAnchor({ x: 1.2, y: -0.4 }, 65, 1, 800, 600), { x: 800, y: 0 })
  assert.deepEqual(lockAnchor({ x: NaN, y: Infinity }, -1, -10, 800, 600), { x: 0, y: 300 })
})
test('a guided shot cannot hit before activation and never rebounds', () => {
  const { a, b, g } = game()
  equip(g, a, 'guided-missile')
  place(b, 0, a.z - 28)
  g.combat.fire(a)
  const q = g.frame.shots[0]
  assert.equal(q.bounces, 0)
  step(g, 30)
  assert.equal(b.hp, 1)
  place(b, 0, q.z - 2)
  step(g, 1)
  assert.equal(b.hp, 0)
})
test('the wave starts at the tank base, expands to 60 m over 42 ticks and never follows the driver', () => {
  for (const range of [59.99, 60.01]) {
    const { a, b, g } = game()
    equip(g, a, 'shock-wave')
    place(b, 0, 12 - range)
    g.combat.fire(a)
    const wave = g.frame.shots[0]
    near(wave.radius, 6)
    near(wave.y, a.y)
    place(a, 17, 5)
    step(g, 21)
    near(wave.radius, 33)
    near(wave.x, 0)
    near(wave.z, 12)
    step(g, 20)
    assert.equal(b.hp, 1)
    step(g, 1)
    near(wave.radius, 60)
    assert.equal(b.hp, range > 60 ? 1 : 0)
    assert.equal(g.frame.shots.length, 0)
  }
})
test('a ray can hit a later crossing up to its last live tick, never double hits or lingers', () => {
  for (const delay of [1, 20, 21, 22]) {
    const { a, b, g } = game({ ricochet: false })
    g.catalog.physics.health = 3
    b.hp = 3
    equip(g, a, 'laser')
    place(b, 12, -80)
    const mod = catalog.flags.laser.shot
    const path = flight(g.catalog.physics, mod, true)
    near(path.life, 0.35)
    near(path.life * path.speed, 35000)
    const { tip } = shotOrigin(a, g)
    g.combat.fire(a)
    const ray = g.frame.events.find((e) => e.kind === 'beam')!
    near(ray.z, tip.z)
    near(a.slots[0], 7)
    step(g, delay - 1)
    place(b, 0, -80)
    step(g, 25)
    assert.equal(b.hp, delay < 21 ? 2 : 3)
  }
  const thief = flight(catalog.physics, catalog.flags.thief.shot, true)
  near(thief.life, 0.175)
  near(thief.life * thief.speed, 140)
})
