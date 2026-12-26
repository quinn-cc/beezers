import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { catalog } from './fixture.js'
import { DT, neutral, PROTOCOL, type Commands, type Frame } from '../src/shared/types.js'
import { pilot, setup } from './network-fixture.js'
import { awaitingSpawn } from '../src/shared/pilots.js'
import { MatchStream } from '../src/client/match-stream.js'
import { shotOrigin } from '../src/shared/vision.js'

test('Quick Play reserves a seat and starts the bots, then waits for a spawn request', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const peer = await join({ ...pilot, action: 'quick' })
  const { code, id, frame } = await peer.next('welcome')
  const driver = frame.pilots.find((p) => p.id === id)!
  assert.ok(awaitingSpawn(driver))
  assert.equal(driver.losses, 0)
  assert.equal(driver.protected, 0)
  assert.ok(frame.pilots.some((p) => p.bot && p.hp > 0))
  assert.ok(!frame.events.some((e) => e.kind === 'spawn' && e.who === id))
  const room = host.rooms.rooms.get(code)!
  room.match.catalog.physics.manualRestart = false
  peer.send({ op: 'input', seq: 1, step: 1, ...neutral(), drive: 1, jump: true, fire: true })
  const still = await peer.next('frame', ({ frame }) => frame.tick >= 9)
  assert.ok(awaitingSpawn(still.frame.pilots.find((p) => p.id === id)!))
  assert.ok(!still.frame.shots.some((s) => s.owner === id))
  const live = await peer.spawn(id, 2)
  assert.equal(live.placement, 1)
  assert.equal(live.losses, 0)
  assert.ok(live.protected > 0)
  assert.equal(live.vx, 0)
  assert.equal(live.vz, 0)
})

test('multiplayer peers see the same muzzle on first spawn and on a delayed respawn', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const rules = {
    ...catalog.defaults,
    map: 'apocalypse',
    teams: ['kites', 'finches'],
    fill: 0,
    flags: 'none' as const,
  }
  const player = await join({ ...pilot, action: 'create', rules })
  const hello = await player.next('welcome')
  const second = await join({ ...pilot, action: 'join', code: hello.code, name: 'Wren' })
  const peer = await second.next('welcome')
  await second.spawn(peer.id)
  const room = host.rooms.rooms.get(hello.code)!
  const driver = room.match.player(hello.id)!
  const stream = new MatchStream(catalog, hello, player.send)
  const draw = (cmd: Partial<Commands>) =>
    stream.sample(performance.now(), DT, () => ({ ...neutral(), ...cmd }))
  for (const life of [1, 2]) {
    if (life > 1) {
      room.match.combat.eliminate(driver)
      driver.respawn = DT
      const death = await player.next('frame', ({ frame }) =>
        frame.pilots.some((p) => p.id === hello.id && p.placement === 1 && !p.hp),
      )
      stream.accept(death, performance.now())
    }
    draw({ identify: true, drive: 1, jump: true })
    const placed = await player.next('frame', ({ frame }) =>
      frame.pilots.some((p) => p.id === hello.id && p.hp > 0 && p.placement === life),
    )
    // Keep the spawn snapshot in flight while the player holds controls.
    for (let n = 0; n < 18; n++) draw({ drive: 1, jump: true, turn: 1 })
    await second.next('frame', ({ frame }) => frame.tick >= placed.frame.tick + 18)
    stream.accept(placed, performance.now())
    const { viewer } = draw({ fire: true })
    const local = stream.events.findLast((e) => e.kind === 'fire' && e.who === hello.id)!
    const tip = shotOrigin(viewer!, stream.arena).tip
    assert.ok(local?.request)
    const isShot = (e: Frame['events'][number]) =>
      e.kind === 'fire' && e.who === hello.id && e.request === local.request
    const frame = await second.next('frame', ({ frame }) => frame.events.some(isShot))
    const seen = frame.frame.events.find(isShot)!
    for (const axis of ['x', 'y', 'z'] as const) {
      assert.ok(Math.abs(seen[axis] - local[axis]) < 0.002)
      assert.ok(Math.abs(seen[axis] - tip[axis]) < 0.002)
    }
  }
})

