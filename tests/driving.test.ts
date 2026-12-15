import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { readPrefs, save } from '../src/client/profile.js'
import { KeyDrive } from '../src/client/input.js'
import {
  actionFor,
  allActions,
  changeBinding,
  defaultBindings,
  parseBindings,
} from '../src/client/bindings.js'
import { Prediction } from '../src/client/prediction.js'
import { cockpit } from '../src/shared/vision.js'
import { clamp, dist, wrap, world, DEG } from '../src/shared/geometry.js'
import { randomSeed } from '../src/shared/geometry.js'
import { neutral, type ControlPacket, type Frame } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'
import { decode, encode } from '../src/shared/wire.js'
import { game, catalog, place } from './fixture.js'

test('controls have unique defaults, preserve saved swaps, and recover from corrupted storage', () => {
  const defaults = defaultBindings()
  const codes = Object.values(defaults).flat().filter(Boolean)
  assert.equal(new Set(codes).size, codes.length)
  assert.deepEqual(
    'IJKLQCSFU'.split('').map((c) => actionFor(defaults, 'Key' + c)),
    ['forward', 'left', 'reverse', 'right', 'drop', 'console', 'roster', 'fire', 'restart'],
  )
  assert.equal(actionFor(defaults, 'Space'), 'jump')
  assert.equal(actionFor(defaults, 'Escape'), 'menu')
  assert.equal(actionFor(defaults, 'F2', true), 'chatLog')
  for (const a of allActions)
    assert.equal(
      actionFor(defaults, defaults[a][0].replace(/^Shift\+/, ''), defaults[a][0].startsWith('Shift+')),
      a,
    )
  const swapped = changeBinding(defaults, 'jump', 0, 'KeyI').map!
  assert.equal(actionFor(swapped, 'Space'), 'forward')
  assert.equal(actionFor(swapped, 'KeyI'), 'jump')
  assert.deepEqual(parseBindings(JSON.parse(JSON.stringify(swapped))), swapped)
  assert.deepEqual(parseBindings({ ...swapped, fire: ['KeyI', ''] }), defaults)
  assert.deepEqual(parseBindings({}), defaults)
  assert.ok(changeBinding(defaults, 'forward', 0, 'Escape').error)
  assert.ok(changeBinding(defaults, 'fire', 1, 'KeyU').error === undefined)
  assert.ok(changeBinding(defaults, 'restart', 1, 'KeyQ').error)
})
test('smooth keys ease both axes, stop precisely and keep one-tick taps between reads', () => {
  const drive = new KeyDrive()
  drive.press('KeyI', 'forward')
  drive.press('KeyJ', 'left')
  const inputs = Array.from({ length: 6 }, () => drive.step(false, 'smooth'))
  assert.deepEqual(inputs[0], { drive: 0.25, turn: -0.2 })
  assert.deepEqual(inputs[5], { drive: 1, turn: -1 })
  drive.press('KeyK', 'reverse')
  assert.equal(drive.step(false, 'direct').drive, 0)
  drive.release('KeyK')
  assert.deepEqual(drive.step(true, 'direct'), { drive: 0.5, turn: -0.5 })
  drive.release('KeyI')
  drive.release('KeyJ')
  for (let i = 0; i < 4; i++) drive.step(false, 'smooth')
  assert.deepEqual(drive.step(false, 'smooth'), { drive: 0, turn: 0 })
  drive.press('KeyL', 'right')
  drive.release('KeyL')
  assert.ok(drive.step(false, 'smooth').turn > 0)
  assert.equal(drive.step(false, 'smooth').turn, 0)
  drive.press('ArrowUp', 'forward')
  drive.press('KeyI', 'forward')
  drive.release('ArrowUp')
  assert.equal(drive.step(false, 'direct').drive, 1)
  drive.reset()
  assert.deepEqual(drive.step(false, 'smooth'), { drive: 0, turn: 0 })
})

