import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { machineGunSound, meltSound, mushroomSound, shieldSound } from '../scripts/weapon-sounds.js'
import { createHost } from '../src/server/host.js'
import { spaceAt, listeningSpace, obstructed, RecentSounds } from '../src/client/acoustics.js'
import { backstop, game, equip, step, catalog, place } from './fixture.js'
import { cueFor, guidedThreat, worldCue } from '../src/client/cues.js'
import { HZ } from '../src/shared/types.js'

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

test('the melt cue is reproducible, distinct from the beam and fades to silence after it', () => {
  const melt = readFileSync('public/sounds/melt.wav')
  assert.deepEqual(melt, meltSound())
  const laser = readFileSync('public/sounds/laser.wav')
  assert.equal(melt.readUInt32LE(24), 22050)
  assert.equal(melt.readUInt16LE(22), 2)
  assert.equal(melt.readUInt16LE(34), 16)
  assert.ok(melt.length > laser.length)
  let peak = 0
  for (let i = laser.length; i < melt.length; i += 2) peak = Math.max(peak, Math.abs(melt.readInt16LE(i)))
  assert.ok(peak > 4096 && peak < 32767)
  assert.equal(melt.readInt32LE(melt.length - 4), 0)
})

test('Gruesome Killer keeps its deep pitch and adds level and treble to mushroom knockouts alone', () => {
  const normal = readFileSync('public/sounds/explosion.wav')
  const mushroom = readFileSync('public/sounds/mushroom.wav')
  assert.deepEqual(mushroom, mushroomSound())
  assert.equal(mushroom.length, normal.length)
  const bands = (bytes: Buffer) => {
    let level = 0,
      bass = 0,
      treble = 0,
      peak = 0,
      low = 0,
      previous = 0
    for (let i = 44; i < bytes.length; i += 4) {
      const v = bytes.readInt16LE(i)
      low += 0.067 * (v - low)
      level += v * v
      bass += low * low
      treble += (v - previous) ** 2
      peak = Math.max(peak, Math.abs(v))
      previous = v
    }
    return { level, bass, treble, peak }
  }
  const old = bands(normal),
    current = bands(mushroom)
  assert.ok(current.peak < 30000)
  assert.ok(current.level > old.level * 1.2 && current.level < old.level * 2)
  assert.ok(current.bass >= old.bass)
  assert.ok(current.treble / current.level > (old.treble / old.level) * 1.3)
  const { a, b, g } = game()
  const blast = { kind: 'blast' as const, who: b.id, other: a.id, x: b.x, y: b.y, z: b.z }
  for (const viewer of [a, b]) {
    const standard = worldCue(blast, viewer, b, g)!
    assert.equal(standard.cue, 'blast')
    assert.equal(standard.rate, 1)
    assert.deepEqual(worldCue({ ...blast, defeat: 'mushroom' }, viewer, b, g), {
      ...standard,
      cue: 'mushroom',
      rate: 0.73,
    })
  }
})

test('held Machine Gun plays one short mechanical report per launch and stops on release', () => {
  const bytes = readFileSync('public/sounds/machine_gun.wav')
  assert.deepEqual(bytes, machineGunSound())
  const duration = (bytes.length - 44) / bytes.readUInt32LE(28)
  assert.equal(bytes.readInt32LE(bytes.length - 4), 0)
  const { g, a, b } = game({ ricochet: false })
  place(b, 22, 12)
  equip(g, a, 'machine-gun')
  g.drainEvents()
  const recent = new RecentSounds()
  const rates = new Set<number>()
  let rounds = 0
  for (let tick = 0; tick < HZ + 12; tick++) {
    step(g, 1, a, { fire: tick === 0, held: tick < HZ })
    for (const event of g.frame.events) {
      if (event.kind === 'beam') assert.equal(worldCue(event, a, a, g), undefined)
      if (event.kind !== 'fire') continue
      assert.ok(tick < HZ)
      const local = worldCue(event, a, a, g)!
      const remote = worldCue(event, b, a, g)!
      assert.equal(local.cue, 'machineGun')
      assert.equal(remote.cue, local.cue)
      assert.equal(remote.rate, local.rate)
      assert.equal(tick, rounds * 2)
      assert.ok(duration / local.rate < 1 / 30)
      assert.ok(recent.accept(remote, (tick * 1000) / HZ))
      assert.ok(!recent.accept(remote, (tick * 1000) / HZ))
      rates.add(local.rate)
      rounds++
    }
    g.drainEvents()
  }
  assert.ok(rates.size > 3)
  assert.equal(rounds, 30)
})

