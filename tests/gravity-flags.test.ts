import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DT, HZ, neutral } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'
import { game, equip, step } from './fixture.js'

for (const [flag, code, multiplier] of [
  ['low-gravity', 'LG', 0.5],
  ['high-gravity', 'HG', 2],
] as const) {
  test(code + ' scales the carrier’s arc on stock and custom worlds', () => {
    for (const gravity of [9.8, 14]) {
      const { g, a, b } = game({ jump: true }, { gravity })
      const f = g.catalog.flags[flag]
      assert.equal(f.code, code)
      assert.equal(f.sticky, false)
      equip(g, a, flag)
      const impulse = g.catalog.physics.jump
      const duration = (2 * impulse) / (gravity * multiplier)
      const height = (impulse * impulse) / (2 * gravity * multiplier)
      let top = 0
      const prediction = { ...a }
      for (let tick = 1; tick <= Math.ceil(duration * HZ) + 1; tick++) {
        const cmd = { ...neutral(), jump: tick === 1 }
        move(prediction, cmd, g)
        step(g, 1, a, cmd)
        assert.ok(Math.abs(a.y - prediction.y) < 1e-7)
        top = Math.max(top, a.y)
        if (tick === 1) assert.ok(Math.abs(a.vy + gravity * multiplier * DT - impulse) < 1e-6)
        if (a.grounded) {
          assert.ok(Math.abs(tick / HZ - duration) < DT + 1e-7)
          break
        }
      }
      assert.ok(a.grounded)
      assert.ok(Math.abs(top - height) < 0.002)
      assert.equal(g.map.gravity, gravity)
      step(g, 1, b, { jump: true })
      assert.ok(Math.abs(b.vy + gravity * DT - impulse) < 1e-6)
    }
  })

  test(code + ' can be dropped mid-flight without a snap and uses the ordinary gravity next tick', () => {
    const { g, a } = game({ jump: true })
    equip(g, a, flag)
    step(g, 1, a, { jump: true, drive: 0.5 })
    step(g, 12)
    const before = { ...a }
    step(g, 1, a, { drop: true })
    assert.equal(a.flag, '')
    assert.ok(Math.abs(a.vy - (before.vy - g.map.gravity * multiplier * DT)) < 1e-6)
    assert.ok(Math.abs(a.y - before.y - before.vy * DT + 0.5 * g.map.gravity * multiplier * DT * DT) < 1e-6)
    const vy = a.vy
    step(g, 1)
    assert.ok(Math.abs(a.vy - (vy - g.map.gravity * DT)) < 1e-6)
    assert.equal(a.vz, before.vz)
  })

  test(code + ' respects no-jump rules and changes the fall from a ledge', () => {
    const { g, a } = game({ jump: false })
    equip(g, a, flag)
    step(g, 1, a, { jump: true, drive: 1 })
    assert.equal(a.grounded, true)
    assert.equal(a.vz, -g.catalog.physics.speed)
    a.y = 12
    a.grounded = false
    a.vy = 0
    step(g, 1)
    assert.ok(Math.abs(a.vy + g.map.gravity * multiplier * DT) < 1e-6)
  })
}