for (const hz of [60, 75, 120, 144, 165, 240]) {
  test(hz + ' Hz smooth display while driving and turning with 20 Hz wire snapshots', () => {
    const { a, g } = game()
    const predictor = new Prediction(g, a.id, structuredClone(g.frame), (m) => g.input(a.id, m))
    const cmd = { ...neutral(), drive: 1, turn: 0.64 }
    let last = { ...a },
      ticks = 0
    let peak = 0,
      fastest = 0,
      slowest = 100
    for (let i = 1; i <= hz * 3; i++) {
      const t = i / hz
      const p = predictor.sample(1000 * t, 1 / hz, () => cmd).pilots[0]
      if (i > hz * 0.25) {
        const speed = dist(p, last) * hz
        slowest = Math.min(slowest, speed)
        fastest = Math.max(fastest, speed)
        peak = Math.max(peak, Math.abs(wrap(p.yaw - last.yaw) * hz - (0.64 * Math.PI) / 4))
      }
      last = p
      while (ticks + 1 <= Math.round(t * 60 * 1e6) / 1e6) {
        g.advance()
        if (++ticks % 3 === 0) {
          const packet = decode(encode(g.frame))
          assert.ok(packet.op === 'frame')
          predictor.receive(packet.frame, t * 1000)
        }
      }
    }
    assert.ok(slowest > 24.94 && fastest < 25.06, 'range ' + slowest + ' to ' + fastest)
    assert.ok(peak < 0.001, 'yaw rate error ' + peak)
  })
}
test('the server shot line projects to the exact cockpit center uphill, downhill and cross-slope', () => {
  let count = 0
  for (const map of Object.values(catalog.maps))
    for (const ramp of map.blocks.filter((b) => b.kind === 'ramp')) {
      const { g, a } = game({ flags: 'none' }, { size: map.size, blocks: [ramp] })
      const center = world(0, 0, ramp)
      for (const delta of [0, Math.PI, -Math.PI / 2, Math.PI / 2, Math.PI / 4]) {
        place(a, center.x, center.z, wrap(ramp.yaw * DEG + delta), ramp.height * 0.5)
        for (let k = 0; k < 45; k++) move(a, neutral(), g)
        const pose = cockpit(a, g)
        const grade = ramp.height / ramp.size[1]
        assert.ok(Math.abs(Math.tan(pose.pitch) - grade * Math.cos(delta)) < 0.0001)
        assert.ok(Math.abs(Math.tan(pose.bank) + grade * Math.sin(delta) * Math.cos(pose.pitch)) < 0.0001)
        const cam = new THREE.PerspectiveCamera(43, 16 / 9, 0.06, 1800)
        cam.position.set(pose.from.x, pose.from.y, pose.from.z)
        cam.rotation.set(pose.pitch, -pose.yaw, pose.bank, 'YXZ')
        cam.updateMatrixWorld()
        a.slots.fill(0)
        a.cooldown = 0
        g.combat.fire(a)
        const shot = g.frame.shots.at(-1)!
        const dir = new THREE.Vector3(
          Math.sin(shot.yaw) * Math.cos(shot.pitch),
          Math.sin(shot.pitch),
          -Math.cos(shot.yaw) * Math.cos(shot.pitch),
        )
        const deltaAngle = Math.acos(clamp(dir.dot(cam.getWorldDirection(new THREE.Vector3())), -1, 1))
        assert.ok(deltaAngle < 1e-6)
        for (const d of [0.5, 10, 80]) {
          const q = new THREE.Vector3(shot.x, shot.y, shot.z).addScaledVector(dir, d).project(cam)
          assert.ok(Math.hypot(q.x, q.y) < 1e-8, 'off center on ' + map.id)
        }
      }
      count++
    }
  assert.ok(count >= 44)
})
test('a held turn stays even across uneven frame pacing and jittering packet delays', () => {
  for (const rate of [24, 30, 45, 59, 60, 75, 90, 120, 144, 165, 240]) {
    const rnd = randomSeed(6104)
    const { g, a } = game()
    const out: { at: number; packet: ControlPacket }[] = [],
      inc: { at: number; frame: Frame }[] = []
    let t = 0,
      lastHost = -1 / 60,
      prev = a
    const predictor = new Prediction(g, a.id, structuredClone(g.frame), (packet) =>
      out.push({ packet, at: t + 0.003 + 0.005 * rnd() }),
    )
    const cmd = { ...neutral(), drive: 1, turn: 0.85 }
    for (let i = 1; i <= rate * 8; i++) {
      const dt = (0.9 + 0.2 * rnd()) / rate
      t += dt
      while (lastHost + 1 / 60 <= t) {
        lastHost += 1 / 60
        while (out.length && out[0].at <= lastHost) g.input(a.id, out.shift()!.packet)
        g.advance()
        if (g.frame.tick % 3 === 0) {
          const packet = decode(encode(g.frame))
          assert.ok(packet.op === 'frame')
          inc.push({ frame: packet.frame, at: lastHost + 0.001 + 0.003 * rnd() })
        }
      }
      while (inc.length && inc[0].at <= t) {
        const { frame, at } = inc.shift()!
        predictor.receive(frame, at * 1000)
      }
      const p = predictor.sample(t * 1000, dt, () => cmd).pilots[0]
      if (i > rate) {
        const speed = dist(p, prev) / dt
        assert.ok(Math.abs(speed - 25) < 0.03, rate + ' Hz, velocity ' + speed)
        assert.ok(Math.abs(wrap(p.yaw - prev.yaw) / dt - (0.85 * Math.PI) / 4) < 0.001)
      }
      prev = p
    }
  }
})

