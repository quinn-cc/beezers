import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ability, observe, Perception } from '../src/server/perception.js'
import { interceptTime, lineUp, threatened, trackTarget } from '../src/server/tactics.js'
import { navigation } from '../src/server/navigation.js'
import { neutral } from '../src/shared/types.js'
import { blockSchema } from '../src/shared/content.js'
import { equip, game, place } from './fixture.js'

const wall = blockSchema.parse({ at: [0, 0], size: [9, 3], height: 10 })
test('observation delays are real and history never retains mutable server bodies', () => {
  for (const difficulty of ['rookie', 'pilot', 'ace'] as const) {
    const { a, b, g } = game({ difficulty })
    const vision = new Perception()
    for (let i = 0; i <= ability[difficulty].delay; i++) {
      g.frame.tick = i
      const sensed = vision.sample(g, a)
      if (i === 0) b.x += 8
      if (i < ability[difficulty].delay) assert.equal(sensed, undefined)
      else {
        assert.equal(sensed!.contacts[0].x, 0)
        assert.equal(sensed!.tick, 0)
        assert.notEqual(b.x, sensed!.contacts[0].x)
      }
    }
  }
})
test('occlusion, radar jamming, stealth, disguise and cloak use the same sensory rules as the HUD', () => {
  const { a, b, g } = game({}, { blocks: [wall] })
  let contact = observe(g, a).contacts[0]
  assert.ok(contact && !contact.seen)
  assert.equal(trackTarget(a, [contact], '', 0.15, ability.ace, g), undefined)
  equip(g, b, 'stealth')
  assert.equal(observe(g, a).contacts.length, 0)
  place(b, 0, 5)
  assert.ok(observe(g, a).contacts[0].seen)
  place(b, 0, 29)
  assert.equal(observe(g, a).contacts.length, 0)
  place(b, 0, 5)
  equip(g, b, 'cloaking')
  contact = observe(g, a).contacts[0]
  assert.equal(contact.seen, false)
  assert.ok(!('flag' in contact) && !('cooldown' in contact))
  a.jam = 1
  assert.equal(observe(g, a).contacts.length, 0)
  equip(g, b, 'masquerade')
  assert.equal(observe(g, a).contacts[0].friend, true)
  equip(g, a, 'seer')
  assert.equal(observe(g, a).contacts[0].friend, false)
  equip(g, b, 'cloaking')
  assert.equal(observe(g, a).contacts[0].seen, true)
})
test('the bot cannot read pickup types, target inputs or velocity to derive an intercept', () => {
  const { a, b, g } = game()
  g.frame.pickups.push({ id: 77, flag: 'wings', x: 3, y: 0, z: 5, cooldown: 0 })
  const noRead = {
    get() {
      throw Error('privileged observation')
    },
  }
  Object.defineProperty(g.frame.pickups[0], 'flag', noRead)
  Object.defineProperty(b, 'cooldown', noRead)
  Object.defineProperty(b, 'vx', noRead)
  Object.defineProperty(b, 'vz', noRead)
  Object.defineProperty(b, 'lock', noRead)
  Object.defineProperty(b, 'slots', noRead)
  let observation = observe(g, a)
  assert.deepEqual(observation.flags, [{ x: 3, z: 5 }])
  assert.equal(observation.contacts[0].vx, 0)
  b.x += 2
  g.frame.tick += 6
  observation = observe(g, a, observation)
  assert.ok(observation.contacts[0].vx > 12)
})
test('an off-camera silent projectile cannot provoke a jump, and a visible threat behind cover is blocked', () => {
  const { a, b, g } = game()
  place(b, 0, 45)
  equip(g, b, 'invisible-bullet')
  g.combat.fire(b)
  assert.equal(g.frame.shots.length, 1)
  assert.equal(observe(g, a).incoming.length, 0)
  equip(g, a, 'seer')
  const frame = observe(g, a)
  assert.equal(frame.incoming.length, 1)
  assert.equal(threatened(a, frame, 0.1, g), true)
  const copy = { ...g.map, blocks: [blockSchema.parse({ ...wall, at: [0, 27] })] }
  assert.equal(threatened(a, frame, 0.1, { catalog: g.catalog, rules: g.rules, map: copy }), false)
  g.flags.clear(a)
  a.yaw = Math.PI
  assert.equal(observe(g, a).incoming.length, 1)
})
test('intercepts account for travel time and do not shoot straight through teammates', () => {
  const t = interceptTime(60, 0, 0, 25, 100, 4)
  assert.ok(Math.abs(Math.hypot(60, 25 * t) - (100 * t + 4)) < 1e-6)
  assert.equal(interceptTime(30, 0, 110, 0, 100, 4), Infinity)
  const { a, b, g } = game({ friendlyFire: true })
  const c = g.add('c', 'Cas', a.team, a.model)
  place(c, 0, 1)
  // The front tank hides the far tank's silhouette. Move just far
  // enough to see the rival, still inside the friendly-fire margin.
  assert.equal(observe(g, a).contacts.find((v) => v.team === b.team)?.seen, false)
  place(c, 1.7, 1)
  const contacts = observe(g, a).contacts
  const foe = contacts.find((v) => v.team === b.team)!,
    friend = contacts.find((v) => v.team === c.team)!
  assert.ok(foe.seen)
  assert.notEqual(foe.id, b.id)
  assert.notEqual(friend.id, c.id)
  const fire = neutral()
  lineUp(a, foe, [friend], 0.2, ability.pilot, g, fire, true)
  assert.ok(!fire.fire)
  lineUp(a, foe, [], 0.2, ability.pilot, g, fire, true)
  assert.ok(fire.fire)
  const bearing = lineUp(a, { ...foe, vx: 20 }, [], 0.2, ability.pilot, g, neutral(), true)
  assert.ok(bearing > 0.14)
})
test('a path around an opaque obstacle consists of clear drivable segments', () => {
  const { a, b, g } = game({}, { blocks: [wall] })
  const grid = navigation(g.map)
  const path = grid.route(a, b)
  assert.ok(!grid.direct(a, b) && path.length > 2)
  for (let i = 1; i < path.length; i++) assert.ok(grid.direct(path[i - 1], path[i]))
})
test('bots submit normal controls after a reaction delay and cannot modify pose, ammo or health while planning', () => {
  const { a, g } = game({ mode: 'solo' })
  const initial = structuredClone(a)
  for (let i = 0; i < 90; i++) {
    g.frame.tick = i
    const input = g.bots.think(a)
    if (i < ability.pilot.delay) assert.ok(!Object.values(input).some(Boolean))
    assert.ok(Math.abs(input.drive) <= 1 && Math.abs(input.turn) <= 1)
    assert.ok(
      Object.keys(input).every(
        (key) => Object.hasOwn(neutral(), key) || key === 'use' || key === 'identify' || key === 'held',
      ),
    )
    assert.deepEqual(a, initial)
  }
})
