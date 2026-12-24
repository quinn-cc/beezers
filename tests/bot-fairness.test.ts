import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ability, observe, Perception } from '../src/server/perception.js'
import { readDriver, Instruments } from '../src/server/sensors.js'
import {
  canLeap,
  elevationAt,
  estimateAim,
  wantsShot,
  threatened,
  trackTarget,
} from '../src/server/tactics.js'
import { network } from '../src/server/network.js'
import trained from '../src/server/models/duelist.json' with { type: 'json' }
import { channels } from '../src/server/policy.js'
import { blockSchema } from '../src/shared/content.js'
import { HZ, neutral } from '../src/shared/types.js'
import { move } from '../src/shared/motion.js'
import { equip, game, place } from './fixture.js'

test('default cockpit is 60 degrees horizontally, obeys pitch and stops at solid cover', () => {
  const { a, b, g } = game()
  place(a, 0, 0)
  a.jam = 5
  place(b, 20, -30)
  assert.equal(observe(g, a).contacts.length, 0)
  b.x = 16
  assert.ok(observe(g, a).contacts[0].seen)
  b.x = 0
  b.y = 14
  assert.equal(observe(g, a).contacts.length, 0)
  a.pitch = Math.atan2(14, 30)
  assert.ok(observe(g, a).contacts[0].seen)
  a.bank = Math.PI / 2
  const lens = new Instruments(g, a, 90)
  assert.equal(lens.inView({ x: 13, y: 15.57, z: -30 }), false)
})

test('radar projects onto a rotated square and clips the objective before quantizing', () => {
  const { a, b, g } = game()
  place(a, 0, -189)
  place(b, 0, 96)
  const flag = g.frame.teamFlags[0]
  g.goals.assign(flag, b)
  flag.z = b.z
  const one = observe(g, a)
  assert.equal(one.contacts.length, 0)
  const cross = one.teamFlags.find((v) => v.team === flag.team)!
  assert.ok(cross.taken && cross.z > 0 && cross.z < 30)
  for (const secret of ['owner', 'vx', 'vy', 'vz', 'reset', 'flight', 'home']) assert.ok(!(secret in cross))
  b.z = 190
  flag.z = b.z
  flag.y = 23
  flag.vx = 17
  assert.deepEqual(observe(g, a), one)
  a.jam = 1
  assert.ok(!observe(g, a).teamFlags.some((v) => v.team === flag.team))
  a.jam = 0
  place(a, 0, 0)
  place(b, 185, 185)
  const diagonal = observe(g, a).contacts[0]
  assert.ok(diagonal && !diagonal.seen)
  a.yaw = Math.PI / 4
  assert.equal(observe(g, a).contacts.length, 0)
})

test('anonymous pilots keep private state while visible radar trails supply only geometry', () => {
  const { a, b, g } = game({ difficulty: 'ace', mode: 'solo' })
  place(b, 0, 59, 0, 7)
  equip(g, b, 'laser')
  const first = observe(g, a)
  assert.equal(first.contacts[0].elevation, 1)
  assert.equal(first.contacts[0].identified, undefined)
  b.y = 19
  b.name = 'New name'
  b.id = 'invisible-internal-key'
  equip(g, b, 'guided-missile')
  b.zoned = true
  b.protected = 5
  b.vx = 64
  b.vy = -16
  b.vz = -25
  b.cooldown = 3
  assert.deepEqual(observe(g, a), first)
  g.flags.clear(b)
  g.combat.fire(b)
  // Make an ordinary trail at the back of the radar.
  b.slots.fill(0)
  b.cooldown = 0
  if (!g.frame.shots.length) g.combat.fire(b)
  const q = g.frame.shots[0]
  assert.ok(q)
  const before = observe(g, a)
  assert.equal(before.incoming.length, 1)
  const { trail } = before.incoming[0]
  assert.deepEqual(
    [trail.x, trail.y, trail.z, trail.speed, trail.pitch, trail.yaw],
    [q.x, q.y, q.z, q.speed, q.pitch, q.yaw],
  )
  assert.equal(trail.distance, q.life * q.speed)
  assert.ok(Object.isFrozen(trail))
  for (const key of ['owner', 'id', 'team', 'flag', 'lock', 'life', 'maxLife', 'gateCd'])
    assert.ok(!(key in trail))
  for (const field of ['id', 'maxLife'])
    Object.defineProperty(q, field, {
      get() {
        throw Error('raw ' + field)
      },
    })
  assert.deepEqual(observe(g, a), before)
})

