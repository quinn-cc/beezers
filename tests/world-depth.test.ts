import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Group, Mesh, Texture, TextureLoader, Triangle, Vector3 } from 'three'
import { apocalypseSkins } from '../src/client/render/apocalypse.js'
import { FaceCoverage } from '../src/client/render/coverage.js'
import { Masonry } from '../src/client/render/masonry.js'
import { Sky } from '../src/client/render/sky.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import type { Layout } from '../src/shared/content.js'
import { catalog } from './fixture.js'

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, a + ' != ' + b)
const point = (x: number, y: number, z = 0) => new Vector3(x, y, z)
const area = (polygon: Vector3[]) => {
  let sum = 0
  for (let i = 1; i + 1 < polygon.length; i++) {
    const t = new Triangle(polygon[0], polygon[i], polygon[i + 1])
    near(t.getNormal(new Vector3()).z, 1)
    sum += t.getArea()
  }
  return sum
}

test('joined surfaces clip several overlapping footprints without losing their edges or opposite sides', () => {
  const coverage = new FaceCoverage()
  const visible = (face: Vector3[]) => coverage.cover(face)?.(face) ?? [face]
  const square = [point(0, 0), point(4, 0), point(4, 4), point(0, 4)]
  const diamond = [point(2, -1), point(5, 2), point(2, 5), point(-1, 2)]
  assert.deepEqual(visible(square), [square])
  // Four right triangles extend beyond the first panel.
  const tips = visible(diamond)
  assert.equal(tips.length, 4)
  near(
    tips.reduce((n, tip) => n + area(tip), 0),
    4,
  )
  const strip = [point(3, 0), point(6, 0), point(6, 4), point(3, 4)]
  near(
    visible(strip).reduce((n, piece) => n + area(piece), 0),
    7,
  )
  assert.deepEqual(visible(square), [])
  const back = square.toReversed()
  assert.deepEqual(visible(back), [back])
  const raised = square.map((v) => point(v.x, v.y, 0.01))
  assert.deepEqual(visible(raised), [raised])
})

function surfaceArea(map: Layout, material: string, height: number, up: number) {
  const masonry = new Masonry(map)
  for (const block of map.blocks) masonry.block(block)
  const group = new Group()
  masonry.add(group, true, new Sky(map))
  const mesh = group.getObjectByName('Architecture • ' + material)
  assert.ok(mesh instanceof Mesh)
  const pos = mesh.geometry.getAttribute('position')
  let total = 0
  for (let i = 0; i < pos.count; i += 3) {
    const triangle = new Triangle().setFromAttributeAndIndices(pos, i, i + 1, i + 2)
    assert.ok(triangle.getArea() > 1e-6)
    if (triangle.getNormal(new Vector3()).y * up < 0.999) continue
    near(triangle.a.y, height)
    total += triangle.getArea()
  }
  return total
}

test('Frostfall tower and connecting bridge share a single walkable roof skin in either build order', (t) => {
  t.mock.method(TextureLoader.prototype, 'load', () => new Texture())
  const map = catalog.maps.frostfall
  const tower = map.blocks.find((b) => b.kind === 'tower' && b.at[0] === 35 && b.at[1] === 42)!
  const bridge = map.blocks.find((b) => b.kind === 'bridge' && b.at[0] === 0 && b.at[1] === 42)!
  for (const blocks of [
    [tower, bridge],
    [bridge, tower],
  ]) {
    // From the bridge's left side (-31.5) to the tower's right (+42).
    // The matching 5 cm eaves project past the collision box on each side.
    const roof = surfaceArea({ ...map, blocks }, 'courtyard', tower.height, 1)
    near(roof, (42 + 31.5 + 0.1) * (14 + 0.1))
  }
})

test('the two halves of the central Abbey bridge have one continuous underside', (t) => {
  t.mock.method(TextureLoader.prototype, 'load', () => new Texture())
  const map = catalog.maps.ashfall
  const blocks = map.blocks.filter((b) => b.kind === 'bridge' && b.at[0] === 0 && Math.abs(b.at[1]) === 7)
  assert.equal(blocks.length, 2)
  const underside = surfaceArea({ ...map, blocks }, 'limestone', 13, -1)
  // Include the 119 mm plinth around the outer perimeter.
  near(underside, (92 + 0.238) * (28 + 0.238))
})

test('Apocalypse emits each visible face once, preserving the original solids and two-sided indicators', () => {
  const world = apocalypse()
  const original = world.faces.slice()
  const faces = apocalypseSkins()
  const pyramids = (list: typeof original) => list.filter((f) => f.kind === 'pyramid' && f.normal[1] > 0)
  assert.ok(pyramids(original).length > 0)
  assert.equal(pyramids(faces.map((s) => s.face)).length * 2, pyramids(original).length)
  assert.ok(faces.some(({ face, bothSides }) => face.material === 'nzone_indicators' && bothSides))
  const keys = new Set<string>()
  for (const { face, bothSides } of faces) {
    const key = face.vertices
      .map((v) => v.join(','))
      .sort()
      .join(';')
    for (const side of bothSides ? [1, -1] : [1]) {
      const oriented = key + '/' + face.normal.map((n) => n * side).join(',')
      assert.ok(!keys.has(oriented), 'repeated render face on mesh ' + face.mesh)
      keys.add(oriented)
    }
  }
  assert.deepEqual(world.faces, original)
})
