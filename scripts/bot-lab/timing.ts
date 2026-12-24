// Local cost of one authoritative tick, including the bundled Neural bots.
// Excludes startup, the route graph build, networking and rendering. Run
// the same script in each source tree so neither side needs a lab adapter.
import { Match } from '../../src/server/match.js'
import { MODES } from '../../src/shared/content.js'
import { lineupRules } from '../../src/shared/layout.js'
import { HZ } from '../../src/shared/types.js'
import { catalog, maps, seedFor } from './episodes.js'
import { integer } from './workers.js'

const size = integer('size', 24, 2, 40)
const seconds = integer('seconds', 20, 1, 120)
const start = integer('start', 99000000)
const times: number[] = []
let cpu = 0
let games = 0
for (const map of maps)
  for (const mode of MODES) {
    const game = new Match(
      catalog,
      {
        ...catalog.defaults,
        ...lineupRules(catalog, catalog.maps[map]),
        map,
        mode,
        capacity: size,
        fill: size,
        minutes: 0,
        goal: 0,
        difficulty: 'neural',
      },
      seedFor(start + games++),
    )
    game.fill()
    game.frame.stage = 'play'
    for (let k = 0; k < 5 * HZ; k++) {
      game.advance()
      game.drainEvents()
    }
    const before = process.cpuUsage()
    for (let k = 0; k < seconds * HZ; k++) {
      const now = performance.now()
      game.advance()
      game.drainEvents()
      times.push(performance.now() - now)
    }
    const used = process.cpuUsage(before)
    cpu += (used.user + used.system) / 1000
    if (game.frame.stage !== 'play' || game.frame.pilots.length !== size) throw Error('Incomplete game')
  }

times.sort((a, b) => a - b)
const percentile = (p: number) => times[Math.ceil(times.length * p) - 1]
console.log(
  JSON.stringify({
    revision: catalog.revision,
    games,
    size,
    start,
    seconds,
    ticks: times.length,
    cpuMsPerTick: cpu / times.length,
    meanMs: times.reduce((sum, t) => sum + t, 0) / times.length,
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
    overBudget: times.filter((t) => t > 1000 / HZ).length,
  }),
)
