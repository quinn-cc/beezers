import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prediction } from '../src/client/prediction.js'
import { LocalDoor } from '../src/client/local-door.js'
import { MatchStream } from '../src/client/match-stream.js'
import { Beams } from '../src/client/render/gpu/beams.js'
import { drivesThrough, freeFlagSlot } from '../src/shared/flag-pairs.js'
import { shotFlag, volley } from '../src/shared/launch.js'
import { pilotScore } from '../src/shared/pilots.js'
import { onRadar, sceneShots } from '../src/shared/shots.js'
import { DT, HZ, neutral, type ControlPacket, type GameEvent } from '../src/shared/types.js'
import { decode, encode } from '../src/shared/wire.js'
import { shotOrigin, visible } from '../src/shared/vision.js'
import { activeCatalog } from '../src/shared/world.js'
import { catalog, equip, game, place, step } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

const pair = () => game({}, { plugins: ['double-flags'] })
const pad = (flag: string, x = 0) => ({ at: [x, 12] as [number, number], cooldown: 7, pool: [flag] })

test('only Apocalypse opts in and picking up a second power never replaces the first or consumes a third', () => {
  assert.deepEqual(
    Object.values(catalog.maps)
      .filter((map) => map.plugins?.includes('double-flags'))
      .map((map) => map.id),
    ['apocalypse'],
  )
  for (const dual of [true, false]) {
    const { g, a } = game(
      {},
      {
        plugins: dual ? ['double-flags'] : [],
        pickups: [pad('high-speed'), pad('high-speed', 10), pad('laser', 20), pad('shield', 30)],
      },
    )
    const [first, duplicate, second, third] = g.frame.pickups
    step(g, 1)
    assert.equal(a.flag, 'high-speed')
    assert.equal(freeFlagSlot(a, g), dual)
    place(a, 10, 12)
    step(g, 1)
    assert.equal(duplicate.cooldown, 0)
    place(a, 20, 12)
    step(g, 1)
    assert.equal(a.flag, dual ? 'high-speed+laser' : 'high-speed')
    assert.equal(second.cooldown > 0, dual)
    assert.ok(first.cooldown > 0)
    assert.ok(!freeFlagSlot(a, g))
    place(a, 30, 12)
    step(g, 2)
    assert.equal(third.cooldown, 0)
    const lastId = g.flags.heldId(a)
    step(g, 1, a, { drop: true })
    assert.equal(a.flag, dual ? 'high-speed' : '')
    assert.equal(a.pair, undefined)
    const drop = g.frame.pickups.find((item) => item.id === lastId)
    assert.equal(drop?.flag, dual ? 'laser' : 'high-speed')
    assert.equal(drop?.flight?.path, 'drop')
    step(g, 1)
    assert.equal(a.flag, dual ? 'high-speed+shield' : 'shield')
    assert.ok(third.cooldown > 0)
  }
})

test('every stock pair is order independent in play and never becomes a spawn option', () => {
  const { g, a, b } = pair()
  place(b, 65, 32)
  const flags = g.catalog.flags
  const names = Object.keys(flags)
  assert.ok(!Object.hasOwn(flags, 'laser+shield'))
  assert.equal(flags['shield+shield'], undefined)
  assert.equal(flags['laser+shield+tiny'], undefined)
  assert.equal(flags['unknown+shield'], undefined)
  const stock = Object.keys(catalog.flags)
  for (const first of stock)
    for (const last of stock) {
      if (first === last) continue
      equip(g, a, first)
      equip(g, a, last)
      const combo = flags[a.flag]
      const reverse = flags[last + '+' + first]
      assert.deepEqual(combo.components, [flags[first], flags[last]])
      for (const key of ['motion', 'shot', 'chassis', 'sight', 'use', 'weapons'] as const)
        assert.deepEqual(combo[key], reverse[key], a.flag + ' / ' + key)
      assert.equal(a.slots.length, combo.shot.slots ?? g.catalog.physics.slots)
      const { plans, reload } = volley(a, g)
      assert.ok(reload > 0 && Number.isFinite(reload))
      assert.ok(plans.length === 1 || plans.length === 2)
      a.slots.fill(0)
      a.cooldown = 0
      a.fired = 10
      g.drainEvents()
      g.combat.fire(a, 5)
      assert.equal(g.frame.events.filter((e) => e.kind === 'fire').length, plans.length, combo.id)
      for (const shot of g.frame.shots) {
        assert.ok([shot.x, shot.y, shot.z, shot.speed, shot.life].every(Number.isFinite), combo.id)
        assert.ok(flags[shot.flag])
      }
      g.frame.shots.length = 0
      g.flags.clear(a)
      assert.equal(g.flags.held(a).length, 0)
      assert.equal(a.flag, '')
    }
  assert.deepEqual(Object.keys(flags), names)
  assert.deepEqual(Object.keys(structuredClone(flags)), names)
  assert.ok(names.every((id) => !id.includes('+')))
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(flags))), names)
  assert.equal(catalog.flags['laser+shield'], undefined)
})

