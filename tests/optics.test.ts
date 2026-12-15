import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { DEG } from '../src/shared/geometry.js'
import { cockpitFov, cockpitZoom } from '../src/shared/vision.js'

function lens(aspect: number, zoom = 1) {
  const cam = new PerspectiveCamera(cockpitFov(aspect), aspect, 0.065, 1800)
  cam.zoom = zoom
  cam.updateProjectionMatrix()
  const [x, , , , , y] = cam.projectionMatrix.elements
  return { h: (2 * Math.atan(1 / x)) / DEG, v: (2 * Math.atan(1 / y)) / DEG }
}
test('the driver gets a horizontal 60° view through 16:9, with more peripheral vision beyond it', () => {
  for (const aspect of [9 / 19, 1, 4 / 3, 16 / 10, 16 / 9]) {
    assert.ok(Math.abs(lens(aspect).h - 60) < 1e-6)
    assert.ok(Math.abs(lens(aspect, cockpitZoom(1, 'binoculars')).h - 15) < 1e-6)
  }
  for (const zoom of [1, cockpitZoom(1, 'binoculars')]) {
    const a = lens(16 / 9, zoom),
      b = lens(21 / 9, zoom),
      c = lens(32 / 9, zoom)
    assert.ok(a.h < b.h && b.h < c.h)
    assert.equal(a.v, b.v)
    assert.equal(b.v, c.v)
  }
})
test('zoom takes one-degree steps with no drift and a 15° binocular toggle', () => {
  let z = 1
  for (let i = 0; i < 100; i++) {
    z = cockpitZoom(z, 'zoomIn')
    assert.ok(Math.abs(lens(16 / 9, z).h - Math.max(15, 59 - i)) < 1e-6)
  }
  assert.equal(cockpitZoom(z, 'binoculars'), 1)
  assert.equal(cockpitZoom(z, 'zoomReset'), 1)
  assert.equal(cockpitZoom(cockpitZoom(z, 'zoomOut'), 'binoculars'), z)
  for (let i = 0; i < 100; i++) z = cockpitZoom(z, 'zoomOut')
  assert.equal(z, 1)
})
