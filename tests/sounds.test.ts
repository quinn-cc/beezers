import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHost } from '../src/server/host.js'
import { spaceAt, listeningSpace, obstructed } from '../src/client/acoustics.js'
import { game, equip, step, catalog, place } from './fixture.js'
import { cueFor, guidedThreat, worldCue } from '../src/client/cues.js'

test('sound overrides are unavailable even on a loopback host', async () => {
  const host = await createHost()
  try {
    const url = 'http://127.0.0.1:' + (await host.listen(0))
    for (const path of ['/api/sounds', '/api/sounds/fire']) {
      const response = await fetch(url + path, { headers: { 'X-Beezers': 'audio', Origin: url } })
      assert.equal(response.status, 404)
    }
  } finally {
    await host.close()
  }
})

test('Dimension Door whooshes once on launch and retains the arrival sound', () => {
  const { g, a } = game()
  equip(g, a, 'dimension-door')
  g.drainEvents()
  g.combat.use(a)
  const launch = g.frame.events.find((e) => e.kind === 'door')!
  assert.equal(cueFor(launch, g.catalog), 'door')
  assert.equal(cueFor({ ...launch, info: 'blocked' }, g.catalog), undefined)
  step(g, 18)
  g.combat.use(a)
  const arrival = g.frame.events.find((e) => e.kind === 'warp')!
  assert.equal(cueFor(arrival, g.catalog), 'warp')
})

test('maps single shot and pickup sounds without replaying each laser segment', () => {
  const event = { x: 0, y: 0, z: 0, who: 'p' }
  assert.equal(cueFor({ ...event, kind: 'fire', info: 'guided-missile' }, catalog), 'missile')
  assert.equal(cueFor({ ...event, kind: 'fire', info: 'laser' }, catalog), 'laser')
  assert.equal(cueFor({ ...event, kind: 'fire', info: 'super-bullet' }, catalog), 'fire')
  assert.equal(cueFor({ ...event, kind: 'beam' }, catalog), undefined)
  assert.equal(cueFor({ ...event, kind: 'wave' }, catalog), 'wave')
  assert.equal(cueFor({ ...event, kind: 'squall' }, catalog), 'pickup')
  assert.equal(cueFor({ ...event, kind: 'bounce' }, catalog), 'ricochet')
  assert.equal(cueFor({ ...event, kind: 'launch', info: '@lift' }, catalog), 'reflection')
  assert.equal(cueFor({ ...event, kind: 'launch', info: 'wings' }, catalog), 'flap')
  assert.equal(cueFor({ ...event, kind: 'launch' }, catalog), 'jump')
})

test('an incoming warning requires both an active guided shot and a lock on that pilot', () => {
  const { g, a, b } = game()
  place(b, 0, -59)
  equip(g, a, 'guided-missile')
  g.combat.use(a)
  assert.equal(a.lock, b.id)
  assert.equal(guidedThreat(b, g.frame, g), undefined)
  g.combat.fire(a)
  assert.equal(guidedThreat(a, g.frame, g), undefined)
  assert.equal(guidedThreat(b, g.frame, g), g.frame.shots[0])
  a.lock = ''
  assert.equal(guidedThreat(b, g.frame, g), undefined)
  a.lock = b.id
  step(g, 60)
  assert.equal(guidedThreat(b, g.frame, g), undefined)
})
test('special motion cues trigger on the transition, not on every tick or on equipping a flag', () => {
  const { g, a } = game(
    {},
    {
      gates: [
        [
          { at: [0, 0], yaw: 0 },
          { at: [30, 0], yaw: 0 },
        ],
      ],
    },
  )
  const played = () => g.frame.events.map((e) => cueFor(e, g.catalog))
  equip(g, a, 'burrow')
  assert.ok(!played().includes('burrow'))
  step(g, 48)
  assert.equal(played().filter((c) => c === 'burrow').length, 1)
  g.flags.clear(a)
  equip(g, a, 'phantom-zone')
  assert.ok(!played().includes('phantom'))
  step(g, 34, a, { drive: 1 })
  assert.equal(played().filter((c) => c === 'phantom').length, 1)
  assert.ok(!played().includes('warp'))
  assert.equal(cueFor({ ...a, who: a.id, kind: 'warp' }, g.catalog), 'warp')
})
test('outside recordings cross the wall filter while local and same-room cues bypass it', () => {
  const { g, a } = game(
    {},
    {
      blocks: [0, 18].map((x) => ({
        at: [x, 0],
        size: [10, 10],
        floor: 0,
        height: 6,
        yaw: 36,
        kind: 'hangar',
        reflect: false,
        shootThrough: false,
      })),
    },
  )
  place(a, 0, 0)
  assert.equal(listeningSpace(a, g), 0)
  equip(g, a, 'overthruster')
  const room = listeningSpace(a, g)
  assert.equal(room, 1)
  assert.equal(obstructed(room, -1), false)
  assert.equal(obstructed(room, spaceAt({ x: 1, y: 3, z: 0 }, g)), false)
  assert.equal(obstructed(room, spaceAt({ x: 18, y: 2, z: 0 }, g)), true)
  assert.equal(obstructed(room, spaceAt({ x: 0, y: 6, z: 0 }, g)), true)
  assert.equal(obstructed(room, 0), true)
  a.hp = 0
  assert.equal(listeningSpace(a, g), 0)
  a.hp = 1
  place(a, 12, -10)
  assert.equal(listeningSpace(a, g), 0)
  assert.equal(obstructed(0, room), false)
})

test('only a manual release makes the drop sound, including for a team flag', () => {
  for (const banner of [false, true])
    for (const voluntary of [false, true]) {
      const { a, b, g } = game()
      if (banner) {
        place(a, ...g.base(b))
        step(g, 1)
        assert.equal(a.banner, b.team)
      } else equip(g, a, 'quick-turn')
      g.drainEvents()
      if (voluntary) step(g, 1, a, { drop: true })
      else g.combat.eliminate(a)
      assert.equal(a.banner + a.flag, '')
      const events = g.frame.events.map((e) => cueFor(e, g.catalog)).filter(Boolean)
      assert.deepEqual(events, voluntary ? ['drop'] : ['blast'])
      assert.ok(banner ? g.frame.banners[1].flight : g.frame.pickups[0].flight)
    }
})
test('defeat sounds fit each material and never stack a drop chime or an explosion on the special cases', () => {
  for (const flag of ['shock-wave', 'laser', 'rapid-fire', 'steamroller']) {
    const { g, a, b } = game()
    equip(g, a, flag)
    equip(g, b, 'quick-turn')
    g.drainEvents()
    if (flag === 'steamroller') {
      place(b, 0, 9)
      step(g, 1, a, { drive: 1 })
    } else {
      g.combat.fire(a)
      step(g, 25)
    }
    assert.equal(b.hp, 0)
    const e = g.frame.events.find((e) => e.kind === 'blast' && e.who === b.id)!
    assert.ok(e)
    assert.ok(g.frame.pickups[0]?.flight)
    for (const viewer of [a, b]) {
      const heard = worldCue(e, viewer, b, g)
      assert.equal(
        heard?.cue,
        flag === 'shock-wave'
          ? 'wave'
          : flag === 'laser'
            ? undefined
            : flag === 'steamroller'
              ? 'roller'
              : 'blast',
      )
      if (flag === 'shock-wave') assert.equal(heard?.rate, 0.59)
      assert.equal(worldCue({ ...e, kind: 'drop' }, viewer, b, g), undefined)
    }
    assert.ok(!g.frame.events.some((e) => e.kind === 'drop' || e.kind === 'clean'))
  }
})
