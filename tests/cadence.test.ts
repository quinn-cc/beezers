import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog, equip, game, place, step } from './fixture.js'
import { KnockoutView } from '../src/client/render/knockout.js'
import { Playback, Suspensions } from '../src/client/presentation.js'
import { Prediction } from '../src/client/prediction.js'
import { move } from '../src/shared/motion.js'
import { cockpit, shotOrigin } from '../src/shared/vision.js'
import { blockSchema } from '../src/shared/content.js'
import { randomSeed, clear } from '../src/shared/geometry.js'
import { neutral, DT, EYE_HEIGHT, HZ, type ControlPacket } from '../src/shared/types.js'

test('waiting on a dropped flag never equips it again until the driver clears the pickup radius', () => {
  const { a, b, g } = game({}, { pickups: [{ at: [0, 12], cooldown: 1, pool: ['tiny'] }] })
  step(g, 1)
  assert.equal(a.flag, 'tiny')
  step(g, 1, a, { drop: true })
  step(g, 190)
  assert.equal(a.flag, '')
  assert.equal(g.frame.pickups.length, 2)
  place(b, 0, 12)
  step(g, 1)
  assert.equal(b.flag, 'tiny')
  place(a, 8, 12)
  step(g, 1)
  place(a, 0, 12)
  step(g, 1)
  assert.equal(a.flag, 'tiny')
})
test('dropping a team flag is stable at rest and permits deliberate re-entry', () => {
  const { a, b, g } = game()
  place(a, ...g.base(b))
  step(g, 1)
  assert.equal(a.teamFlag, b.team)
  place(a, 19, 0)
  step(g, 1, a, { drop: true })
  step(g, 190)
  assert.equal(a.teamFlag, '')
  place(a, 23, 0)
  step(g, 1)
  assert.equal(a.teamFlag, '')
  place(a, 26, 0)
  step(g, 1)
  place(a, 19, 0)
  step(g, 1)
  assert.equal(a.teamFlag, b.team)
})
test('all powers equip and release with no ground impulse on a flat, ramp, or deck', () => {
  const ramp = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [12, 20], height: 6 })
  const deck = blockSchema.parse({ kind: 'bridge', at: [30, 0], size: [12, 20], height: 2, floor: 5 })
  const { g, a } = game({}, { blocks: [ramp, deck] })
  for (const [x, y] of [
    [-10, 0],
    [0, 3],
    [30, 7],
  ]) {
    for (const f of Object.values(catalog.flags)) {
      place(a, x, 0, 0, y)
      equip(g, a, f.id)
      for (const releasing of [false, true]) {
        if (releasing) g.flags.clear(a)
        move(a, neutral(), g)
        assert.deepEqual([a.x, a.y, a.z, a.vy, a.grounded], [x, y, 0, 0, true], f.id)
      }
    }
  }
})
test('height changes only affect presentation and never clip a ceiling or overshoot on rapid releases', () => {
  const passage = blockSchema.parse({ kind: 'bridge', at: [0, 0], size: [6, 6], height: 1, floor: 1.1 })
  const { g, a } = game({}, { blocks: [passage] })
  // Exercise a custom all-axis scale in a low tunnel. The stock compact
  // power now preserves height.
  g.catalog.flags.tiny = { ...g.catalog.flags.tiny, motion: { size: 0.4 } }
  const cam = new Suspensions(g)
  const eye = () => cockpit(cam.settle({ ...a }, DT), g).from.y
  let y = eye()
  for (let trial = 0; trial < 10; trial++) {
    const down = trial % 2 === 0
    if (down) equip(g, a, 'tiny')
    else g.flags.clear(a)
    const actual = shotOrigin(a, g)
    assert.equal(actual.eye.y, EYE_HEIGHT * (down ? 0.4 : 1))
    for (let i = 0; i < (trial < 6 ? 4 : 19); i++) {
      const next = eye()
      assert.ok((down ? y - next : next - y) >= -1e-8)
      assert.ok(Math.abs(next - y) < 0.12)
      assert.equal(a.y, 0)
      y = next
    }
    if (trial >= 6) assert.ok(Math.abs(actual.eye.y - y) < 1e-8)
  }
  equip(g, a, 'tiny')
  place(a, 0, 3.6)
  eye()
  place(a, 0, 2.9)
  const from = cockpit(cam.settle(a, DT), g).from
  assert.ok(clear(g.map, from, 0.06, 0.1))
  assert.equal(from.y, EYE_HEIGHT * 0.4)
})
test('prediction releases speed and scale on Q, without replaying a held modifier between acknowledgments', () => {
  for (const flag of ['high-speed', 'thief', 'tiny', 'shield', 'momentum']) {
    const { a, g } = game()
    equip(g, a, flag)
    const sent: ControlPacket[] = []
    const p = new Prediction(g, a.id, structuredClone(g.frame), (v) => sent.push(v), true)
    for (let i = 0; i < 12; i++) {
      const v = p.sample((i * 1000) / 60, DT, () => ({ ...neutral(), drive: 1, drop: i === 4 })).pilots[0]
      if (i >= 4) assert.equal(v.flag, flag === 'momentum' ? flag : '')
      if (i > 4 && flag !== 'momentum') assert.equal(v.vz, -25)
      assert.equal(v.y, 0)
    }
    assert.equal(sent.filter((s) => s.drop).length, 1)
  }
})
test('server playback advances at a steady rate across jitter, stalls and reordered frame timestamps', () => {
  for (const rate of [30, 60, 90, 120, 144, 165, 240]) {
    const clock = new Playback(),
      random = randomSeed(481)
    let t = 0,
      last = 0,
      tick = 0,
      due = 0,
      peak = 0,
      stalls = 0
    for (let n = 0; n < rate * 12; n++) {
      const dt = (0.97 + 0.06 * random()) / rate
      t += dt
      while (due <= t) {
        clock.observe(tick, due * 1000, tick === 0)
        tick += 3
        due = tick / HZ + 0.023 + 0.013 * random()
      }
      const value = clock.at(t * 1000)
      if (n > rate * 2) {
        assert(value >= last)
        const error = Math.abs((value - last) / dt / HZ - 1)
        peak = Math.max(peak, error)
        if (error > 0.08) stalls++
        assert(value <= tick - 3)
      }
      last = value
    }
    assert.equal(stalls, 0, rate + ' Hz, peak ' + peak)
    assert(peak < 0.036)
    const paused = clock.at((t + 1) * 1000)
    assert.equal(paused, tick - 3)
    clock.observe(tick + 60, (t + 1.1) * 1000, false)
    const resumed = clock.at((t + 1.1) * 1000)
    assert.ok(resumed > paused + 50 && resumed < tick + 60)
  }
})
test('a burst after a long first frame contributes only its most recent arrival to the playback clock', () => {
  for (const rate of [30, 60, 90, 120, 144, 165, 240]) {
    const clock = new Playback()
    clock.observe(0, 0, true)
    clock.at(0)
    // Eight updates were waiting while the GPU compiled the first frame.
    // Keep them all as poses, but their near-identical delivery times are
    // just one timing measurement.
    for (let i = 1; i <= 8; i++) clock.observe(3 * i, 398 + i * 0.25, false)
    let prior = clock.at(400)
    assert.ok(prior > 20 && prior < 21, 'Unexpected delay after startup at ' + rate + ' Hz: ' + prior)
    let newest = 24
    for (let frame = 1; frame <= rate * 2; frame++) {
      const ms = 400 + (frame * 1000) / rate
      while (((newest + 3) * 1000) / HZ <= ms) {
        newest += 3
        clock.observe(newest, (newest * 1000) / HZ, false)
      }
      const value = clock.at(ms)
      assert.ok(value <= newest)
      assert.ok(Math.abs(((value - prior) * rate) / HZ - 1) < 0.036)
      prior = value
    }
  }
})
test('cresting a ramp samples the front and rear of the tracks without a step in the cockpit', () => {
  const ramp = blockSchema.parse({ kind: 'ramp', at: [0, 0], size: [14, 25], height: 9.6 })
  const roof = blockSchema.parse({ kind: 'hangar', at: [0, -22.5], size: [14, 20], height: 9.6 })
  for (const reverse of [false, true]) {
    const { g, a } = game({}, { blocks: [ramp, roof] })
    place(a, 0, reverse ? -18 : 18, reverse ? Math.PI : 0, reverse ? 9.6 : 0)
    let worst = 0,
      grade = 0
    for (let j = 0; j < 90; j++) {
      const last = a.pitch
      move(a, { ...neutral(), drive: 1 }, g)
      worst = Math.max(worst, Math.abs(a.pitch - last))
      grade = Math.max(grade, Math.abs(a.pitch))
      assert(a.grounded)
    }
    assert(worst < 0.032, 'pitch step ' + worst)
    assert(Math.abs(grade - Math.atan(9.6 / 25)) < 0.001)
  }
})
test('a denied drop is also denied in prediction while the cockpit is inside cover', () => {
  const wall = blockSchema.parse({ at: [0, 0], size: [14, 12], height: 8 })
  const { g, a } = game({}, { blocks: [wall] })
  equip(g, a, 'overthruster')
  step(g, 24, a, { drive: 1 })
  const at = a.z
  const pred = new Prediction(g, a.id, structuredClone(g.frame), () => {}, true)
  for (let i = 0; i < 24; i++) {
    const v = pred.sample(i * 1000 * DT, DT, () => ({ ...neutral(), drop: i === 3 })).pilots[0]
    assert.equal(v.flag, 'overthruster')
    assert.equal(v.z, at)
  }
})

