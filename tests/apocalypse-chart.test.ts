import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apocalypse } from '../src/shared/apocalypse.js'
import { minDriveNormal } from '../src/shared/slopes.js'
import { chartSection, chartSurfaces, drawApocalypseRadar } from '../src/client/render/apocalypse-chart.js'
import { mapProjection } from '../src/client/map-projection.js'
import { radarInk } from '../src/client/render/radar-ink.js'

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

test('pyramids change from obstacles to uphill arrows when the room permits 45° climbs', (t) => {
  class Path {
    points: number[][] = []
    moveTo(x: number, z: number) {
      this.points.push([x, z])
    }
    lineTo(x: number, z: number) {
      this.points.push([x, z])
    }
    closePath() {}
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Path2D')
  Object.defineProperty(globalThis, 'Path2D', { value: Path, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Path2D', previous)
    else Reflect.deleteProperty(globalThis, 'Path2D')
  })
  for (const limit of [30, 45, 30]) {
    const minUp = minDriveNormal(limit)
    const arrows: number[][] = []
    const pen = {
      strokeStyle: '',
      save() {},
      restore() {},
      fill() {},
      stroke(path: Path) {
        if (this.strokeStyle === '#f1dfb7dd') arrows.push(...path.points)
      },
    }
    drawApocalypseRadar(pen as unknown as CanvasRenderingContext2D, 0, 1, minUp)
    const onPyramid = (x: number, z: number) => Math.abs(x - 210) < 12 && Math.abs(z + 330) < 12
    const marks = arrows.filter(([x, z]) => onPyramid(x, z))
    // This pyramid has overlapping faces in the source map. Count each
    // distinct point on the chart once (four three-point arrows).
    assert.equal(new Set(marks.map((p) => p.join(','))).size, limit === 45 ? 12 : 0)
    // Each three-point arrow aims at the peak.
    const distance = ([x, z]: number[]) => Math.hypot(x - 210, z + 330)
    for (let i = 0; i < marks.length; i += 3) {
      assert.ok(distance(marks[i + 1]) < distance(marks[i]))
      assert.ok(distance(marks[i + 1]) < distance(marks[i + 2]))
    }
    const cut = chartSection(1, minUp)
    assert.equal(
      cut.some((x, i) => i % 2 === 0 && onPyramid(x, cut[i + 1])),
      limit < 45,
    )
  }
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

test('building, ramp and mesh colours fade gradually through a reversible eight-metre band', () => {
  for (const paint of Object.values(radarInk)) {
    const steps = Array.from({ length: 129 }, (_, i) => paint(i / 16))
    assert.equal(steps[0], paint(-20))
    assert.equal(steps[128], paint(60))
    assert.ok(new Set(steps).size > 30)
    const alpha = (t: string) => parseInt(t.slice(-2), 16)
    for (let i = 1; i < steps.length; i++) {
      const change = alpha(steps[i - 1]) - alpha(steps[i])
      assert.ok(change >= 0 && change <= 2)
      assert.equal(paint(8 - i / 16), steps[128 - i])
    }
  }
})

test('Apocalypse blends adjacent wall slices without dimming a common vertical edge', () => {
  const path = () => ({ moveTo() {}, lineTo() {}, closePath() {} })
  const weights: number[] = []
  const pen = {
    save() {},
    restore() {},
    lineWidth: 1,
    lineJoin: 'round' as const,
    fillStyle: '',
    strokeStyle: '',
    fill() {},
    stroke() {
      if (this.strokeStyle.startsWith('#ceece2')) weights.push(parseInt(this.strokeStyle.slice(-2), 16) / 255)
    },
    createPath: path,
  }
  for (const height of [28, 28.25, 28.5, 28.75, 29]) {
    weights.length = 0
    drawApocalypseRadar(pen, height, 0.34)
    assert.equal(weights.length, Number.isInteger(height) ? 1 : 2)
    const combined = 1 - weights.reduce((t, a) => t * (1 - a), 1)
    assert.ok(Math.abs(combined - 217 / 255) < 0.005)
  }
})
