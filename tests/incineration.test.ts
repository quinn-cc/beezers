import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { Blasts } from '../src/client/render/blast.js'
import { Incineration } from '../src/client/render/incineration.js'
import type { Tank } from '../src/client/render/tank.js'
import { blockSchema, type Layout } from '../src/shared/content.js'
import { cast, randomSeed } from '../src/shared/geometry.js'
import type { GameEvent, Position } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { catalog, equip, game, place, step } from './fixture.js'

test('a shock-wave defeat snapshots the airborne victim, independent of respawn and packet timing', () => {
  const { a, b, g } = game()
  equip(g, a, 'shock-wave')
  place(b, 0, 4, Math.PI, 2)
  Object.assign(b, { grounded: false, vx: -21, vy: 5, vz: 7 })
  g.combat.fire(a)
  for (let i = 0; i < 30 && b.hp; i++) step(g, 1)
  const blast = g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)!
  assert.equal(blast.defeat, 'incinerate')
  assert.ok(b.vy > 0 && b.vy < 5)
  const velocity = { x: -21, y: b.vy, z: 7 }
  assert.deepEqual(blast.velocity, velocity)
  place(b, 55, -23)
  const packet = decode(encode(g.frame))
  assert.ok(packet.op === 'frame')
  assert.deepEqual(packet.frame.events.find((e) => e.kind === 'blast')?.velocity, velocity)
})

test('a capture wipe records motion before an Overthruster release relocates and stops the pilot', () => {
  const { g, b } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], size: [7, 8], height: 8 })] })
  equip(g, b, 'overthruster')
  Object.assign(b, { x: 0, z: 0, phaseX: 12, phaseZ: 0, vx: -25, vy: -5, vz: 1 })
  g.combat.eliminate(b, 'capture')
  const e = g.frame.events.find((e) => e.kind === 'blast')!
  assert.equal(e.x, 0)
  assert.deepEqual(e.velocity, { x: -25, y: -5, z: 1 })
  assert.equal(b.x, 12)
  assert.equal(b.vx, 0)
})

const event: GameEvent = { kind: 'blast', who: 'b', defeat: 'incinerate', x: 0, y: 0, z: 0 }
function smokeTest(map: Layout, at: GameEvent, reduced = true, low = false) {
  const body = new THREE.Group()
  const panel = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshBasicMaterial())
  panel.position.y = 1.3
  panel.userData.trace = 'hull'
  body.add(panel)
  const tank = {
    root: body,
    model: catalog.models.comet,
    pieces: new Map([[panel, [1]]]),
    belts: [],
  } as unknown as Tank
  const root = new THREE.Group()
  const burn = new Incineration(root, map)
  burn.burst(at, tank, low, reduced)
  panel.geometry.dispose()
  panel.material.dispose()
  const ash = root.children[0].children[1] as THREE.Points
  return { burn, root, ash: ash.geometry }
}

// Check the vertices of both sweeps. The GPU's interpolation is monotonic
// on each segment, so checking the segments also covers skipped frames.
function paths(ash: THREE.BufferGeometry, at: GameEvent) {
  const { position, launch, drift } = ash.attributes
  return Array.from({ length: ash.drawRange.count }, (_, i) => {
    const p = new THREE.Vector3().fromBufferAttribute(position, i).add(at)
    const v = new THREE.Vector3().fromBufferAttribute(launch, i)
    const t = launch.getW(i)
    assert.ok(t >= 0 && t < drift.getW(i))
    const hit = p.clone().addScaledVector(v, -Math.expm1(-3.8 * t) / 3.8)
    const end = new THREE.Vector3().fromBufferAttribute(drift, i).add(hit)
    return { p, v, hit, end }
  })
}