test('private room, independent clients, authority, spectator, team chat and cleanup', async (t) => {
  const { host, base, join } = await setup()
  t.after(() => host.close())
  const { defaults } = await fetch(base + '/api/catalog').then((r) => r.json())
  const rules = { ...defaults, randomSpawn: false, fill: 0, teams: ['kites', 'rays'], capacity: 2 }
  const a = await join({ ...pilot, action: 'create', rules })
  const welcome = await a.next('welcome')
  const code = welcome.code
  const b = await join({ ...pilot, action: 'join', code })
  const second = await b.next('welcome')
  const viewer = await join({ ...pilot, action: 'watch', code })
  const spectator = await viewer.next('welcome')
  assert.equal(spectator.watch, true)
  assert.equal(spectator.frame.pilots.length, 2)
  const reject = await join({ ...pilot, action: 'join', code })
  assert.match((await reject.next('error')).message, /full/)
  assert.ok(
    (await fetch(base + '/api/rooms').then((r) => r.json())).every((s: { code: string }) => s.code !== code),
  )
  assert.equal((await fetch(base + '/api/rooms/' + code).then((r) => r.json())).humans, 2)
  assert.notEqual(welcome.id, second.id)
  assert.notEqual(second.frame.pilots[0].team, second.frame.pilots[1].team)
  assert.notEqual(second.frame.pilots[0].name, second.frame.pilots[1].name)
  assert.equal(welcome.frame.stage, 'play')
  await a.next('frame', (p) => p.frame.stage === 'play')
  const get = (frame: Frame) => frame.pilots.find((p) => p.id === welcome.id)!
  assert.ok(spectator.frame.pilots.every(awaitingSpawn))
  const z = get(welcome.frame).z
  const input = { op: 'input', ...neutral(), drive: 1, seq: 1 } as const
  a.socket.send(JSON.stringify({ ...input, x: 0, z: -64, score: 99 }))
  a.socket.send(JSON.stringify({ ...input, drive: 5, seq: 2 }))
  a.socket.send(JSON.stringify({ op: 'capture', score: 99 }))
  viewer.send(input)
  const afterInvalid = await a.next('frame', (p) => p.frame.stage === 'play' && p.frame.tick > 10)
  assert.equal(get(afterInvalid.frame).seq, 0)
  assert.equal(get(afterInvalid.frame).z, z)
  assert.equal(get(afterInvalid.frame).points, 0)
  const live = await a.spawn(welcome.id)
  a.send({ ...input, seq: 2 })
  a.send({ ...input, seq: 2, drive: -1 })
  const valid = await a.next('frame', (p) => get(p.frame).z < live.z - 1)
  assert.equal(get(valid.frame).seq, 2)
  assert.ok(awaitingSpawn(valid.frame.pilots.find((p) => p.id === second.id)!))
  for (const other of [b, viewer]) {
    const seen = await other.next('frame', (p) => p.frame.tick === valid.frame.tick)
    assert.deepEqual(seen.frame, valid.frame)
  }
  a.send({ op: 'chat', text: 'blue sky', team: true })
  assert.equal((await a.next('chat')).text, 'blue sky')
  b.send({ op: 'chat', text: 'hello all', team: false })
  assert.equal((await viewer.next('chat')).text, 'hello all')
  assert.equal((await b.next('chat')).text, 'hello all')
  a.send({ op: 'ping', time: 100 })
  assert.equal((await a.next('pong')).time, 100)
  const stopped = await a.next('frame', (p) => get(p.frame).age > 50)
  assert.equal(get(stopped.frame).vz, 0)
  assert.equal(stopped.frame.pilots.length, 2)
  await Promise.all(
    [a, b, viewer].map(async (c) => {
      c.socket.close()
      await once(c.socket, 'close')
    }),
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(host.rooms.rooms.size, 0)
})

test('public arenas stay human-only through joins, spectating, restarts and departures', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  for (const slot of host.rooms.list()) {
    assert.equal(slot.rules.fill, 0)
    assert.equal(slot.rules.minutes, 0)
    assert.equal(slot.bots, 0)
    const request = { ...pilot, code: slot.code, mods: slot.mods.map((m) => m.sha256) }
    const watcher = await join({ ...request, action: 'watch' })
    const preview = await watcher.next('welcome')
    assert.deepEqual(preview.frame.pilots, [])
    const a = await join(request)
    const first = await a.next('welcome')
    assert.equal(first.rules.fill, 0)
    assert.equal(first.rules.minutes, 0)
    assert.deepEqual(
      first.frame.pilots.map((p) => p.id),
      [first.id],
    )
    const b = await join({ ...request, name: 'River', action: 'join' })
    const second = await b.next('welcome')
    assert.deepEqual(
      second.frame.pilots.map((p) => p.id),
      [first.id, second.id],
    )
    const room = host.rooms.rooms.get(slot.code)!
    assert.equal(room.info().bots, 0)
    room.match.countdown(3)
    b.socket.close()
    const after = await a.next(
      'frame',
      (p) => p.frame.round > second.frame.round && p.frame.pilots.every((t) => t.id !== second.id),
    )
    assert.deepEqual(
      after.frame.pilots.map((p) => p.id),
      [first.id],
    )
    assert.ok(awaitingSpawn(after.frame.pilots[0]))
    a.socket.close()
    await watcher.next('frame', (p) => p.frame.tick > after.frame.tick && !p.frame.pilots.length)
    assert.equal(room.info().bots, 0)
    watcher.socket.close()
  }
})

