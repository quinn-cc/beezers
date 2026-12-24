// Take combat out of the comparison. From a normal spawn, can one Ace
// collect, charge if necessary and deliver the team flag on its own?
import { Match } from '../../src/server/match.js'
import { lineupRules } from '../../src/shared/layout.js'
import { HZ } from '../../src/shared/types.js'
import { catalog, maps, run, seedFor } from './episodes.js'
import { integer } from './workers.js'

const seconds = integer('seconds', 180, 1, 300)
const rounds = integer('rounds', 6, 1, 100)
const start = integer('start', 95700000)
const results = []
for (let round = 0; round < rounds; round++)
  for (const seat of [0, 1])
    for (const mode of ['capture', 'relay'] as const)
      for (const map of maps) {
        const seed = seedFor(start + results.length)
        const lineup = lineupRules(catalog, catalog.maps[map])
        const teams = lineup.teams.slice(0, 2)
        const game = new Match(
          catalog,
          {
            ...catalog.defaults,
            map,
            mode,
            teams,
            teamDesigns: lineup.teamDesigns?.slice(0, 2),
            difficulty: 'ace',
            flags: 'none',
            fill: 0,
            goal: 1,
            minutes: 0,
          },
          seed,
        )
        const runner = game.addBot('runner', 'Runner', teams[seat])
        game.frame.stage = 'play'
        const ticks = run(game, seconds)
        const scored = game.frame.scores[runner.team] > 0
        results.push({ map, mode, seat, seed, scored, seconds: ticks / HZ })
      }

console.log(
  JSON.stringify({
    revision: catalog.revision,
    start,
    rounds,
    seconds,
    trials: results.length,
    scored: results.filter((r) => r.scored).length,
    cappedMean: results.reduce((sum, r) => sum + r.seconds, 0) / results.length,
    results,
  }),
)