test('the knockout cockpit rises under gravity, keeps heading and speed, lands and resets on restart', () => {
  const { g, a } = game()
  const view = new KnockoutView()
  a.yaw = 0.4
  a.vx = 3
  const origin = view.sample(a, g, DT, true)
  a.hp = 0
  const at = { x: a.x, y: a.y, z: a.z }
  assert.equal(g.catalog.physics.respawn, 2)
  const ticks = Math.round(g.catalog.physics.respawn / DT)
  for (let i = 1; i <= ticks; i++) {
    a.respawn = (ticks - i) * DT
    const v = view.sample(a, g, DT, true)
    assert.equal(v.yaw, 0.4)
    if (i === ticks / 2) {
      assert.ok(Math.abs(v.from.y - origin.from.y - 4.9) < 1e-6)
      assert.ok(Math.abs(v.from.x - origin.from.x - 3) < 1e-6)
    }
    if (i === ticks) assert.ok(Math.abs(v.from.y - origin.from.y) < 1e-6)
    assert.deepEqual([a.x, a.y, a.z], [at.x, at.y, at.z])
  }
  a.hp = 1
  a.x = 15
  assert.deepEqual(view.sample(a, g, DT, true), cockpit(a, g))
  a.hp = 0
  assert.ok(view.sample(a, g, DT, true).from.y > 1.57)
  assert.deepEqual(view.sample(a, g, DT, false), cockpit(a, g))
  assert.deepEqual(view.sample(a, g, DT, true), cockpit(a, g))
})