test('a private game with bot fill still replaces a bot and fills the vacated seat', async (t) => {
  const { host, base, join } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'create', rules: { ...catalog.defaults, fill: 4 } })
  const first = await a.next('welcome')
  assert.equal(first.frame.pilots.filter((p) => p.bot).length, 3)
  const b = await join({ ...pilot, action: 'join', code: first.code })
  const second = await b.next('welcome')
  assert.equal(first.code, second.code)
  assert.equal(second.frame.pilots.length, first.rules.fill)
  assert.equal(second.frame.pilots.filter((p) => !p.bot).length, 2)
  assert.equal((await fetch(base + '/api/rooms').then((r) => r.json())).length, 4)
  b.socket.close()
  const after = await a.next(
    'frame',
    (p) => p.frame.pilots.every((t) => t.id !== second.id) && p.frame.tick > second.frame.tick,
  )
  assert.equal(after.frame.pilots.length, first.rules.fill)
  assert.equal(after.frame.pilots.filter((p) => p.bot).length, first.rules.fill - 1)
})

test('practice powers stay isolated and ordinary matches ignore refill', async (t) => {
  const { host, base, join } = await setup()
  t.after(() => host.close())
  const normal = await join({ ...pilot, flag: 'shield' })
  const welcome = await normal.next('welcome')
  const match = host.rooms.rooms.get(welcome.code)!.match
  const regular = match.player(welcome.id)!
  assert.equal(regular.flag, '')
  const practice = await join({ ...pilot, action: 'practice', flag: 'shield' })
  const lesson = await practice.next('welcome')
  assert.notEqual(lesson.code, welcome.code)
  assert.equal(lesson.frame.pilots.find((p) => p.id === lesson.id)?.flag, 'shield')
  const outsider = await join({ ...pilot, action: 'join', code: lesson.code })
  assert.match((await outsider.next('error')).message, /not found/i)
  const list = await fetch(base + '/api/rooms').then((r) => r.json())
  assert.deepEqual(
    list.filter((item: { idle?: boolean }) => !item.idle).map((item: { code: string }) => item.code),
    [welcome.code],
  )
  const training = host.rooms.rooms.get(lesson.code)!.match
  const trainee = training.player(lesson.id)!
  assert.equal(lesson.frame.stage, 'play')
  await practice.next('frame', (p) => p.frame.stage === 'play')
  await normal.next('frame', (p) => p.frame.stage === 'play')
  training.flags.clear(trainee)
  match.flags.equip(regular, match.catalog.flags.shield)
  regular.duration = 3
  normal.send({ op: 'refill' })
  practice.send({ op: 'refill' })
  normal.send({ op: 'ping', time: 1 })
  practice.send({ op: 'ping', time: 1 })
  await normal.next('pong')
  await practice.next('pong')
  assert.ok(trainee.shield > 0 && trainee.flag === 'shield')
  assert.ok(regular.duration <= 3)
  training.flags.clear(trainee)
  practice.send({ op: 'refill' })
  practice.send({ op: 'ping', time: 2 })
  await practice.next('pong')
  assert.equal(trainee.flag, '')
})

