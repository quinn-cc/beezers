import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockSchema, wetlandSchema } from '../src/shared/content.js'
import { bedAt, resistance, waterline, writeWetlands } from '../src/shared/wetlands.js'
import { neutral, DT } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'
import { InstancedBufferAttribute } from 'three'
import { RingUpload } from '../src/client/render/gpu/ring-upload.js'
import { Tide } from '../src/client/render/gpu/spray.js'
import { game, catalog, place, equip, step } from './fixture.js'

const wetlands = [
  wetlandSchema.parse({
    kind: 'water',
    width: 17,
    path: [
      [0, 8],
      [0, -11],
      [15, -11],
    ],
  }),
  wetlandSchema.parse({ kind: 'mud', width: 14, path: [[-22, 0]] }),
]

test('channel bends, repeated points and a cropped wet edge bake like the authoritative surface', () => {
  const map = {
    ...catalog.maps.windward,
    size: [92, 106] as [number, number],
    wetlands: [
      ...wetlands,
      wetlandSchema.parse({
        kind: 'mud',
        path: [
          [25, -18],
          [25, -18],
          [44, -43],
        ],
        width: 23,
        variation: 1,
      }),
    ],
  }
  const n = 127,
    pixels = new Uint8Array(n * n * 4)
  pixels.fill(77)
  writeWetlands(map, pixels, n)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * map.size[0],
        z = ((j + 0.5) / n - 0.5) * map.size[1]
      const bed = bedAt(map, x, z)
      const k = (j * n + i) * 4
      assert.equal(pixels[k], 77)
      assert.equal(pixels[k + 1], 77)
      assert.equal(pixels[k + 2], Math.round(bed.water * 255))
      assert.equal(pixels[k + 3], Math.round(bed.mud * 255))
    }
  assert.equal(waterline(bedAt(map, 0, 0)), 0.225)
  assert.equal(waterline(bedAt(map, -22, 0)), 0)
  assert.equal(resistance(map, 0, -11), 0.105)
  assert.equal(resistance(map, -22, 0), 0.235)
  assert.ok(!wetlandSchema.safeParse({ path: [], kind: 'mud', width: 4 }).success)
  assert.ok(!wetlandSchema.safeParse({ path: [[0, 0]], kind: 'water', width: -1 }).success)
})

test('wet and dry travel brake immediately, with identical prediction through both banks', () => {
  const { g, a } = game({}, { wetlands })
  for (const [x, ratio] of [
    [36, 1],
    [0, 0.895],
    [-22, 0.765],
  ]) {
    place(a, x, 0)
    move(a, { ...neutral(), drive: 1 }, g)
    assert.ok(Math.abs(-a.vz - g.catalog.physics.speed * ratio) < 1e-7)
    move(a, neutral(), g)
    assert.equal(a.vz, 0)
  }
  place(a, -38, 0, Math.PI / 2)
  const predicted = structuredClone(a)
  const drive = { ...neutral(), drive: 1 }
  for (let i = 0; i < 155; i++) {
    move(predicted, drive, g)
    step(g, 1, a, drive)
    assert.deepEqual([a.x, a.z, a.vx, a.vz], [predicted.x, predicted.z, predicted.vx, predicted.vz])
    assert.equal(a.y, 0)
    assert.equal(a.pitch, 0)
    assert.ok(a.grounded)
  }
  assert.ok(a.x > 9)
})

test('river and mud do not affect a driver on a bridge or in the air', () => {
  const deck = blockSchema.parse({ at: [0, 0], floor: 5, height: 1, kind: 'bridge', size: [20, 20] })
  const { g, a } = game({}, { wetlands, blocks: [deck] })
  place(a, 0, 0, 0, 6)
  move(a, { ...neutral(), drive: 1 }, g)
  assert.equal(a.y, 6)
  assert.equal(-a.vz, g.catalog.physics.speed)
  place(a, -22, 0, 0, 0.24)
  a.grounded = false
  a.vx = 6.5
  move(a, neutral(), g)
  assert.equal(a.vx, 6.5)
  assert.equal(a.vy, -g.map.gravity * DT)
})

test('spray, bow waves and settling respect visibility, moving decks and reduced motion', () => {
  const { g, a, b } = game({}, { wetlands })
  const tide = new Tide(g)
  const update = () => tide.update(g.frame, a, a, 1, DT, false, false)
  place(a, 27, 0)
  place(b, 0, 3)
  b.vz = -22
  for (let n = 0; n < 10; n++) update()
  assert.equal(tide.uniforms.uWakeCount.value, 1)
  assert.ok(tide.mesh.count > 0)
  equip(g, b, 'cloaking')
  update()
  assert.equal(tide.uniforms.uWakeCount.value, 0)
  g.flags.clear(b)
  place(b, 0, 2, 0, 5)
  b.vz = -12
  for (let i = 0; i < 90; i++) update()
  assert.equal(tide.uniforms.uWakeCount.value, 0)
  assert.equal(tide.mesh.count, 0)
  place(b, 0, 3)
  b.vz = -16
  update()
  assert.equal(tide.uniforms.uWakeCount.value, 1)
  tide.update(g.frame, a, a, 1, DT, true, false)
  assert.equal(tide.mesh.count, 0)
  assert.equal(tide.uniforms.uWakeCount.value, 0)
  tide.mesh.dispose()
  tide.mesh.geometry.dispose()
  tide.mesh.material.dispose()
})
test('several particle steps preserve every dirty instance across a ring wrap', () => {
  const a = new InstancedBufferAttribute(new Float32Array(24), 3)
  const dirty = new RingUpload(a)
  dirty.write(5, 7)
  dirty.write(7, 9)
  assert.deepEqual(a.updateRanges, [
    { start: 15, count: 9 },
    { start: 0, count: 3 },
  ])
  a.onUploadCallback()
  dirty.write(9, 10)
  assert.deepEqual(a.updateRanges, [{ start: 3, count: 3 }])
  dirty.write(10, 29)
  assert.equal(
    a.updateRanges.reduce((s, r) => s + r.count, 0),
    24,
  )
})
