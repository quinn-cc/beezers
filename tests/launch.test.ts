import { displayShot } from '../src/client/projectiles.js'
import { Prediction } from '../src/client/prediction.js'
import { encode, decode } from '../src/shared/wire.js'
import { neutral } from '../src/shared/types.js'
import { shotOrigin } from '../src/shared/vision.js'
import { dist } from '../src/shared/geometry.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { game, place, equip, step } from './fixture.js'
import { blockSchema } from '../src/shared/content.js'

test('unobstructed start is centered, in front of the cockpit, and scales with the body', () => {
  for (const flag of ['', 'tiny', 'narrow', 'thief', 'guided-missile', 'super-bullet']) {
    const { a, g } = game()
    place(a, -3, 9, Math.PI / 2, 4)
    if (flag) equip(g, a, flag)
    g.combat.fire(a)
    const q = g.frame.shots[0] ?? g.frame.events.find((e) => e.kind === 'beam')!
    const k = flag === 'tiny' ? 0.4 : flag === 'thief' ? 0.5 : 1
    assert.ok(Math.abs(q.x - (-3 + 4.32 * k + 0.1)) < 1e-8)
    assert.equal(q.z, 9)
    assert.equal(q.y, 4 + 1.57)
    const e = g.frame.events.find((e) => e.kind === 'fire')!
    assert.deepEqual([e.x, e.y, e.z], [q.x, q.y, q.z])
  }
})
test('stationary, moving and jumping shots inherit planar motion with fixed slot time', () => {
  for (const vz of [0, -25, 12.5]) {
    const { a, g } = game()
    Object.assign(a, { vz, vy: 19, grounded: false })
    g.combat.fire(a)
    const q = g.frame.shots[0]
    assert.ok(Math.abs(q.z - 7.58) < 1e-8)
    assert.equal(q.speed, 100 - vz)
    assert.equal(q.pitch, 0)
    assert.equal(q.maxLife, 3.5)
  }
  const { a, g } = game()
  Object.assign(a, { vx: 12, vy: -16, grounded: false })
  g.combat.fire(a)
  const q = g.frame.shots[0]
  assert.ok(Math.abs(q.speed * Math.sin(q.yaw) - 12) < 1e-8)
  assert.equal(q.pitch, 0)
})
test('an expanding pulse stays at the starting base, even in motion', () => {
  const { a, g } = game()
  place(a, 4, 2, 0.32, 8)
  a.vx = 19
  equip(g, a, 'shock-wave')
  g.combat.fire(a)
  const q = g.frame.shots[0]
  assert.deepEqual([q.x, q.y, q.z, q.speed], [4, 8, 2, 0])
})
test('the instantaneous start segment cannot bypass walls, a close rival or a portal', () => {
  const wall = blockSchema.parse({ at: [0, 9], size: [6, 1], height: 4 })
  const blocked = game({ ricochet: false }, { blocks: [wall] })
  blocked.g.combat.fire(blocked.a)
  assert.equal(blocked.g.frame.shots.length, 0)
  assert.ok(blocked.g.frame.events.some((e) => e.kind === 'spark' && e.z > 9))
  const close = game()
  place(close.b, 0, 6)
  close.g.combat.fire(close.a)
  assert.equal(close.b.hp, 0)
  const transfer = game(
    {},
    {
      gates: [
        [
          { at: [0, 9], yaw: 0 },
          { at: [22, 0], yaw: -90 },
        ],
      ],
    },
  )
  transfer.g.combat.fire(transfer.a)
  assert.ok(transfer.g.frame.shots[0].x > 22)
})
test('the very first displayed frame starts at the firing event, without parking at the next 20 Hz position', () => {
  for (const flag of ['', 'guided-missile', 'super-bullet', 'tiny', 'rapid-fire']) {
    for (const tick of [1, 2, 3]) {
      const { g, a } = game()
      if (flag) equip(g, a, flag)
      const initial = structuredClone(g.frame)
      const prediction = new Prediction(g, a.id, initial, () => {})
      step(g, tick - 1, a, { drive: 1 })
      step(g, 1, a, { drive: 1, fire: true })
      step(g, 3 - tick, a, { drive: 1 })
      const packet = decode(encode(g.frame))
      assert.ok(packet.op === 'frame')
      const { shots, events } = packet.frame
      const shot = shots[0]
      const origin = events.find((e) => e.kind === 'fire' && e.shot === shot.id)!
      assert.ok(origin)
      prediction.receive(packet.frame, 150)
      let last = origin.z + 0.001
      for (let i = 0; i <= 10; i++) {
        const q = prediction.sample(155 + 5 * i, 0, neutral).shots[0]
        assert.ok(q.z < last)
        last = q.z
        assert.ok(Math.abs(q.z - (origin.z + ((shot.z - origin.z) * i) / 10)) < 1e-6)
        assert.ok(Math.abs(q.x - origin.x) < 0.0006)
        assert.ok(Math.abs(q.y - origin.y) < 0.0006)
      }
      assert.equal(shot.z, last)
      assert.ok(shot.life < shot.maxLife)
      assert.equal(
        displayShot(shot, undefined, 0, [], g),
        shot,
        'joining in flight does not replay the launch',
      )
    }
  }
})

