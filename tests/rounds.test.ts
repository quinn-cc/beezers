import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadLobby } from '../src/server/lobby.js'
import { Match } from '../src/server/match.js'
import { HZ, INTERMISSION, ROUND_READY } from '../src/shared/types.js'
import { catalog, game, step } from './fixture.js'

test('both official arenas play past the old limits, end on score and restart untimed', () => {
  const { servers } = loadLobby(catalog, 10)
  assert.deepEqual([...servers.keys()], ['WINDCT', 'LUNAR2'])
  for (const { catalog: pack, rules } of servers.values()) {
    const match = new Match(pack, rules)
    const { frame } = match
    const team = rules.teams[0]
    match.add('p1', 'River', team, 'comet')
    assert.equal(rules.minutes, 0)
    assert.equal(rules.goal, rules.mode === 'capture' ? 5 : 25)
    assert.equal(frame.stage, 'play')
    const round = frame.round
    step(match, 10 * 60 * HZ)
    assert.equal(frame.round, round)
    assert.equal(frame.stage, 'play')
    assert.equal(frame.remaining, 0)
    frame.scores[team] = rules.goal
    match.advance()
    assert.equal(frame.stage, 'over')
    assert.equal(frame.winner, team)
    assert.equal(frame.remaining, INTERMISSION)
    step(match, HZ * INTERMISSION)
    assert.equal(frame.round, round + 1)
    assert.equal(frame.stage, 'ready')
    assert.equal(frame.scores[team], 0)
    step(match, HZ * ROUND_READY + 1)
    assert.equal(frame.stage, 'play')
    assert.equal(frame.remaining, 0)
  }
})

test('timed matches expire and a manual countdown can still start a round', () => {
  const { g } = game({ minutes: 1 })
  g.countdown(2)
  step(g, 2 * HZ)
  assert.equal(g.frame.stage, 'play')
  assert.equal(g.frame.remaining, 60)
  step(g, 60 * HZ - 1)
  assert.equal(g.frame.stage, 'play')
  g.advance()
  assert.equal(g.frame.stage, 'over')
})
