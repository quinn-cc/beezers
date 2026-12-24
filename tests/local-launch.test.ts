import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Prediction } from '../src/client/prediction.js'
import { apertureTick } from '../src/client/presentation.js'
import { aperture } from '../src/shared/door.js'
import { relocate } from '../src/shared/motion.js'
import { packetSchema } from '../src/server/protocol.js'
import { blockSchema } from '../src/shared/content.js'
import { dist, randomSeed, wrap } from '../src/shared/geometry.js'
import {
  DT,
  neutral,
  type Commands,
  type ControlPacket,
  type Frame,
  type GameEvent,
} from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { shotOrigin } from '../src/shared/vision.js'
import { equip, game, place, step } from './fixture.js'

function snapshot(frame: Frame) {
  const msg = decode(encode(frame))
  assert.equal(msg.op, 'frame')
  return msg.frame
}

function drive({ a, b, g } = game(), flag = '', setup?: () => void) {
  place(b, 80, 80)
  if (flag) equip(g, a, flag)
  setup?.()
  g.drainEvents()
  const sent: ControlPacket[] = []
  const seen: GameEvent[] = []
  const initial = structuredClone(g.frame)
  const client = new Prediction(
    g,
    a.id,
    initial,
    (packet) => {
      assert.ok(packetSchema.safeParse(packet).success)
      sent.push(packet)
    },
    true,
    true,
  )
  client.onPreview = (e) => seen.push(e)
  let time = 0
  const draw = (cmd: Partial<Commands> = {}, dt = DT, pending = false, usePending = false) =>
    client.sample((time += dt * 1000), dt, () => ({ ...neutral(), ...cmd }), pending, usePending)
  const flush = () => {
    for (const packet of sent.splice(0)) g.input(a.id, packet)
  }
  const receive = () => {
    seen.push(...client.receive(snapshot(g.frame), time))
    g.drainEvents()
  }
  return { client, g, a, b, initial, draw, sent, flush, seen, receive }
}

test('first render shows the muzzle, shot and spent slot before any data can return', () => {
  const { a, g, initial, seen, draw, sent } = drive()
  const raw = structuredClone(initial)
  const display = draw({ fire: true })
  const pilot = display.pilots[0]
  const q = display.shots[0]
  assert.equal(display.shots.length, 1)
  assert.deepEqual([q.x, q.y, q.z], Object.values(shotOrigin(pilot, g).tip))
  assert.equal(q.request, sent[0].seq)
  assert.equal(q.owner, a.id)
  assert.equal(seen.filter((e) => e.kind === 'fire').length, 1)
  assert.equal(pilot.slots[0], g.catalog.physics.reload)
  assert.equal(a.slots[0], 0)
  assert.equal(g.frame.shots.length, 0)
  assert.deepEqual(initial, raw)
  assert.deepEqual(sent[0].launch, { ...shotOrigin(pilot, g).eye, yaw: pilot.yaw, pitch: pilot.pitch })
})

test('a 240 Hz tap between ticks draws immediately without spending an extra physics tick', () => {
  const { seen, draw, sent, flush, receive, g } = drive()
  const first = draw({}, DT / 4, true)
  assert.equal(sent.length, 0)
  const shot = first.shots[0]
  assert.ok(shot)
  for (let i = 1; i <= 4; i++) {
    const frame = draw({ fire: i < 4 }, DT / 4, i < 4)
    assert.equal(frame.shots.length, 1)
    assert.equal(frame.shots[0].id, shot.id)
    assert.ok(frame.shots[0].z < shot.z)
  }
  assert.equal(sent.length, 1)
  assert.equal(sent[0].step, 1)
  assert.equal(sent[0].fire, true)
  flush()
  step(g, 3)
  receive()
  assert.equal(g.frame.shots.length, 1)
  assert.equal(seen.filter((e) => e.kind === 'fire').length, 1)
  assert.equal(draw().shots[0].id, shot.id)
})

test('Dimension Door appears on the first 240 Hz draw and uses the same sight and velocity on both peers', () => {
  const { g, a, initial, client, draw, seen, sent, flush, receive } = drive(
    game({ jump: true }),
    'dimension-door',
  )
  const first = draw({}, DT / 4, false, true)
  const pilot = first.pilots[0]
  const portal = pilot.door!
  const { tip, eye } = shotOrigin(pilot, g)
  assert.deepEqual(aperture(portal, apertureTick(first)), tip)
  assert.ok(client.driver?.door)
  assert.equal(sent.length, 0)
  assert.equal(initial.pilots[0].door, undefined)
  assert.equal(a.door, undefined)
  assert.deepEqual(pilot.slots, a.slots)
  const moving = draw({ use: true, drive: 1, turn: 1, jump: true }, (DT * 3) / 4, false, true)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].use, true)
  assert.equal(sent[0].fire, false)
  assert.deepEqual(sent[0].launch, { ...eye, yaw: pilot.yaw, pitch: pilot.pitch })
  flush()
  step(g, 3)
  const host = g.frame.pilots[0].door!
  assert.deepEqual(host.from, portal.from)
  assert.deepEqual(host.to, moving.pilots[0].door!.to)
  assert.ok(host.to.y > host.from.y)
  assert.equal(host.eyeHeight, portal.eyeHeight)
  assert.ok(!g.frame.shots.length)
  receive()
  assert.equal(seen.filter((e) => e.kind === 'door').length, 1)
})

