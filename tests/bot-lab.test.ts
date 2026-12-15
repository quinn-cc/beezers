import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stats, type Outcome } from '../scripts/bot-lab/stats.js'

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
