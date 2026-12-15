import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { game } from './fixture.js'
import { WindowViews, mirrorCamera } from '../src/client/render/gpu/glass.js'
import { fixtureUniforms } from '../src/client/render/gpu/light-grid.js'
import { Sconces, sconceMount } from '../src/client/render/gpu/sconces.js'
import type { RenderPlan } from '../src/client/render/gpu/profile.js'
import { blockSchema } from '../src/shared/content.js'

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} does not match ${b}`)

test('the reflected frustum follows the eye across a rotated window and clips the wall', () => {
  const camera = new THREE.PerspectiveCamera()
  for (const angle of [0, 0.68, 1.57, Math.PI]) {
    const normal = v(Math.sin(angle), 0, Math.cos(angle))
    const right = v().crossVectors(normal, v(0, 1, 0))
    const face = { right, normal, plane: 2, left: -3, rightEdge: 4, bottom: 0.5, top: 4 }
    for (const u of [-9, 0, 4.33]) {
      const point = (u: number, h: number, t: number) =>
        normal
          .clone()
          .multiplyScalar(2 + t)
          .addScaledVector(right, u)
          .setY(h)
      const eye = point(u, 1.73, 6.78)
      mirrorCamera(camera, eye, face)
      near(camera.position.distanceTo(point(u, 1.73, -6.78)), 0)
      for (const x of [face.left, face.rightEdge]) {
        const corner = point(x, face.top, 0).project(camera)
        near(corner.x, x === face.left ? -1 : 1)
        near(corner.y, 1)
        assert.ok(corner.z < -1)
        const aboveWall = point(x, face.bottom, 0.24).project(camera)
        assert.ok(aboveWall.z > -1)
      }
      const object = point(0.2, 1.6, 6.78)
      const reflection = object.clone().lerp(camera.position, 0.5).project(camera)
      const expected = object.clone().project(camera)
      near(reflection.x, expected.x)
      near(reflection.y, expected.y)
      near(expected.unproject(camera).distanceTo(object), 0)
    }
  }
})
test('windows share targets, skip occluded surfaces and restore the primary render state on failure', () => {
  const field = new WindowViews()
  const eye = new THREE.PerspectiveCamera(68, 1.8, 0.1, 1400)
  eye.position.set(0, 2, 13)
  eye.updateMatrixWorld()
  for (const x of [-2, 2]) field.register(v(x, 2, 0), v(0, 0, 1), 2)
  const { g } = game()
  const main = new THREE.WebGLRenderTarget(80, 54)
  let current = main
  const shadowMap = { autoUpdate: true, needsUpdate: true }
  const renderer = {
    getRenderTarget: () => current,
    setRenderTarget: (t: THREE.WebGLRenderTarget) => {
      current = t
    },
    shadowMap,
  } as unknown as THREE.WebGLRenderer
  const plan = { hdr: true, high: true, ultra: true } as RenderPlan
  let rendered = 0,
    disposed = 0
  assert.equal(
    field.draw(renderer, eye, plan, g.map, () => {
      rendered++
      assert.ok(!shadowMap.autoUpdate && !shadowMap.needsUpdate)
      assert.notEqual(current, main)
      current.addEventListener('dispose', () => disposed++)
    }),
    1,
  )
  assert.equal(current, main)
  assert.equal(rendered, 1)
  assert.throws(
    () =>
      field.draw(renderer, eye, plan, g.map, () => {
        throw Error('cancel')
      }),
    /cancel/,
  )
  assert.deepEqual(shadowMap, { autoUpdate: true, needsUpdate: true })
  assert.equal(current, main)
  g.map.blocks = [blockSchema.parse({ at: [0, 6], size: [12, 2], height: 8 })]
  assert.equal(
    field.draw(renderer, eye, plan, g.map, () => assert.fail()),
    0,
  )
  g.map.blocks = []
  eye.position.z = 100
  assert.equal(
    field.draw(renderer, eye, plan, g.map, () => assert.fail()),
    0,
  )
  eye.position.z = 13
  assert.equal(
    field.draw(renderer, eye, { ...plan, hdr: false }, g.map, () => assert.fail()),
    0,
  )
  assert.equal(disposed, 1)
  field.dispose()
  main.dispose()
})
test('the static grid reconstructs both exact bulb positions and local wall directions from the door transform', () => {
  const { g } = game()
  const lamps = new Sconces()
  const normals: THREE.Vector3[] = []
  const doors: THREE.Matrix4[] = []
  for (const angle of [0, 0.68, Math.PI / 2, Math.PI]) {
    const transform = new THREE.Matrix4()
      .makeRotationY(angle)
      .scale(v(2, 2.5, 3))
      .setPosition(3, 4, -1)
    const facing = v(0, 0, 1).transformDirection(transform)
    lamps.register(transform, facing)
    doors.push(transform)
    normals.push(facing)
  }
  lamps.update(g.map, true)
  const dim = fixtureUniforms.fixtureDimensions.value
  const texture = fixtureUniforms.fixtureAtlas.value!
  const data = texture.image.data as unknown as Float32Array
  for (const [i, door] of doors.entries()) {
    const start = 4 * dim.x * dim.y + i * 8
    const [x, y, z, power, nx, nz, half, falloff] = data.slice(start, start + 8)
    near(nx, normals[i].x)
    near(nz, normals[i].z)
    assert.ok(power > 0 && falloff > 0)
    for (const sign of [-1, 1]) {
      const mount = v(sign * sconceMount.x, sconceMount.y, sconceMount.z).applyMatrix4(door)
      near(mount.x, x + sign * nz * half)
      near(mount.y, y)
      near(mount.z, z - sign * nx * half)
    }
  }
  lamps.dispose()
  assert.equal(fixtureUniforms.fixtureAtlas.value, null)
})
test('extreme overlapping fixture counts stay within the fragment lookup limit', () => {
  const { g } = game()
  const lamps = new Sconces()
  for (let i = 0; i < 200; i++) lamps.register(new THREE.Matrix4().makeScale(2, 2, 2), v(0, 0, 1))
  lamps.update(g.map, true)
  assert.equal(lamps.count, 400)
  const { x, y } = fixtureUniforms.fixtureDimensions.value
  const data = fixtureUniforms.fixtureAtlas.value!.image.data as unknown as Float32Array
  const address = Math.floor(x / 2) + x * Math.floor(y / 2)
  assert.equal(data[address * 4 + 1], 12)
  lamps.dispose()
})
test('the static grid retains all lamps beyond the old cutoff and clips each mounting wall', () => {
  const lamps = new Sconces()
  const { g } = game()
  for (let i = -4; i <= 4; i++)
    lamps.register(new THREE.Matrix4().makeScale(2, 2, 2).setPosition(i * 10, 2, 0), v(0, 0, 1))
  const at = (x: number, z: number) => {
    const { fixtureAtlas, fixtureDimensions } = fixtureUniforms
    const table = fixtureAtlas.value!.image.data as unknown as Float32Array
    const dim = fixtureDimensions.value
    const address = Math.floor(x * dim.z + dim.x * 0.5) + dim.x * Math.floor(z * dim.z + dim.y * 0.5)
    const first = 4 * table[4 * address],
      n = table[4 * address + 1]
    return Array.from(table.slice(first, first + n), (v) => table[v * 4])
  }
  lamps.update(g.map, true)
  assert.equal(lamps.count, 18)
  assert.ok(lamps.population > 1 && lamps.population <= 12)
  for (let i = -4; i <= 4; i++) {
    assert.ok(at(i * 10, 0).includes(i * 10))
    assert.equal(at(i * 10, -11).length, 0)
  }
  const before = fixtureUniforms.fixtureAtlas.value
  lamps.update(g.map, true)
  assert.equal(fixtureUniforms.fixtureAtlas.value, before)
  lamps.update(g.map, false)
  assert.equal(fixtureUniforms.fixtureAtlas.value, null)
  lamps.dispose()
})