test('the local aperture advances at full speed through delayed confirmation without a second launch', () => {
  for (const extra of [0, 3, 12, 30, 54]) {
    const { a, g, seen, draw, flush, receive, client } = drive(game(), 'dimension-door')
    const first = draw({ use: true })
    const start = first.pilots[0].door!.from.z
    for (let i = 1; i <= 72; i++) {
      if (i > extra) flush()
      g.advance()
      if (i % 3 === 0) receive()
      const frame = draw()
      const marker = frame.pilots[0].door!
      assert.ok(marker && client.driver?.door)
      const point = aperture(marker, apertureTick(frame))
      assert.ok(Math.abs(start - point.z - 250 * DT * i) < 1e-6, `delay ${extra}, step ${i}`)
      assert.ok(Math.abs(aperture(client.driver.door, client.latest.tick).z - point.z) < 1e-6)
      if (i % 3 === 0) assert.deepEqual(client.latest.pilots[0].door, a.door)
    }
    assert.equal(seen.filter((e) => e.kind === 'door').length, 1)
  }
})

test('a second Dimension Door press before the first reply hides the ring and waits for the host landing', () => {
  for (const blocked of [false, true]) {
    const { a, b, g, draw, sent, flush, seen, receive } = drive(game(), 'dimension-door')
    const from = a.z
    const marker = draw({ use: true }).pilots[0].door!
    const dest = aperture(marker, marker.start + 6)
    if (blocked) place(b, dest.x, dest.z)
    for (let i = 0; i < 5; i++) draw()
    const pending = draw({ use: true })
    assert.equal(pending.pilots[0].door, undefined)
    assert.equal(pending.pilots[0].z, from)
    assert.equal(sent.filter((p) => p.use).length, 2)
    flush()
    step(g, 3)
    assert.ok(a.door)
    receive()
    assert.equal(draw().pilots[0].door, undefined)
    step(g, 6)
    receive()
    const result = draw().pilots[0]
    assert.equal(result.door, undefined)
    assert.ok(Math.abs(result.z - (blocked ? from : dest.z)) < 0.001)
    assert.equal(seen.filter((e) => e.kind === 'door' && e.info !== 'blocked').length, 1)
    assert.equal(seen.filter((e) => e.info === 'blocked').length, Number(blocked))
    assert.equal(seen.filter((e) => e.kind === 'warp').length, Number(!blocked))
  }
})

test('a delayed burst preserves the portal flight between presses even with a parked tank', () => {
  const { g, a, draw, flush, receive } = drive(game(), 'dimension-door')
  const portal = draw({ use: true }).pilots[0].door!
  for (let i = 1; i < 24; i++) draw()
  draw({ use: true, fire: true })
  const destination = aperture(portal, portal.start + 24)
  flush()
  step(g, 26)
  assert.ok(a.door, 'the host must preserve the elapsed steps while the portal is flying')
  step(g, 1)
  assert.equal(a.door, undefined)
  assert.ok(dist(a, destination) < 0.001)
  assert.equal(g.frame.shots.length, 0, 'a pre-warp trigger must not fire from the destination')
  receive()
  const landed = draw()
  assert.ok(dist(landed.pilots[0], destination) < 0.001)
  assert.ok(!landed.shots.length && landed.pilots[0].slots.every((slot) => !slot))
})

test('rejected, dropped and expired portal previews stay gone and remote effects still play', () => {
  for (const action of ['reject', 'drop', 'die', 'expire']) {
    const { a, b, g, draw, sent, flush, receive, seen } = drive(game(), 'dimension-door')
    const first = draw({ use: true }).pilots[0].door!
    assert.ok(first)
    if (action === 'reject') sent[0].use = false
    if (action === 'drop') assert.equal(draw({ drop: true }).pilots[0].door, undefined)
    flush()
    step(g, 3)
    if (action === 'die') g.combat.eliminate(a)
    if (action === 'expire') {
      for (let i = 1; i <= first.expires - first.start; i++) draw()
      assert.equal(draw().pilots[0].door, undefined)
    }
    g.emit('door', b, b.id, { info: 'dimension-door', request: 1 })
    receive()
    assert.equal(draw().pilots[0].door, undefined, action)
    assert.equal(seen.filter((e) => e.kind === 'door' && e.who === b.id).length, 1)
  }
})

