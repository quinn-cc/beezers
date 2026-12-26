import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { neutral } from '../src/shared/types.js'
import { catalog } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

const choose = { ...pilot, action: 'join', chooseTeam: true, code: 'WINDCT' } as const
const pick = (team: string) => ({ op: 'lobby', action: { kind: 'team', team } }) as const
const rules = { ...catalog.defaults, capacity: 2, teams: ['kites', 'rays'], fill: 0 }

test('choosing a team streams the public field and scores without admitting a driver or observer', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  // Keep this exact-seat race a two-socket test, independent of public team sizes.
  const slot = host.rooms.lobby.servers.get(choose.code)!
  slot.rules = { ...slot.rules, capacity: slot.rules.teams.length, maxPerTeam: 1 }
  const a = await join(choose)
  const { state: opening, preview } = await a.next('teams')
  assert.equal(preview?.code, choose.code)
  assert.deepEqual(preview.frame.pilots, [])
  assert.ok(preview.frame.pickups.every((p) => !p.flag))
  const room = host.rooms.rooms.get(choose.code)!
  assert.equal(opening.title, 'Harbor League')
  assert.deepEqual(opening.rules.teams, catalog.defaults.teams)
  assert.deepEqual(opening.players, [])
  assert.equal(room.info().humans, 0)
  assert.equal(room.info().viewers, 0)
  assert.equal(room.match.frame.tick, 0)
  a.send(pick('unavailable'))
  assert.match((await a.next('teams')).state.error ?? '', /team/)
  const b = await join({ ...choose, name: 'Beacon' })
  await b.next('teams')
  b.send(pick('rays'))
  const other = await b.next('welcome')
  assert.equal(other.frame.stage, 'play')
  const roster = (await a.next('teams')).state
  assert.deepEqual(roster.players, [{ id: other.id, name: 'Beacon', team: 'rays', bot: false }])
  assert.equal(room.info().humans, 1)
  room.match.player(other.id)!.kills = 3
  a.send({ op: 'chat', text: 'Before selecting', team: false })
  a.send({ op: 'command', line: '/gameover' })
  a.send({ op: 'input', seq: 1, ...neutral(), fire: true })
  b.send({ op: 'chat', text: 'Only for players', team: false })
  await b.next('frame')
  const { frame } = await a.next('frame', (m) => m.frame.pilots[0]?.kills === 3)
  assert.ok(frame.tick > preview.frame.tick)
  assert.equal(frame.pilots[0].id, other.id)
  assert.ok(frame.pickups.every((p) => !p.flag))
  assert.equal(frame.shots.length, 0)
  assert.equal(room.match.frame.stage, 'play')
  assert.equal(room.match.humans.length, 1)
  assert.ok(!b.messages.some((m) => m.op === 'chat' && m.text === 'Before selecting'))
  assert.ok(!a.messages.some((m) => m.op === 'welcome' || m.op === 'chat' || m.op === 'commands'))
  const c = await join({ ...choose, name: 'Lee' })
  assert.equal((await c.next('teams')).state.players.length, 1)
  a.send(pick('rays'))
  assert.match((await a.next('teams')).state.error ?? '', /team is full/)
  a.send(pick('kites'))
  const first = await a.next('welcome')
  assert.equal(first.id, preview.id)
  assert.deepEqual(
    first.frame.pilots.map((p) => p.team),
    ['rays', 'kites'],
  )
  assert.equal(first.frame.stage, 'play')
  assert.equal(first.frame.remaining, 0)
  a.send(pick('kites'))
  await c.next('teams', (p) => p.state.players.length === 2)
  b.socket.close()
  const after = await c.next('teams', (p) => p.state.players.length === 1)
  assert.equal(after.state.players[0].id, first.id)
  assert.equal(after.state.players[0].team, 'kites')
  c.socket.close()
  await once(c.socket, 'close')
  await delay(30)
  assert.equal(room.selecting.size, 0)
  assert.equal(room.match.frame.pilots.length, 1)
  assert.equal(room.info().viewers, 0)
})

