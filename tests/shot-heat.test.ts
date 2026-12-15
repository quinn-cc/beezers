import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { Bolts } from '../src/client/render/gpu/bolts.js'
import { Embers } from '../src/client/render/gpu/embers.js'
import { Flares } from '../src/client/render/gpu/flares.js'
import { Beams } from '../src/client/render/gpu/beams.js'
import { refractingSegments, WaveOptics, Waves } from '../src/client/render/gpu/waves.js'
import { blockSchema, flagSchema, type Layout } from '../src/shared/content.js'
import { shotTint } from '../src/shared/shots.js'
import { catalog, game, equip } from './fixture.js'

const flag = catalog.flags['super-bullet']
const noSmoke = () => assert.fail('unexpected smoke')
function setup(map: Partial<Layout> = {}) {
  const { g, a } = game({}, map)
  equip(g, a, flag.id)
  g.combat.fire(a)
  const q = g.frame.shots[0]
  Object.assign(q, { y: 6, z: -10, pitch: 0, yaw: 0, x: 0 })
  const sparks = new Embers(g.map)
  const bolts = new Bolts(sparks)
  const tint = shotTint(g.catalog, q.team, q.flag)
  return { g, a, q, sparks, bolts, tint }
}

test('bolt spark rates and optics remain optional, bounded, and reusable on a new flag', () => {
  const accepts = (visual: unknown, kind = 'bolt') =>
    flagSchema.safeParse({
      ...flag,
      id: 'example',
      code: 'XQ',
      shot: { kind, visual },
    }).success
  assert(accepts({ body: 'orb', sparks: 160, refraction: 1 }))
  assert(accepts({ sparks: 0, refraction: 0 }))
  assert(accepts({ refraction: 1 }, 'beam'))
  for (const sparks of [-1, 0.5, 161, Infinity]) assert(!accepts({ sparks }))
  for (const kind of ['pod', 'wave', 'beam']) assert(!accepts({ sparks: 1 }, kind))
  for (const kind of ['pod', 'wave']) assert(!accepts({ refraction: 0.25 }, kind))
  for (const refraction of [-0.01, 1.1]) assert(!accepts({ refraction }))
})

test('spark positions, color and remaining life stay consistent at 30 to 240 Hz', () => {
  const sample = (hz: number) => {
    const { q, sparks, bolts, tint } = setup()
    const dt = 1 / hz
    for (let i = 0; i <= hz / 2; i++) {
      const age = i / hz,
        step = i ? dt : 0
      q.z = 5 - q.speed * age
      q.life = q.maxLife - age
      bolts.begin(step)
      bolts.add(q, flag.shot, tint, false, noSmoke)
      bolts.end()
      sparks.update(step)
    }
    const m = sparks.mesh
    const paint = new THREE.Color(tint)
    assert(m.count >= 8 && m.count <= 17)
    const state = []
    for (let i = 0; i < m.count; i++) {
      const b = m.instanceMatrix.array.slice(i * 16, i * 16 + 16)
      assert.equal(new THREE.Color().fromArray(b, 13).getHex(), paint.getHex())
      // The GPU uses a local clock that sleeps between effects.
      b[3] = Math.fround(m.material.uniforms.seconds.value) - b[3]
      assert(b[3] >= 0 && b[3] < b[7])
      state.push(...b)
    }
    sparks.update(0.21)
    assert.equal(m.count, 0)
    return state
  }
  const standard = sample(60)
  for (const hz of [30, 48, 90, 120, 144, 240]) {
    const result = sample(hz)
    assert.equal(result.length, standard.length)
    result.forEach((value, i) =>
      assert(Math.abs(value - standard[i]) < 0.00002, 'divergence at ' + hz + ' Hz'),
    )
  }
})