test('launch matches the driver’s displayed sight line while turning, driving and jumping', () => {
  const { draw, sent, flush, g } = drive()
  const pose = draw({ drive: 1, turn: 1, jump: true, fire: true }, DT * 1.4)
  const pilot = pose.pilots[0]
  const { eye, tip } = shotOrigin(pilot, g)
  const q = pose.shots[0]
  assert.ok(Math.abs(q.x - tip.x) < 1e-8 && Math.abs(q.y - tip.y) < 1e-8 && Math.abs(q.z - tip.z) < 1e-8)
  assert.deepEqual(sent[0].launch, { ...eye, yaw: pilot.yaw, pitch: pilot.pitch })
  assert.ok(sent[0].pose!.z < pilot.z)
  flush()
  step(g, 3)
  const fire = g.frame.events.find((e) => e.kind === 'fire')!
  assert.ok(dist(fire, tip) < 1e-7 && Math.abs(fire.y - tip.y) < 1e-7)
  assert.equal(fire.request, q.request)
  assert.equal(g.frame.shots[0].request, q.request)
  assert.ok(Math.abs(g.frame.shots[0].speed - q.speed) < 1e-8)
})

test('server snapshot takes over a launch at 0–900 ms latency without a replay or backward step', () => {
  for (const extra of [0, 3, 9, 21, 39, 54]) {
    const { seen, draw, flush, receive, g } = drive()
    const first = draw({ fire: true }).shots[0]
    let previous = first.z
    for (let i = 0; i < 70; i++) {
      if (i >= extra) {
        flush()
        g.advance()
        if (!(g.frame.tick % 3)) receive()
      }
      const { shots } = draw()
      assert.equal(shots.length, 1)
      assert.equal(shots[0].id, first.id)
      const travel = previous - shots[0].z
      assert.ok(Math.abs(travel - first.speed * DT) < 0.06, `lag ${extra} at ${i} travel ${travel}`)
      previous = shots[0].z
    }
    assert.equal(seen.filter((e) => e.kind === 'fire').length, 1)
  }
})

test('beam, tracer, wave, through-wall and guided confirmations never double their launch', () => {
  for (const flag of ['laser', 'thief', 'machine-gun', 'shock-wave', 'super-bullet', 'guided-missile']) {
    const { seen, g, draw, receive, flush } = drive(game(), flag)
    const f = draw({ fire: true })
    const kind = g.catalog.flags[flag].shot.kind ?? 'bolt'
    assert.equal(seen[0]?.kind, 'fire', flag)
    if (kind === 'beam') assert.ok(seen.some((e) => e.kind === 'beam' && e.end))
    if (kind === 'wave') assert.equal(seen.filter((e) => e.kind === 'wave').length, 1)
    const first = seen.length
    flush()
    step(g, 3)
    receive()
    const confirmed = draw()
    assert.equal(seen.filter((e) => ['fire', 'wave', 'beam'].includes(e.kind)).length, first, flag)
    assert.equal(confirmed.shots.length, kind === 'beam' ? 0 : 1)
    if (kind !== 'beam') assert.equal(confirmed.shots[0].id, f.shots[0].id)
  }
})

test('beam previews agree with the host beyond the arena and at mirrors', () => {
  for (const flag of ['machine-gun', 'laser']) {
    const match = game()
    place(match.a, 5, -207, 0, 12)
    const { g, draw, seen, flush } = drive(match, flag)
    draw({ fire: true })
    flush()
    step(g, 3)
    const local = seen.filter((e) => e.kind === 'beam')
    const host = snapshot(g.frame).events.filter((e) => e.kind === 'beam')
    assert.equal(local.length, 1)
    assert.equal(host.length, 1)
    assert.ok(local[0].end!.z < -350)
    assert.ok(Math.abs(local[0].end!.z - host[0].end!.z) < 0.01)
  }
  const mirror = blockSchema.parse({ at: [0, 0], size: [16, 2], height: 12, reflect: true })
  const { draw, seen } = drive(game({}, { blocks: [mirror] }), 'machine-gun')
  draw({ fire: true })
  const beams = seen.filter((e) => e.kind === 'beam')
  assert.equal(beams.length, 1)
  assert.ok(Math.abs(beams[0].end!.z - 1.09) < 0.001)
})

test('a confirmed collision clears speculative flight permanently without hiding the server hit', () => {
  const { b, g, seen, draw, flush, receive } = drive()
  place(b, 0, -1)
  const first = draw({ fire: true })
  assert.equal(b.hp, g.catalog.physics.health)
  assert.equal(first.shots.length, 1)
  flush()
  step(g, 3)
  receive()
  assert.equal(draw().shots.length, 1)
  step(g, 3)
  receive()
  assert.ok(seen.some((e) => e.kind === 'hit' || e.kind === 'blast'))
  for (let i = 0; i < 12; i++) assert.equal(draw().shots.length, 0)
  assert.equal(seen.filter((e) => e.kind === 'fire').length, 1)
})

