import { lineupFor } from '../src/shared/layout.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Match } from '../src/server/match.js'
import { TestDrive } from '../src/server/practice.js'
import { defineFlag } from '../src/shared/blueprints.js'
import { blockSchema } from '../src/shared/content.js'
import { angleTo, dist, wrap } from '../src/shared/geometry.js'
import { HZ, position } from '../src/shared/types.js'
import { catalog, game, step } from './fixture.js'

function practice(id: string, team: string, map: string, seed = 27, randomSpawn = true) {
  const g = new Match(
    catalog,
    {
      ...catalog.defaults,
      mode: 'solo',
      randomSpawn,
      map,
      teams: lineupFor(catalog, catalog.maps[map]),
      flags: 'none',
      difficulty: 'rookie',
      fill: catalog.defaults.teams.length,
      capacity: catalog.defaults.teams.length,
    },
    seed,
  )
  const p = g.add('player', 'Test', team, Object.keys(catalog.models)[0])
  g.fill()
  g.lesson = new TestDrive(g, catalog.flags[id])
  g.lesson.prepare(p, true)
  const bot = g.frame.pilots.find((q) => g.lesson?.resting(q))
  assert.ok(bot?.bot)
  return { g, p, bot }
}

test('each team and course offers a live first contact with both practice rays and default ricochets', () => {
  for (const randomSpawn of [false, true])
    for (const map of Object.keys(catalog.maps))
      for (const team of lineupFor(catalog, catalog.maps[map])) {
        for (const id of ['laser', 'thief']) {
          const { g, p, bot } = practice(id, team, map, 27, randomSpawn)
          const start = position(bot)
          assert.equal(g.rules.ricochet, true)
          assert.ok(Math.abs(wrap(angleTo(p, bot) - p.yaw)) < 1e-7)
          assert.equal(g.frame.pickups.length, 0)
          step(g, HZ)
          assert.deepEqual(position(bot), start)
          g.drainEvents()
          step(g, 1, p, { fire: true })
          assert.ok(g.frame.events.some((e) => e.kind === 'beam'))
          assert.equal(p.hp, 1)
          assert.equal(p.losses, 0)
          if (id === 'laser') {
            assert.equal(p.kills, 1)
            assert.equal(bot.hp, 0)
            assert.equal(g.lesson!.resting(bot), false)
          } else {
            assert.equal(bot.hp, 1)
            assert.equal(bot.flag, '')
            assert.equal(p.shield, catalog.flags.shield.chassis.shield)
            assert.equal(p.flag, g.catalog.flags[id].practice!.carry)
          }
        }
      }
})

test('practice refills retain the current view and restage the partner, including after a restart', () => {
  const { g, p, bot } = practice('thief', catalog.defaults.teams[0], catalog.defaults.map)
  step(g, HZ)
  step(g, 1, p, { fire: true })
  p.yaw += 0.08
  const yaw = p.yaw,
    from = position(p)
  g.lesson!.prepare(p, false)
  assert.equal(p.yaw, yaw)
  assert.deepEqual(position(p), from)
  assert.equal(p.flag, 'thief')
  assert.equal(bot.flag, 'shield')
  assert.equal(p.shield, 0)
  assert.ok(Math.abs(wrap(angleTo(p, bot) - p.yaw)) < 1e-7)
  step(g, HZ)
  step(g, 1, p, { fire: true })
  assert.equal(p.shield, catalog.flags.shield.chassis.shield)
  p.hp = 0
  p.queued = true
  step(g, 1)
  assert.equal(p.hp, 1)
  assert.equal(p.flag, 'thief')
  assert.equal(bot.shield, catalog.flags.shield.chassis.shield)
  assert.equal(g.lesson!.resting(bot), true)
})

test('an authored partner waits only for its chosen interval and skips obstructed positions', () => {
  const { g, a, b } = game({ mode: 'solo' })
  b.bot = true
  const gift = defineFlag(
    { id: 'shell', name: 'Shell', code: 'NX', family: 'drive', color: '#eeeeee', description: 'test' },
    { chassis: { shield: 2 }, shot: { automatic: true } },
  )
  const power = defineFlag(
    { id: 'probe', name: 'Probe', code: 'PR', family: 'drive', color: '#eeeeee', description: 'test' },
    { motion: { turn: 1.1 } },
    { practice: { turn: 0, distance: 24 } },
    { practice: { carry: gift.id, hold: 1 } },
  )
  g.catalog.flags = { [gift.id]: gift, [power.id]: power }
  const drive = (g.lesson = new TestDrive(g, power))
  g.map.blocks = [blockSchema.parse({ at: [0, -4], size: [25, 2], height: 4 })]
  drive.prepare(a, true)
  assert.equal(dist(a, b), 12)
  assert.equal(b.shield, 2)
  step(g, HZ - 1)
  assert.equal(g.frame.shots.length, 0)
  assert.equal(drive.resting(b), true)
  step(g, 1)
  assert.equal(drive.resting(b), false)
  assert.ok(g.frame.shots.some((q) => q.owner === b.id))
  g.map.blocks = [blockSchema.parse({ at: [0, 7], size: [25, 2], height: 4 })]
  const before = position(b)
  drive.prepare(a, false)
  assert.deepEqual(position(b), before)
  assert.equal(drive.resting(b), false)
  assert.equal(a.flag, power.id)
})
test('the default cascade lesson uses live targets spaced beyond the first front', () => {
  const { g, p } = practice('gruesome-killer', catalog.defaults.teams[0], catalog.defaults.map)
  const line = g.frame.pilots.filter((q) => g.lesson!.resting(q))
  assert.equal(line.length, 3)
  const radius = g.lesson!.power.shot.cascadeRadius!
  assert.ok(dist(line[0], line[1]) < radius)
  assert.ok(dist(line[1], line[2]) < radius)
  assert.ok(dist(line[0], line[2]) > radius)
  step(g, 1)
  g.combat.fire(p)
  step(g, 70)
  assert.equal(p.kills, 3)
})
