import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apocalypseBatches, apocalypseSkins, millGround } from '../src/client/render/apocalypse.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import { quickRules } from '../src/server/catalog.js'
import { triangulate } from '../src/shared/triangulate.js'
import { catalog } from './fixture.js'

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

test('mill windows and cross braces fit whole bays even on the angled bridge', () => {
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
