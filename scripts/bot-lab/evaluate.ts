// Counterbalanced closed-loop matches. Outcome statistics are read at the
// end and never become inputs to either driver's decisions.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Match } from '../../src/server/match.js'
import { players } from './players.js'
import { activity } from './activity.js'
import { MODES } from '../../src/shared/content.js'
import { stats, type Outcome } from './stats.js'
import { individual, type Pilot } from '../../src/shared/types.js'
import { catalog, courseMatch, duel, heldOut, maps, run, seedFor } from './episodes.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const out = arg('out')
if (!out) throw Error('Specify --out <new directory>')
const start = integer('start', 7000000),
  duels = integer('duels', 500),
  banks = integer('banks', 0),
  practice = duels + banks,
  rounds = integer('rounds', 1),
  seconds = integer('seconds', 90, 1, 300)
const split = arg('maps', 'all')
// A fixed pair of open-field powers tests a particular interaction. Seat
// swaps give each controller a turn with each power and each starting pose.
const loadout = arg('loadout') ? arg('loadout').split(',') : undefined
if (
  loadout &&
  (loadout.length !== 2 ||
    !duels ||
    banks ||
    rounds ||
    loadout.some((id) => id !== 'none' && !Object.hasOwn(catalog.flags, id)))
)
  throw Error('Use --loadout <flag>,<flag> with open duels only (--rounds 0 --banks 0)')
const difficulty = arg('difficulty', 'ace')
if (difficulty !== 'ace' && difficulty !== 'pilot' && difficulty !== 'rookie')
  throw Error('Invalid --difficulty')
// The bundled network and Ace use the same senses. All seats in a
// lower-level comparison use the chosen scripted difficulty.
const level = difficulty
const courses =
  split === 'all'
    ? maps
    : split === 'dev'
      ? maps.filter((m) => m !== heldOut)
      : split === 'held-out'
        ? [heldOut]
        : []
if (!courses.length) throw Error('Unknown --maps split')
const selected = arg('modes', MODES.join(',')).split(',')
const modes = MODES.filter((m) => selected.includes(m))
if (!modes.length || modes.length !== selected.length) throw Error('Unknown or repeated --modes entry')
const games = rounds * courses.length * modes.length
const left = arg('candidate', level === 'ace' ? 'ace' : 'scripted'),
  right = arg('opponent', level === 'ace' ? 'ace' : 'previous')
if (level !== 'ace' && (left !== 'scripted' || right !== 'previous'))
  throw Error('For lower difficulties use --candidate scripted --opponent previous')
const legacy = arg('previous')
const stem = (id: number) => join(out, 'part-' + id + '.json')
const {
  drivers: [candidate, opponent],
  attach,
} = await players([left, right], legacy, process.argv.includes('--blind-trails'))
function play(index: number, swap: boolean): Outcome {
  const seed = seedFor(start + index)
  const course = index - practice
  const game =
    index < practice
      ? duel(seed, index >= duels, level, loadout)
      : courseMatch(
          courses[course % courses.length],
          modes[Math.floor(course / courses.length) % modes.length],
          seed,
          8,
          true,
          level,
        )
  const solo = individual(game.rules.mode)
  const seats = [[] as Pilot[], [] as Pilot[]]
  const decisions = [0, 0]
  const assign = attach(game)
  for (const [i, p] of game.frame.pilots.entries()) {
    const side = Number(swap) !== (solo ? i % 2 : game.rules.teams.indexOf(p.team)) ? 1 : 0
    seats[side].push(p)
    assign(p.id, side, () => {
      decisions[side]++
    })
  }
  const trace = index < practice && !loadout ? undefined : activity(game, seats)
  const ticks = run(game, index < practice ? 7 : seconds, trace?.sample)
  return {
    seed,
    map: game.rules.map,
    mode: index < duels ? 'duel' : index < practice ? 'banks' : game.rules.mode,
    swap,
    ticks,
    points: seats.map((group) => score(game, group)),
    kills: seats.map((group) => group.reduce((s, p) => s + p.kills, 0)),
    losses: seats.map((group) => group.reduce((s, p) => s + p.losses, 0)),
    decisions,
    activity: trace?.totals,
  }
}
function score(game: Match, group: Pilot[]) {
  // Score the top finisher for each side of a free-for-all.
  return individual(game.rules.mode)
    ? Math.max(...group.map((p) => p.points))
    : game.frame.scores[group[0].team]
}
if (shard < 0) {
  const begin = performance.now()
  mkdirSync(out)
  await parallel()
  const all: Outcome[] = Array.from({ length: workers }, (_, i) =>
    JSON.parse(readFileSync(stem(i), 'utf8')),
  ).flat()
  if (all.length !== 2 * (practice + games)) throw Error('Missing result')
  const coursesOnly = all.filter((r) => r.mode !== 'duel' && r.mode !== 'banks')
  const info = {
    candidate: candidate.name,
    opponent: opponent.name,
    revision: catalog.revision,
    start,
    end: start + practice + games,
    seconds,
    rounds,
    split,
    difficulty: level,
    loadout,
    duels: stats(all.filter((r) => r.mode === 'duel')),
    banks: stats(all.filter((r) => r.mode === 'banks')),
    courses: stats(coursesOnly),
    heldOut: stats(coursesOnly.filter((r) => r.map === heldOut)),
    modes: Object.fromEntries(modes.map((m) => [m, stats(coursesOnly.filter((r) => r.mode === m))])),
    ticks: all.reduce((sum, r) => sum + r.ticks, 0),
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(info, null, 2) + '\n')
  console.log(out, Math.round((performance.now() - begin) / 1000) + 's')
  console.log('duels', JSON.stringify(info.duels))
  if (banks) console.log('banks', JSON.stringify(info.banks))
  console.log('maps', JSON.stringify(info.courses))
} else {
  const results: Outcome[] = []
  // Split each workload independently. Stepping by seven workers across
  // seven maps would otherwise assign every large-map game to one process.
  for (const [first, count] of [
    [0, duels],
    [duels, banks],
    [practice, games],
  ]) {
    const end = first + Math.floor((count * (shard + 1)) / workers)
    for (let i = first + Math.floor((count * shard) / workers); i < end; i++)
      results.push(play(i, false), play(i, true))
  }
  writeFileSync(stem(shard), JSON.stringify(results) + '\n')
  console.log('part', shard, results.length)
}
