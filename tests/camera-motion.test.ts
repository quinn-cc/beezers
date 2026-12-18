import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { fieldCamera } from '../src/client/render/camera.js'
import { CameraShutter } from '../src/client/render/gpu/camera-motion.js'
import { game } from './fixture.js'

test('depth reprojection returns the real previous screen coordinate on a banked turn', () => {
  const { a } = game()
  const shutter = new CameraShutter()
  a.vz = -25
  const camera = fieldCamera(16 / 9, 41)
  camera.position.set(-110, 3, 52)
  camera.rotation.set(0.06, 0.23, 0.17, 'YXZ')
  camera.updateMatrixWorld()
  const pole = new THREE.Vector3(-114, 2, 20)
  const start = pole.clone().project(camera)
  shutter.update(camera, a, 1 / 60, 0.1)
  assert.equal(shutter.uniforms.shutter.value, 0)
  camera.position.z -= 0.4
  camera.rotation.y -= 0.021
  camera.updateMatrixWorld()
  shutter.update(camera, a, 1 / 60, 0.1)
  const prior = pole.clone().project(camera).applyMatrix4(shutter.uniforms.previousClip.value)
  assert.ok(start.distanceTo(prior) < 1e-10)
  assert.equal(shutter.uniforms.shutter.value, 0.1)
  camera.position.z -= 0.8
  camera.updateMatrixWorld()
  shutter.update(camera, a, 1 / 30, 0.1)
  assert.equal(shutter.uniforms.shutter.value, 0.05)
})

test('stops, disabled effects, cuts, respawns, zoom and frame stalls leave no exposure', () => {
  const { a } = game()
  const shutter = new CameraShutter()
  const camera = new THREE.PerspectiveCamera()
  a.spin = 1
  const pose = (dt = 1 / 60, amount = 0.1) => {
    camera.rotation.y += 0.015
    camera.updateMatrixWorld()
    shutter.update(camera, a, dt, amount)
    return shutter.uniforms.shutter.value
  }
  assert.equal(pose(), 0)
  assert.ok(pose() > 0)
  a.spin = 0
  assert.equal(pose(), 0)
  a.spin = 1
  assert.equal(pose(0.13), 0)
  assert.equal(pose(1 / 60, 0), 0)
  assert.equal(pose(), 0)
  assert.ok(pose() > 0)
  camera.zoom = 2
  camera.updateProjectionMatrix()
  assert.equal(pose(), 0)
  camera.position.x += 30
  assert.equal(pose(), 0)
  a.gateCd = 1
  assert.equal(pose(), 0)
  a.id = 'new'
  assert.equal(pose(), 0)
  a.hp = 0
  assert.equal(pose(), 0)
  a.hp = 1
  assert.equal(pose(), 0)
  assert.ok(pose() > 0)
  shutter.update(camera, a, 1 / 60, 0.1)
  assert.equal(shutter.uniforms.shutter.value, 0)
})
