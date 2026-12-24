import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { MeltDown, meltSurface, pourPool } from '../src/client/render/melt.js'
import type { Tank } from '../src/client/render/tank.js'
import { blockSchema } from '../src/shared/content.js'
import { support, world } from '../src/shared/geometry.js'
import type { GameEvent } from '../src/shared/types.js'
import { backstop, catalog, game, equip } from './fixture.js'

test('laser penetration and a reflected self-hit all carry the molten defeat', () => {
  const { g, a, b } = game({}, backstop)
  const other = g.add('next', 'Second', b.team, 'osprey')
  Object.assign(other, { x: b.x, y: b.y, z: b.z - 15, team: b.team, protected: 0 })
  equip(g, a, 'laser')
  g.combat.fire(a)
  const deaths = g.frame.events.filter((e) => e.kind === 'blast')
  assert.deepEqual(
    deaths.map((e) => e.who),
    [b.id, other.id, a.id],
  )
  assert.ok(deaths.every((e) => e.defeat === 'melt'))
  assert.deepEqual(
    Object.values(catalog.flags)
      .filter((f) => f.shot.defeat === 'melt')
      .map((f) => f.id),
    ['laser'],
  )
})

test('molten metal lands at the first surface below the defeat and follows the gradient of a rotated ramp', () => {
  const ramp = blockSchema.parse({ kind: 'ramp', at: [3, 1], size: [12, 20], height: 9, yaw: 63 })
  const { g } = game({}, { blocks: [ramp] })
  const at = { ...world(0, 0, ramp), y: 24.1 }
  const plane = meltSurface(g.map, at)
  assert.ok(Math.abs(plane.y - 4.5) < 1e-6)
  assert.ok(Math.abs(plane.fall - 2) < 1e-6)
  assert.ok(Math.abs(Math.hypot(plane.gx, plane.gz) - 0.45) < 1e-6)
  for (const low of [true, false]) {
    const pool = pourPool(g.map, at, 1, 2, low)
    const pos = pool.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) - plane.gx * 0.47,
        z = pos.getZ(i) - plane.gz * 0.47
      const y = plane.y + plane.gx * x + plane.gz * z
      assert.ok(Math.abs(y - support(g.map, { x: at.x + x, z: at.z + z, y: y + 0.05 })) < 1e-5)
    }
    pool.dispose()
  }
})

test('the molten pool clips at ledges, side walls and map boundaries', () => {
  const wall = blockSchema.parse({ at: [1.1, 0], size: [1, 20], height: 8 })
  const deck = blockSchema.parse({ at: [-3.4, 0], size: [8, 20], height: 8 })
  for (const blocks of [[wall], [deck], []]) {
    const { g } = game({}, { blocks })
    const edge = blocks.length === 0
    const p = { x: edge ? g.map.size[0] * 0.5 - 0.6 : 0, y: blocks[0] === deck ? 8 : 0, z: 0 }
    const mesh = pourPool(g.map, p, 1.55, 0.7, false)
    mesh.computeBoundingBox()
    assert.ok(mesh.boundingBox!.max.x <= 0.601)
    assert.ok(mesh.boundingBox!.min.x < -2)
    mesh.dispose()
  }
})

function mockHull() {
  const root = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshBasicMaterial())
  mesh.position.y = 1.5
  mesh.userData.trace = 'hull'
  root.add(mesh)
  const tank = {
    root,
    model: catalog.models.comet,
    pieces: new Map([[mesh, [1]]]),
    belts: [],
  } as unknown as Tank
  return { tank, mesh }
}
const defeat: GameEvent = { kind: 'blast', who: 'driver', defeat: 'melt', x: 0, y: 0, z: 0 }

test('a laser victim heats in place, drips, collapses, leaves a pool and frees only its own buffers', () => {
  const { tank, mesh } = mockHull()
  const { g } = game()
  const root = new THREE.Group(),
    effect = new MeltDown(root, g.map)
  let steam = 0,
    geometry = 0,
    material = 0,
    original = 0
  mesh.geometry.addEventListener('dispose', () => original++)
  const update = (seconds: number) => effect.update(seconds, () => steam++)
  effect.burst(defeat, tank, false, false)
  const [shell, pool, beads] = root.children[0].children as THREE.Mesh<
    THREE.BufferGeometry,
    THREE.ShaderMaterial
  >[]
  for (const m of [shell, pool, beads]) {
    assert.ok(m.geometry.userData.transient)
    m.geometry.addEventListener('dispose', () => geometry++)
  }
  shell.material.addEventListener('dispose', () => material++)
  assert.ok(shell.visible && !pool.visible && !beads.visible)
  const center = shell.geometry.attributes.position.getY(0)
  mesh.position.y = 120
  update(0.26)
  assert.ok(shell.visible && beads.visible && !pool.visible)
  assert.equal(shell.geometry.attributes.position.getY(0), center)
  update(0.2)
  assert.ok(shell.visible && beads.visible && pool.visible && steam > 0)
  update(1.42)
  assert.ok(!shell.visible && !beads.visible && pool.visible)
  update(3.35)
  assert.equal(root.children.length, 1)
  update(0.11)
  assert.equal(root.children.length, 0)
  effect.dispose()
  assert.deepEqual([geometry, material, original], [3, 1, 0])
  mesh.geometry.dispose()
  mesh.material.dispose()
})

test('falling defeats delay the pool until landing and reduced effects limit simultaneous melts', () => {
  const { tank, mesh } = mockHull()
  const { g } = game()
  const root = new THREE.Group(),
    effect = new MeltDown(root, g.map)
  for (let i = 0; i < 6; i++) effect.burst({ ...defeat, y: 19.6 }, tank, true, true)
  assert.equal(root.children.length, 3)
  effect.update(1.82, () => assert.fail('unwanted smoke'))
  const [shell, pool] = root.children[0].children
  assert.ok(shell.visible && !pool.visible)
  effect.update(0.44, () => assert.fail('unwanted smoke'))
  assert.ok(shell.visible && pool.visible)
  effect.dispose()
  assert.equal(root.children.length, 0)
  mesh.geometry.dispose()
  mesh.material.dispose()
})
