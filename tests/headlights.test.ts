import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Group, Vector3 } from 'three'
import { BeamProfile, Headlights, Underpasses } from '../src/client/render/gpu/headlights.js'
import { lightFloats, profileSize, roofLimit } from '../src/client/render/gpu/lamplight.js'
import { Flares } from '../src/client/render/gpu/flares.js'
import { checkLayout } from '../src/server/catalog.js'
import { blockSchema } from '../src/shared/content.js'
import { cast, clear, rotate, signPose, support } from '../src/shared/geometry.js'
import { HEIGHT, CONTACT_RADIUS, pos } from '../src/shared/types.js'
import { catalog, game, place } from './fixture.js'

const night = catalog.maps.midnight
const roof = night.blocks.find((b) => b.blackout)!

test('each marked tunnel entrance fades on early, and the sides and deck stay dark', () => {
  const cover = new Underpasses(night)
  assert.equal(cover.count, 4)
  let n = 0
  for (const b of night.blocks)
    for (const s of b.signs ?? []) {
      if (s.kind !== 'entrance') continue
      n++
      const { x, z, normal: v } = signPose(b, s)
      const strength = (d: number, y = 0, across = 0) =>
        cover.strength(pos(x + v.x * d + v.z * across, z + v.z * d - v.x * across, y))
      assert.equal(strength(15), 0)
      assert.equal(strength(7), 0.5)
      assert.equal(strength(-3), 1)
      assert.equal(strength(-14), 1)
      assert.equal(strength(-14, 9.5), 0)
      assert.equal(strength(4, 0, 14), 0)
      for (let i = 15; i > -4; i -= 0.1) assert.ok(strength(i) <= strength(i - 0.1) + 1e-8)
    }
  assert.equal(n, 8)
  assert.equal(cover.strength(pos(-18, 101)), 0)
  const plain = new Underpasses({ ...night, blocks: [{ ...roof, signs: undefined }] })
  assert.equal(plain.strength(pos(0, 115)), 1)
  assert.ok(plain.strength(pos(0, 132)) > 0)
  assert.equal(new Underpasses(catalog.maps.windward).strength(pos(0, 115)), 0)
})

test('every bend has continuous ground clearance in both directions and a solid upper roadway', () => {
  const path = [
    [0, 143],
    [0, 72],
    [22, 72],
    [22, 25],
  ]
  for (let turn = 0; turn < 4; turn++) {
    for (let i = 0; i < path.length - 1; i++) {
      const [x, z] = path[i]
      const [u, v] = path[i + 1]
      for (let step = 0; step <= 100; step++) {
        const at = {
          ...rotate(x + ((u - x) * step) / 100, z + ((v - z) * step) / 100, (turn * Math.PI) / 2),
          y: 0,
        }
        assert.ok(clear(night, at, CONTACT_RADIUS, HEIGHT))
        assert.equal(support(night, at), 0)
      }
    }
    const top = { ...rotate(21, 109, (turn * Math.PI) / 2), y: 9.5 }
    assert.ok(clear(night, top, CONTACT_RADIUS, HEIGHT))
    assert.equal(support(night, top), 9.5)
  }
})

test('invalid ceilings, out-of-bounds signs and excessive roof lists are rejected', () => {
  const check = (blocks: typeof night.blocks) => checkLayout({ ...night, blocks }, catalog.flags)
  const replace = (patch: Partial<typeof roof>) =>
    check(night.blocks.map((b) => (b === roof ? { ...b, ...patch } : b)))
  assert.throws(() => replace({ floor: 1 }), /clearance/)
  assert.throws(() => replace({ kind: 'ramp' }), /flat underside/)
  assert.throws(() => replace({ blackout: false }), /needs an unlit/)
  assert.throws(
    () => replace({ signs: [{ kind: 'entrance', side: 'front', width: 19, offset: 20 }] }),
    /must fit/,
  )
  assert.throws(() => check([...night.blocks, ...Array(roofLimit).fill(roof)]), /up to 12/)
  assert.throws(() => new Underpasses({ ...night, blocks: Array(roofLimit + 1).fill(roof) }), /Too many/)
})

// Compare every horizontal shadow ray to the server's exact oriented-prism
// intersections. This also exercises clips behind the lens and slope cuts.
test('shadow profiles follow rotated walls, raised decks and partially lit ramps', () => {
  const map = {
    ...night,
    blocks: [
      blockSchema.parse({ kind: 'ramp', at: [3, -10], size: [10, 15], height: 5, yaw: -37 }),
      blockSchema.parse({ at: [-8, -13], size: [3, 12], height: 7, yaw: 43 }),
      blockSchema.parse({ kind: 'bridge', at: [0, -4], size: [11, 6], height: 1, floor: 4 }),
      blockSchema.parse({ at: [-4, 0], size: [2, 11], height: 6, yaw: -14 }),
      blockSchema.parse({ at: [9, -29], size: [20, 4], height: 2, yaw: -71 }),
    ],
  }
  const fan = new BeamProfile(map)
  for (const y of [1.08, 2.75, 4.39, 7.6])
    for (const yaw of [-0.62, 0, 0.67]) {
      const origin = new Vector3(0.1, y, 0.15),
        dir = new Vector3(Math.sin(yaw), 0, -Math.cos(yaw))
      fan.write(0, origin, dir, 'viewer')
      for (let i = 0; i < profileSize; i++) {
        const spread = (2 * i + 1) / profileSize - 1
        const target = origin
          .clone()
          .addScaledVector(dir, 64)
          .addScaledVector(new Vector3(-dir.z, 0, dir.x), 64 * spread)
        const truth = (cast(map, origin, target)?.t ?? 1) * 64
        assert.ok(
          Math.abs(fan.pixels[i] - truth) < 0.0001,
          JSON.stringify({ yaw, y, i, truth, got: fan.pixels[i] }),
        )
      }
    }
  fan.texture.dispose()
})