test('rejected fire, multiple quick presses and slot reservations obey the host', () => {
  const { a, g, draw, flush, receive, seen } = drive()
  const count = a.slots.length
  for (let i = 0; i < count + 2; i++) draw({ fire: true })
  assert.equal(seen.length, count)
  assert.equal(draw().shots.length, count)
  a.slots.fill(1)
  a.cooldown = 1
  flush()
  step(g, 12)
  receive()
  const result = draw()
  assert.equal(result.shots.length, 0)
  assert.ok(result.pilots[0].slots.every((t) => t > 0 && t < 1))
  assert.equal(g.frame.shots.length, 0)
})

test('a muzzle at the map edge fires out of bounds on the client and host without a ricochet', () => {
  for (const flag of ['', 'ricochet', 'super-bullet', 'guided-missile']) {
    const match = game({ ricochet: true })
    const edge = match.g.map.size[1] / 2
    place(match.a, 0, -edge + 3)
    const { g, draw, flush, seen } = drive(match, flag)
    let preview = draw({ fire: true })
    flush()
    for (let i = 0; i < 8; i++) {
      step(g, 1)
      preview = draw()
    }
    for (const shot of [preview.shots[0], g.frame.shots[0]]) {
      assert.ok(shot && shot.z < -edge, flag)
      assert.equal(shot.yaw, 0)
    }
    assert.ok(![...seen, ...g.frame.events].some((e) => e.kind === 'bounce' || e.kind === 'spark'))
  }
})

test('near cover uses the same swept launch and reflection on both peers', () => {
  const box = blockSchema.parse({ kind: 'barrier', at: [0, 7], size: [24, 2], height: 8 })
  for (const flag of ['', 'super-bullet', 'guided-missile']) {
    const { a, g, draw, flush, receive } = drive(game({}, { blocks: [box] }), flag)
    const initial = draw({ fire: true })
    flush()
    step(g, 3)
    const host = g.frame.shots[0]
    if (!flag) {
      // The return trip intersects the shooter in the first live tick.
      // Preview the reflection without calling the hit locally.
      assert.ok(Math.abs(initial.shots[0].yaw) > 3)
      assert.equal(initial.pilots[0].hp, 1)
      assert.equal(a.hp, 0)
      receive()
      assert.equal(draw().shots.length, 0)
      continue
    }
    assert.equal(!!initial.shots.length, !!host, flag)
    if (host) {
      assert.ok(Math.abs(wrap(initial.shots[0].yaw - host.yaw)) < 1e-6)
      assert.equal(initial.shots[0].bounces, host.bounces)
    }
  }
})

test('ordinary and Ricochet shots cross a long alley without a bounce budget on either peer', () => {
  const blocks = [-4, 4].map((x) => blockSchema.parse({ at: [x, 0], size: [1, 340], height: 9 }))
  for (const flag of ['', 'ricochet']) {
    const match = game({ ricochet: !flag }, { blocks })
    place(match.a, 0, 130, Math.PI / 4)
    const { g, draw, flush } = drive(match, flag)
    draw({ fire: true })
    flush()
    step(g, 2)
    for (let tick = 1; tick <= 100; tick++) {
      const q = draw().shots[0]
      step(g, 1)
      const host = g.frame.shots[0]
      assert.ok(q && host, flag + tick)
      assert.ok(Math.abs(q.x - host.x) < 0.001 && Math.abs(q.z - host.z) < 0.001, `${tick} ${q.x} ${host.x}`)
    }
    const q = g.frame.shots[0]
    assert.ok(q.bounces < -15)
    assert.equal(snapshot(g.frame).shots[0].bounces, q.bounces)
    step(g, 115)
    assert.equal(g.frame.shots.length, 0)
  }
})

test('a laser traverses its full range through more than a hundred banks on both peers', () => {
  const blocks = [-4, 4].map((x) => blockSchema.parse({ at: [x, 0], size: [1, 340], height: 9 }))
  const match = game({}, { blocks })
  match.g.catalog.physics.shotRange = 10
  place(match.a, 0, 130, Math.PI / 2 - 0.21)
  const { g, draw, flush, seen } = drive(match, 'laser')
  draw({ fire: true })
  flush()
  step(g, 3)
  const local = seen.filter((e) => e.kind === 'beam')
  const server = g.frame.events.filter((e) => e.kind === 'beam')
  assert.ok(local.length > 100)
  const segments = server.at(-1)!.segments!
  assert.equal(server.length + segments.length / 6, local.length)
  const end = local.at(-1)!.end!
  assert.ok(Math.abs(end.x - segments.at(-3)!) < 0.001)
  assert.ok(Math.abs(end.z - segments.at(-1)!) < 0.001)
})

