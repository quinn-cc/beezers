import assert from 'node:assert/strict'
import { test } from 'node:test'
import { game, place, equip } from './fixture.js'
import { blockSchema } from '../src/shared/content.js'
import { TrackPrints } from '../src/client/render/gpu/prints.js'
import { contactShoes } from '../src/client/render/gear.js'
import { fleetModels } from '../src/shared/garage.js'
import { blockTop, local, world } from '../src/shared/geometry.js'

test('track pitch and separation come from the model at every display rate', () => {
  const { g, a } = game()
  for (const model of fleetModels(g.catalog)) {
    a.model = model.id
    const [l, r] = contactShoes(model)
    assert.ok(l.x < 0 && r.x > 0)
    let count = 0
    for (const hz of [24, 30, 60, 120, 144, 240]) {
      const prints = new TrackPrints(g)
      place(a, 0, 15)
      a.vz = -23
      for (let i = 0; i <= hz; i++) {
        a.z = 15 - (i * 23) / hz
        prints.update([a], a, 1 / hz, false, () => {})
      }
      if (count) assert.equal(prints.mesh.count, count)
      count = prints.mesh.count
      assert.ok(count >= 40 && count < 60)
      const data = prints.mesh.instanceMatrix.array
      for (const [i, shoe] of [l, r].entries()) {
        const k = i * 16
        assert.ok(Math.abs(0.5 * (data[k] + data[k + 4]) - shoe.x) < 0.0001)
        assert.ok(Math.abs(data[k + 2] - data[k + 10] - data[k + 15] * shoe.pitch) < 0.0001)
        assert.equal(data[k + 8], data[k + 32])
        assert.equal(data[k + 10], data[k + 34])
      }
    }
  }
})
test('the belt follows banking on rotated ramps without making suspended decals', () => {
  const ramp = blockSchema.parse({ kind: 'ramp', at: [4, 8], size: [13, 23], height: 9, yaw: 36 })
  const { a, g } = game({}, { blocks: [ramp] })
  const prints = new TrackPrints(g)
  for (let i = 0; i < 35; i++) {
    const z = 8 - i * 0.47
    const center = world(0.4, z, ramp)
    place(a, center.x, center.z, 0.46, blockTop(ramp, z))
    a.vz = -11
    prints.update([a], a, 0.04, true, () => assert.fail())
  }
  const { count, instanceMatrix } = prints.mesh
  assert.ok(count >= 28)
  for (let i = 0; i < count * 16; i += 4) {
    const [x, y, z] = instanceMatrix.array.slice(i, i + 3)
    const height = blockTop(ramp, local({ x, z }, ramp).z)
    assert.ok(Math.abs(y - height - 0.003) < 0.0001)
  }
})
test('wakes break during jumps, concealment, teleportation, resizing and death', () => {
  const { a, b, g } = game()
  const prints = new TrackPrints(g)
  const sample = () => {
    b.vz = -22
    prints.update([a, b], a, 0.05, false, () => {})
    return prints.mesh.count
  }
  b.z = 26
  assert.equal(sample(), 0)
  b.z--
  assert.equal(sample(), 2)
  b.z = -15
  assert.equal(sample(), 2)
  b.z--
  b.grounded = false
  assert.equal(sample(), 2)
  b.z--
  b.grounded = true
  assert.equal(sample(), 2)
  b.z--
  equip(g, b, 'tiny')
  assert.equal(sample(), 2)
  b.z--
  equip(g, b, 'cloaking')
  assert.equal(sample(), 2)
  b.z--
  assert.equal(sample(), 2)
  b.hp = 0
  g.flags.clear(b)
  assert.equal(sample(), 2)
  b.hp = 1
  b.z--
  assert.equal(sample(), 2)
  b.z--
  assert.equal(sample(), 4)
})
test('a long match reuses a bounded instance buffer', () => {
  const { g, a } = game()
  const prints = new TrackPrints(g)
  a.vz = -24
  const { instanceMatrix } = prints.mesh
  for (let i = 0; i < 3000; i++) {
    a.z = 40 - (i % 80)
    prints.update([a], a, 1 / 24, true, () => assert.fail())
  }
  assert.equal(prints.mesh.instanceMatrix, instanceMatrix)
  assert.equal(prints.mesh.count, instanceMatrix.count)
  assert.ok(instanceMatrix.array.every(Number.isFinite))
  assert.ok(prints.mesh.material.uniforms.written.value > instanceMatrix.count)
})