test('the radar stays with the displayed cockpit through a late death packet and manual restart', () => {
  for (const reduced of [false, true]) {
    const { g, a, b } = game()
    const view = new KnockoutView()
    Object.assign(a, { x: 12, z: 18, vx: 4, yaw: 1.2 })
    view.sample(a, g, DT, true, reduced)
    assert.equal(view.radar(a), a)
    Object.assign(a, { hp: 0, x: 9, z: 14, yaw: 0.85, respawn: 2 })
    for (let i = 0; i <= 150; ++i) {
      a.respawn = Math.max(0, 2 - i * DT)
      const eye = view.sample(a, g, DT, true, reduced)
      const radar = view.radar(a)
      assert.equal(radar.x, eye.from.x)
      assert.equal(radar.z, 18)
      assert.equal(radar.yaw, 1.2)
      assert.ok(radar.x >= 12 && Math.abs(radar.y + EYE_HEIGHT - eye.from.y) < 1e-6)
      if (reduced) assert.equal(radar.x, 12)
      assert.equal(radar.hp, 0)
      assert.equal(a.x, 9)
    }
    assert.equal(view.radar(b), b)
    Object.assign(a, { hp: 1, x: -10, yaw: -1 })
    view.sample(a, g, DT, true, reduced)
    assert.equal(view.radar(a), a)
    // Joining an already downed pilot has no retained pose.
    b.hp = 0
    view.sample(b, g, DT, true, reduced)
    assert.equal(view.radar(b), b)
  }
})

test('a restart interrupts flight and high gravity cannot send the eye higher than the altitude limit', () => {
  const { g, a } = game({}, { gravity: 48 })
  g.catalog.physics.respawn = 4
  const view = new KnockoutView()
  const eye = view.sample(a, g, DT, true)
  a.hp = 0
  let peak = 0
  for (let i = 0; i < 120; i++) peak = Math.max(peak, view.sample(a, g, DT, true).from.y - eye.from.y)
  assert.ok(peak >= 48.9 && peak <= 49.00001)
  a.hp = 1
  assert.deepEqual(view.sample(a, g, DT, true), cockpit(a, g))
})
test('the camera lands on the restart tick for short, long and airborne defeats', () => {
  for (const duration of [1, 2, 3.5, 8, 12]) {
    const { g, a } = game()
    g.catalog.physics.respawn = duration
    const view = new KnockoutView()
    a.y = 12
    const before = view.sample(a, g, DT, true)
    a.hp = 0
    for (let tick = 1; tick <= duration * HZ; tick++) {
      a.respawn = Math.max(0, duration - tick / HZ)
      const p = view.sample(a, g, DT, true)
      if (tick === Math.round((duration * HZ) / 2)) assert.ok(p.from.y > before.from.y)
      if (tick < duration * HZ) assert.ok(p.from.y > EYE_HEIGHT)
      else assert.ok(Math.abs(p.from.y - EYE_HEIGHT) < 1e-6)
    }
    assert.ok(Math.abs(view.sample(a, g, 0.1, true).from.y - EYE_HEIGHT) < 1e-6)
  }
})