test('steering and shot proposals cannot select out-of-map poses, launches, velocity or hits', () => {
  const { g, a, sent, draw, flush } = drive()
  draw({ fire: true })
  const packet = sent[0]
  assert.ok(packet.pose && packet.launch)
  assert.ok(!packetSchema.safeParse({ ...packet, launch: { ...packet.launch, speed: 900 } }).success)
  assert.ok(!packetSchema.safeParse({ ...packet, pose: { ...packet.pose, x: NaN } }).success)
  assert.ok(!packetSchema.safeParse({ ...packet, pose: { ...packet.pose, hp: 10 } }).success)
  packet.pose.x += 77
  packet.launch.y += 45
  packet.launch.yaw = Math.PI
  flush()
  step(g, 3)
  assert.equal(a.x, 0)
  const q = g.frame.shots[0]
  assert.equal(q.yaw, 0)
  assert.equal(q.y, shotOrigin(a, g).eye.y)
  assert.equal(q.speed, g.catalog.physics.shotSpeed)
})

test('player-reported endpoints settle the host while delayed snapshots never change a stopped cockpit', () => {
  for (const hz of [48, 60, 90, 144, 240]) {
    const { g, a, client, sent } = drive()
    const random = randomSeed(114)
    let host = 0,
      t = 0
    const outgoing: { at: number; packet: ControlPacket }[] = []
    const incoming: { at: number; frame: Frame }[] = []
    let corrections = 0
    client.onCorrection = () => corrections++
    let stopped: { x: number; z: number; yaw: number } | undefined
    const placement = a.placement
    for (let i = 0; i < hz * 5; i++) {
      const dt = (0.8 + 0.4 * random()) / hz
      t += dt
      while (host + DT <= t) {
        host += DT
        while (outgoing.length && outgoing[0].at <= host) g.input(a.id, outgoing.shift()!.packet)
        g.advance()
        if (!(g.frame.tick % 3)) {
          incoming.push({ at: host + 0.08 + random() * 0.11, frame: snapshot(g.frame) })
          g.drainEvents()
        }
      }
      while (incoming.length && incoming[0].at <= t) {
        const { frame } = incoming.shift()!
        client.receive(frame, t * 1000)
      }
      const display = client.sample(t * 1000, dt, () => ({
        ...neutral(),
        drive: t > 0.38 && t < 2.15 ? 1 : 0,
        turn: t > 0.7 && t < 1.8 ? 1 : 0,
      }))
      for (const packet of sent.splice(0)) outgoing.push({ at: t + 0.056 + random() * 0.08, packet })
      const p = display.pilots[0]
      if (t > 2.25) {
        stopped ??= { x: p.x, z: p.z, yaw: p.yaw }
        assert.deepEqual({ x: p.x, z: p.z, yaw: p.yaw }, stopped, `${hz}Hz t=${t}`)
      }
    }
    assert.ok(stopped && dist(a, stopped) < 0.00001 && Math.abs(wrap(a.yaw - stopped.yaw)) < 0.00001)
    assert.equal(a.placement, placement, `${hz} Hz resynced`)
    assert.equal(corrections, 0)
  }
})

test('a stalled driver catches up in the same life and fires from the displayed muzzle after landing', () => {
  const { g, a, draw, flush, receive, client } = drive(game({ jump: true }, { size: [1500, 1500] }))
  const placement = a.placement
  const advance = (input: Partial<Commands>) => {
    draw(input)
    flush()
    g.advance()
    if (g.frame.tick % 3 === 0) receive()
  }
  for (let i = 0; i < 9; i++) advance({ drive: 1, jump: i === 4 })
  assert.ok(!a.grounded)
  // After the input grace period the host keeps simulating gravity. On
  // return, the same acknowledged control is now much farther along.
  step(g, 78)
  assert.ok(dist(a, client.driver!) > 15)
  receive()
  for (let i = 0; i < 315; i++) {
    advance({ drive: i < 255 ? 1 : 0, turn: i < 220 ? 0.5 : 0 })
    if (i === 6) assert.ok(dist(a, client.driver!) < 2, 'recovered before landing')
  }
  assert.ok(a.grounded && client.driver!.grounded)
  assert.equal(a.placement, placement)
  const frame = draw({ fire: true })
  const muzzle = shotOrigin(frame.pilots[0], g).tip
  flush()
  step(g, 3)
  const fire = g.frame.events.find((e) => e.kind === 'fire')!
  assert.ok(fire && dist(muzzle, fire) < 0.001 && Math.abs(muzzle.y - fire.y) < 0.001)
  assert.ok(Math.abs(wrap(frame.pilots[0].yaw - a.yaw)) < 0.00001)
})

