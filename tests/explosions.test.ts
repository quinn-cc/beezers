import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { game, equip } from './fixture.js'
import { cascadeTime, cascadeTicks, cascadeProgress } from '../src/shared/shots.js'
import { HZ } from '../src/shared/types.js'
import { EntryFlashes } from '../src/client/render/gpu/flight-art.js'
import { Rings } from '../src/client/render/gpu/rings.js'
import { blockSchema } from '../src/shared/content.js'
import { randomSeed } from '../src/shared/geometry.js'
import { Waves, WaveOptics } from '../src/client/render/gpu/waves.js'
import { SparkArc, sparkPoint, Embers } from '../src/client/render/gpu/embers.js'
import { maxBursts, Lamps } from '../src/client/render/gpu/lamps.js'
import { PlumeFrame } from '../src/client/render/gpu/fire.js'
import { PlumeSelection } from '../src/client/render/gpu/plume-selection.js'

const origin = { x: 0, y: 2, z: -3 }
const blast = { kind: 'blast' as const, who: 'a', ...origin }
test('all visible explosions are marched, including remote and overlapping clouds without cached lighting', () => {
  const { g } = game()
  const camera = new THREE.PerspectiveCamera(56, 1.77, 0.1, 1200)
  const lamps = new Lamps(new THREE.Scene(), g)
  const pass = new PlumeFrame(new THREE.Vector3(0.1, 0.97, 0.1))
  const size = { width: 1920, height: 1080 }
  for (let i = 0; i < 48; i++) lamps.event({ ...blast, z: -20 - i * 11 })
  new PlumeSelection().update(lamps.bursts, camera, 1 / 60, true)
  const full = pass.layout(camera, lamps.bursts, true, size)
  assert.equal(full.used, 48)
  assert.equal(full.lit, 4)
  assert.equal(pass.phases[47].w, -1)
  assert.equal(pass.phases.filter((p) => p.w >= 0 && p.w < 4 && p.y > 0).length, 4)
  for (const step of [false, true]) {
    const basic = pass.layout(camera, lamps.bursts, false, size, step, false)
    assert.equal(basic.lit, 0)
    assert.equal(basic.used, 48)
    assert.ok(pass.phases.slice(0, 48).every((p) => p.w === -1))
  }
  for (let i = 0; i < maxBursts; i++) lamps.event({ ...blast, z: -33 })
  assert.equal(lamps.bursts.length, maxBursts)
  assert.equal(pass.layout(camera, lamps.bursts, false, size).used, maxBursts)
  lamps.update(g.frame, camera, 3.5, false, false)
  assert.equal(lamps.bursts.length, 0)
})
test('ignition lights the room once and pressure dissipates without becoming an authoritative shot', () => {
  const { g } = game()
  const camera = new THREE.PerspectiveCamera()
  const lights = new THREE.Scene()
  const lamps = new Lamps(lights, g)
  const wave = new Waves(g),
    optics = new WaveOptics()
  lamps.event(blast)
  wave.event(blast)
  const at = (dt: number) => {
    lamps.update(g.frame, camera, dt, true, false)
    wave.update(g.frame, dt)
    return (lights.children[0] as THREE.PointLight).intensity
  }
  const peak = at(1 / 60)
  assert.ok(peak > 5000)
  const first = wave.visible(camera.position)[0]
  assert.ok(first.pressure && first.radius > 1.65)
  assert.ok(optics.bind(wave, camera, false) && optics.uniforms.widths.value[0] < 0)
  assert.equal(optics.bind(wave, camera, true), false)
  const before = first.radius
  assert.ok(at(0.23) < peak * 0.24)
  assert.ok(first.radius > before && first.radius < 22)
  at(0.26)
  assert.equal(wave.visible(camera.position).length, 0)
  assert.equal(g.frame.shots.length, 0)
  for (const defeat of ['incinerate', 'fracture', 'melt'] as const) {
    const event = { ...blast, defeat }
    assert.equal(lamps.event(event), undefined)
    wave.event(event)
  }
  wave.event(blast, true)
  at(0.01)
  assert.equal(wave.visible(camera.position).length, 0)
})
test('spark trajectories sweep thin faces, bounce, dissipate energy and agree at different refresh rates', () => {
  const { g } = game({}, { blocks: [blockSchema.parse({ at: [3.375, -3], height: 8, size: [1, 40] })] })
  for (const hz of [24, 60, 165, 240]) {
    const b = new SparkArc().reset(origin, { x: 50, y: 0, z: 0 }, 0, 2, 1)
    for (let i = 1; i <= Math.floor(hz * 0.17); i++) assert.ok(b.advance(g.map, i / hz))
    assert.equal(b.contacts, 1)
    assert.ok(b.p.x < 2.875 && b.p.x > 2.8)
    assert.ok(b.v.x < 0 && b.v.length() < 23)
    const check = sparkPoint(new THREE.Vector3(), b.p, b.v, 0.17 - b.start, b.drag)
    assert.ok(check.x > 0.74 && check.x < 1)
    assert.ok(b.power < 1)
    assert.ok(b.advance(g.map, 0.57))
    assert.equal(b.contacts, 2)
    assert.ok(b.v.y > 0)
    assert.equal(b.advance(g.map, 2.1), false)
  }
})
test('sparks bounce away from sloped faces, then expire and return their buffers', () => {
  const { g } = game(
    {},
    { blocks: [blockSchema.parse({ kind: 'ramp', at: [0, 0], height: 4, size: [10, 10] })] },
  )
  const b = new SparkArc().reset({ x: 0, y: 4, z: 0 }, { x: 0, y: -18, z: 0 }, 0, 1, 1)
  assert.ok(b.advance(g.map, 0.16))
  assert.equal(b.contacts, 1)
  assert.ok(b.v.z > 4 && b.v.y > 2)
  const e = new Embers(g.map),
    random = randomSeed(73)
  for (let i = 0; i < 18; i++) e.burst({ x: 19, y: 0, z: 17 }, false, random)
  e.update(0.01)
  assert.ok(e.mesh.count > 2000 && e.mesh.count <= e.mesh.instanceMatrix.count)
  for (let i = 0; i < 120; i++) e.update(1 / 48)
  assert.equal(e.mesh.count, 0)
  e.burst(origin, true, random)
  assert.ok(e.mesh.count > 0 && e.mesh.count <= 20)
  e.mesh.dispose()
  e.mesh.material.dispose()
  e.mesh.geometry.dispose()
})
test('a chain reaction couples its dust crest and hot air to the event radius and server delay', () => {
  const { g } = game()
  const camera = new THREE.PerspectiveCamera()
  const optics = new WaveOptics()
  for (const radius of [1, 8.6, 18, 48, 80]) {
    const event = { ...blast, defeat: 'mushroom' as const, value: radius }
    const rings = new Rings(g.map),
      waves = new Waves(g)
    waves.event(event)
    rings.cascade(event, radius, false)
    const data = rings.mesh.instanceMatrix.array
    assert.ok(Math.abs(data[3] - radius) < 1e-5)
    assert.ok(Math.abs(data[11] - cascadeTicks / HZ) < 1e-6)
    assert.ok(data[7] > cascadeTime)
    for (let tick = 1; tick <= cascadeTicks; tick++) {
      waves.update(g.frame, 1 / HZ)
      rings.update(1 / HZ)
      const pressure = waves.visible(camera.position)[0]
      assert.ok(pressure.cascade)
      assert.ok(Math.abs(pressure.radius - radius * cascadeProgress(tick / HZ)) < 1e-5)
      assert.ok(tick === cascadeTicks ? Math.abs(pressure.radius - radius) < 1e-5 : pressure.radius < radius)
      assert.ok(optics.bind(waves, camera, false))
      assert.ok(optics.uniforms.widths.value[0] < -1.2)
    }
    waves.update(g.frame, 0.67)
    assert.equal(waves.visible(camera.position)[0].radius, radius)
    assert.equal(waves.visible(camera.position, true).length, 0)
    waves.update(g.frame, 2)
    rings.update(2)
    assert.equal(waves.visible(camera.position).length, 0)
    assert.equal(rings.mesh.count, 0)
    rings.add(event, '#ffffff', 3, 0.4)
    assert.equal(data[11], 0)
    rings.mesh.dispose()
    rings.mesh.geometry.dispose()
    rings.mesh.material.dispose()
  }
})
test('mushroom sparks get larger fans, longer trails and more energy within a fixed budget', () => {
  const { g } = game()
  const burst = (mushroom: boolean, reduced = false) => {
    const sparks = new Embers(g.map)
    sparks.burst(origin, reduced, randomSeed(7), mushroom)
    const m = sparks.mesh.instanceMatrix
    const score = (k: number) => {
      let sum = 0
      for (let i = 0; i < sparks.mesh.count; i++) sum += m.array[i * 16 + k]
      return sum / sparks.mesh.count
    }
    return { sparks, n: sparks.mesh.count, trail: score(9), power: score(11) }
  }
  const plain = burst(false),
    chain = burst(true),
    soft = burst(true, true)
  assert.ok(chain.n > plain.n && chain.trail > plain.trail && chain.power > plain.power)
  assert.ok(soft.n < plain.n && soft.power < plain.power)
  const e = chain.sparks
  for (let n = 0; n < 24; n++) e.burst(origin, false, randomSeed(n + 51), true)
  assert.ok(e.mesh.count <= e.mesh.instanceMatrix.count)
  e.update(3)
  assert.equal(e.mesh.count, 0)
})
test('wall penetration emits chips once per face and honors phasing and reduced motion', () => {
  const { g, a } = game({}, { blocks: [blockSchema.parse({ at: [0, 0], height: 4, size: [12, 4] })] })
  equip(g, a, 'super-bullet')
  g.combat.fire(a)
  const q = g.frame.shots[0]
  for (const [zoned, reduced] of [
    [false, false],
    [false, true],
    [true, false],
  ]) {
    const sparks = new Embers(g.map),
      glint = new EntryFlashes(sparks)
    const position = (z: number) => {
      glint.begin(0.04)
      q.z = z
      q.life -= 0.04
      q.zoned = zoned
      glint.track(g.map, q, new THREE.Vector3(0, 0, -1), reduced)
      glint.end()
      sparks.update(0.04)
      return sparks.mesh.count
    }
    const chips = zoned || reduced ? 0 : 5
    assert.equal(position(4), 0)
    assert.equal(position(1), chips)
    assert.equal(position(-1), chips)
    assert.equal(position(-3), chips * 2)
    sparks.update(0.6)
    assert.equal(sparks.mesh.count, 0)
  }
})