test('movement, shot, cloak and radar effects compose and the remaining power immediately works on its own', () => {
  const { g, a, b } = pair()
  equip(g, a, 'high-speed')
  equip(g, a, 'laser')
  place(b, 30, 12)
  step(g, HZ, a, { drive: 1 })
  assert.ok(Math.abs(a.vz) > g.catalog.physics.speed)
  place(a, 0, 12)
  place(b, 0, -12)
  g.combat.fire(a)
  assert.equal(b.hp, 0)
  assert.equal(g.frame.shots.length, 0)
  g.flags.clear(a)
  equip(g, a, 'cloaking')
  equip(g, a, 'stealth')
  assert.equal(g.catalog.flags[a.flag].sight.cloak, 'always')
  assert.ok(g.catalog.flags[a.flag].sight.noBlip)
  step(g, 1, a, { drop: true })
  assert.equal(a.flag, 'cloaking')
  assert.equal(g.catalog.flags[a.flag].sight.noBlip, undefined)
})

test('a partially spent Shield keeps its hits across pickup, wire frames, and a break leaves the other flag', () => {
  const { g, a, b } = pair()
  equip(g, a, 'shield')
  equip(g, b, 'laser')
  const hit = () => {
    b.slots.fill(0)
    b.cooldown = 0
    g.combat.fire(b)
  }
  hit()
  assert.equal(a.shield, 2)
  equip(g, a, 'quick-turn')
  hit()
  const packet = decode(encode(g.frame))
  assert.equal(packet.op, 'frame')
  const received = packet.frame.pilots[0]
  assert.deepEqual(received.pair, a.pair)
  assert.equal(received.pair?.[0].shield, 1)
  assert.equal(received.shield, 1)
  const local = activeCatalog({ ...catalog, maps: { ...catalog.maps, windward: g.map } }, g.rules)
  assert.equal(local.flags[received.flag].motion.turn, 2)
  hit()
  assert.equal(a.hp, 1)
  assert.equal(a.shield, 0)
  assert.equal(a.flag, 'quick-turn')
  assert.deepEqual(
    g.frame.pickups.map((x) => x.flag),
    ['shield'],
  )
})

test('shot limits and timers belong to the original powers, including simultaneous expiry', () => {
  const { g, a, b } = game(
    {
      flagSettings: {
        'high-speed': { duration: 1 },
        'rapid-fire': { charges: 2 },
        laser: { charges: 1 },
      },
    },
    { plugins: ['double-flags'] },
  )
  place(b, 40, 0)
  equip(g, a, 'high-speed')
  step(g, HZ / 2)
  equip(g, a, 'rapid-fire')
  g.combat.fire(a)
  assert.equal(a.charges, 1)
  step(g, HZ / 2)
  assert.equal(a.flag, 'rapid-fire')
  assert.equal(a.charges, 1)
  equip(g, a, 'laser')
  g.combat.fire(a)
  assert.equal(a.reload, g.catalog.physics.reload)
  assert.equal(a.flag, '')
  assert.equal(a.charges, 0)
  assert.equal(g.flags.held(a).length, 0)
})

test('a power and a team flag fit in either order, while two objectives or a third power never fit', () => {
  for (const objectiveFirst of [false, true]) {
    const { g, a } = game(
      { captureWipe: false },
      { plugins: ['double-flags'], pickups: [pad('shield'), pad('laser', 12)] },
    )
    const [home, enemy] = g.frame.teamFlags
    if (objectiveFirst) g.goals.assign(enemy, a)
    step(g, 1)
    if (!objectiveFirst) {
      place(a, ...enemy.home)
      step(g, 1)
    }
    assert.equal(a.flag, 'shield')
    assert.equal(a.teamFlag, enemy.team)
    place(a, 12, 12)
    step(g, 1)
    assert.equal(g.frame.pickups[1].cooldown, 0)
    g.goals.assign(home, a)
    assert.equal(home.owner, '')
    place(a, ...home.home)
    step(g, 2)
    assert.equal(g.frame.scores[a.team], 1)
    assert.equal(a.teamFlag, '')
    assert.equal(a.flag, 'shield')
    assert.equal(a.shield, 3)
    assert.ok(freeFlagSlot(a, g))
  }
})

