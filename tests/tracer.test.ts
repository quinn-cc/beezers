import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog, game, equip, step, place } from './fixture.js'
import { shotOrigin, aimPoint, canGrab } from '../src/shared/vision.js'
import { roomFlags } from '../src/shared/flag-settings.js'
import { rebounds } from '../src/shared/shots.js'
import { strike } from '../src/shared/geometry.js'
import { extents } from '../src/shared/motion.js'
import { blockSchema } from '../src/shared/content.js'
import { encode, decode } from '../src/shared/wire.js'
import { Quaternion } from 'three'
import { Flares } from '../src/client/render/gpu/flares.js'
import { Beams } from '../src/client/render/gpu/beams.js'

const mod = catalog.flags['machine-gun'].shot
test('Machine Gun tracers strike immediately out to 157.5 metres and never persist in a later simulation tick', () => {
  const { g, a, b } = game({ ricochet: false })
  equip(g, a, 'machine-gun')
  const { tip } = shotOrigin(a, g)
  place(b, 0, tip.z - 152)
  g.combat.fire(a)
  assert.equal(b.hp, 0)
  assert.equal(g.frame.shots.length, 0)
  const c = game({ ricochet: false })
  equip(c.g, c.a, 'machine-gun')
  place(c.b, 0, tip.z - 163)
  c.g.combat.fire(c.a)
  assert.equal(c.b.hp, 1)
  const wire = decode(encode(c.g.frame))
  assert(wire.op === 'frame')
  const ray = wire.frame.events.find((e) => e.kind === 'beam')
  assert(ray?.end)
  assert.ok(Math.abs(ray.z - tip.z) < 0.001)
  assert.ok(Math.abs(ray.z - ray.end.z - 157.5) < 0.001)
  place(c.b, 0, tip.z - 15)
  step(c.g, 10)
  assert.equal(c.b.hp, 1)
  const beams = new Beams()
  try {
    beams.add(ray, catalog)
    beams.update(0.01, false)
    assert.equal(beams.segments.length, 1)
    const tracer = beams.segments[0]
    assert.equal(tracer.width, 0.111 * mod.visual!.width!)
    assert.ok(
      tracer.width >= 0.05 && tracer.width <= 0.055,
      'modestly wider than the original 0.042 m tracer',
    )
    assert.equal(beams.mesh.instanceMatrix.array[14], 2)
    beams.update(0.09, false)
    beams.update(0.016, false)
    assert.equal(beams.mesh.count, 0)
  } finally {
    beams.mesh.geometry.dispose()
    beams.mesh.material.dispose()
    beams.mesh.dispose()
  }
})
test('the firing flash throws light forward, fades before the next burst and respects reduced motion', () => {
  const fx = new Flares()
  const at = { x: 1, y: 2, z: 3 }
  const flash = mod.visual!.flash!
  const emit = () => fx.flash(at, '#ffbd54', flash, 7, new Quaternion())
  try {
    emit()
    fx.begin(0.04, false)
    assert.equal(fx.mesh.count, 1)
    const m = fx.mesh.instanceMatrix.array
    assert.deepEqual(Array.from(m.slice(0, 3)), [1, 2, 3])
    assert.ok(m[6] < 0 && m[11] > 0.54 && m[12] > 1.35)
    const peak = m[12]
    fx.begin(0.04, false)
    assert.ok(m[12] > 0 && m[12] < peak * 0.5)
    fx.begin(0.04, false)
    assert.equal(fx.mesh.count, 0)
    emit()
    fx.begin(0.01, true)
    assert.equal(fx.mesh.count, 0)
    fx.begin(0.01, false)
    assert.equal(fx.mesh.count, 0)
  } finally {
    fx.mesh.geometry.dispose()
    fx.mesh.material.dispose()
    fx.mesh.dispose()
  }
})
test('Machine Gun tracers stop at cover, including mirrors and ricochet rooms', () => {
  for (const ricochet of [true, false]) {
    assert.equal(rebounds(mod, ricochet), 0)
    for (const reflect of [true, false]) {
      const wall = blockSchema.parse({ at: [0, 0], size: [18, 1], height: 10, reflect })
      const { g, a, b } = game({ ricochet }, { blocks: [wall] })
      equip(g, a, 'machine-gun')
      g.combat.fire(a)
      assert.equal(a.hp, 1)
      assert.equal(b.hp, 1)
      assert.equal(g.frame.shots.length, 0)
      assert.equal(g.frame.events.filter((e) => e.kind === 'beam').length, 1)
      assert.ok(!g.frame.events.some((e) => e.kind === 'bounce'))
    }
  }
  assert.throws(() => roomFlags(catalog.flags, { 'machine-gun': { shot: { bounces: -1 } } }))
})
test('low body rests on the roof surface and has no hidden collision underneath', () => {
  const roof = blockSchema.parse({ at: [0, 0], size: [28, 28], height: 8 })
  const { g, a } = game({ jump: true }, { blocks: [roof] })
  place(a, 0, 0, 0, 8)
  equip(g, a, 'burrow')
  step(g, 30, a, { jump: true })
  assert.equal(a.y, 8)
  assert.equal(a.vy, 0)
  assert.equal(a.buried, 1.14)
  assert.ok(aimPoint(a, g).y > 8 && aimPoint(a, g).y < 8.6)
  assert(canGrab(a, { x: 0, y: 8, z: 0 }, g))
  const height = extents(catalog.flags.burrow.motion)
  const hits = (y: number) => Number.isFinite(strike({ x: 0, y, z: 12 }, { x: 0, y, z: -12 }, a, height, 0.5))
  assert(!hits(7.95))
  assert(hits(8.4))
  assert(!hits(9.1))
  g.flags.clear(a)
  assert(hits(9.1))
  assert.equal(a.y, 8)
})