test('public servers forbid arbitrary maps and modes, ignore rule edits and reject malformed handshakes', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const defaults = host.rooms.catalog.defaults
  const publicRules = host.rooms.lookup('WINDCT')!.rules
  const a = await join({
    ...pilot,
    rules: { ...defaults, map: publicRules.map, fill: 10, goal: 94, minutes: 1 },
  })
  const room = await a.next('welcome')
  assert.deepEqual(room.rules, JSON.parse(JSON.stringify(publicRules)))
  const b = await join({ ...pilot, rules: { ...defaults, map: 'petal' } })
  const d = await join({ ...pilot, rules: { ...defaults, mode: 'relay' } })
  for (const peer of [b, d]) assert.match((await peer.next('error')).message, /matching public server/)
  const listed = await join({ ...pilot, action: 'create', rules: defaults, listed: true })
  assert.match((await listed.next('error')).message, /operator/)
  assert.equal(room.console?.level, 'player')
  const unknown = await join({ ...pilot, model: 'missing' })
  assert.match((await unknown.next('error')).message, /model/)
  const invalid = await join({ ...pilot, version: PROTOCOL + 1 })
  assert.match((await invalid.next('error')).message, /Invalid game version.*Update the client and server/)
  const invalidTeams = await join({
    ...pilot,
    action: 'create',
    rules: { ...defaults, teams: ['kites', 'kites'] },
  })
  assert.match((await invalidTeams.next('error')).message, /base/)
  assert.equal(host.rooms.rooms.size, 1)
})
test('a stale catalog cannot open or enter a room and gets a refresh instruction', async (t) => {
  const { host, base, join } = await setup()
  t.after(() => host.close())
  const [pack, health] = await Promise.all(
    ['/api/catalog', '/health'].map((path) => fetch(base + path).then((r) => r.json())),
  )
  assert.match(pack.revision, /^[0-9a-f]{16}$/)
  assert.equal(pack.revision, health.revision)
  const revision = pack.revision === '0000000000000000' ? 'ffffffffffffffff' : '0000000000000000'
  const stale = await join({ ...pilot, revision })
  assert.match((await stale.next('error')).message, /Reload the game/)
  assert.equal(host.rooms.rooms.size, 0)
  const valid = await join({ ...pilot, revision: pack.revision })
  const { code } = await valid.next('welcome')
  const card = await fetch(base + '/api/rooms/' + code).then((r) => r.json())
  assert.equal(card.revision, pack.revision)
  const viewer = await join({ ...pilot, revision, action: 'watch', code })
  assert.match((await viewer.next('error')).message, /Reload/)
  assert.equal(host.rooms.rooms.get(code)?.info().viewers, 0)
})
test('a direct message goes to its sender and one named driver, even with a spectator in the room', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const a = await join({ ...pilot, action: 'create', rules: { ...catalog.defaults, capacity: 4, fill: 0 } })
  const { code, id } = await a.next('welcome')
  const b = await join({ ...pilot, action: 'join', code, name: 'Guest' })
  const peer = await b.next('welcome')
  const c = await join({ ...pilot, action: 'join', code, name: 'Ally' })
  const observer = await join({ ...pilot, action: 'watch', code })
  await c.next('welcome')
  await observer.next('welcome')
  a.send({ op: 'chat', team: false, to: peer.id, text: 'One recipient' })
  for (const connection of [a, b]) {
    const packet = await connection.next('chat')
    assert.equal(packet.id, id)
    assert.equal(packet.to, peer.id)
    assert.equal(packet.text, 'One recipient')
  }
  // Ensure all prior messages have been processed on the corresponding sockets.
  for (const other of [c, observer]) {
    other.send({ op: 'ping', time: 247 })
    await other.next('pong')
    assert.equal(
      other.messages.some((e) => e.op === 'chat'),
      false,
    )
  }
})