test('Own Team Geno adds the team cascade to a Laser and releasing the objective preserves the Laser', () => {
  const { g, a, b } = game({}, { plugins: ['double-flags', 'own-team-geno'] })
  const c = g.add('c', 'Callie', b.team, b.model, { selection: 'exact' })
  c.protected = 0
  place(c, 35, -12)
  equip(g, a, 'laser')
  g.goals.assign(g.frame.teamFlags[0], a)
  const shot = g.catalog.flags[shotFlag(a, g)].shot
  assert.equal(shot.kind, 'beam')
  assert.equal(shot.teamCascade, true)
  g.combat.fire(a)
  assert.equal(b.hp + c.hp, 0)
  step(g, 1, a, { drop: true })
  assert.equal(a.teamFlag, '')
  assert.equal(a.flag, 'laser')
  assert.equal(shotFlag(a, g), 'laser')
})

test('a duel reset removes both powers and names them, while death drops two distinct flags', () => {
  const { g, a, b } = game({}, { plugins: catalog.maps.apocalypse.plugins })
  const messages: string[] = []
  g.tell = (_, text) => messages.push(text)
  equip(g, a, 'laser')
  equip(g, a, 'high-speed')
  equip(g, b, 'quick-turn')
  equip(g, b, 'wings')
  const ids = g.flags
    .held(b)
    .map((x) => x.id)
    .sort()
  g.combat.fire(a)
  assert.equal(a.flag + b.flag, '')
  assert.equal(a.pair ?? b.pair, undefined)
  assert.deepEqual(g.frame.pickups.map((x) => x.id).sort(), ids)
  assert.match(messages.join(' '), /1v1.*Laser.*High Speed/)
})

test('Fifty Point consumes only its own reserved pad and scores from the combined launch snapshot', () => {
  for (const fpFirst of [false, true]) {
    const { g, a, b } = game({}, { plugins: ['double-flags'], pickups: [pad('fifty-point')] })
    if (!fpFirst) equip(g, a, 'shield')
    step(g, 1)
    if (fpFirst) equip(g, a, 'shield')
    assert.equal(g.frame.pickups.length, 0)
    g.combat.fire(a)
    assert.equal(a.flag, 'shield')
    assert.equal(a.shield, 3)
    assert.equal(g.frame.pickups.length, 1)
    assert.equal(g.frame.pickups[0].id, 0)
    assert.ok(g.frame.pickups[0].cooldown > 0)
    assert.ok(g.frame.shots[0].flag.includes('fifty-point'))
    step(g, HZ / 2)
    assert.equal(pilotScore(a), 50)
    assert.equal(pilotScore(b), -50)
  }
})

test('Thief exchanges just one power and keeps the exact shield, inventory ID and remaining hits', () => {
  const { g, a, b } = pair()
  equip(g, b, 'shield')
  assert.ok(g.flags.block(b))
  const shield = g.flags.heldId(b)
  equip(g, b, 'high-speed')
  equip(g, a, 'high-speed')
  equip(g, a, 'thief')
  g.combat.fire(a)
  assert.equal(a.flag, 'high-speed+shield')
  assert.equal(a.shield, 2)
  assert.equal(g.flags.heldId(a), shield)
  assert.equal(b.flag, 'high-speed')
  assert.equal(b.shield, 0)
})

test('a last-charge Thief still steals and never spends a charge from its replacement', () => {
  for (const dual of [false, true]) {
    const { g, a, b } = game(
      { flagSettings: { thief: { charges: 1 }, shield: { charges: 3 } } },
      { plugins: dual ? ['double-flags'] : [] },
    )
    if (dual) equip(g, a, 'high-speed')
    equip(g, a, 'thief')
    equip(g, b, 'shield')
    g.combat.fire(a)
    assert.equal(b.flag, '')
    assert.equal(a.flag, dual ? 'high-speed+shield' : 'shield')
    assert.equal(a.charges, 3)
  }
})