test('a corrected held step replays only later controls and keeps the next launch at the cockpit', () => {
  const { g, a, draw, sent, client, flush, receive } = drive()
  for (let i = 0; i < 15; i++) draw({ drive: 1, turn: i > 9 ? 0.6 : 0 })
  const issued = sent.splice(0, 2)
  for (const packet of issued) g.input(a.id, packet)
  step(g, 4)
  assert.equal(a.age, 2)
  assert.equal(a.seq, issued[0].seq)
  // The server ended up on a different path without an explicit warp.
  // While this snapshot is in transit the driver is already turning.
  a.x += 25
  a.yaw = Math.PI - 0.05
  const confirmed = structuredClone(a)
  receive()
  const replay = new Prediction(g, a.id, { ...snapshot(g.frame), pilots: [confirmed] }, () => {}, true, true)
  for (let i = 2; i < 15; i++)
    replay.sample(i * 1000 * DT, DT, () => ({ ...neutral(), drive: 1, turn: i > 9 ? 0.6 : 0 }))
  assert.ok(dist(client.driver!, replay.driver!) < 0.001)
  assert.ok(Math.abs(wrap(client.driver!.yaw - replay.driver!.yaw)) < 0.00001)
  flush()
  step(g, 13)
  const frame = draw({ fire: true })
  flush()
  step(g, 2)
  const fire = g.frame.events.find((e) => e.kind === 'fire')!
  assert.ok(fire && dist(fire, shotOrigin(frame.pilots[0], g).tip) < 0.001)
})

test('a late acknowledgement from before a correction cannot pull a stopped cockpit back again', () => {
  const { g, a, draw, sent, flush, receive, client } = drive()
  for (let i = 0; i < 7; i++) draw()
  g.input(a.id, sent.shift()!)
  step(g, 3)
  a.x += 0.4
  receive()
  assert.equal(draw().pilots[0].x, 0.4)
  const corrected = sent.pop()!
  // Movement credit lets the host accept an older endpoint that was
  // already on the wire when the correction reached the cockpit.
  flush()
  step(g, 6)
  assert.equal(a.x, 0)
  receive()
  assert.equal(client.driver!.x, 0.4)
  g.input(a.id, corrected)
  step(g, 1)
  receive()
  assert.equal(a.x, 0.4)
  assert.equal(client.driver!.x, a.x)
})

test('a trigger sent before a large correction cannot shoot from a distant tank or spend a slot', () => {
  for (const change of ['horizontal', 'vertical', 'fall', 'heading', 'warp']) {
    const { g, a, draw, flush, receive, client } = drive(game(), 'dimension-door')
    const first = draw({ fire: true, use: true })
    assert.ok(first.shots.length && first.pilots[0].door)
    if (change === 'warp') relocate(a, { x: 35 })
    if (change === 'horizontal') a.x += 25
    if (change === 'vertical') Object.assign(a, { y: 20, grounded: false })
    if (change === 'fall') Object.assign(a, { y: 0.25, grounded: false })
    if (change === 'heading') a.yaw += Math.PI / 2
    flush()
    step(g, 3)
    assert.equal(g.frame.shots.length, 0, change)
    assert.equal(a.door, undefined, change)
    assert.ok(a.slots.every((n) => n === 0))
    receive()
    assert.ok(client.driver!.slots.every((n) => n === 0))
    assert.equal(client.driver!.door, undefined)
    const next = draw({ fire: true, use: true })
    const tip = shotOrigin(next.pilots[0], g).tip
    flush()
    step(g, 2)
    const fire = g.frame.events.find((e) => e.kind === 'fire')
    assert.ok(fire && dist(fire, tip) < 0.001 && Math.abs(fire.y - tip.y) < 0.001, change)
    assert.deepEqual(g.frame.pilots[0].door?.from, tip)
  }
})

test('a button press in flight across a host warp survives without moving back to its old pose', () => {
  const { draw, sent, g, a, flush, receive } = drive(game(), 'dimension-door')
  draw({ drop: true })
  assert.ok(sent[0].pose)
  relocate(a, { x: 28, z: -35, yaw: 1.4 })
  flush()
  step(g, 3)
  assert.equal(a.flag, '')
  assert.equal(a.x, 28)
  assert.equal(a.z, -35)
  receive()
  const cockpit = draw().pilots[0]
  assert.equal(cockpit.x, 28)
  assert.equal(cockpit.z, -35)
  assert.equal(cockpit.yaw, 1.4)
})

