import { randomSeed } from '../../src/shared/geometry.js'
import { sumActivity, type Activity } from './activity.js'

export interface Outcome {
  seed: number
  map: string
  mode: string
  swap: boolean
  points: number[]
  kills: number[]
  losses: number[]
  decisions: number[]
  ticks: number
  activity?: Activity[]
}
const plus = (a: number, b: number) => a + b
export function stats(unsorted: readonly Outcome[]) {
  // Independent of worker count. Keep every seat-swap pair together.
  const rows = unsorted.slice().sort((a, b) => a.seed - b.seed || Number(a.swap) - Number(b.swap))
  if (rows.length % 2) throw Error('Unpaired result')

  if (!rows.length) return
  const values = rows.map((r) => 0.5 + 0.5 * Math.sign(r.points[0] - r.points[1]))
  const wins = values.filter((v) => v === 1).length,
    losses = values.filter((v) => v === 0).length
  // Paired bootstrap within each map and game mode. Seat swaps always
  // stay together, as do observations from any one simulated match.
  const pairs = new Map<string, number[]>()
  for (let i = 0; i < rows.length; i += 2) {
    const a = rows[i],
      b = rows[i + 1]
    if (
      a.seed !== b.seed ||
      a.swap ||
      !b.swap ||
      a.map !== b.map ||
      a.mode !== b.mode ||
      a.seed === rows[i - 1]?.seed
    )
      throw Error('Unpaired result')
    const id = rows[i].mode + '/' + rows[i].map
    if (!pairs.has(id)) pairs.set(id, [])
    pairs.get(id)!.push((values[i] + values[i + 1]) / 2)
  }
  const rng = randomSeed(3031)
  const perCell = Math.min(...Array.from(pairs.values(), (a) => a.length))
  const trials =
    perCell > 1
      ? Array.from({ length: 4000 }, () => {
          let t = 0
          for (const a of pairs.values())
            for (let i = 0; i < a.length; i++) t += a[Math.floor(rng() * a.length)]
          return (2 * t) / rows.length
        }).sort((a, b) => a - b)
      : []
  const totals = (key: 'kills' | 'losses' | 'decisions') =>
    [0, 1].map((i) => rows.map((r) => r[key][i]).reduce(plus))
  return {
    games: rows.length,
    wins,
    losses,
    draws: rows.length - wins - losses,
    share: values.reduce(plus) / rows.length,
    ci95: trials.length ? [trials[100], trials[3899]] : undefined,
    eliminations: totals('kills'),
    deaths: totals('losses'),
    decisions: totals('decisions'),
    activity: sumActivity(rows),
  }
}