test('no spark spray through cover or across a warp, bounce or paused frame', () => {
  const block = blockSchema.parse({ at: [0, -10], size: [12, 10], height: 9 })
  const { q, sparks, bolts, tint } = setup({ blocks: [block] })
  const step = (dt: number, reduced = false) => {
    q.life -= dt
    bolts.begin(dt)
    bolts.add(q, flag.shot, tint, reduced, noSmoke)
    bolts.end()
    sparks.update(dt)
    return sparks.mesh.count
  }
  assert.equal(step(0.04), 0)
  q.z = -25
  q.gateCd = 0.3
  assert.equal(step(0.04), 0)
  q.bounces--
  assert.equal(step(0.04), 0)
  assert.equal(step(0), 0)
  assert.equal(step(0.04, true), 0)
  q.zoned = true
  assert.equal(step(0.04), 0)
  assert.equal(bolts.refraction[0], 0)
  q.zoned = false
  assert(step(0.05) > 0)
  const n = sparks.mesh.count
  assert.equal(step(0), n)
  sparks.update(0.5)
  assert(step(0.5) <= 8)
  sparks.update(0.5)
  bolts.begin(0.1)
  bolts.add(q, undefined, tint, false, noSmoke)
  assert.equal(sparks.mesh.count, 0)
  assert.equal(bolts.refraction[0], 0)
  sparks.burst(q, false)
  assert.equal(sparks.mesh.instanceMatrix.array[13], -1, 'reused explosion spark kept a paint tint')
})

test('screen lenses prioritize visible large shots and preserve beam slots', () => {
  const { q, g, a, bolts, tint } = setup()
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 800)
  camera.position.set(0, q.y, 0)
  camera.updateMatrixWorld()
  const optics = new WaveOptics(),
    waves = new Waves(g),
    beams = new Beams()
  const u = optics.uniforms
  const bind = (reduced = false) => optics.bind(waves, camera, reduced, beams, bolts)
  bolts.begin(0.016)
  for (const [x, z] of [
    [0, 3],
    [0, -0.2],
    [0, -740],
    [96, -20],
    [0, 0],
  ]) {
    bolts.add({ ...q, x, z }, flag.shot, tint, false, noSmoke)
  }
  assert.equal(bind(), false)
  for (const depth of [31, 14, 24, 9, 7, 18, 12])
    bolts.add({ ...q, z: -depth }, flag.shot, tint, false, noSmoke)
  bolts.end()
  assert(bind())
  assert.equal(u.tubeCount.value, refractingSegments)
  const distances = () =>
    u.tubeStart.value
      .filter((p) => p.w < 0)
      .map((p) => -p.z)
      .sort((a, b) => a - b)
  assert.deepEqual(distances(), [7, 9, 12, 14])
  beams.add(
    { kind: 'beam', info: 'thief', team: a.team, who: a.id, x: -2, y: 6, z: -8, end: { x: 2, y: 6, z: -8 } },
    catalog,
  )
  beams.update(0.04, false, a.id, camera.position)
  assert(bind())
  assert.equal(u.tubeCount.value, refractingSegments)
  assert(u.tubeStart.value[0].w > 0)
  assert.deepEqual(distances(), [7, 9, 12])
  assert(!bind(true))
  assert.equal(u.tubeCount.value, 0)
  bolts.begin(0.016)
  beams.update(0.42, false)
  beams.update(0, false)
  assert.equal(bind(), false)
})

test('glowing debris shares the flare budget and clears at the next frame', () => {
  const lights = new Flares()
  const at = new THREE.Vector3(4, 2, 1),
    side = new THREE.Vector3(1, 0, 0)
  lights.begin(0.013, false)
  lights.afterglow(at, side, 0.8, 0.9)
  lights.end()
  assert.equal(lights.mesh.count, 1)
  const buffer = lights.mesh.instanceMatrix.array
  assert.equal(buffer[13], 2)
  assert.equal(buffer[0], 3)
  assert.equal(buffer[4], 2)
  assert.equal(lights.lightCount, 1)
  const hot = buffer[12]
  const strength = lights.lights[0].gain
  lights.begin(0.013, false)
  lights.afterglow(at, side, 0.8, 0.5)
  assert(buffer[12] < hot && lights.lights[0].gain < strength)
  for (let i = 0; i < 600; i++) lights.afterglow(at, side, 0.8, 0.8)
  assert.equal(lights.mesh.count, lights.mesh.instanceMatrix.count)
  assert.equal(lights.lightCount, 36)
  lights.begin(0.013, false)
  lights.end()
  assert.equal(lights.mesh.count, 0)
  assert.equal(lights.lightCount, 0)
})