test('a return loses its motion estimate during occlusion, even if the server ID is unchanged', () => {
  const { a, b, g } = game()
  const first = observe(g, a)
  b.x += 2
  g.frame.tick += 6
  const second = observe(g, a, first)
  assert.ok(second.contacts[0].vx > 10)
  place(b, 0, 40)
  a.jam = 2
  g.frame.tick += 6
  const blank = observe(g, a, second)
  assert.equal(blank.contacts.length, 0)
  place(b, 4, -13)
  g.frame.tick += 6
  const fresh = observe(g, a, blank)
  assert.notEqual(fresh.contacts[0].id, second.contacts[0].id)
  assert.equal(fresh.contacts[0].vx, 0)
  assert.equal(fresh.contacts[0].samples, 1)
})

test('announcements need a visible callsign, expire, and cannot tag an anonymous or hidden blip', () => {
  const { a, b, g } = game({ difficulty: 'ace' })
  equip(g, b, 'laser')
  const hud = new Perception()
  hud.report(b.name, b.team, b.flag, 0)
  for (let i = 0; i <= 8; i++) {
    g.frame.tick = i
    const frame = hud.sample(g, a)
    if (i < 8) assert.equal(frame, undefined)
    else assert.equal(frame!.contacts[0].identified, 'laser')
  }
  equip(g, b, 'rapid-fire')
  assert.equal(observe(g, a).contacts[0].identified, undefined)
  for (let i = 9; i <= 17; i++) {
    g.frame.tick = i
    const frame = hud.sample(g, a)
    if (i === 17) assert.equal(frame!.contacts[0].identified, 'laser')
  }
  place(b, 0, 68)
  for (let i = 18; i <= 26; i++) {
    g.frame.tick = i
    const frame = hud.sample(g, a)
    if (i === 26) assert.equal(frame!.contacts[0].identified, undefined)
  }
  place(b, 0, -12)
  for (let i = 27; i <= 120; i++) {
    g.frame.tick = i
    const frame = hud.sample(g, a)
    if (i === 120) assert.equal(frame!.contacts[0].identified, undefined)
  }
})

test('the host must process a real delayed Identify before a power changes learned inputs', () => {
  const { a, b, g } = game({ difficulty: 'ace', mode: 'skirmish' })
  a.bot = true
  a.slots.fill(3)
  equip(g, b, 'steamroller')
  place(b, 0, -25, Math.PI)
  const records: { tick: number; ram: number }[] = []
  g.bots.setPolicy(a.id, {
    observe(input) {
      assert.equal(input.length, channels.length)
      records.push({ tick: g.frame.tick, ram: input[channels.indexOf('ram')] })
    },
  })
  let announcement = 0
  for (let i = 0; i < 32; i++) {
    g.advance()
    if (g.frame.events.some((e) => e.kind === 'identify' && e.who === a.id && e.other === b.id))
      announcement = g.frame.tick
    g.drainEvents()
  }
  const known = records.find((r) => r.ram)
  assert.ok(announcement > 0 && known)
  assert.ok(known.tick - announcement >= ability.ace.delay)
  assert.equal(records[0].ram, 0)
  assert.ok(a.vz > 0, 'backs away from an identified contact threat')
})

