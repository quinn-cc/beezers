import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Group, Mesh, Triangle, Vector3 } from 'three'
import { dressApocalypse, sculptPiers } from '../src/client/render/apocalypse-dressing.js'
import { ruinedSkyline } from '../src/client/render/apocalypse-skyline.js'
import { FaceCoverage } from '../src/client/render/coverage.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import { HEIGHT } from '../src/shared/types.js'

function yard(low: boolean) {
  const root = new Group()
  dressApocalypse(root, low)
  return root.children.map((child) => {
    assert.ok(child instanceof Mesh)
    assert.equal(child.material.transparent, false)
    assert.equal(child.castShadow, false)
    return child.geometry
  })
}

test('Apocalypse keeps its imported solids and deterministic dressing in separate, bounded batches', () => {
  const world = apocalypse()
  const original = world.meshes.map((m) => m.vertices.map((v) => [...v]))
  const low = yard(true)
  const again = yard(true)
  assert.equal(low.length, again.length)
  for (const [i, geo] of low.entries()) {
    for (const name of ['position', 'color'])
      assert.ok(
        Buffer.from(geo.attributes[name].array.buffer).equals(
          Buffer.from(again[i].attributes[name].array.buffer),
        ),
      )
  }
  assert.deepEqual(
    world.meshes.map((m) => m.vertices),
    original,
  )

  const budget = (geometries: typeof low) => {
    assert.ok(geometries.length > 0 && geometries.length <= 8)
    return geometries.reduce((n, geo) => n + geo.attributes.position.count / 3, 0)
  }
  const reduced = budget(low),
    full = budget(yard(false))
  assert.ok(reduced > 0 && reduced < full * 0.5)
  assert.ok(full < 55000)
})

test('carved piers and the skyline stay out of collision data in both quality tiers', () => {
  const world = apocalypse()
  const solid = world.meshes.map((m) => m.vertices.map((v) => [...v]))
  const half = world.size / 2
  for (const low of [true, false]) {
    const root = new Group()
    sculptPiers(root, low)
    assert.equal(root.children.length, 2)
    const skyline = ruinedSkyline(half, low)
    let triangles = 0
    for (const mesh of [...root.children, skyline]) {
      assert.ok(mesh instanceof Mesh)
      assert.equal(mesh.castShadow, false)
      const pos = mesh.geometry.attributes.position
      assert.ok(pos.count > 0)
      const t = new Triangle()
      for (let i = 0; i < pos.count; i += 3) {
        t.setFromAttributeAndIndices(pos, i, i + 1, i + 2)
        assert.ok(Number.isFinite(t.getArea()) && t.getArea() > 1e-8)
        if (mesh === skyline) {
          for (const p of [t.a, t.b, t.c]) assert.ok(Math.max(Math.abs(p.x), Math.abs(p.z)) > half)
        } else triangles++
      }
    }
    assert.ok(triangles > 0 && triangles < 16000)
    assert.deepEqual(
      world.meshes.map((m) => m.vertices),
      solid,
    )
  }
})

test('citadel debris stays low, with no coincident paint or ground surfaces', () => {
  const limit = apocalypse().size / 2
  for (const low of [true, false]) {
    const coverage = new FaceCoverage()
    const t = new Triangle()
    for (const geo of yard(low)) {
      geo.computeBoundingBox()
      const bounds = geo.boundingBox!
      assert.ok(bounds.min.y < 0 && bounds.max.y > 0 && bounds.max.y < HEIGHT * 0.35)
      assert.ok(bounds.min.x > -limit && bounds.max.x < limit)
      assert.ok(bounds.min.z > -limit && bounds.max.z < limit)
      const pos = geo.attributes.position
      for (let i = 0; i < pos.count; i += 3) {
        t.setFromAttributeAndIndices(pos, i, i + 1, i + 2)
        assert.ok(t.getArea() > 1e-6)
        if (t.a.y !== t.b.y || t.a.y !== t.c.y) continue
        assert.ok(t.a.y > 0.03)
        const plane = [t.a.clone(), t.b.clone(), t.c.clone()]
        if (t.getNormal(new Vector3()).y < 0) plane.reverse()
        const trim = coverage.cover(plane)
        if (!trim) continue
        const pieces = trim(plane)
        assert.equal(pieces.length, 1)
        assert.equal(pieces[0], plane)
      }
    }
  }
})