test('release of either control axis stops it immediately for both keyboard modes', () => {
  for (const mode of ['smooth', 'direct'] as const) {
    const keys = new KeyDrive()
    keys.press('KeyI', 'forward')
    keys.press('KeyL', 'right')
    for (let n = 0; n < 7; n++) keys.step(false, mode)
    keys.release('KeyL')
    assert.deepEqual(keys.step(false, mode), { drive: 1, turn: 0 })
    keys.press('KeyJ', 'left')
    keys.release('KeyI')
    assert.equal(keys.step(false, mode).drive, 0)
    for (let n = 0; n < 7; n++) keys.step(false, mode)
    keys.release('KeyJ')
    assert.deepEqual(keys.step(false, mode), { drive: 0, turn: 0 })
  }
})

test('a paced 1-tick movement tap survives a coalesced batch, and clock jumps do not add movement', () => {
  const { g, a } = game()
  const start = a.z
  let seq = 0
  const send = (step: number, drive: number) =>
    g.input(a.id, { ...neutral(), op: 'input', seq: ++seq, step, drive })
  send(17, 1)
  send(18, 0)
  g.advance()
  g.advance()
  assert.equal(a.z, start)
  g.advance()
  assert.ok(Math.abs(a.z - (start - 25 / 60)) < 1e-7)
  g.advance()
  assert.equal(a.vz, 0)
  send(19, 1)
  send(20, 0)
  send(50000, 1)
  send(50001, 0)
  send(23, 1)
  for (let i = 0; i < 13; i++) {
    const before = { ...a }
    g.advance()
    assert.ok(dist(a, before) <= 25 / 60 + 0.00001)
  }
  assert.equal(a.vz, 0)
  assert.equal(a.seq, 6)
})

test('timed commands keep a released cockpit still under variable display rates and packet timing', () => {
  for (const response of ['smooth', 'direct'] as const)
    for (const hz of [24, 30, 60, 75, 90, 120, 144, 165, 240]) {
      const random = randomSeed(148)
      const { g, a } = game()
      const outbound: { at: number; packet: ControlPacket }[] = [],
        incoming: { at: number; frame: Frame }[] = []
      let time = 0,
        host = -random() / 60
      const predict = new Prediction(
        g,
        a.id,
        structuredClone(g.frame),
        (packet) => outbound.push({ packet, at: time + 0.003 + 0.005 * random() }),
        true,
      )
      const keys = new KeyDrive()
      let pressed = false,
        released = false
      let stopped: typeof a | undefined
      for (let n = 0; n < hz * 2.5; n++) {
        const dt = (0.9 + 0.2 * random()) / hz
        time += dt
        while (host + 1 / 60 <= time) {
          host += 1 / 60
          while (outbound.length && outbound[0].at <= host) g.input(a.id, outbound.shift()!.packet)
          g.advance()
          if (g.frame.tick % 3 === 0) {
            const wire = decode(encode(g.frame))
            assert.ok(wire.op === 'frame')
            incoming.push({ frame: wire.frame, at: host + 0.001 + 0.003 * random() })
          }
        }
        while (incoming.length && incoming[0].at <= time) {
          const { frame, at } = incoming.shift()!
          predict.receive(frame, at * 1000)
        }
        if (!pressed && time > 0.63) {
          keys.press('KeyI', 'forward')
          keys.press('KeyJ', 'left')
          pressed = true
        }
        if (!released && time > 1.44) {
          keys.release('KeyI')
          keys.release('KeyJ')
          released = true
        }
        const v = predict.sample(time * 1000, dt, () => ({ ...neutral(), ...keys.step(false, response) }))
          .pilots[0]
        if (released && !v.vx && !v.vz && !v.spin) stopped ??= v
        if (stopped) {
          assert.equal(dist(stopped, v), 0, hz + ' Hz position drift')
          assert.equal(v.yaw, stopped.yaw, hz + ' Hz heading drift')
        }
      }
      assert.ok(stopped && dist(stopped, a) < 0.002 && Math.abs(wrap(stopped.yaw - a.yaw)) < 0.00003)
    }
})
test('delayed draws replay the direction at each catch-up tick and keep short taps', () => {
  const keys = new KeyDrive()
  const { g, a } = game()
  const moves: ControlPacket[] = []
  const pred = new Prediction(g, a.id, structuredClone(g.frame), (p) => moves.push(p), true)
  keys.press('KeyI', 'forward', 107)
  keys.press('KeyJ', 'left', 121)
  keys.release('KeyI', 138)
  keys.release('KeyJ', 143)
  keys.press('KeyK', 'reverse', 148)
  keys.release('KeyK', 149)
  pred.sample(166.67, 4 / 60, (time) => ({ ...neutral(), ...keys.step(false, 'direct', time) }))
  assert.deepEqual(
    moves.map(({ step, drive, turn }) => [step, drive, turn]),
    [
      [1, 1, 0],
      [2, 1, -1],
      [3, -1, 0],
      [4, 0, 0],
    ],
  )
  keys.press('KeyI', 'forward', 180)
  keys.press('ArrowUp', 'forward', 190)
  keys.release('KeyI', 200)
  assert.equal(keys.step(false, 'direct', 210).drive, 1)
  keys.release('ArrowUp', 222)
  assert.equal(keys.step(false, 'direct', 221).drive, 1)
  assert.equal(keys.step(false, 'direct', 224).drive, 0)
  keys.press('KeyL', 'right', 300)
  keys.reset()
  assert.deepEqual(keys.step(false, 'direct'), { drive: 0, turn: 0 })
})

