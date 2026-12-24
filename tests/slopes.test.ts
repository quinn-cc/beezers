import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockSchema } from '../src/shared/content.js'
import { DEG, local, world } from '../src/shared/geometry.js'
import { hullClear, outline } from '../src/shared/hull.js'
import { extents, move } from '../src/shared/motion.js'
import { DT, HZ, neutral } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { game, place, step } from './fixture.js'

const forward = { ...neutral(), drive: 1 }
const wedge = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [20, 12], height: 12 })
const close = (actual: number, expected: number, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + ' != ' + expected)

test('a 30° ramp is climbable exactly at the default, including on a rotated map', () => {
  const ramp = { ...wedge, height: 12 * Math.tan(30 * DEG), yaw: 37 }
  const start = world(0, 10, ramp)
  for (const maxSlope of [undefined, 0, 29.99, 30, 60]) {
    const { a, g } = game(maxSlope === undefined ? {} : { world: { maxSlope } }, { blocks: [ramp] })
    place(a, start.x, start.z, ramp.yaw * DEG)
    for (let i = 0; i < 24; i++) move(a, forward, g)
    assert.ok(a.grounded)
    close(local(a, ramp).x, 0)
    if (maxSlope === undefined || maxSlope >= 30) {
      close(a.y, ramp.height / 2)
      close(a.pitch, 30 * DEG, 0.005)
    } else {
      close(local(a, ramp).z, 6 + extents().length)
      close(a.y, 0)
      close(a.pitch, 0)
    }
  }
})

test('every face of an Apocalypse pyramid stops forward, reverse and boosted drives', () => {
  const { a, g } = game({ map: 'apocalypse', world: { dashCooldown: 1 } })
  for (const [x, z, yaw] of [
    [210, -314, 0],
    [210, -346, 180],
    [194, -330, 90],
    [226, -330, -90],
  ]) {
    for (const input of [forward, { ...forward, drive: -1 }, { ...forward, dash: true }]) {
      place(a, x, z, yaw * DEG + (input.drive < 0 ? Math.PI : 0))
      for (let i = 0; i < HZ; i++) {
        move(a, input, g)
        assert.ok(a.grounded)
        close(a.y, 0)
      }
      close(Math.hypot(a.x - 210, a.z + 330), 12 + extents().length)
      close(Math.hypot(a.vx, a.vz), 0)
      close(a.pitch, 0)
    }
  }
  // A diagonal drive must keep its tangent and round a corner, even if a
  // single tick intersects two different faces.
  place(a, 210, -314, 0.29)
  for (let i = 0; i < 130; i++) {
    move(a, forward, g)
    close(a.y, 0)
  }
  assert.ok(a.x > 224 && a.z < -320)
})

for (const map of ['apocalypse', 'windward']) {
  const pyramid = map === 'apocalypse'
  const x = pyramid ? 210 : 0
  const toe = pyramid ? -318 : 6
  const scene = () => game({ map, world: { dashCooldown: 1 } }, { blocks: [wedge] })
  test(map + ' · landing tilts and slides downhill even against throttle, reverse, dash or steering', () => {
    const { a, g } = scene()
    for (const [yaw, drive, turn] of [
      [0, 0, 0],
      [0, 1, 0],
      [180, -1, 0],
      [90, 1, 0],
      [0, 1, 1],
    ]) {
      place(a, x, toe - 7, yaw * DEG, 8)
      a.grounded = false
      let landed = 0
      for (let i = 0; i < HZ && !a.grounded; i++) if (move(a, neutral(), g).land) landed++
      assert.equal(landed, 1)
      close(a.y, 7)
      for (let i = 1; i <= HZ * 2 && a.y > 1e-6; i++) {
        const y = a.y
        const event = move(a, { ...neutral(), drive, turn, dash: drive !== 0 }, g)
        assert.ok(!event.land && !event.dash && a.grounded && a.y < y)
        assert.ok(hullClear(g.map, a, outline(a.yaw, extents())))
        close(a.x, x)
        if (i === 15 && !turn) {
          close(a.pitch, (Math.cos(yaw * DEG) * Math.PI) / 4, 0.003)
          close(a.bank, (-Math.sin(yaw * DEG) * Math.PI) / 4, 0.003)
        }
      }
      close(a.y, 0)
      assert.ok(a.z >= toe - 1e-6)
      const z = a.z
      for (let i = 0; i < 32; i++) move(a, neutral(), g)
      close(a.z, z)
      close(a.pitch, 0)
      close(a.bank, 0)
    }
  })
  test(map + ' · a moving landing meets the slope without climbing or being thrown backward', () => {
    const { a, g } = scene()
    place(a, x, toe + 4, 0, 5)
    a.grounded = false
    a.vz = -g.catalog.physics.speed
    for (let i = 0; i < HZ && !a.grounded; i++) {
      const { y, z } = a
      move(a, forward, g)
      assert.ok(a.y <= y + 1e-6 && a.z <= z + 1e-6)
    }
    assert.ok(a.grounded && a.y > 4)
    close(a.y, toe - a.z)
    move(a, forward, g)
    assert.ok(a.vz > 0)
  })
}

