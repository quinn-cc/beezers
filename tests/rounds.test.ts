import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadLobby } from '../src/server/lobby.js'
import { Match } from '../src/server/match.js'
import { playableSides } from '../src/shared/teams.js'
import { HZ, INTERMISSION, ROUND_READY } from '../src/shared/types.js'
import { catalog, game, step } from './fixture.js'

test('all official arenas play past the old time and score limits', () => {
  const { servers } = loadLobby(catalog, 10)
  assert.deepEqual([...servers.keys()], ['WINDCT', 'LUNAR2', 'ROGUE2', 'APOCTF'])
  for (const { catalog: pack, rules } of servers.values()) {
    const match = new Match(pack, rules)
    const { frame } = match
    const team = playableSides(rules)[0]
    const driver = match.add('p1', 'River', team, 'comet')
    assert.equal(rules.minutes, 0)
    assert.equal(rules.goal, 0)
    assert.equal(frame.stage, 'play')
    const round = frame.round
    step(match, 10 * 60 * HZ)
    assert.equal(frame.round, round)
    assert.equal(frame.stage, 'play')
    assert.equal(frame.remaining, 0)
    if (rules.mode === 'solo') driver.points = 201
    else frame.scores[team] = 201
    match.advance()
    assert.equal(frame.round, round)
    assert.equal(frame.stage, 'play')
  }
})

test('an optional score limit ends and restarts untimed rounds', () => {
  for (const goal of [5, 25]) {
    const { g: match, a } = game({ goal })
    const { frame } = match
    const { team } = a
    const round = frame.round
    frame.scores[team] = goal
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
