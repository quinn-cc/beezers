import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import * as THREE from 'three'
import { PlumeSelection, plumeWeight } from '../src/client/render/gpu/plume-selection.js'
import { plumeSlots } from '../src/client/render/gpu/prelight.js'
import { volumeViewport } from '../src/client/render/gpu/fire.js'
import { makePlume, plumeDimensions, plumeTiles } from '../src/client/render/gpu/plume.js'

test('the volume fits WebGL 2 and its 48 frames never bleed into adjacent tiles', () => {
  const packed = readFileSync('public/art/plume.bin')
  const data = gunzipSync(packed)
  const [x, y, z] = plumeDimensions
  const [nx, ny, nz] = plumeTiles
  const size = x / nx
  assert.equal(size, y / ny)
  assert.equal(size, z / nz)
  assert.ok(Math.max(x, y, z) <= 256)
  assert.equal(data.length, x * y * z * 2)
  const tex = makePlume(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  assert.equal(tex.format, THREE.RGFormat)
  assert.equal(tex.minFilter, THREE.LinearFilter)
  assert.equal(tex.generateMipmaps, false)
  const density: number[] = [],
    heat: number[] = []
  for (let f = 0; f < nx * ny * nz; f++) {
    const u = f % nx,
      v = Math.floor(f / nx) % ny,
      w = Math.floor(f / (nx * ny))
    let d = 0,
      e = 0,
      border = 0
    for (let k = 0; k < size; k++)
      for (let j = 0; j < size; j++) {
        const base = 2 * (u * size + x * (v * size + j + y * (w * size + k)))
        for (let i = 0; i < size; i++) {
          const a = data[base + i * 2],
            b = data[base + i * 2 + 1]
          d += a
          e += b
          if (i === 0 || i === size - 1 || j === 0 || j === size - 1 || k === 0 || k === size - 1)
            border += a + b
        }
      }
    assert.equal(border, 0)
    density.push(d)
    heat.push(e)
  }
  assert.equal(heat.length, 48)
  assert.ok(heat[0] > heat[12] && heat[12] > heat[24] && heat[24] > 0)
  assert.ok(heat.slice(32).every((t) => t === 0))
  assert.ok(density.every((t) => t > 1000000))
  assert.ok(density.at(-1)! < density[0])
  tex.dispose()
  assert.throws(() => makePlume(new Uint8Array(16)), /dimensions/)
})

test('overdraw only scales the gas viewport, keeping its crop in bounds and its aspect stable', () => {
  for (const [w, h] of [
    [1, 1],
    [391, 813],
    [1279, 720],
    [2022, 1137],
    [2346, 980],
  ]) {
    assert.deepEqual(volumeViewport(w, h, 0), { width: w, height: h })
    let last = w * h
    for (let i = 1; i <= 128; i++) {
      const { width, height } = volumeViewport(w, h, i / 16)
      assert.ok(width > 0 && width <= w && height > 0 && height <= h)
      assert.ok(width * height <= last)
      assert.ok(Math.abs(width / w - height / h) <= 0.5 / w + 0.5 / h)
      last = width * height
    }
    if (w * h < 930000) assert.equal(last, w * h)
    else assert.ok(last > 925000 && last < 935000)
    assert.deepEqual(volumeViewport(w, h, 0.2), { width: w, height: h })
  }
})
test('close flames use cached voxel lighting, distant flames march the atlas and lighting priority is stable', () => {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500)
  const selection = new PlumeSelection()
  const dt = 1 / 60
  const burst = { x: 0, y: 0, z: -9, age: dt, seed: 0, volume: 0 }
  assert.equal(plumeWeight(46), 1)
  assert.equal(plumeWeight(58), 0.5)
  assert.equal(plumeWeight(70), 0)
  selection.update([burst], camera, dt, true)
  assert.equal(burst.volume, 1)
  camera.position.z = 100
  camera.updateMatrixWorld()
  for (let i = 0; i < 8; i++) {
    const old = burst.volume
    burst.age += dt
    selection.update([burst], camera, dt, true)
    assert.ok(burst.volume <= old && burst.volume >= old - 0.151)
  }
  assert.equal(burst.volume, 0)
  camera.position.z = 0
  camera.updateMatrixWorld()
  selection.update([burst], camera, dt, true)
  assert.ok(burst.volume > 0 && burst.volume < 0.16)
  selection.update([burst], camera, dt, false)
  assert.equal(burst.volume, 0)
})
test('a pileup never spends more than four lighting layers even when the view reverses', () => {
  const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 500)
  const selection = new PlumeSelection(),
    dt = 1 / 120
  const bursts = Array.from({ length: 12 }, (_, i) => ({
    x: 0,
    y: 0,
    z: (i % 2 === 0 ? -1 : 1) * (13 + i),
    age: dt,
    seed: i,
    volume: 0,
  }))
  for (let i = 0; i < 100; i++) {
    camera.rotation.y = i < 40 ? 0 : Math.PI
    camera.updateMatrixWorld()
    selection.update(bursts, camera, dt, true)
    const active = bursts.filter((p) => p.volume > 0)
    assert.ok(active.length <= plumeSlots)
    if (i === 0 || i === 99) {
      assert.equal(active.length, 4)
      assert.ok(active.every((p) => p.volume === 1 && (i === 0 ? p.z < 0 : p.z > 0)))
    }
    for (const p of bursts) p.age += dt
  }
})