test('bursts preserve jumps and the speed in effect on the displayed pickup frame', () => {
  for (const lag of [2, 7, 16, 30]) {
    const { g, a, client, sent } = drive(game({ jump: true }, { size: [1600, 1600] }))
    const original = a.placement
    const random = randomSeed(1145)
    const mail: { ready: number; packet: ControlPacket }[] = []
    const frames: { ready: number; frame: Frame }[] = []
    const delivery = (tick: number) => tick + lag + Math.floor(random() * lag * 0.9)
    for (let n = 0; n < 720; n++) {
      while (mail.length && mail[0].ready <= n) g.input(a.id, mail.shift()!.packet)
      if (n === 86 || n === 338) equip(g, a, 'high-speed')
      if (n === 240 || n === 437) g.flags.clear(a)
      g.advance()
      if (!(n % 3)) {
        frames.push({ ready: delivery(n), frame: snapshot(g.frame) })
        g.drainEvents()
      }
      while (frames.length && frames[0].ready <= n) {
        const before = client.driver!
        client.receive(frames.shift()!.frame, n * DT * 1000)
        const after = client.driver!
        assert.equal(after.x, before.x)
        assert.equal(after.y, before.y)
        assert.equal(after.z, before.z)
        assert.equal(after.yaw, before.yaw)
      }
      client.sample(n * DT * 1000, DT, () => ({
        ...neutral(),
        drive: n > 30 && n < 515 ? 1 : 0,
        turn: n > 107 && n < 392 ? 0.69 : 0,
        jump: n === 80 || n === 268,
      }))
      for (const packet of sent.splice(0)) mail.push({ ready: delivery(n), packet })
    }
    assert.equal(a.placement, original)
    assert.equal(a.grounded, true)
    assert.ok(dist(a, client.driver!) < 0.001, `lag ${lag} ended ${dist(a, client.driver!)} apart`)
    assert.ok(Math.abs(wrap(a.yaw - client.driver!.yaw)) < 0.00001)
  }
})

test('holding a repeat blueprint predicts exactly the launch requests the server accepts', () => {
  const { g, a, draw, sent, seen, receive, flush } = drive(game(), 'machine-gun')
  const requests: number[] = []
  const accepted: number[] = []
  for (let tick = 0; tick < 135; tick++) {
    draw({ fire: tick === 0, held: tick < 117 })
    for (const packet of sent) if (packet.fire) requests.push(packet.seq)
    flush()
    g.advance()
    if (g.frame.tick % 3 === 0) {
      for (const e of g.frame.events) if (e.kind === 'fire' && e.who === a.id) accepted.push(e.request!)
      receive()
    }
  }
  assert.equal(accepted.length, 59)
  assert.deepEqual(accepted, requests)
  assert.deepEqual(
    seen.filter((e) => e.kind === 'fire').map((e) => e.request),
    accepted,
  )
})

test('a local drop cannot be undone by stale snapshots of the carried power', () => {
  const { initial, client, draw, a, g, flush, receive } = drive(game(), 'tiny')
  const stale = structuredClone(initial)
  assert.equal(draw({ drop: true }).pilots[0].flag, '')
  for (let i = 1; i < 8; i++) {
    stale.tick++
    client.receive(stale, i * DT * 1000)
    assert.equal(draw().pilots[0].flag, '')
  }
  flush()
  step(g, 12)
  receive()
  assert.equal(draw().pilots[0].flag, a.flag)
  assert.equal(a.flag, '')
})

test('a volley keeps its pellet identities and a missing fire event still hands off all shots', () => {
  const { g, a, b } = game()
  const id = 'rapid-fire'
  const f = g.catalog.flags[id]
  g.catalog.flags[id] = { ...f, shot: { ...f.shot, count: 4, spread: 30 } }
  const { draw, flush, receive, seen } = drive({ g, a, b }, id)
  const first = draw({ fire: true }).shots
  assert.equal(first.length, 4)
  assert.equal(new Set(first.map((q) => q.id)).size, 4)
  flush()
  step(g, 6)
  g.drainEvents()
  receive()
  assert.deepEqual(
    draw().shots.map((q) => q.id),
    first.map((q) => q.id),
  )
  assert.equal(seen.filter((e) => e.kind === 'fire').length, 1)
})

test('legacy hosts receive only their negotiated fields and remote launches keep their sounds', () => {
  const { g, a, b } = game()
  const oldPackets: ControlPacket[] = []
  const old = new Prediction(g, a.id, structuredClone(g.frame), (p) => oldPackets.push(p), true)
  old.sample(17, DT, () => ({ ...neutral(), fire: true }))
  assert.ok(!('pose' in oldPackets[0]) && !('launch' in oldPackets[0]))
  const { draw, client, seen } = drive({ g, a, b })
  draw({ fire: true })
  const f = snapshot(g.frame)
  f.tick += 3
  f.events.push({ kind: 'fire', who: b.id, team: b.team, request: seen[0].request, x: b.x, y: b.y, z: b.z })
  assert.equal(client.receive(f, 50)[0].who, b.id)
})