test('using two active powers locks and launches a portal, then losing the partner preserves the door', () => {
  const { g, a, b } = pair()
  equip(g, a, 'dimension-door')
  equip(g, a, 'guided-missile')
  g.combat.use(a)
  assert.equal(a.lock, b.id)
  assert.ok(a.door)
  const door = a.door
  g.flags.release(a, 'guided-missile')
  assert.equal(a.lock, '')
  assert.equal(a.door, door)
  g.flags.clear(a)
  equip(g, a, 'overthruster')
  equip(g, a, 'phantom-zone')
  assert.ok(drivesThrough(g.catalog.flags[a.flag].motion))
  assert.equal(g.catalog.flags[a.flag].motion.traverse, 'gate')
})

test('a Laser and Shock Wave fire together on one reload without duplicating local effects on acknowledgement', () => {
  const { g, a, b } = pair()
  place(b, 75, 50)
  equip(g, a, 'laser')
  equip(g, a, 'shock-wave')
  g.drainEvents()
  const sent: ControlPacket[] = [],
    seen: GameEvent[] = []
  const client = new Prediction(g, a.id, structuredClone(g.frame), (m) => sent.push(m), true, true)
  client.onPreview = (e) => seen.push(e)
  const preview = client.sample(DT * 1000, DT, () => ({ ...neutral(), fire: true }))
  assert.equal(preview.shots.length, 1)
  const wave = preview.shots[0]
  assert.equal(wave.kind, 'wave')
  assert.equal(wave.pellet, 1)
  assert.equal(preview.pilots[0].slots.filter(Boolean).length, 1)
  g.input(a.id, sent[0])
  step(g, 3)
  assert.equal(a.slots.filter(Boolean).length, 1)
  assert.equal(g.frame.shots.length, 1)
  assert.equal(g.frame.shots[0].pellet, wave.pellet)
  const packet = decode(encode(g.frame))
  assert.equal(packet.op, 'frame')
  seen.push(...client.receive(packet.frame, DT * 1000))
  assert.equal(seen.filter((e) => e.kind === 'fire').length, 2)
  assert.equal(seen.filter((e) => e.kind === 'wave').length, 1)
  const next = client.sample(DT * 2000, DT, neutral)
  assert.equal(next.shots[0].id, wave.id)
})

test('a real Apocalypse room sends both slots and supports an individual /flag reset by ID', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const peer = await join({
    ...pilot,
    action: 'create',
    rules: { ...catalog.defaults, map: 'apocalypse', teams: ['kites', 'finches'], fill: 0 },
  })
  const { code, id } = await peer.next('welcome')
  await peer.spawn(id)
  const match = host.rooms.rooms.get(code)!.match
  const p = match.player(id)!
  const request = async (line: string, match: RegExp) => {
    peer.send({ op: 'command', line })
    return peer.next('notice', (m) => m.lines.some((row) => match.test(row)))
  }
  await request('/flag give Finch L', /Gave L/)
  const first = match.flags.heldId(p)
  await request('/flag give Finch SH', /Gave SH/)
  const second = match.flags.heldId(p)
  assert.notEqual(first, second)
  const snapshot = await peer.next('frame', (m) => !!m.frame.pilots.find((driver) => driver.id === id)?.pair)
  assert.equal(snapshot.frame.pilots.find((driver) => driver.id === id)?.flag, 'laser+shield')
  await request('/flag give Finch GM', /No free flag slot/)
  await request('/flag reset #' + first, /Flags reset/)
  assert.equal(p.flag, 'shield')
  assert.equal(match.flags.heldId(p), second)
  assert.equal(p.shield, 3)
  await request('/flag reset all noteam', /Flags reset/)
  assert.equal(p.flag, '')
  assert.equal(match.flags.held(p).length, 0)
})