test('private team choices use the configured lineup before ready up, and a waiting guest can finish choosing after start', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const leader = await join({ ...pilot, action: 'create', chooseTeam: true, lobby: true, rules })
  assert.deepEqual((await leader.next('teams')).state.rules.teams, rules.teams)
  leader.send(pick('finches'))
  assert.ok((await leader.next('teams')).state.error)
  leader.send(pick('kites'))
  const lobby = (await leader.next('lobby')).state
  assert.equal(lobby.members.length, 1)
  assert.equal(lobby.members[0].team, 'kites')
  assert.ok(!('badge' in lobby.members[0]))
  const room = host.rooms.rooms.get(lobby.code)!
  const guest = await join({ ...choose, code: lobby.code, name: 'Mel' })
  const view = (await guest.next('teams')).state
  assert.deepEqual(
    view.players.map((p) => p.name),
    [pilot.name],
  )
  assert.equal(room.match.frame.tick, 0)
  const watcher = await join({ ...pilot, action: 'watch', code: lobby.code })
  assert.ok((await watcher.next('lobby')).state.members.some((p) => p.watch))
  leader.send({ op: 'lobby', action: { kind: 'start' } })
  assert.equal((await leader.next('welcome')).frame.stage, 'play')
  assert.equal((await watcher.next('welcome')).watch, true)
  guest.send(pick('kites'))
  const joinPacket = await guest.next('welcome')
  assert.deepEqual(
    joinPacket.frame.pilots.map((p) => p.team),
    ['kites', 'kites'],
  )
  assert.equal(joinPacket.frame.stage, 'play')
})

test('choosing is cancellable, cannot bypass full rooms and rechecks room closure before spawn', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const cancel = await join({ ...pilot, action: 'create', chooseTeam: true, rules })
  await cancel.next('teams')
  cancel.socket.close()
  await once(cancel.socket, 'close')
  await delay(30)
  assert.equal(host.rooms.rooms.size, 0)
  const hostSeat = await join({ ...pilot, action: 'create', rules })
  const { code } = await hostSeat.next('welcome')
  const room = host.rooms.rooms.get(code)!
  const guest = await join({ ...choose, code })
  await guest.next('teams')
  const last = await join({ ...pilot, action: 'join', code, name: 'Last' })
  await last.next('welcome')
  assert.equal((await guest.next('teams')).state.players.length, 2)
  guest.send(pick('rays'))
  assert.match((await guest.next('depart')).reason, /full/)
  last.socket.close()
  await once(last.socket, 'close')
  await delay(30)
  const late = await join({ ...choose, code })
  await late.next('teams')
  room.control.closed = true
  late.send(pick('rays'))
  assert.match((await late.next('depart')).reason, /closed/)
  assert.equal(room.match.humans.length, 1)
})

test('one Join path offers observation even when all driver seats are taken', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const owner = await join({ ...pilot, action: 'create', rules, chooseTeam: true })
  assert.equal((await owner.next('teams')).state.canWatch, false)
  owner.send({ op: 'lobby', action: { kind: 'watch' } })
  owner.send(pick('kites'))
  const { code } = await owner.next('welcome')
  const driver = await join({ ...choose, code, name: 'Driver' })
  await driver.next('teams')
  driver.send(pick('rays'))
  await driver.next('welcome')
  const viewer = await join({ ...choose, code, name: 'Viewer' })
  assert.equal((await viewer.next('teams')).state.canWatch, true)
  viewer.send({ op: 'lobby', action: { kind: 'watch' } })
  assert.equal((await viewer.next('welcome')).watch, true)
  const info = host.rooms.lookup(code)!
  assert.deepEqual(info.sideCounts, [
    { humans: 1, bots: 0 },
    { humans: 1, bots: 0 },
  ])
  assert.equal(info.viewers, 1)
  assert.equal(info.humans, 2)
})
