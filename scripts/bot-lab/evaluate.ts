// Counterbalanced closed-loop matches. Outcome statistics are read at the
// end and never become inputs to either driver's decisions.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import type { Bots } from '../../src/server/bots.js'
import type { Match } from '../../src/server/match.js'
import { policies } from '../../src/server/network.js'
import type { Policy } from '../../src/server/policy.js'
import { MODES } from '../../src/shared/content.js'
import { stats, type Outcome } from './stats.js'
import { individual, type Pilot } from '../../src/shared/types.js'
import { catalog, courseMatch, duel, heldOut, maps, run, seedFor } from './episodes.js'
import { arg, integer, parallel, shard, workers } from './workers.js'

const out = arg('out')
if (!out) throw Error('Specify --out <new directory>')
const start = integer('start', 7000000),
  duels = integer('duels', 500),
  rounds = integer('rounds', 1),
  seconds = integer('seconds', 90, 1, 300)
const split = arg('maps', 'all')
const courses =
  split === 'all'
    ? maps
    : split === 'dev'
      ? maps.filter((m) => m !== heldOut)
      : split === 'held-out'
        ? [heldOut]
        : []
if (!courses.length) throw Error('Unknown --maps split')
const games = rounds * courses.length * MODES.length
const left = arg('candidate', 'ace'),
  right = arg('opponent', 'ace')
const legacy = arg('previous')
const stem = (id: number) => join(out, 'part-' + id + '.json')
function entrant(name: string) {
  if (name === 'ace' || name === 'previous') return { name, select: undefined }
  if (name === 'ablation')
    return { name, select: () => ({ act: () => ({ turn: 0, drive: 0, fire: false, jump: false }) }) }
  const file = readFileSync(name)
  return {
    name: createHash('sha256').update(file).digest('hex'),
    select: policies(JSON.parse(file.toString())),
  }
}
const candidate = entrant(left),
  opponent = entrant(right)
if ((left === 'previous' || right === 'previous') && !legacy)
  throw Error('Specify --previous <exported previous source tree>')
const old =
  left === 'previous' || right === 'previous'
    ? ((await import(pathToFileURL(resolve(legacy, 'src/server/bots.ts')).href)).Bots as typeof Bots)
    : undefined
function play(index: number, swap: boolean): Outcome {
  const seed = seedFor(start + index)
  const course = index - duels
  const game =
    index < duels
      ? duel(seed)
      : courseMatch(
          courses[course % courses.length],
          MODES[Math.floor(course / courses.length) % MODES.length],
          seed,
          8,
          true,
        )
  const solo = individual(game.rules.mode)
  const seats = [[] as Pilot[], [] as Pilot[]]
  const decisions = [0, 0]
  const previous = new Set<string>()
  for (const [i, p] of game.frame.pilots.entries()) {
    const side = Number(swap) !== (solo ? i % 2 : game.rules.teams.indexOf(p.team)) ? 1 : 0
    const driver = side ? opponent : candidate
    seats[side].push(p)
    if (driver.name === 'previous') {
      previous.add(p.id)
      continue
    }
    const policy: Policy = {
      act: driver.select?.(game.rules.mode).act,
      observe() {
        decisions[side]++
      },
    }
    game.bots.setPolicy(p.id, policy)
  }
  if (old) {
    const before = new old(game)
    const current = game.bots.think.bind(game.bots)
    game.bots.think = (p) => (previous.has(p.id) ? before.think(p) : current(p))
  }
  const ticks = run(game, index < duels ? 7 : seconds)
  return {
    seed,
    map: game.rules.map,
    mode: index < duels ? 'duel' : game.rules.mode,
    swap,
    ticks,
    points: seats.map((group) => score(game, group)),
    kills: seats.map((group) => group.reduce((s, p) => s + p.kills, 0)),
    losses: seats.map((group) => group.reduce((s, p) => s + p.losses, 0)),
    decisions,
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
  if (all.length !== 2 * (duels + games)) throw Error('Missing result')
  const coursesOnly = all.filter((r) => r.mode !== 'duel')
  const info = {
    candidate: candidate.name,
    opponent: opponent.name,
    revision: catalog.revision,
    start,
    end: start + duels + games,
    seconds,
    rounds,
    split,
    duels: stats(all.filter((r) => r.mode === 'duel')),
    courses: stats(coursesOnly),
    heldOut: stats(coursesOnly.filter((r) => r.map === heldOut)),
    modes: Object.fromEntries(MODES.map((m) => [m, stats(coursesOnly.filter((r) => r.mode === m))])),
    ticks: all.reduce((sum, r) => sum + r.ticks, 0),
  }
  writeFileSync(join(out, 'report.json'), JSON.stringify(info, null, 2) + '\n')
  console.log(out, Math.round((performance.now() - begin) / 1000) + 's')
  console.log('duels', JSON.stringify(info.duels))
  console.log('maps', JSON.stringify(info.courses))
} else {
  const results: Outcome[] = []
  // Split each workload independently. Stepping by seven workers across
  // seven maps would otherwise assign every large-map game to one process.
  for (const [first, count] of [
    [0, duels],
    [duels, games],
  ]) {
    const end = first + Math.floor((count * (shard + 1)) / workers)
    for (let i = first + Math.floor((count * shard) / workers); i < end; i++)
      results.push(play(i, false), play(i, true))
  }
  writeFileSync(stem(shard), JSON.stringify(results) + '\n')
  console.log('part', shard, results.length)
}