test('the public Apocalypse room gives late spectators the same combined powers as the driver', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const code = 'APOCTF'
  const driver = await join({ ...pilot, action: 'join', code })
  const hello = await driver.next('welcome')
  await driver.spawn(hello.id)
  const match = host.rooms.rooms.get(code)!.match
  const p = match.player(hello.id)!
  for (const power of ['shield', 'laser']) {
    const pickup = match.frame.pickups.find((site) => site.flag === power && !site.cooldown)!
    place(p, pickup.x, pickup.z, 0, pickup.y)
    await driver.next('frame', ({ frame }) =>
      frame.pilots.some((v) => v.id === p.id && (v.flag === power || v.pair?.[1].flag === power)),
    )
  }
  const observer = await join({ ...pilot, action: 'watch', name: 'Robin', code })
  const welcome = await observer.next('welcome')
  const stream = new MatchStream(catalog, welcome, () => {})
  const received = welcome.frame.pilots.find((v) => v.id === p.id)!
  assert.deepEqual(received.pair, p.pair)
  assert.equal(received.shield, 3)
  assert.equal(stream.arena.catalog.flags[received.flag].shot.kind, 'beam')
  assert.equal(stream.arena.catalog.flags[received.flag].code, 'SH+L')
  driver.send({ op: 'input', ...neutral(), seq: p.seq + 1, drop: true })
  const update = await observer.next('frame', ({ frame }) =>
    frame.pilots.some((v) => v.id === p.id && v.flag === 'shield'),
  )
  assert.equal(update.frame.pilots.find((v) => v.id === p.id)?.pair, undefined)
})

test('Fifty Point and Fifty Fifty pay for one knockout and keep independent scoring rules', () => {
  const { g, a, b } = pair()
  const messages: string[] = []
  g.tell = (id, text) => {
    assert.equal(id, a.id)
    messages.push(text)
  }
  equip(g, a, 'fifty-fifty')
  equip(g, a, 'fifty-point')
  g.combat.fire(a)
  assert.equal(a.flag, 'fifty-fifty')
  assert.equal(messages.length, 0)
  step(g, HZ / 2)
  assert.equal(a.kills, 1)
  assert.equal(b.losses, 1)
  assert.equal(messages.length, 1)
  assert.equal(pilotScore(a), messages[0].startsWith('Congrats') ? 70 : 30)
  assert.equal(pilotScore(b), -50)
})

test('Thief can move a reserved Fifty Point between two pairs without duplicating its site', () => {
  const { g, a, b } = game({}, { plugins: ['double-flags'], pickups: [pad('fifty-point')] })
  equip(g, a, 'quick-turn')
  step(g, 1)
  const carried = g.flags.heldId(a)
  assert.equal(g.frame.pickups.length, 0)
  equip(g, b, 'shield')
  equip(g, b, 'thief')
  g.combat.fire(b)
  assert.equal(a.flag, 'quick-turn')
  assert.equal(b.flag, 'shield+fifty-point')
  assert.equal(g.flags.heldId(b), carried)
  assert.equal(g.frame.pickups.length, 0)
  step(g, HZ)
  g.combat.fire(b)
  assert.equal(b.flag, 'shield')
  assert.deepEqual(
    g.frame.pickups.map((p) => p.id),
    [0],
  )
  assert.ok(g.frame.pickups[0].cooldown > 0)
})

test('a full pair cannot grab an objective, and passing one leaves the companion power in place', () => {
  const { g, a } = pair()
  const enemy = g.frame.teamFlags[1]
  equip(g, a, 'laser')
  equip(g, a, 'tiny')
  place(a, ...enemy.home)
  step(g, 1)
  assert.equal(enemy.owner, '')
  step(g, 1, a, { drop: true })
  assert.equal(a.teamFlag, enemy.team)
  assert.equal(a.flag, 'laser')
  step(g, 1, a, { pass: true })
  assert.equal(a.teamFlag, '')
  assert.equal(a.flag, 'laser')
  assert.equal(enemy.owner, '')
  assert.ok(enemy.vz < 0)
})

test('a mixed volley needs room for both projectiles and never partially fires at the shot limit', () => {
  const { g, a } = pair()
  equip(g, a, 'guided-missile')
  equip(g, a, 'shock-wave')
  for (let i = 0; i < 29; i++) g.combat.mine(a)
  g.combat.fire(a)
  assert.equal(g.frame.shots.length, 29)
  assert.equal(a.slots.filter(Boolean).length, 0)
  g.frame.shots.pop()
  g.combat.fire(a)
  assert.equal(g.frame.shots.length, 30)
  assert.deepEqual(
    g.frame.shots.slice(-2).map((q) => q.kind),
    ['bolt', 'wave'],
  )
  assert.equal(a.slots.filter(Boolean).length, 1)
})

