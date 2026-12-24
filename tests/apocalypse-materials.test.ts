import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apocalypseBatches, apocalypseSkins, millGround } from '../src/client/render/apocalypse.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import { quickRules } from '../src/server/catalog.js'
import { triangulate } from '../src/shared/triangulate.js'
import { catalog } from './fixture.js'
import { foundryPbr } from '../src/client/render/foundry-pbr.js'
import { pyramidTrim } from '../src/client/render/apocalypse-dressing.js'
import { chapelSites } from '../src/client/render/apocalypse-windows.js'
import { WindowViews } from '../src/client/render/gpu/glass.js'
import { PerspectiveCamera, Vector3 } from 'three'

const map = catalog.maps.apocalypse
const batches = apocalypseBatches({ catalog, map, rules: quickRules(catalog, map.id, 'capture', 0) })

test('mill materials batch every original static triangle once, with the same positions and winding', () => {
  const source: string[] = [],
    rendered: string[] = []
  const flags = new Set(
    apocalypse()
      .faces.filter((f) => f.material.endsWith('_for_Flag'))
      .map((f) => f.mesh),
  )
  assert.equal(flags.size, 2)
  for (const { face } of apocalypseSkins()) {
    if (flags.has(face.mesh)) continue
    const ids = triangulate(face)
    for (let i = 0; i < ids.length; i += 3)
      source.push(
        ids
          .slice(i, i + 3)
          .map((k) => face.vertices[k].join(','))
          .join('/'),
      )
  }
  for (const { indices, positions, uv } of batches.values()) {
    assert.equal(uv.length * 3, positions.length * 2)
    for (let i = 0; i < indices.length; i += 3) {
      const tri = indices.slice(i, i + 3)
      rendered.push(tri.map((k) => positions.slice(k * 3, k * 3 + 3).join(',')).join('/'))
      const [a, b, c] = tri.map((k) => k * 2)
      const determinant =
        (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[b + 1] - uv[a + 1]) * (uv[c] - uv[a])
      assert.ok(Number.isFinite(determinant) && Math.abs(determinant) > 1e-9)
    }
  }
  assert.deepEqual(rendered.sort(), source.sort())
})

test('brick courses and iron ties fit whole bays even on the angled bridge', () => {
  for (const [kind, columns, floors] of [
    ['facade', 4, 2],
    ['truss', 1, 1],
  ] as const) {
    const wall = batches.get(kind)
    assert.ok(wall?.uv.length)
    for (const [i, coord] of wall.uv.entries()) {
      const edge = coord * (i % 2 ? floors : columns)
      assert.ok(Math.abs(edge - Math.round(edge)) < 1e-7)
    }
  }
  assert.ok(batches.get('timber')?.positions.length)
  assert.ok(batches.get('brick')?.positions.length)
})

test('the mill yard remains level and covers the entire playable square with varied turf', () => {
  const floor = millGround(...map.size)
  floor.computeBoundingBox()
  assert.deepEqual(floor.boundingBox!.min.toArray(), [-400, 0, -400])
  assert.deepEqual(floor.boundingBox!.max.toArray(), [400, 0, 400])
  const colors = floor.getAttribute('color').array
  assert.ok(colors.every((n) => Number.isFinite(n) && n > 0))
  assert.ok(Math.max(...colors) - Math.min(...colors) > 0.5)
})

test('each pyramid has four fitted marble slopes and bevels isolated from ray and collision meshes', () => {
  const batch = batches.get('pyramid')!
  const slopes = apocalypseSkins()
    .filter((s) => s.face.material === 'pyramid')
    .map((s) => s.face)
  assert.equal(slopes.length, 48)
  assert.equal(batch.indices.length, slopes.length * 3)
  for (let i = 0; i < batch.uv.length; i += 6) {
    for (const [k, value] of [1, 0, 0.5, 1, 0, 0].entries())
      assert.ok(Math.abs(batch.uv[i + k] - value) < 1e-7)
  }
  const before = structuredClone(slopes)
  for (const low of [true, false]) {
    const bevels = pyramidTrim(slopes, low)
    assert.equal(bevels.castShadow, false)
    assert.equal(bevels.userData.trace, undefined)
    const pos = bevels.geometry.attributes.position
    assert.ok(pos.array.every(Number.isFinite))
    const count = pos.count / slopes.length
    for (const [index, face] of slopes.entries()) {
      const n = new Vector3(...face.normal)
      const start = new Vector3(...face.vertices[0])
      for (let i = 0; i < count; i++) {
        const distance = new Vector3()
          .fromBufferAttribute(pos, index * count + i)
          .sub(start)
          .dot(n)
        assert.ok(distance >= -0.0001 && distance <= 0.124)
      }
    }
  }
  assert.deepEqual(slopes, before)
})

test('PBR finishes distinguish metal, weathering, polished marble, and matte dirt', () => {
  const uniform = new Uint8ClampedArray(16 * 16 * 4).fill(168)
  const sample = (kind: Parameters<typeof foundryPbr>[3]) => foundryPbr(uniform, 16, 16, kind)
  const metal = sample('steel'),
    dirt = sample('dirt'),
    stone = sample('pyramid')
  assert.ok(metal.orm[2] > 175)
  assert.equal(dirt.orm[2], 0)
  assert.equal(stone.orm[2], 0)
  assert.ok(stone.orm[1] < metal.orm[1] && metal.orm[1] < dirt.orm[1])
  assert.deepEqual([...stone.normal.slice(0, 3)], [128, 128, 255])
  uniform.set([58, 49, 56, 255])
  const wall = sample('brick')
  assert.ok(wall.orm[0] < wall.orm[4])
  assert.ok(wall.normal[4] < 128 && wall.normal[15 * 4] > 128)
  uniform.set([191, 115, 46, 255])
  assert.ok(sample('steel').orm[2] < metal.orm[2])
  assert.ok(sample('pyramid').orm[2] > 100)
})

test('isolated silvered lancets show the reflected tank only from the visible side of the wall', () => {
  const { windows, lamps, seals } = chapelSites()
  assert.deepEqual(chapelSites(), { windows, lamps, seals })
  assert.equal(windows.length, 36)
  assert.ok(lamps.length >= windows.length && seals.length > 10)
  const site = windows.find((w) => Math.abs(w.foot.x - 303.5) < 1 && w.normal.z > 0.99 && w.foot.z > -180)!
  assert.ok(site)
  const views = new WindowViews()
  const middle = site.foot
    .clone()
    .add(new Vector3(0, site.height / 2, 0))
    .addScaledVector(site.normal, 0.067)
  views.register(middle, site.normal, site.width * 1.25)
  const cam = new PerspectiveCamera(65, 16 / 9, 0.04, 1400)
  const plan = { low: false, high: true, ultra: false }
  const look = (dist: number, forward = true) => {
    cam.position.copy(middle).addScaledVector(site.normal, dist)
    cam.lookAt(cam.position.clone().addScaledVector(site.normal, forward ? -1 : 1))
    cam.updateMatrixWorld()
    return views.atlasView(cam, map, plan)
  }
  const active = look(10)!
  assert.ok(active && active.fade > 0.99)
  assert.ok(active.eye.position.distanceTo(middle.clone().addScaledVector(site.normal, -10)) < 1e-5)
  assert.ok(active.frustum.containsPoint(cam.position))
  assert.equal(active.frustum.containsPoint(middle), false)
  assert.equal(views.atlasView(cam, map, { ...plan, low: true }), undefined)
  assert.equal(look(10, false), undefined)
  assert.equal(look(-6), undefined)
  assert.equal(look(100), undefined)
  views.dispose()
})