test('ash inherits forward, reversed and vertical motion before drag, including on Low and Reduced', (t) => {
  const { g } = game()
  const motion = { x: -22, y: 7, z: 4 }
  const run = (velocity?: Position) => {
    const random = t.mock.method(Math, 'random', randomSeed(74))
    const at = { ...event, velocity }
    const { burn, root, ash } = smokeTest(g.map, at)
    burn.update(0.8)
    const arcs = paths(ash, at)
    assert.equal(arcs.length, 340)
    burn.update(2.1)
    assert.equal(root.children.length, 0)
    burn.dispose()
    random.mock.restore()
    return arcs
  }
  const still = run()
  const moving = run(motion)
  for (const [i, flight] of moving.entries()) {
    assert.ok(flight.v.clone().sub(still[i].v).distanceTo(motion) < 1e-5)
    assert.ok(flight.hit.x < still[i].hit.x - 3.8)
    assert.ok(flight.end.y > still[i].end.y)
  }
  for (const low of [true, false]) {
    const { burn, ash } = smokeTest(g.map, { ...event, velocity: { x: 25, y: 0, z: 0 } }, false, low)
    burn.update(0.2)
    const n = low ? 1050 : 5200
    assert.ok(ash.drawRange.count > 0 && ash.drawRange.count < n)
    const first = ash.attributes.launch.getX(0)
    burn.update(0.65)
    assert.equal(ash.drawRange.count, n)
    assert.equal(ash.attributes.launch.getX(0), first)
    assert.ok(paths(ash, event).every(({ p, hit }) => hit.x > p.x + 3))
    burn.dispose()
  }
})

test('fast ash hits a thin wall, peels back, and stays below the overhang on its second sweep', () => {
  const wall = blockSchema.parse({ at: [4.5, 0], height: 12, size: [1, 40] })
  const roof = blockSchema.parse({ at: [0, 0], floor: 3, height: 1, size: [40, 40] })
  const { g } = game({}, { blocks: [wall, roof] })
  const at = { ...event, velocity: { x: 55, y: 0, z: 0 } }
  const { burn, ash } = smokeTest(g.map, at)
  burn.update(1)
  const arcs = paths(ash, at)
  assert.equal(arcs.length, 340)
  assert.ok(arcs.every(({ hit, end }) => hit.x > 3.98 && hit.x < 4 && end.x < hit.x && end.y < 3))
  assert.ok(arcs.some(({ end }) => end.y > 2.99))
  burn.dispose()
})

test('ash collides with the ground, ramps, world edges and both sides of the Apocalypse base', () => {
  const { g } = game()
  const ramp = blockSchema.parse({ kind: 'ramp', at: [0, 0], height: 4, size: [20, 20], yaw: 33 })
  const apoc = catalog.maps.apocalypse
  const down = { x: 0, y: -36, z: 0 }
  for (const [map, x, y, velocity] of [
    [g.map, 0, 2, down],
    [{ ...g.map, blocks: [ramp] }, 0, 4, down],
    [g.map, g.map.size[0] / 2 - 4, 0, { x: 45, y: 0, z: 0 }],
    [apoc, 103.5, 32, down],
    [apoc, 103.5, 24, { x: 0, y: 35, z: 0 }],
  ] satisfies [Layout, number, number, Position][]) {
    const at = { ...event, x, y, velocity }
    const { burn, ash } = smokeTest(map, at)
    burn.update(1)
    const arcs = paths(ash, at)
    assert.equal(arcs.length, 340)
    for (const { p, hit, end } of arcs) {
      assert.equal(cast(map, p, hit), null)
      assert.equal(cast(map, hit, end), null)
      assert.ok(cast(map, hit, hit.clone().addScaledVector(velocity, 0.001)))
    }
    burn.dispose()
  }
})

test('ordinary and low quality fragments and sparks inherit the 3D velocity of the exploded tank', (t) => {
  const { g } = game()
  for (const low of [false, true]) {
    const fragments = (velocity?: Position) => {
      const effect = new Blasts(new THREE.Group(), g.map)
      const random = t.mock.method(Math, 'random', randomSeed(375))
      const plan = { low, sparseParticles: low, softFlash: false, volumes: !low }
      effect.burst({ x: 0, y: 7, z: 0, velocity }, '#fff', plan)
      random.mock.restore()
      effect.update(0.04)
      const read = (m: THREE.InstancedMesh, start: number) =>
        Array.from({ length: m.count }, (_, i) =>
          new THREE.Vector3().fromArray(m.instanceMatrix.array, i * 16 + start),
        )
      return { pieces: read(effect.fragments, 12), sparks: read(effect.embers.mesh, 4) }
    }
    const base = fragments()
    assert.equal(base.pieces.length, low ? 6 : 56)
    assert.equal(base.sparks.length, low ? 14 : 216)
    for (const speed of [-12, 25, 52]) {
      const v = new THREE.Vector3(speed, -10, 6)
      const moving = fragments(v)
      for (const [i, p] of moving.pieces.entries())
        assert.ok(p.sub(base.pieces[i]).multiplyScalar(25).distanceTo(v) < 0.0001)
      for (const [i, p] of moving.sparks.entries()) assert.ok(p.sub(base.sparks[i]).distanceTo(v) < 0.0001)
    }
  }
})
