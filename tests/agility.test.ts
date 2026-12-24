import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prediction } from '../src/client/prediction.js'
import { move } from '../src/shared/motion.js'
import { DT, HZ, neutral } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { equip, game, place, step } from './fixture.js'

test('Agility multiplies forward and reverse requests for one second without refreshing on reversals', () => {
  const { g, a } = game()
  equip(g, a, 'agility')
  step(g, 1, a, { drive: 1 })
  assert.equal(-a.vz, 25 * 2.25)
  step(g, HZ - 1, a, { drive: -1 })
  assert.equal(a.vz, 12.5 * 2.25)
  step(g, 1, a, { drive: -1 })
  assert.equal(a.vz, 12.5)
  step(g, 1, a, { drive: 0 })
  assert.equal(a.vz, 0)
  step(g, 1, a, { drive: 0.1 })
  assert.equal(-a.vz, 2.5 * 2.25)
})

test('Agility compares consecutive throttle requests with strict, asymmetric thresholds', () => {
  for (const [before, after, factor] of [
    [0, 0.3, 1],
    [0, 0.301, 2.25],
    [0.7, 1, 1],
    [0.6, 1, 2.25],
    [1, 0.6, 2.25],
    [0, -0.15, 1],
    [0, -0.151, 2.25],
    [-0.31, -0.5, 2.25],
    [1, 1, 1],
  ]) {
    const { g, a } = game()
    move(a, { ...neutral(), drive: before }, g)
    equip(g, a, 'agility')
    // A collision can arrest the tank without changing the request.
    a.vz = 0
    move(a, { ...neutral(), drive: after, turn: 1 }, g)
    assert.equal(a.spin, g.catalog.physics.turn)
    assert.ok(Math.abs(Math.hypot(a.vx, a.vz) - Math.abs(after) * 25 * factor) < 1e-6)
  }
})

test('Agility counts down in the air, preserves momentum and ends on drop independently of sprint pads', () => {
  const { g, a } = game()
  place(a, 0, 12, 0, 8)
  a.grounded = false
  equip(g, a, 'agility')
  step(g, 4, a, { drive: 1 })
  assert.equal(a.agilityTicks, HZ - 4)
  assert.equal(a.vz, 0)
  a.surge = 1
  g.flags.clear(a)
  assert.equal(a.agilityTicks, 0)
  assert.equal(a.surge, 1)
})

test('Agility preserves the boosted request on expiry and respects room overrides', () => {
  const { g, a } = game()
  const flag = g.catalog.flags.agility
  g.catalog.flags.agility = {
    ...flag,
    motion: { ...flag.motion, agilityDuration: 0.1, agilitySpeed: 2 },
  }
  equip(g, a, 'agility')
  step(g, 6, a, { drive: 0.4 })
  assert.equal(-a.vz, 20)
  assert.equal(a.agilityTicks, 0)
  // The last request was 0.8. The drop to 0.4 starts a new window.
  step(g, 1, a, { drive: 0.4 })
  assert.equal(a.agilityTicks, 5)
  step(g, 6, a, { drive: 1 })
  assert.equal(-a.vz, 25)
})

test('a delayed snapshot cannot rewind the local Agility timer or retrigger the burst', () => {
  const { g, a } = game()
  equip(g, a, 'agility')
  step(g, 14, a, { drive: 1 })
  const packet = decode(encode(g.frame))
  assert.equal(packet.op, 'frame')
  if (packet.op !== 'frame') return
  const prediction = new Prediction(g, a.id, packet.frame, () => {}, true, true)
  const request = () => ({ ...neutral(), drive: 1 })
  for (let i = 1; i <= HZ - 14; i++) {
    prediction.sample(i * 1000 * DT, DT, request)
    assert.equal(prediction.driver?.agilityTicks, HZ - 14 - i)
    if (i === 20) {
      step(g, 16, a, { drive: 1 })
      prediction.receive(structuredClone(g.frame), i * 1000 * DT + 1)
    }
  }
  prediction.sample((HZ - 13) * 1000 * DT, DT, request)
  assert.equal(prediction.driver?.vz, -25)
})