test('a late start from rest shifts the release by the same amount', () => {
  const { g, a } = game()
  const z = a.z
  const send = (step: number, drive: number) =>
    g.input(a.id, { ...neutral(), op: 'input', seq: step, step, drive })
  send(1, 0)
  // Client step 4 was expected at host tick 6. It arrives after that tick.
  for (let n = 1; n <= 6; n++) g.advance()
  send(4, -1)
  g.advance()
  assert.ok(a.vz > 0)
  send(7, 0)
  for (let n = 0; n < 4; n++) g.advance()
  assert.equal(a.vz, 0)
  assert.ok(Math.abs(a.z - z - (3 * 12.5) / 60) < 1e-8)
})

test('a busy input batch bounds future work without losing the release or a shared-tick tap', () => {
  const { g, a } = game()
  const z = a.z
  for (let step = 1; step <= 10; step++)
    g.input(a.id, { ...neutral(), op: 'input', seq: step, step, drive: step === 10 ? 0 : 1 })
  for (let n = 0; n < 12; n++) g.advance()
  assert.equal(a.vz, 0)
  assert.equal(a.seq, 10)
  assert.ok(Math.abs(a.z - z + (9 * 25) / 60) < 1e-8)
  // Clock discontinuities can land on the same tick. Preserve a button
  // edge from the first packet, and the final packet's direction.
  g.input(a.id, { ...neutral(), op: 'input', seq: 11, step: 500, drive: 1, jump: true })
  for (let seq = 12; seq <= 64; seq++) g.input(a.id, { ...neutral(), op: 'input', seq, step: seq * 500 })
  for (let n = 0; n < 3; n++) g.advance()
  assert.equal(a.seq, 64)
  assert.ok(a.vy > 0)
  assert.equal(a.vz, 0)
})

test('extra server idle ticks cannot consume a pending move or undo a release', () => {
  const { g, a } = game()
  const pred = new Prediction(g, a.id, structuredClone(g.frame), () => {}, true)
  let tick = 0,
    correction = 0
  pred.onCorrection = (d) => {
    correction = Math.max(correction, d)
  }
  const step = (drive: number) =>
    pred.sample((++tick * 1000) / 60, 1 / 60, () => ({ ...neutral(), drive })).pilots[0]
  step(0)
  const ack = (age: number) => {
    const frame = structuredClone(g.frame)
    frame.tick = age + 2
    Object.assign(frame.pilots[0], { seq: 1, age })
    pred.receive(frame, (tick * 1000) / 60)
  }
  ack(2)
  step(1)
  step(1)
  ack(3)
  const stop = step(0)
  assert.equal(correction, 0)
  assert.ok(Math.abs(stop.z - a.z + (2 * 25) / 60) < 1e-8)
  for (let i = 0; i < 10; i++) assert.equal(step(0).z, stop.z)
})

