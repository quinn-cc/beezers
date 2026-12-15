import { test } from 'node:test'
import assert from 'node:assert/strict'
import { game, equip, place, step, catalog } from './fixture.js'
import { blockSchema, flagSchema } from '../src/shared/content.js'
import { insideCover, move, refit } from '../src/shared/motion.js'
import { neutral } from '../src/shared/types.js'
import { encode, decode } from '../src/shared/wire.js'
import { world } from '../src/shared/geometry.js'

const deck = (y: number, x = 0, w = 44) =>
  blockSchema.parse({ kind: 'bridge', at: [x, 0], size: [w, 90], floor: y - 1, height: 1 })
const stack = [deck(6), deck(12), deck(19, -10, 20), deck(19, 10, 20)]
function tower() {
  const { g, a } = game({}, { blocks: stack })
  equip(g, a, 'overthruster')
  place(a, 0, 0, 0, 19)
  return { g, a }
}

test('Use passes both halves of a deck and lands on the next one, once per input edge', () => {
  const { g, a } = tower()
  for (const next of [12, 6, 0]) {
    const y = a.y
    step(g, 1, a, { use: true })
    assert(!a.grounded && a.y < y && a.y > y - 0.1)
    assert(insideCover(a, g))
    step(g, 1, a, { jump: true, fire: true, drop: true, use: true })
    assert.equal(a.flag, 'overthruster')
    assert.equal(g.frame.shots.length, 0)
    assert(a.vy < 0)
    for (let i = 0; i < 120 && !a.grounded; i++) {
      const height = a.y
      step(g, 1)
      assert(a.y < height && a.y >= next)
    }
    assert(a.grounded)
    assert.equal(a.y, next)
    assert.equal(a.passingFloor, undefined)
    assert(!insideCover(a, g))
    step(g, 18)
    assert.equal(a.y, next)
  }
  step(g, 12, a, { use: true })
  assert.equal(a.y, 0)
  assert(a.grounded)
  assert.equal(g.frame.events.filter((e) => e.kind === 'land').length, 3)
})
test('a press during a jump never queues a drop or changes another power', () => {
  const { a, g } = tower()
  step(g, 1, a, { jump: true })
  step(g, 1, a, { use: true })
  assert(a.vy > 0)
  step(g, Math.ceil(((2 * g.catalog.physics.jump) / g.map.gravity) * 60) + 1)
  assert(a.grounded)
  assert.equal(a.y, 19)
  g.flags.clear(a)
  step(g, 1, a, { use: true })
  assert.equal(a.y, 19)
  assert.equal(a.passingFloor, undefined)
  const { use, ...base } = catalog.flags.overthruster
  assert.equal(flagSchema.safeParse({ ...base, use, motion: {} }).success, false)
  assert.ok(flagSchema.safeParse({ ...base, use, id: 'elevator', code: 'EL' }).success)
})
test('a moving descent ignores a sloped deck, preserving momentum and the same support mask after a snapshot', () => {
  for (const yaw of [0, 45, 103, 217]) {
    const ramp = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [20, 40], floor: 8, height: 12, yaw })
    const { g, a } = game({}, { blocks: [ramp, deck(7, 0, 100)] })
    equip(g, a, 'overthruster')
    const at = world(0, 0, ramp)
    place(a, at.x, at.z, Math.PI + (yaw * Math.PI) / 180, 14)
    step(g, 1, a, { use: true, drive: 1 })
    assert.deepEqual(a.passingFloor, [0])
    assert(!a.grounded)
    assert(Math.abs(Math.hypot(a.vx, a.vz) - g.catalog.physics.speed) < 1e-6)
    const packet = decode(encode(g.frame))
    assert.equal(packet.op, 'frame')
    const clone = packet.frame.pilots.find((p) => p.id === a.id)!
    assert.deepEqual(clone.passingFloor, [0])
    for (let i = 0; i < 120 && !a.grounded; i++) {
      move(clone, neutral(), g)
      step(g, 1, a)
      assert(Math.abs(clone.y - a.y) < 0.002)
      assert(Math.abs(clone.z - a.z) < 0.002)
    }
    assert(a.grounded && clone.grounded)
    assert.equal(a.y, 7)
    assert.equal(a.passingFloor, undefined)
    assert.equal(clone.passingFloor, undefined)
  }
})
test('forced removal cannot strand a tank or leave a stale ignored deck', () => {
  const { g, a } = tower()
  step(g, 1, a, { use: true })
  assert.deepEqual(a.passingFloor, [2, 3])
  refit(a, g.map, g.catalog.flags[a.flag].motion)
  assert.equal(a.y, 19)
  assert.equal(a.passingFloor, undefined)
  assert(a.grounded)
  assert(!insideCover(a, g))
})