test('a small change in cockpit pose starts centered and smoothly returns to the host path', () => {
  const { g, a } = game()
  g.combat.fire(a)
  step(g, 3)
  const shot = g.frame.shots[0],
    copy = { ...shot }
  const event = g.frame.events.find((e) => e.kind === 'fire')!
  for (const sign of [-1, 1]) {
    const me = { ...a, yaw: 0.12 * sign, pitch: 0.08, bank: 0.17, z: a.z - 0.35, x: 0.15, y: 0.16 }
    const { eye, tip } = shotOrigin(me, g)
    const q = displayShot(shot, undefined, 0, g.frame.events, g, me)
    const u = dist(eye, q) / dist(eye, tip)
    for (const key of ['x', 'y', 'z'] as const)
      assert.ok(Math.abs(q[key] - eye[key] - (tip[key] - eye[key]) * u) < 1e-7)
    const endpoint = displayShot(shot, undefined, 1, g.frame.events, g, me)
    assert.deepEqual(endpoint, copy)
    const spectator = displayShot(shot, undefined, 0, g.frame.events, g)
    assert.ok(dist(spectator, event) < 1e-6)
    assert.deepEqual(shot, copy)
  }
})

test('the rendered path touches the reflecting surface and does not cross a gate by interpolation', () => {
  const wall = blockSchema.parse({ at: [0, 5], size: [6, 1], height: 4 })
  const { g, a } = game({}, { blocks: [wall] })
  g.combat.fire(a)
  const start = structuredClone(g.frame.shots[0])
  step(g, 2)
  const bounce = g.frame.events.find((e) => e.kind === 'bounce')!
  const shot = g.frame.shots[0]
  assert.equal(bounce.shot, shot.id)
  const frac = dist(start, bounce) / (dist(start, bounce) + dist(bounce, shot))
  const view = (k: number) => displayShot(shot, start, k, g.frame.events, g)
  assert.ok(dist(view(frac), bounce) < 1e-6)
  assert.ok(Math.cos(view(frac - 0.1).yaw) > 0.999 && Math.cos(view(frac + 0.1).yaw) < -0.999)
  const gate = game(
    {},
    {
      gates: [
        [
          { at: [0, 9], yaw: 0 },
          { at: [22, 0], yaw: -90 },
        ],
      ],
    },
  )
  gate.g.combat.fire(gate.a)
  const warped = gate.g.frame.shots[0]
  assert.equal(displayShot(warped, undefined, 0.5, gate.g.frame.events, gate.g), warped)
})
