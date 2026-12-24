import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockSchema } from '../src/shared/content.js'
import { cast, inside } from '../src/shared/geometry.js'
import { pos } from '../src/shared/types.js'
import { flightLeg, redirect } from '../src/shared/surfaces.js'
import { decode, encode } from '../src/shared/wire.js'
import { catalog, equip, game, place, step } from './fixture.js'

test('only tanks are confined by the four edges of a rectangular map', () => {
  const {
    g: { map },
  } = game({}, { size: [440, 220] })
  for (const sign of [-1, 1])
    for (const axis of ['x', 'z']) {
      const edge = map.size[axis === 'x' ? 0 : 1] / 2
      const point = (distance: number, along: number, height: number) =>
        axis === 'x'
          ? pos(sign * (edge + distance), -sign * along, height)
          : pos(sign * along, sign * (edge + distance), height)
      for (const height of [0.2, 1.57, 1.92, 3.2, 12]) {
        for (const along of [0, 4]) {
          const start = point(-6, along, height)
          const outside = point(7, along, height)
          assert.ok(cast(map, start, outside, 0.09, 'solid'))
          for (const mode of ['shot', 'boundary'] as const) {
            assert.equal(cast(map, start, outside, 0.09, mode), null)
            assert.equal(cast(map, outside, start, 0.09, mode), null)
          }
        }
      }
      assert.equal(cast(map, point(-5, 4, 1), point(16, 4, 20), 0.09, 'shot'), null)
      assert.equal(cast(map, point(-5, 4, 6), point(16, 4, -1), 0.09, 'shot'), null)
      assert.ok(cast(map, point(-5, 4, 1), point(-2, 4, -1), 0.09, 'shot')?.ny)
    }
})

test('ordinary, guided and penetrating shots fly out through sky for their normal lifetimes while tanks stay inside', () => {
  for (const flag of ['', 'super-bullet', 'guided-missile']) {
    const { g, a } = game()
    place(a, 5, -200, 0, 16)
    if (flag) equip(g, a, flag)
    g.combat.fire(a)
    const q = g.frame.shots[0]
    const end = q.z - q.life * q.speed
    step(g, 75, a, { drive: 1 })
    assert.ok(a.y > 3 && a.z < -210 && inside(g.map, a))
    assert.ok(q.z < -300 && g.frame.shots.includes(q))
    assert.equal(q.yaw, 0)
    const msg = decode(encode(g.frame))
    assert.equal(msg.op, 'frame')
    assert.ok(msg.frame.shots[0].z < -300)
    step(g, 150)
    assert.equal(g.frame.shots.length, 0)
    assert.ok(Math.abs(q.z - end) < 1e-6)
    assert.ok(!g.frame.events.some((e) => e.kind === 'bounce' || e.kind === 'spark'))
  }
})

test('a real tall wall at the edge still reflects while open space above it stays clear', () => {
  const wall = blockSchema.parse({ at: [0, 217], size: [16, 2], height: 12, reflect: true })
  const { g } = game({ ricochet: false }, { blocks: [wall] })
  const shot = { ...pos(0, 202, 8), yaw: Math.PI, pitch: 0, gateCd: 0, bounces: 0 }
  const leg = flightLeg(g.map, shot, 30, false, false)
  assert.equal(leg.wall?.block?.reflect, true)
  assert.equal(redirect(shot, leg, true, false), 'bounce')
  assert.ok(Math.abs(shot.yaw) < 1e-6)
  assert.equal(cast(g.map, pos(0, 202, 14), pos(0, 244, 14), 0.09, 'shot'), null)
  assert.equal(cast(g.map, pos(0, 202, 8), pos(0, 244, 8), 0.09, 'boundary'), null)
})

test('Apocalypse uses its authored perimeter mirrors with clear sky above', () => {
  const map = catalog.maps.apocalypse
  const crossing = (height: number) => cast(map, pos(390, 0, height), pos(425, 0, height), 0.09, 'shot')
  assert.ok(crossing(5)?.reflect)
  assert.equal(crossing(16), null)
  assert.equal(crossing(95), null)
})