test('a predicted drop or a spent Fifty Point preserves Shield when earlier server frames arrive', () => {
  for (const fire of [false, true]) {
    const { g, a, b } = pair()
    place(b, 55, 55)
    equip(g, a, 'shield')
    g.flags.block(a)
    equip(g, a, 'fifty-point')
    const raw = structuredClone(g.frame)
    const sent: ControlPacket[] = []
    const client = new Prediction(g, a.id, raw, (m) => sent.push(m), true, true)
    const local = client.sample(DT * 1000, DT, () => ({ ...neutral(), fire, drop: !fire })).pilots[0]
    assert.equal(local.flag, 'shield')
    assert.equal(local.shield, 2)
    assert.equal(local.pair, undefined)
    assert.equal(raw.pilots[0].pair?.[1].charges, 1)
    step(g, 1)
    client.receive(structuredClone(g.frame), DT * 2000)
    assert.equal(client.driver?.flag, 'shield')
    g.input(a.id, sent[0])
    step(g, 3)
    client.receive(structuredClone(g.frame), DT * 4000)
    assert.equal(a.flag, 'shield')
    assert.equal(client.driver?.shield, 2)
    assert.equal(g.frame.pickups.length, Number(!fire))
  }
})

test('local portal time and audio survive the companion slot changing before acknowledgement', () => {
  const { g, a } = pair()
  equip(g, a, 'dimension-door')
  const local = new LocalDoor(g)
  const view = { ...shotOrigin(a, g).eye, yaw: a.yaw, pitch: a.pitch }
  const events: GameEvent[] = []
  assert.ok(local.start(a, view, 0, 1, 0, (e) => events.push(e)))
  equip(g, a, 'high-speed')
  const copy = structuredClone(a)
  local.draw(copy, 0, 100)
  assert.ok(copy.door && copy.door.start < 0)
  a.seq = 1
  g.combat.use(a)
  const ack = local.receive(a, g.frame.events)
  assert.ok(!ack.some((e) => e.kind === 'door'))
  assert.equal(events.length, 1)
  g.flags.release(a, 'high-speed')
  local.draw(a, 0, 200)
  assert.ok(a.door && a.door.start < copy.door.start)
})

test('the objective stays public while a companion power conceals the tank', () => {
  const { g, a, b } = pair()
  const objective = g.frame.teamFlags[1]
  g.goals.assign(objective, a)
  equip(g, a, 'cloaking')
  equip(g, b, 'laser')
  assert.equal(visible(b, a, g, 'scene'), false)
  assert.ok(visible(b, a, g, 'radar'))
  g.combat.fire(b)
  assert.equal(a.hp, 1)
  g.flags.clear(a)
  equip(g, a, 'stealth')
  assert.equal(visible(b, a, g, 'radar'), false)
  assert.ok(visible(b, a, g, 'scene'))
  g.goals.update()
  assert.equal(objective.owner, a.id)
  assert.deepEqual([objective.x, objective.z], [a.x, a.z])
  equip(g, b, 'seer')
  assert.ok(visible(b, a, g, 'radar'))
})

test('Cloaked Bullet conceals Laser and Shock Wave in the scene and leaves them on radar', (t) => {
  const { g, a, b } = pair()
  place(b, 80, 40)
  equip(g, a, 'cloaked-bullet')
  equip(g, a, 'laser')
  g.combat.fire(a)
  const beams = new Beams()
  t.after(() => {
    beams.mesh.geometry.dispose()
    beams.mesh.material.dispose()
    beams.mesh.dispose()
  })
  const event = g.frame.events.find((e) => e.kind === 'beam')!
  beams.add(event, g.catalog)
  beams.add({ ...event, info: 'thief' }, g.catalog)
  beams.update(DT, false, b.id)
  assert.equal(beams.segments.length, 2)
  assert.ok(onRadar(g.catalog, beams.segments[0].flag, a.id, b.id))
  assert.equal(beams.mesh.count, 1)
  assert.equal(beams.drawn[0].flag, 'thief')
  beams.update(DT, false, a.id)
  assert.equal(beams.mesh.count, 2)
  beams.update(DT, false, b.id, undefined, true)
  assert.equal(beams.mesh.count, 2)
  g.flags.release(a, 'laser')
  equip(g, a, 'shock-wave')
  g.combat.fire(a)
  assert.equal(sceneShots(g.catalog, g.frame, b).shots.length, 0)
  assert.equal(sceneShots(g.catalog, g.frame, a).shots.length, 1)
  assert.ok(onRadar(g.catalog, g.frame.shots[0].flag, a.id, b.id))
  equip(g, b, 'seer')
  assert.equal(sceneShots(g.catalog, g.frame, b).shots.length, 1)
})