test('initial, spectator and compressed snapshots keep loose flags anonymous until pickup', async (t) => {
  const { host, base, join } = await setup()
  t.after(() => host.close())
  const pack = await fetch(base + '/api/catalog').then((r) => r.json())
  for (const m of Object.values(catalog.maps)) {
    assert.ok(m.pickups.some((site) => site.pool))
    for (const site of pack.maps[m.id].pickups) assert.ok(!('pool' in site))
  }
  const a = await join({ ...pilot, action: 'create', rules: { ...catalog.defaults, fill: 0 } })
  const welcome = await a.next('welcome')
  const observer = await join({ ...pilot, action: 'watch', code: welcome.code })
  const g = host.rooms.rooms.get(welcome.code)!.match
  const anonymous = (f: Frame) => {
    assert.equal(f.pickups.length, g.frame.pickups.length)
    assert.ok(f.pickups.length > 0)
    for (const site of f.pickups) assert.ok(!('flag' in site))
  }
  anonymous(welcome.frame)
  anonymous((await observer.next('welcome')).frame)
  for (const client of [a, observer]) anonymous((await client.next('frame')).frame)
  await a.spawn(welcome.id)
  // A point-transfer flag reserves its site and reuses the ID on drop.
  // This test needs a distinct waiting replacement and an airborne drop.
  const site = g.frame.pickups.find((s) => {
    const flag = catalog.flags[s.flag]
    return !flag.sticky && !flag.sight.identify && !flag.shot.transferPoints
  })!
  const driver = g.player(welcome.id)!
  Object.assign(driver, { x: site.x, z: site.z, y: site.y })
  assert.equal(g.frame.stage, 'play')
  const view = await a.next('frame', ({ frame }) => frame.pilots[0].flag === site.flag)
  anonymous(view.frame)
  assert.ok(view.frame.events.some((e) => e.kind === 'grab' && e.info === site.flag))
  const report = (verb: string) => [
    {
      team: driver.team,
      nameLength: driver.name.length,
      text: driver.name + ' ' + verb + ' ' + catalog.flags[site.flag].name + ' flag',
    },
  ]
  assert.deepEqual(view.frame.reports, report('grabbed'))
  const watched = await observer.next('frame', ({ frame }) => frame.events.some((e) => e.kind === 'grab'))
  assert.deepEqual(watched.frame.reports, view.frame.reports)
  a.send({ op: 'input', ...neutral(), drop: true, seq: 2 })
  const dropped = await observer.next('frame', ({ frame }) => frame.events.some((e) => e.kind === 'drop'))
  anonymous(dropped.frame)
  assert.ok(dropped.frame.events.every((e) => e.kind !== 'drop' || !e.info))
  assert.deepEqual(dropped.frame.reports, report('dropped'))
  const released = await a.next('frame', ({ frame }) => frame.events.some((e) => e.kind === 'drop'))
  assert.deepEqual(released.frame.reports, dropped.frame.reports)
  assert.equal(g.frame.pickups.at(-1)!.flag, site.flag)

  g.flags.equip(driver, catalog.flags.identify)
  const revealed = await a.next('frame', ({ frame }) => frame.pilots[0].flag === 'identify')
  const active = revealed.frame.pickups.filter((s) => !s.cooldown)
  assert.ok(active.length > 1)
  for (const item of active) assert.equal(item.flag, g.frame.pickups.find((s) => s.id === item.id)?.flag)
  assert.equal(revealed.frame.pickups.find((s) => s.id === site.id)?.flag, undefined, 'waiting replacement')
  assert.equal(revealed.frame.pickups.at(-1)?.flag, site.flag, 'airborne drop')
  anonymous((await observer.next('frame', ({ frame }) => frame.tick === revealed.frame.tick)).frame)
  g.flags.clear(driver)
  anonymous(
    (await a.next('frame', ({ frame }) => frame.tick > revealed.frame.tick && !frame.pilots[0].flag)).frame,
  )
})