test('Migrate former D/E and radar defaults once, preserving explicit key choices', () => {
  let raw = ''
  const prior = ['window', 'localStorage'].map((k) => Object.getOwnPropertyDescriptor(globalThis, k))
  try {
    Object.defineProperties(globalThis, {
      window: { value: { matchMedia: () => ({ matches: false }) }, configurable: true },
      localStorage: {
        value: {
          getItem: () => raw || null,
          setItem: (_: string, v: string) => {
            raw = v
          },
        },
        configurable: true,
      },
    })
    const check = (identify: string, help: string) => {
      const p = readPrefs(catalog)
      assert.equal(p.bindings.identify[0], identify)
      assert.equal(p.bindings.flagHelp[0], help)
      return p
    }
    const fresh = check('KeyR', 'Shift+KeyE')
    assert.equal(actionFor(fresh.bindings, 'KeyD'), 'use')
    assert.equal(actionFor(fresh.bindings, 'KeyR'), 'identify')
    assert.equal(actionFor(fresh.bindings, 'KeyR', true), 'radar')
    assert.deepEqual(fresh.bindings.fire, ['KeyF', 'KeyE'])
    assert.equal(actionFor(fresh.bindings, 'KeyE'), 'fire')
    assert.equal(actionFor(fresh.bindings, 'KeyE', true), 'flagHelp')
    assert.equal(actionFor(fresh.bindings, 'KeyH'), 'radarFlags')
    assert.equal(fresh.headlights, 'auto')
    assert.equal(actionFor(fresh.bindings, 'KeyZ'), 'headlights')
    assert.equal(actionFor(fresh.bindings, 'KeyZ', true), 'mute')
    const { headlights: _headlights, ...withoutLights } = defaultBindings()
    withoutLights.mute = ['KeyZ', '']
    raw = JSON.stringify({ bindings: withoutLights, keysRevision: 3 })
    assert.deepEqual(readPrefs(catalog).bindings, defaultBindings())
    raw = JSON.stringify({ bindings: withoutLights, keysRevision: 3, keyEdges: { KeyZ: 'up' } })
    const savedZ = readPrefs(catalog)
    assert.equal(savedZ.bindings.mute[0], 'KeyZ')
    assert.equal(savedZ.bindings.headlights[0], 'Shift+KeyZ')
    const bindings = defaultBindings()
    const legacy = () => {
      const { use: _, ...old } = bindings
      return old
    }
    bindings.identify[0] = 'KeyD'
    bindings.radar[0] = 'KeyR'
    raw = JSON.stringify({ bindings: legacy(), keysRevision: 2 })
    assert.deepEqual(check('KeyR', 'Shift+KeyE').bindings, defaultBindings())
    bindings.fire[1] = 'Enter'
    bindings.radarFlags[0] = 'Shift+KeyH'
    bindings.flagHelp[0] = 'KeyE'
    raw = JSON.stringify({ bindings: legacy(), keysRevision: 1 })
    assert.deepEqual(check('KeyR', 'Shift+KeyE').bindings, defaultBindings())
    bindings.labels[0] = 'KeyH'
    bindings.next[1] = 'Shift+KeyE'
    raw = JSON.stringify({ bindings: legacy(), keysRevision: 1 })
    assert.deepEqual(check('KeyR', 'KeyE').bindings, {
      ...bindings,
      radar: ['Shift+KeyR', ''],
      identify: ['KeyR', ''],
    })
    bindings.labels[0] = 'KeyY'
    bindings.next[1] = ''
    raw = JSON.stringify({
      bindings: legacy(),
      keysRevision: 1,
      keyEdges: { KeyE: 'up', 'Shift+KeyH': 'both' },
    })
    assert.deepEqual(check('KeyR', 'KeyE').bindings, {
      ...bindings,
      radar: ['Shift+KeyR', ''],
      identify: ['KeyR', ''],
    })
    bindings.identify[0] = 'KeyE'
    bindings.flagHelp[0] = 'KeyD'
    raw = JSON.stringify({ bindings: legacy() })
    const p = check('KeyR', 'Shift+KeyE')
    assert.deepEqual(p.bindings, defaultBindings())
    bindings.use[0] = 'Shift+KeyD'
    p.bindings = bindings
    save(p)
    assert.deepEqual(check('KeyE', 'KeyD').bindings, bindings)
    bindings.identify[0] = 'Digit8'
    raw = JSON.stringify({ bindings })
    check('Digit8', 'KeyD')
  } finally {
    for (const [i, k] of ['window', 'localStorage'].entries()) {
      if (prior[i]) Object.defineProperty(globalThis, k, prior[i]!)
      else Reflect.deleteProperty(globalThis, k)
    }
  }
})