test('a between-tick fire and brake use the actual launch velocity at handoff', () => {
  const { g, draw, flush, receive } = drive()
  for (let i = 0; i < 14; i++) {
    draw({ drive: 1 })
    flush()
    g.advance()
  }
  const early = draw({}, DT / 4, true)
  const shot = early.shots[0]
  const first = draw({ fire: true }, (DT * 3) / 4).shots[0]
  assert.equal(first.id, shot.id)
  assert.equal(first.speed, g.catalog.physics.shotSpeed)
  flush()
  step(g, 3)
  assert.equal(g.frame.shots[0].speed, first.speed)
  receive()
  assert.ok(draw().shots[0].z < first.z)
})

test('a visible guided lock follows the same early curve on both peers', () => {
  const { g, a, b } = game()
  const { draw, flush, receive } = drive({ g, a, b }, 'guided-missile', () => {
    place(b, 12, -88)
    a.lock = b.id
  })
  const first = draw({ fire: true }).shots[0]
  flush()
  step(g, 14)
  let q = first
  for (let i = 0; i < 12; i++) q = draw().shots[0]
  const host = g.frame.shots[0]
  assert.ok(q.x > first.x && q.yaw > 0)
  assert.ok(dist(q, host) < 0.00001, JSON.stringify({ q, host }))
  receive()
  const confirmed = draw().shots[0]
  assert.equal(confirmed.id, first.id)
  assert.ok(confirmed.x >= q.x)
})

test('held controls while waiting to respawn cannot move the host away from the next muzzle', () => {
  for (const lag of [7, 1, 16]) {
    const { g, a, b, client, draw, sent, seen } = drive()
    const observer = new Prediction(g, b.id, snapshot(g.frame), () => {}, true, true)
    const outgoing: { tick: number; packet: ControlPacket }[] = []
    const incoming: { tick: number; frame: Frame }[] = []
    let queued = false,
      fired = false
    const remote: GameEvent[] = []
    for (let n = 1; n <= 255; n++) {
      if (n === 24) g.combat.eliminate(a)
      while (outgoing.length && outgoing[0].tick <= n) g.input(a.id, outgoing.shift()!.packet)
      g.advance()
      if (n % 3 === 0) {
        const frame = snapshot(g.frame)
        remote.push(...observer.receive(frame, n * DT * 1000))
        incoming.push({ tick: n + lag, frame })
        g.drainEvents()
      }
      while (incoming.length && incoming[0].tick <= n) client.receive(incoming.shift()!.frame, n * DT * 1000)
      const p = client.driver!
      const restart: boolean = !p.hp && !queued
      const launch: boolean = !!p.hp && queued && !fired
      queued ||= restart
      fired ||= launch
      draw({ drive: p.hp ? 0 : 1, turn: p.hp ? 0 : 1, jump: !p.hp, identify: restart, fire: launch })
      for (const packet of sent.splice(0)) outgoing.push({ tick: n + lag, packet })
    }
    const local = seen.filter((e) => e.kind === 'fire')
    const peer = remote.filter((e) => e.kind === 'fire' && e.who === a.id)
    assert.equal(local.length, 1)
    assert.equal(peer.length, 1)
    assert.equal(peer[0].request, local[0].request)
    const gap = Math.hypot(dist(peer[0], local[0]), peer[0].y - local[0].y)
    assert.ok(gap < 0.002, `${lag} ticks each way: muzzle differs by ${gap} m`)
    assert.ok(dist(a, client.driver!) < 0.002)
  }
})

test('a delayed death-screen packet from a previous client cannot steer or shoot after placement', () => {
  const { g, a, draw, flush, receive, sent } = drive()
  draw()
  flush()
  step(g, 3)
  g.combat.eliminate(a)
  a.respawn = 2 * DT
  const stale = (seq: number) =>
    g.input(a.id, {
      op: 'input',
      ...neutral(),
      seq,
      step: seq,
      drive: 1,
      turn: 1,
      jump: true,
      fire: true,
      identify: true,
    })
  stale(2)
  for (let seq = 3; seq < 12; seq++) stale(seq)
  step(g, 5)
  assert.ok(a.hp > 0)
  const spawn = g.frame.events.find((e) => e.kind === 'spawn' && e.who === a.id)!
  for (let seq = 12; seq < 24; seq++) stale(seq)
  step(g, 30)
  assert.equal(g.frame.shots.length, 0)
  assert.equal(dist(a, spawn), 0)
  assert.equal(a.y, spawn.y)
  receive()
  draw({ fire: true })
  const shot = sent[0]
  g.input(a.id, { ...shot, seq: 24, step: 24 })
  step(g, 3)
  assert.equal(g.frame.shots[0]?.request, 24)
})
