import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stats, type Outcome } from '../scripts/bot-lab/stats.js'
import { activity, sumActivity } from '../scripts/bot-lab/activity.js'
import { duel } from '../scripts/bot-lab/episodes.js'
import { HZ } from '../src/shared/types.js'
import { game } from './fixture.js'

test('controlled duel loadouts use the live power definitions on both seats', () => {
  const g = duel(321, false, 'ace', ['shield', 'machine-gun'])
  const [defender, gunner] = g.frame.pilots
  assert.equal(defender.shield, g.catalog.flags.shield.chassis.shield)
  assert.equal(gunner.slots.length, g.catalog.flags['machine-gun'].shot.slots)
  const bare = duel(321, false, 'ace', ['none', 'none'])
  assert.ok(bare.frame.pilots.every((p) => !p.flag))
})

const play = (seed: number, swap: boolean, points: number[], map = 'a'): Outcome => ({
  seed,
  swap,
  points,
  map,
  mode: 'capture',
  kills: [2, 3],
  losses: [3, 2],
  decisions: [40, 45],
  ticks: 100,
})
test('seat-swapped outcomes and draws are aggregated independently of worker count', () => {
  const rows = [
    play(1, true, [2, 1]),
    play(2, false, [0, 0]),
    play(3, false, [2, 1], 'b'),
    play(1, false, [1, 2]),
    play(2, true, [0, 0]),
    play(3, true, [2, 3], 'b'),
    play(4, true, [1, 1], 'b'),
    play(4, false, [2, 2], 'b'),
  ]
  const a = stats(rows)!
  assert.deepEqual(stats(rows.reverse()), a)
  assert.deepEqual([a.wins, a.losses, a.draws, a.share], [2, 2, 4, 0.5])
  assert.deepEqual(a.ci95, [0.5, 0.5])
  assert.equal(stats(rows.slice(0, 2))?.ci95, undefined)
  assert.equal(stats([]), undefined)
})
test('missing swaps, duplicate seeds and mismatched maps are not valid paired evaluations', () => {
  const a = play(1, true, [1, 2])
  const b = play(1, false, [2, 1])
  for (const rows of [[a], [a, a], [a, b, a, b], [a, { ...b, map: 'b' }], [a, { ...b, seed: 7 }]]) {
    assert.throws(() => stats(rows), /Unpaired/)
  }
})

test('course telemetry follows seats, distinguishes returns and ignores the respawn interval', () => {
  const { g, a, b } = game()
  const trace = activity(g, [[b], [a]])
  g.emit('take', a, a.id, { team: a.team })
  g.emit('return', a, a.id, { team: a.team })
  g.emit('return', a, '', { team: a.team })
  g.emit('take', b, b.id, { team: a.team })
  g.emit('launch', b, b.id)
  g.emit('score', b, b.id, { team: b.team })
  b.teamFlag = a.team
  for (let i = 1; i <= 1 + 4 * HZ; i++) {
    g.frame.tick = i
    if (i === HZ) a.hp = 0
    if (i === 2 * HZ) a.hp = 1
    trace.sample()
    g.drainEvents()
  }
  const [away, home] = trace.totals
  assert.equal(away.live, 17)
  assert.equal(away.stalled, 1)
  assert.equal(away.stalledCarrying, 1)
  assert.equal(away.deliveries, 1)
  assert.equal(away.takes, 1)
  assert.equal(away.jumps, 1)
  assert.equal(home.live, 13)
  assert.equal(home.stalled, 0)
  assert.equal(home.takes, 0)
  assert.equal(home.recoveries, 1)
  assert.equal(home.returns, 1)
  b.x += 3
  g.frame.tick += HZ / 4
  trace.sample()
  assert.equal(away.stalled, 1)
  const rows = [{ activity: trace.totals }, { activity: [home, away] }]
  const totals = sumActivity(rows)!
  assert.equal(totals[0].live, home.live + away.live)
  assert.deepEqual(totals[0], totals[1])
})

test('jump telemetry counts gentle touchdowns, ignores extra flaps and separates capture wipes', () => {
  const { g, a, b } = game()
  const trace = activity(g, [[a, b]])
  const sample = () => {
    g.frame.tick++
    trace.sample()
    g.drainEvents()
  }
  a.grounded = b.grounded = false
  g.emit('launch', a, a.id, { info: 'guided-missile' })
  g.emit('launch', b, b.id, { info: 'wings' })
  sample()
  g.emit('launch', b, b.id, { info: 'wings' })
  sample()
  a.grounded = true
  a.y = 10
  g.emit('blast', b, b.id, { info: 'capture' })
  sample()
  g.emit('blast', a, a.id)
  sample()
  const [t] = trace.totals
  assert.equal(t.jumps, 3)
  assert.equal(t.takeoffs, 2)
  assert.equal(t.missileTakeoffs, 1)
  assert.equal(t.missileRoofs, 1)
  assert.equal(t.landings, 1)
  assert.equal(t.elevated, 1)
  assert.equal(t.lostAirborne, 0)
  assert.equal(t.lostOnLanding, 1)
})
