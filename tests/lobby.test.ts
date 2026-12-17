import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { OFFLINE_VIEW_TIMEOUT_MS } from '../src/shared/types.js'
import { catalog } from './fixture.js'
import { setup, pilot } from './network-fixture.js'
import { awaitingSpawn } from '../src/shared/pilots.js'

const create = { ...pilot, action: 'create', lobby: true, rules: { ...catalog.defaults, fill: 4 } } as const

test('cold offline Quick Play waits for first paint without timing out or queuing snapshots', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const roomFor = async (action: 'quick' | 'public') => {
    const peer = await join({ ...pilot, action })
    const { code } = await peer.next('welcome')
    const room = host.rooms.rooms.get(code)!
    const [client] = room.clients
    return { room, client, paint: room.waitForFirstPaint(client) }
  }
  const solo = await roomFor('quick')
  const abandoned = await roomFor('quick')
  const multiplayer = await roomFor('public')
  assert.ok(solo.paint && abandoned.paint)
  assert.equal(multiplayer.paint, undefined)
  const { tick, remaining } = solo.room.match.frame
  const now = performance.now()
  solo.client.heartbeat = now - 35_000
  abandoned.client.heartbeat = now - OFFLINE_VIEW_TIMEOUT_MS - 1
  multiplayer.client.heartbeat = now - 35_000
  // Allow one 2.5s heartbeat check. Only a loading solo game gets extra time.
  await delay(2750)
  assert.ok(host.rooms.clients.has(solo.client))
  assert.ok(!host.rooms.clients.has(abandoned.client))
  assert.ok(!host.rooms.clients.has(multiplayer.client))
  assert.equal(solo.room.match.frame.tick, tick)
  assert.equal(solo.room.match.frame.remaining, remaining)
  solo.paint()
  assert.ok(solo.client.heartbeat >= now)
  solo.room.step()
  assert.equal(solo.room.match.frame.tick, tick + 1)
  assert.equal(solo.room.match.frame.remaining, 0)
})

test('a code-only lobby pauses the simulation, reserves driver seats and starts everyone on the same tick', async (t) => {
  const { host, join, base } = await setup()
  t.after(() => host.close())
  const first = await join(create)
  const { state: initial } = await first.next('lobby')
  const code = initial.code
  const here = host.rooms.rooms.get(code)!
  const next = await join({ ...pilot, name: 'River', action: 'join', code })
  const watch = await join({ ...pilot, action: 'watch', code, name: 'Gale' })
  const update = await first.next('lobby', (p) => p.state.members.length === 3)
  assert.equal(update.state.members.filter((p) => p.watch).length, 1)
  assert.equal(here.match.humans.length, 2)
  const card = await fetch(base + '/api/rooms/' + code).then((r) => r.json())
  assert.equal(initial.listed, false)
  assert.equal(card.private, true)
  assert.equal(card.waiting.leader, pilot.name)
  assert.equal(card.bots, 0)
  const random = await join({ ...pilot, name: 'Random' })
  const other = await random.next('welcome')
  assert.notEqual(other.code, code)
  const tick = here.match.frame.tick
  next.send({ op: 'lobby', action: { kind: 'start' } })
  next.send({ op: 'lobby', action: { kind: 'remove', id: initial.id } })
  watch.send({ op: 'lobby', action: { kind: 'ready', value: true } })
  first.send({ op: 'lobby', action: { kind: 'start' } })
  const blocked = await first.next('lobby', (p) => !!p.state.error)
  assert.match(blocked.state.error!, /ready/)
  next.send({ op: 'lobby', action: { kind: 'chat', text: 'see you in the tunnel' } })
  const message = await watch.next('lobby', (p) => p.state.chat.length === 1)
  assert.equal(message.state.chat[0].name, 'River')
  await delay(120)
  assert.equal(here.match.frame.tick, tick)
  assert.equal(here.clients.size, 3)
  next.send({ op: 'lobby', action: { kind: 'ready', value: true } })
  await first.next('lobby', (p) => p.state.members.filter((m) => m.ready).length === 2)
  first.send({ op: 'lobby', action: { kind: 'start' } })
  const start = await first.next('welcome')
  const second = await next.next('welcome')
  const viewer = await watch.next('welcome')
  assert.equal(start.frame.tick, second.frame.tick)
  assert.equal(viewer.frame.tick, start.frame.tick)
  assert.equal(start.frame.pilots.length, 4)
  assert.equal(viewer.watch, true)
  assert.equal(second.console?.level, 'player')
  assert.equal(start.console?.level, 'owner')
  assert.equal(here.waiting, undefined)
  assert((await next.next('frame')).frame.tick > start.frame.tick)
  assert.ok(start.frame.pilots.filter((p) => !p.bot).every(awaitingSpawn))
  assert.ok(start.frame.pilots.filter((p) => p.bot).every((p) => p.hp > 0))
  await first.spawn(start.id)
  assert.ok(awaitingSpawn(here.match.player(second.id)!))
  await next.spawn(second.id)
})

test('a private lobby migrates leadership without elevating command rights and removes an idle last observer', async (t) => {
  const { host, join, base } = await setup()
  t.after(() => host.close())
  const first = await join(create)
  const {
    state: { code },
  } = await first.next('lobby')
  const next = await join({ ...pilot, name: 'River', action: 'join', code })
  const guest = await join({ ...pilot, name: 'Sage', action: 'join', code })
  const observer = await join({ ...pilot, name: 'Pine', action: 'watch', code })
  const list = await first.next('lobby', (p) => p.state.members.length === 4)
  assert.ok(
    (await fetch(base + '/api/rooms').then((r) => r.json())).every((s: { code: string }) => s.code !== code),
  )
  first.send({
    op: 'lobby',
    action: { kind: 'remove', id: list.state.members.find((p) => p.name === 'Sage')!.id },
  })
  assert.match((await guest.next('depart')).reason, /host/)
  first.socket.close()
  const replacement = await next.next('lobby', (p) => p.state.leader === p.state.id)
  assert.equal(replacement.state.members.find((m) => m.id === replacement.state.id)?.ready, true)
  const room = host.rooms.rooms.get(code)!
  const driver = [...room.clients].find((c) => c.id === replacement.state.id)!
  assert.equal(room.control.rank(driver), 'player')
  next.socket.close()
  assert.match((await observer.next('depart')).reason, /last driver/)
})
