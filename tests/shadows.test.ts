import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { defaultPrefs } from '../src/client/profile.js'
import { fieldCamera } from '../src/client/render/camera.js'
import { Cascades } from '../src/client/render/gpu/cascades.js'
import { renderPlan } from '../src/client/render/gpu/profile.js'
import { contactOpacity } from '../src/client/render/shapes.js'
import { apocalypse } from '../src/shared/apocalypse.js'
import type { Layout } from '../src/shared/content.js'
import { catalog } from './fixture.js'

const adapter = {
  name: 'Test',
  software: false,
  discrete: true,
  hdr: true,
  tracing: true,
  samples: 4,
  colorSamples: 4,
  pressure: 0,
  maxTexture: 8192,
}
function rig(map: Layout) {
  const scene = new THREE.Scene()
  const eye = fieldCamera()
  eye.position.y = 2
  const sun = new Cascades(scene, map)
  const near = sun.close.light
  const far = sun.far
  function update(quality: 'low' | 'medium' | 'high' | 'ultra' = 'high') {
    sun.update(eye, renderPlan(adapter, { ...defaultPrefs(catalog), quality }))
    scene.updateMatrixWorld()
    near.shadow.updateMatrices(near)
    if (far.parent) far.shadow.updateMatrices(far)
  }
  return { scene, eye, sun, near, far, update }
}

test('a low sun retains off-screen casters and remote ground inside the local shadow footprint', () => {
  const { sun, eye, near, far, update } = rig(catalog.maps.apocalypse)
  const direction = sun.close.direction
  const forward = direction.clone().setY(0).normalize()
  eye.lookAt(eye.position.clone().add(forward))
  update()
  // The first ray extends well beyond the previous 194 m light position.
  // The second receiver itself used to be behind the local light camera.
  for (const [distance, ray] of [
    [0, 345],
    [250, 120],
  ]) {
    const receiver = forward.clone().multiplyScalar(distance)
    const caster = receiver.clone().addScaledVector(direction, ray)
    for (const light of [near, far]) {
      const a = receiver.clone().project(light.shadow.camera)
      const b = caster.clone().project(light.shadow.camera)
      assert.ok(Math.abs(a.z) < 1 && Math.abs(b.z) < 1 && b.z < a.z)
      assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9)
      assert.ok(Math.max(Math.abs(a.x), Math.abs(a.y)) < 0.74)
    }
  }
})

test('both cascades span the same arena depth and the remote filter clears every map corner', () => {
  const imported = apocalypse()
  let highest = 0
  for (const face of imported.faces) for (const p of face.vertices) highest = Math.max(highest, p[1])
  const maps = Object.values(catalog.maps)
  const base = catalog.maps.windward
  for (const sunElevation of [10, 80])
    maps.push({
      ...base,
      size: [1000, 1000],
      blocks: [{ ...base.blocks[0], floor: 120, height: 120 }],
      style: { ...base.style, sunAzimuth: 45, sunElevation },
    })
  for (const map of maps) {
    const { eye, near, far, update } = rig(map)
    const [w, d] = map.size
    const top = map.surface ? highest : Math.max(0, ...map.blocks.map((b) => b.floor + b.height))
    eye.position.set(0.42 * w, 38, -0.37 * d)
    update()
    for (const x of [-w / 2, w / 2])
      for (const z of [-d / 2, d / 2])
        for (const y of [0, top]) {
          const p = new THREE.Vector3(x, y, z)
          const a = p.clone().project(near.shadow.camera)
          const b = p.project(far.shadow.camera)
          assert.ok(Math.abs(a.z - b.z) < 1e-9, map.id)
          assert.ok(Math.max(Math.abs(b.x), Math.abs(b.y), Math.abs(b.z)) < 0.96, map.id)
        }
  }
})

test('detailed shadows reach 155 m across the main view and snap independently on both axes', () => {
  for (const map of Object.values(catalog.maps)) {
    const { eye, near, update } = rig(map)
    for (let i = 0; i < 16; i++) {
      eye.rotation.y = (i * Math.PI) / 8
      update('medium')
      const view = near.shadow.camera
      for (const angle of [-0.6, 0, 0.6]) {
        const yaw = eye.rotation.y + angle
        const p = new THREE.Vector3(-155 * Math.sin(yaw), 0, -155 * Math.cos(yaw)).project(view)
        assert.ok(Math.max(Math.abs(p.x), Math.abs(p.y)) < 0.74, map.id)
      }
      const center = new THREE.Vector3().project(view)
      for (const axis of ['x', 'y'] as const) {
        const texel = (center[axis] * near.shadow.mapSize[axis]) / 2
        assert.ok(Math.abs(texel - Math.round(texel)) < 1e-7, map.id)
      }
    }
  }
})

test('preset switches respect the shadow budget and Low releases both texture maps', () => {
  const { scene, near, far, update } = rig(catalog.maps.apocalypse)
  update('medium')
  assert.equal(near.shadow.mapSize.x, 2048)
  assert.equal(far.shadow.mapSize.x, 2048)
  for (const light of [near, far]) light.shadow.map = new THREE.WebGLRenderTarget(1, 1)
  update('low')
  assert.equal(near.shadow.map, null)
  assert.equal(far.shadow.map, null)
  assert.equal(far.parent, null)
  update('high')
  assert.ok(scene.children.includes(far))
  assert.equal(near.shadow.mapSize.x, 4096)
  assert.equal(far.shadow.mapSize.x, 3072)
  update('ultra')
  assert.equal(far.shadow.mapSize.x, 4096)
})

test('tank contact shading survives the old cutoff and fades smoothly with apparent size and lift', () => {
  const close = contactOpacity(0, 4, 1)
  assert.equal(contactOpacity(0, 180, 1), close)
  assert.equal(contactOpacity(0, 540, 3), close)
  assert.ok(contactOpacity(5, 180, 1) < close)
  let previous = close
  for (let distance = 221; distance <= 520; distance++) {
    const opacity = contactOpacity(0, distance, 1)
    assert.ok(opacity < previous && previous - opacity < 0.004)
    previous = opacity
  }
  assert.equal(previous, 0)
})
