import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { fieldCamera } from '../src/client/render/camera.js'
import { catalog } from './fixture.js'
import { ExitView, GateViews, gateSlots } from '../src/client/render/gateways.js'
import { gateHeight, halfGate, gateSide } from '../src/shared/layout.js'
import { world, travelGate, local } from '../src/shared/geometry.js'
import type { Gate } from '../src/shared/content.js'

function point(gate: Gate, x: number, y: number, z: number) {
  const p = world(x, z, gate)
  return new Vector3(p.x, (gate.floor ?? 0) + y, p.z)
}
function close(a: number, b: number) {
  assert.ok(Math.abs(a - b) < 1e-6, `Expected ${b} but received ${a}`)
}
test('each enterable teleporter face projects the exact destination plane from either side', () => {
  for (const map of Object.values(catalog.maps))
    for (const pair of map.gates)
      for (let i = 0; i < 2; i++) {
        const a = pair[i],
          b = a.loop ? a : pair[1 - i]
        const view = new ExitView(a, b)
        const { half, rise, center } = view.shape
        for (const side of [-1, 1] as const) {
          const camera = point(a, half * 0.43, 2.2, side * 21)
          const result = view.project(camera, 1800)
          const out = b.exit ? gateSide(b.exit) : side
          const permitted = !a.entry || gateSide(a.entry) === side
          assert.equal(result, permitted ? side : 0)
          if (!permitted) continue
          for (const x of [-0.68, 0, 0.7])
            for (const y of [-0.61, 0, 0.54]) {
              const h = center + y * rise
              const transit = travelGate(
                { ...map, gates: [pair] },
                point(a, x * half, h, side),
                point(a, x * half, h, -side),
                0,
              )
              assert.ok(transit)
              assert.equal(transit.exit, b)
              const localExit = local(transit.next, b)
              const destination = point(b, localExit.x, transit.next.y - (b.floor ?? 0), 0)
              const ndc = destination.clone().project(view.eye)
              close(ndc.x, side * x)
              close(ndc.y, y)
              const depth = view.frustum.planes[5]
              assert.ok(depth.distanceToPoint(destination) < 0)
              assert.ok(
                view.frustum.containsPoint(
                  point(b, localExit.x, transit.next.y - (b.floor ?? 0), out * 0.078),
                ),
              )
              assert.ok(
                !view.frustum.containsPoint(
                  point(b, localExit.x, transit.next.y - (b.floor ?? 0), -out * 0.078),
                ),
              )
            }
          close(Math.abs(local(view.eye.position, b).z), (21 * halfGate(b)) / halfGate(a))
          close(view.eye.position.y - (b.floor ?? 0), (2.2 * gateHeight(b)) / gateHeight(a))
          assert.equal(view.project(point(a, 0, 2, 0), 1800), 0)
        }
      }
})
test('visibility and view slots are bounded and invalidated as the eye turns', () => {
  const map = { ...catalog.maps.windward, blocks: [] }
  const gates = new GateViews()
  const [a, b] = map.gates[0]
  const camera = fieldCamera(2, 60)
  for (let i = 0; i < gateSlots + 2; i++) gates.add({ ...a, at: [0, -8 - i * 10], yaw: 0 }, b, '#bbbbff')
  camera.position.set(0, 2, 0)
  camera.updateMatrixWorld()
  gates.update(camera, 720, 3, map)
  assert.equal(gates.active.length, gateSlots)
  const first = gates.active[0]
  assert.equal(first.entry.at[1], -8)
  assert.equal(first.state.x, 1)
  camera.rotation.y = Math.PI
  camera.updateMatrixWorld()
  gates.update(camera, 720, 5, map)
  assert.equal(gates.active.length, 0)
  assert.equal(first.state.x, 0)
  gates.dispose()
})
