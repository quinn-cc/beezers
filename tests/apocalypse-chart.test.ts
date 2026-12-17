import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apocalypse } from '../src/shared/apocalypse.js'
import { chartSection, chartSurfaces } from '../src/client/render/apocalypse-chart.js'
import { mapProjection } from '../src/client/map-projection.js'

test('Apocalypse charts retain solid buildings but exclude hidden and dynamic scenery', () => {
  const { materials } = apocalypse()
  const surfaces = chartSurfaces()
  assert.equal(surfaces, chartSurfaces())
  assert.ok(surfaces.some(({ face }) => face.kind === 'pyramid'))
  assert.ok(surfaces.some(({ face }) => face.material === 'Concrete_Pillars'))
  assert.ok(surfaces.some(({ face }) => face.material === 'Roof_Tile'))
  for (const { face } of surfaces) {
    const material = materials[face.material]
    assert.ok(!material.noRadar && !material.dynamicColor && material.diffuse[3] === 1)
    assert.ok(!face.material.startsWith('billboard-'))
    assert.ok(!['base', 'draw', 'frame'].includes(face.kind))
    assert.ok(!face.shootThrough || !face.driveThrough)
  }
})

test('Apocalypse cuts distinguish driving under, into and on top of the bridge', () => {
  const bridgeEdge = (y: number) => {
    const edges = chartSection(y)
    assert.equal(edges.length % 4, 0)
    assert.ok(edges.every((v) => Number.isFinite(v) && Math.abs(v) <= 400))
    for (let i = 0; i < edges.length; i += 4) {
      const [x, z, u, w] = edges.slice(i, i + 4)
      if (Math.abs(x - 68.5) < 0.01 && Math.abs(u - 68.5) < 0.01 && (z + 200) * (w + 200) < 0) return true
    }
    return false
  }
  assert.equal(bridgeEdge(1), false)
  assert.equal(bridgeEdge(29), true)
  assert.equal(bridgeEdge(31), false)
  assert.ok(chartSection(80).length > 0)
  assert.deepEqual(chartSection(230), [])
})

test('Apocalypse thumbnail and live SVG use the same map scale and orientation', () => {
  const world = apocalypse()
  const { projection, scale } = mapProjection(world.size, 'apocalypse')
  const [[right, rightY], [left, leftY]] = world.bases.map(({ position: [x, y, z] }) => projection(x, z, y))
  assert.ok(right > 0 && left < 0 && rightY < leftY)
  assert.equal(scale * world.size, 185)
  for (const { face } of chartSurfaces()) {
    for (const [x, y, z] of face.vertices) {
      const [u, v] = projection(x, z, y + 3)
      assert.ok(Math.abs(u) <= 140 && Math.abs(v) <= 84)
    }
  }
  const image = readFileSync('public/art/apocalypse.webp')
  assert.equal(image.toString('ascii', 8, 12), 'WEBP')
  assert.ok(image.byteLength < 100_000)
})