test('world gravity projected on the grade accelerates a slide independently of heading', () => {
  const ramp = { ...wedge, yaw: 37 }
  const at = world(0, -1, ramp)
  for (const gravity of [5, 20]) {
    const { a, g } = game({ world: { gravity } }, { blocks: [ramp] })
    place(a, at.x, at.z, 2, 7)
    for (let i = 1; i <= HZ / 2; i++) {
      move(a, forward, g)
      close(Math.hypot(a.vx, a.vz), (gravity * i * DT) / 2)
      close(local(a, ramp).x, 0)
      close(a.y, 6 - local(a, ramp).z)
    }
  }
})

test('a steep upper ramp joins a drivable lower ramp without a ledge or a kick at the seam', () => {
  const lower = blockSchema.parse({ kind: 'ramp', at: [0, 16], size: [20, 20], height: 6 })
  const upper = { ...wedge, floor: 6 }
  for (const blocks of [
    [lower, upper],
    [upper, lower],
  ]) {
    const { a, g } = game({}, { blocks })
    place(a, 0, -5, Math.PI, 17)
    a.vz = 25
    for (let i = 0; i < 90 && a.y > 0; i++) {
      const { y } = a
      move(a, forward, g)
      assert.ok(a.grounded && a.y < y)
      close(a.y, Math.max(0, 12 - a.z, 0.3 * (26 - a.z)))
    }
    close(a.y, 0)
    place(a, 0, 28)
    for (let i = 0; i < 80; i++) {
      const { y } = a
      move(a, forward, g)
      assert.ok(a.grounded && a.y >= y && a.y <= lower.height)
    }
    close(a.y, 6)
    close(a.z, 6)
    g.catalog.physics.maxSlope = 45
    for (let i = 0; i < 12; i++) move(a, forward, g)
    close(a.y, 11)
  }
})

test('an in-progress slide predicts from the ordinary network pose, then drives onto a gentle ramp', () => {
  const next = blockSchema.parse({ kind: 'ramp', at: [0, 22], size: [20, 20], height: 6, yaw: 180 })
  const { a, g } = game({}, { blocks: [wedge, next] })
  place(a, 0, -1, Math.PI, 7)
  step(g, 31, a, forward)
  assert.ok(a.y < 7 && a.y > 5 && a.vz > 0)
  const packet = decode(encode(g.frame))
  assert.equal(packet.op, 'frame')
  const clone = packet.frame.pilots.find((p) => p.id === a.id)!
  let flat = false
  for (let i = 0; i < 100; i++) {
    move(clone, forward, g)
    step(g, 1, a, forward)
    close(clone.y, a.y, 0.002)
    close(clone.z, a.z, 0.002)
    close(clone.pitch, a.pitch, 0.002)
    assert.ok(a.grounded && clone.grounded)
    if (a.y === 0) flat = true
  }
  assert.ok(flat && a.z > 12 && a.y > 1 && a.pitch > 0)
})
