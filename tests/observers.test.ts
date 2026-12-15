import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ObserverCamera } from '../src/client/observer.js'
import { byScore, pilotScore } from '../src/shared/pilots.js'
import { game, catalog } from './fixture.js'
import { pilot, setup } from './network-fixture.js'

test('observers follow the net score leader until they pin a driver, including through death', () => {
  const { g, a, b } = game()
  const camera = new ObserverCamera()
  assert.equal(camera.target([]), undefined)
  assert.ok(camera.overview(g).y > 0)
  assert.equal(g.frame.pilots.length, 2)
  Object.assign(a, { kills: 8, losses: 2, teamKills: 1, points: 10 })
  Object.assign(b, { kills: 6, losses: 0, points: 0 })
  assert.equal(pilotScore(a), 5)
  assert.equal(camera.target([a, b]), b)
  assert.equal([a, b].sort(byScore)[0], b)
  a.kills = 11
  assert.equal(camera.target([b, a]), a)
  camera.select(b.id)
  b.hp = 0
  assert.equal(camera.followingLeader, false)
  assert.equal(camera.target([a, b]), b)
  assert.equal(camera.target([a]), a)
  assert.equal(camera.followingLeader, true)
  camera.select(b.id)
  camera.select()
  assert.equal(camera.target([a, b]), a)
})

test('viewers get a separate roster, late joins see them, and a disconnect clears the list', async (t) => {
  const { host, join } = await setup()
  t.after(() => host.close())
  const driver = await join({ ...pilot, action: 'create', rules: { ...catalog.defaults, fill: 0 } })
  const { code, observers } = await driver.next('welcome')
  assert.deepEqual(observers, [])
  const viewer = await join({ ...pilot, name: 'Heron', action: 'watch', code })
  const view = await viewer.next('welcome')
  assert.ok(view.observers)
  assert.deepEqual(
    view.observers.map((o) => o.name),
    ['Heron'],
  )
  assert.equal(view.frame.pilots.length, 1)
  assert.equal(view.observers[0].id, view.id)
  assert.deepEqual((await driver.next('observers')).observers, view.observers)
  const second = await join({ ...pilot, team: 'rays', name: 'Jay', action: 'join', code })
  const late = await second.next('welcome')
  assert.equal(late.frame.pilots.length, 2)
  assert.deepEqual(late.observers, view.observers)
  const room = host.rooms.rooms.get(code)!
  assert.equal(room.info().humans, 2)
  assert.equal(room.info().viewers, 1)
  // Switching modes is authoritative. A spectator has no lamp state.
  viewer.send({ op: 'headlights', mode: 'on' })
  driver.send({ op: 'headlights', mode: 'on' })
  const lamps = await viewer.next('frame', (p) => p.frame.pilots.some((v) => v.headlights === 'on'))
  assert.equal(lamps.frame.pilots.filter((p) => p.headlights).length, 1)
  assert.equal(lamps.frame.pilots.find((p) => p.headlights)?.name, 'Finch')
  driver.send({ op: 'headlights', mode: 'off' })
  await viewer.next('frame', (p) => p.frame.pilots.some((v) => v.headlights === 'off'))
  driver.send({ op: 'headlights', mode: 'auto' })
  await viewer.next(
    'frame',
    (p) => p.frame.tick > lamps.frame.tick && !p.frame.pilots.some((v) => v.headlights),
  )
  viewer.socket.close()
  assert.deepEqual((await second.next('observers')).observers, [])
  assert.equal(room.info().viewers, 0)
})