test('concealed changes leave the numeric observations and actual driver commands identical', () => {
  function replay(change: boolean, learned: boolean) {
    const { a, b, g } = game({ mode: 'solo', difficulty: 'ace' })
    const extra = g.add('third', 'Extra', a.team, a.model)
    place(b, 0, -24, Math.PI)
    place(extra, 0, 42)
    equip(g, extra, change ? 'laser' : 'guided-missile')
    extra.zoned = change
    extra.vx = change ? 30 : 0
    extra.cooldown = change ? 2.5 : 0
    if (change) {
      extra.id = 'other'
      b.id = 'alternate'
      g.frame.pilots.reverse()
      g.random()
      g.random()
    }
    g.frame.pickups.push({ id: 1, flag: change ? 'laser' : 'wings', x: 8, y: 0, z: 38, cooldown: 0 })
    const inputs: number[][] = []
    const actions = []
    g.bots.setPolicy(a.id, {
      act: learned ? network(trained, g.rules.mode).act : undefined,
      observe(v) {
        inputs.push([...v])
      },
    })
    for (let tick = 0; tick < 60; tick++) {
      g.frame.tick = tick
      actions.push({ ...g.bots.think(a) })
    }
    assert.ok(inputs.length > 8 && actions.some((v) => v.fire))
    return { inputs, actions }
  }
  for (const learned of [false, true]) assert.deepEqual(replay(false, learned), replay(true, learned))
})

test('sight estimates a jump from past cockpit poses and holds until an elevated landing', () => {
  const deck = blockSchema.parse({ at: [0, 0], size: [55, 100], height: 5 })
  const { a, b, g } = game({ difficulty: 'ace' }, { blocks: [deck] })
  place(a, 0, 30, 0, 5)
  place(b, 0, -30, Math.PI, 5)
  let prev = observe(g, a)
  const arc = (2 * g.catalog.physics.jump) / g.map.gravity
  let rising = false,
    falling = false,
    apex = false
  for (let tick = 1; tick <= Math.ceil(arc * HZ); tick++) {
    move(b, { ...neutral(), jump: tick === 1 }, g)
    g.frame.tick = tick
    if (tick % 4) continue
    const frame = observe(g, a, prev)
    prev = frame
    const c = frame.contacts[0]
    if (!c?.seen || c.samples < 2) continue
    const bottom = elevationAt(c, 0.6, g, 4 / HZ)
    const aim = estimateAim(readDriver(a, 0), c, [], 0.13, ability.ace, g)
    if (tick === 20) {
      assert.ok(bottom > 14 && !wantsShot(aim, c))
      rising = true
    }
    if (Math.abs(arc / 2 - tick / HZ) < 0.035) {
      assert.ok(bottom > 15 && !wantsShot(aim, c))
      apex = true
    }
    if (arc - tick / HZ < 0.44) {
      assert.equal(bottom, 5)
      assert.ok(wantsShot(aim, c))
      falling = true
    }
  }
  assert.ok(rising && apex && falling)
})

test('a jump needs clearance, a legal impulse and an actual threat', () => {
  const { a, b, g } = game({ jump: false })
  place(b, 0, 45)
  g.combat.fire(b)
  assert.ok(!canLeap(a, g))
  equip(g, a, 'jumping')
  assert.ok(canLeap(a, g))
  const s = observe(g, a)
  assert.ok(threatened(a, s, 0.1, g))
  a.shield = 1
  assert.ok(!threatened(a, s, 0.1, g))
  a.shield = 0
  equip(g, a, 'wings')
  a.grounded = false
  a.vy = 4
  assert.ok(!canLeap(a, g))
  a.vy = -4
  const pumps = g.catalog.flags.wings.motion.jumps!
  for (a.jumps = 0; a.jumps < pumps; a.jumps++) assert.ok(canLeap(a, g))
  assert.ok(!canLeap(a, g))
  a.grounded = true
  equip(g, a, 'burrow')
  assert.ok(!canLeap(a, g))
  const roof = blockSchema.parse({ at: [0, 0], size: [40, 40], floor: 3, height: 1 })
  const tunnel = game({ jump: true }, { blocks: [roof] })
  assert.ok(!canLeap(tunnel.a, tunnel.g))
})

test('radar alone can cue a turn but cannot reveal a power or resolve an elevation arrow', () => {
  const { a, b, g } = game({ mode: 'solo', difficulty: 'ace' })
  place(b, 26, -22)
  equip(g, b, 'laser')
  const c = observe(g, a).contacts[0]
  assert.ok(!c.seen && !c.identified && !c.carrying)
  assert.equal(trackTarget(a, [c], '', 0.14, ability.ace, g), c)
  b.y = 7
  assert.equal(trackTarget(a, observe(g, a).contacts, '', 0.14, ability.ace, g), undefined)
})
