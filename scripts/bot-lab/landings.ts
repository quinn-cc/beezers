// Fixed 4v4 Windward comparison. Include the normal opening, pickups and
// scoring wipes. The telemetry excludes wipes from combat death counts.
import { Match } from '../../src/server/match.js'
import { HZ } from '../../src/shared/types.js'
import { activity } from './activity.js'
import { catalog } from './episodes.js'
import { players } from './players.js'
import { arg } from './workers.js'

const seeds = [73, 96, 115, 3, 6, 18, 23, 45, 102, 174, 222, 285]
const previous = arg('previous')
for (const difficulty of ['ace', 'neural'] as const) {
  const past = difficulty === 'ace' ? 'previous' : 'previous-neural'
  const archive = previous ? await players([past], previous) : undefined
  const totals = new Map<string, number>()
  for (const seed of seeds) {
    const game = new Match(
      catalog,
      {
        ...catalog.defaults,
        map: 'windward',
        mode: 'capture',
        teams: ['kites', 'rays'],
        capacity: 8,
        fill: 8,
        difficulty,
      },
      seed,
    )
    game.fill()
    const pilots = game.frame.pilots
    const assign = archive?.attach(game)
    for (const p of pilots) assign?.(p.id, 0, undefined)
    const trace = activity(game, [pilots])
    let ticks = 0
    for (let n = 0; n < 150 * HZ && ticks < 120 * HZ; n++) {
      if (game.frame.stage === 'play') ticks++
      game.advance()
      trace.sample()
      game.drainEvents()
    }
    if (ticks !== 120 * HZ) throw Error('Incomplete Windward match for seed ' + seed)
    for (const [key, count] of Object.entries(trace.totals[0]))
      totals.set(key, (totals.get(key) ?? 0) + count)
  }
  console.log(difficulty, Object.fromEntries(totals))
}
