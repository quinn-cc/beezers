import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { decode, encode } from '../src/shared/wire.js'
import { airTime, flightPose } from '../src/shared/flag-flight.js'
import { HZ, HEIGHT, type FlagFlight } from '../src/shared/types.js'
import { game, step, equip, place, catalog } from './fixture.js'
import { Visor } from '../src/client/render/gpu/fractures.js'

test('the impact stays on the same glass through defeat, clearing on respawn, subject change or intermission', () => {
  const { a, b } = game()
  const glass = new Visor()
  const view = (p = a, reduced = false, play = true) => {
    glass.update(p, 0.05, play, reduced)
    return glass.state.x
  }
  assert.equal(view(), 0)
  a.hp = 0
  assert.ok(view() > 0 && glass.state.x < 1)
  const seed = glass.state.y
  for (let i = 0; i < 120; i++) view()
  assert.equal(glass.state.y, seed)
  assert.equal(glass.state.x, 1)
  a.hp = 1
  assert.equal(view(), 0)
  a.hp = 0
  assert.equal(view(a, true), 1)
  assert.equal(glass.state.z, 0)
  b.hp = 0
  assert.equal(view(b), 0)
  assert.equal(view(a), 0)
  a.hp = 1
  view()
  a.hp = 0
  assert.ok(view() > 0)
  assert.equal(view(a, false, false), 0)
})

test('a replacement arrives at the same height, time and alpha for late observers in both directions', () => {
  const flight: FlagFlight = { path: 'arrive', altitude: 11, landing: 25, start: 40 }
  const duration = airTime(9.8)
  assert.ok(Math.abs(duration - 2.996598) < 0.001)
  for (const [t, y, alpha, portal] of [
    [0, 36, 0, 0],
    [0.125, 36, 0.5, 0.5],
    [0.25, 36, 1, 1],
    [0.5, 36, 1, 0],
    [0.75, 33.25, 1, 0],
    [1, 25, 1, 0],
  ]) {
    for (const path of ['arrive', 'depart'] as const) {
      const pose = flightPose(
        { ...flight, path },
        9.8,
        flight.start + duration * HZ * (path === 'arrive' ? t : 1 - t),
      )
      assert.ok(Math.abs(pose.y - y) + Math.abs(pose.opacity - alpha) + Math.abs(pose.portal - portal) < 1e-6)
    }
  }
})
test('rooftop and airborne releases follow the carrier height. The host conceals the power and gates collection until touchdown', () => {
  for (const [id, lift] of [
    ['quick-turn', 11],
    ['shield', 29.7],
  ] as const) {
    const { a, b, g } = game()
    place(a, 0, 0, 0, 5)
    equip(g, a, id)
    g.flags.clear(a, true)
    place(b, 0, 0)
    place(a, 24, 6)
    const item = g.frame.pickups[0],
      flight = item.flight!
    assert.equal(flight.altitude, lift)
    assert.equal(flight.launch, 5 + HEIGHT)
    const ticks = HZ * airTime(g.map.gravity, lift)
    assert.equal(flightPose(flight, g.map.gravity, 0).y, 5 + HEIGHT)
    assert.ok(Math.abs(flightPose(flight, g.map.gravity, ticks * 0.5).y - lift - (5 + HEIGHT) / 2) < 1e-6)
    assert.equal(flightPose(flight, g.map.gravity, ticks).y, 0)
    const packet = decode(deflateRawSync(encode(g.frame)))
    assert.ok(packet.op === 'frame')
    assert.deepEqual(packet.frame.pickups[0].flight, flight)
    assert.ok(!('flag' in packet.frame.pickups[0]))
    step(g, Math.ceil(ticks))
    assert.equal(b.flag, '')
    step(g, 1)
    assert.equal(b.flag, id)
  }
})
test('a cool pad chooses a clear destination, hovering before it becomes available. Authored pools stay on site', () => {
  for (const pool of [undefined, ['wings']]) {
    const { a, g } = game(
      { flags: 'boosts' },
      { pickups: [{ at: [0, 12], pool, cooldown: 8 }], respawnSpread: 25 },
    )
    step(g, 1)
    const site = g.frame.pickups[0]
    assert.equal(site.flight?.path, 'arrive')
    assert.equal(site.flight?.landing, 0)
    assert.equal(site.flight?.altitude, 11)
    assert.equal(site.x === 0 && site.z === 12, !!pool)
    assert.equal(a.flag, site.flag)
    assert.ok(site.flight!.start - g.frame.tick > 5 * HZ)
    step(g, 8 * HZ - 1)
    assert.ok(site.cooldown > 0)
    step(g, 1)
    assert.equal(site.flight, undefined)
    assert.equal(site.cooldown, 0)
  }
})
test('endurance stays private and travels with a drop. A spent power leaves through the portal', () => {
  for (const [id, limit] of [
    ['thief', 1],
    ['tiny', 4],
  ] as const) {
    const { g, a, b } = game()
    equip(g, a, id)
    for (let i = 1; i <= limit; i++) {
      const [giver, other] = i % 2 ? [a, b] : [b, a]
      g.flags.clear(giver, true)
      const item = g.frame.pickups[0]
      assert.equal(item.flight?.path, i === limit ? 'depart' : 'drop')
      place(other, giver.x, giver.z)
      place(giver, 20 * i, 20)
      step(g, 3 * HZ + 1)
      assert.equal(other.flag, i === limit ? '' : id)
      assert.equal(g.frame.pickups.length, 0)
    }
    assert.equal(catalog.flags[id].release?.grabs ?? 4, limit)
  }
})
test('manual team flag drops arc over the release point and friends can only touch them after landing', () => {
  const { g, a, b } = game()
  place(a, ...g.base(b))
  step(g, 1)
  place(a, 18, 13)
  place(b, 18, 13)
  step(g, 1, a, { drop: true })
  const flag = g.frame.teamFlags[1]
  assert.ok(flag.flight)
  step(g, 90)
  assert.ok(flag.y > 12 && flag.y < 12.1)
  step(g, 89)
  assert.equal(b.assists, 0)
  step(g, 1)
  assert.equal(b.assists, 1)
  assert.equal(flag.flight, undefined)
})