test('only live visible rigs illuminate the road, using blueprint coordinates and independent lens rows', () => {
  const { g, a, b } = game({ map: night.id })
  place(a, 0, 115)
  place(b, 0, 96, Math.PI)
  const model = { ...catalog.models[a.model], headlights: [0.87, 1.48, -2.59] as [number, number, number] }
  const lights = new Headlights({
    ...g,
    map: night,
    catalog: { ...g.catalog, models: { ...g.catalog.models, [a.model]: model } },
  })
  const rigs = new Map(
    [a, b].map((p) => {
      const root = new Group(),
        chassis = new Group()
      root.add(chassis)
      root.position.set(p.x, p.y, p.z)
      root.rotation.y = -p.yaw
      root.visible = false
      return [p.id, { root, chassis, model: p === a ? model : catalog.models[p.model] }] as const
    }),
  )
  const eye = new Vector3(0, 1.57, 115),
    flares = new Flares()
  const render = () => {
    flares.begin(1 / 60, false)
    lights.update(g.frame, a, rigs, eye, flares, false)
    flares.end()
    const buf = new Float32Array(5 + lightFloats + 2).fill(-42)
    lights.write(buf, 5)
    assert.equal(buf[4], -42)
    assert.equal(buf[5], lights.count)
    assert.equal(buf[5 + lightFloats], -42)
    return buf.subarray(5 + lightFloats - 12 * profileSize)
  }
  const sent: unknown[] = []
  const configure = (mode: Parameters<typeof lights.configure>[0]) =>
    lights.configure(mode, (packet) => sent.push(packet))
  configure('auto')
  a.z = 155
  render()
  assert.equal(lights.takeClick(), undefined)
  a.z = 115
  let row = render()
  assert.equal(lights.takeClick(), true)
  render()
  assert.equal(lights.takeClick(), undefined)
  a.z = 155
  render()
  assert.equal(lights.takeClick(), false)
  configure('on')
  configure('on')
  render()
  assert.ok(lights.driverActive)
  assert.equal(lights.takeClick(), true)
  a.z = 115
  configure('off')
  render()
  assert.equal(lights.takeClick(), false)
  assert.ok(!lights.driverActive)
  configure('auto')
  render()
  assert.equal(lights.takeClick(), true)
  assert.deepEqual(
    sent,
    ['on', 'off', 'auto'].map((mode) => ({ op: 'headlights', mode })),
  )
  // A retracting hull and a paper-thin root must not rotate or raise the lamps.
  const live = rigs.get(a.id)!
  live.chassis.scale.setScalar(0.001)
  live.chassis.rotation.set(0.5, 0.6, 0.7)
  live.root.scale.x = 0.001
  render()
  const slim = lights.uniforms.uLensSpan.value[0]
  assert.ok(Math.abs(slim.w - 0.00087) < 1e-8)
  assert.ok(slim.x > 0.99999 && Math.abs(slim.z) < 1e-6)
  assert.equal(lights.uniforms.uLamps.value[0].y, 1.48)
  live.root.scale.x = 1
  live.chassis.scale.setScalar(1)
  live.chassis.rotation.set(0, 0, 0)
  row = render()
  assert.equal(lights.count, 1)
  assert.ok(lights.driverActive)
  assert.equal(flares.mesh.count, 0)
  assert.equal(lights.uniforms.uLensSpan.value[0].w, 0.87)
  assert.equal(lights.uniforms.uLamps.value[0].y, 1.48)
  assert.ok(row[47] > 50)
  rigs.get(b.id)!.root.visible = true
  row = render()
  assert.equal(lights.count, 2)
  assert.equal(flares.mesh.count, 2)
  assert.ok(row[47] < 15)
  assert.ok(row[profileSize + 48] < 15)
  assert.notDeepEqual(row.slice(0, 96), row.slice(96, 192))
  a.hp = 0
  render()
  assert.equal(lights.takeClick(), undefined)
  assert.equal(lights.count, 1)
  assert.ok(!lights.driverActive)
  b.hp = 0
  configure(undefined)
  render()
  assert.equal(lights.takeClick(), undefined)
  assert.equal(lights.count, 0)
  assert.equal(flares.mesh.count, 0)
  lights.dispose()
  flares.mesh.geometry.dispose()
  flares.mesh.material.dispose()
})