test('a laser hit bubbles once at the victim, with distance, pan and no secondary explosion', () => {
  for (const health of [1, 2]) {
    const { g, a, b } = game({ ricochet: false, world: { health } })
    equip(g, a, 'laser')
    g.drainEvents()
    g.combat.fire(a)
    assert.equal(b.hp, health - 1)
    const incoming = g.frame.events.filter((e) => e.who === b.id)
    const impact = incoming.find((e) => e.kind === (health === 1 ? 'blast' : 'hit'))!
    const observer = { ...b, id: 'watch', x: 30, yaw: 0, hp: 1 }
    for (const listener of [a, b, observer]) {
      const sounds = incoming.map((e) => worldCue(e, listener, b, g)).filter(Boolean)
      assert.deepEqual(
        sounds.map((s) => s?.cue),
        ['melt'],
      )
      assert.equal(sounds[0]!.space, 0)
    }
    const local = worldCue(impact, b, b, g)!
    const shooter = worldCue(impact, { ...a, yaw: Math.PI / 2 }, b, g)!
    const near = worldCue(impact, observer, b, g)!
    assert.ok(local.volume > shooter.volume && shooter.volume > near.volume)
    assert.ok(Math.abs(shooter.pan) > 0.6 && shooter.rays![0].delay > 0)
    assert.ok(near.pan < 0 && near.rays![0].delay > shooter.rays![0].delay)
    const simple = worldCue(impact, observer, b, g, false)!
    assert.equal(simple.pan, near.pan)
    assert.equal(simple.rays, undefined)
    assert.equal(worldCue({ ...impact, x: 360 }, a, b, g), undefined)
  }
})

test('a reflected beam melting two tanks plays one sound per hull', () => {
  const { g, a, b } = game({}, backstop)
  equip(g, a, 'laser')
  g.drainEvents()
  g.combat.fire(a)
  assert.equal(a.hp + b.hp, 0)
  const recent = new RecentSounds()
  const heard = g.frame.events.flatMap((e) => {
    const cue = worldCue(e, a, g.player(e.who), g)
    return cue && recent.accept(cue, 0) ? [cue.cue] : []
  })
  assert.deepEqual(heard, ['laser', 'melt', 'melt'])
})

test('each shield charge sounds once, including depletion, and leaves the next hit lethal', () => {
  assert.deepEqual(readFileSync('public/sounds/shield_absorb.wav'), shieldSound())
  const { g, a, b } = game()
  equip(g, a, 'machine-gun')
  equip(g, b, 'shield')
  g.drainEvents()
  step(g, 6, a, { fire: true, held: true })
  assert.equal(b.shield, 0)
  assert.equal(b.hp, 1)
  assert.ok(g.frame.reports?.some((r) => r.text === 'Brook dropped Shield flag'))
  const incoming = g.frame.events.filter((e) => e.who === b.id)
  assert.deepEqual(
    incoming.map((e) => e.kind),
    ['block', 'block', 'block'],
  )
  const recent = new RecentSounds()
  for (const e of incoming) {
    const local = worldCue(e, b, b, g)!
    assert.equal(local.cue, 'absorb')
    assert.equal(local.space, -1)
    const remote = worldCue(e, a, b, g)!
    assert.equal(remote.cue, 'absorb')
    assert.ok(remote.volume < local.volume && recent.accept(remote, 0))
  }
  g.drainEvents()
  step(g, 2, a, { held: true })
  assert.equal(b.hp, 0)
  assert.deepEqual(
    g.frame.events
      .filter((e) => e.who === b.id)
      .map((e) => worldCue(e, b, b, g)?.cue)
      .filter(Boolean),
    ['blast'],
  )
})

test('Avenger counterattacks keep their own impact sound', () => {
  const { g, a, b } = game()
  equip(g, a, 'machine-gun')
  equip(g, b, 'avenger')
  g.combat.fire(a)
  const retaliation = g.frame.events.find((e) => e.kind === 'block')!
  assert.equal(worldCue(retaliation, b, b, g)?.cue, 'hit')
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
  for (const teamFlag of [false, true])
    for (const voluntary of [false, true]) {
      const { a, b, g } = game()
      if (teamFlag) {
        place(a, ...g.base(b))
        step(g, 1)
        assert.equal(a.teamFlag, b.team)
      } else equip(g, a, 'quick-turn')
      g.drainEvents()
      if (voluntary) step(g, 1, a, { drop: true })
      else g.combat.eliminate(a)
      assert.equal(a.teamFlag + a.flag, '')
      const events = g.frame.events.map((e) => cueFor(e, g.catalog)).filter(Boolean)
      assert.deepEqual(events, voluntary ? ['drop'] : ['blast'])
      assert.ok(teamFlag ? g.frame.teamFlags[1].flight : g.frame.pickups[0].flight)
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
            ? 'melt'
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
