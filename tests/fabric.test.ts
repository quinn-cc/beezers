import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clothPoint, clothSlope, links, FabricResponse } from '../src/client/render/gpu/flag-cloth.js'
import { airTime, flightPose } from '../src/shared/flag-flight.js'
import { HZ } from '../src/shared/types.js'

test('folds keep each pinned edge and fabric row at their authored lengths', () => {
  for (const v of [0, 0.25, 0.5, 0.75, 1])
    for (const t of [0, 0.45, 1.1, 2.5])
      for (const lift of [-17, 0, 17]) {
        const slope = clothSlope(t, 0, lift)
        const point = (i: number) => clothPoint(i / links, v, 1.2, 0.8, t, slope)
        let p = point(0),
          width = 0
        assert.deepEqual(p, { x: 0, y: 0.8 * (v - 1), z: 0 })
        for (let i = 1; i <= links; i++) {
          const q = point(i)
          width += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z)
          p = q
        }
        assert.ok(Math.abs(width - 1.2) < 1e-8)
        if (lift === 0) assert.ok(p.y > -1.58)
      }
})
test('relative flow lifts the trailing edge on descent and relaxes it after landing', () => {
  const f = { start: 0, path: 'drop' as const, landing: 0, launch: 2.05, altitude: 11 }
  const t = airTime(9.8) * HZ
  const rise = flightPose(f, 9.8, t * 0.18),
    fall = flightPose(f, 9.8, t * 0.82)
  assert.ok(rise.velocity > 0 && fall.velocity < 0)
  assert.ok(clothSlope(0, 0, rise.velocity) < clothSlope(0, 0, 0))
  assert.ok(clothSlope(0, 0, fall.velocity) > 0.25)
  assert.ok(clothSlope(0, 25, 0) > clothSlope(0, 0, 0))
  const sample = (hz: number) => {
    const spring = new FabricResponse()
    spring.sample(0, 1)
    for (let i = 1; i <= hz / 2; i++) spring.sample(i / hz, -0.3)
    return spring.slope
  }
  assert.ok(Math.abs(sample(60) - sample(240)) < 1e-8)
  assert.ok(Math.abs(sample(60) + 0.3) < 0.03)
})
