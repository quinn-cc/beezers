import { lineupFor } from '../src/shared/layout.js'
import assert from 'node:assert/strict'
import { loadCatalog } from '../src/server/catalog.js'
import { Match } from '../src/server/match.js'
import { MODES } from '../src/shared/content.js'
import { HZ, botLevels, modeInfo } from '../src/shared/types.js'
import { standings } from '../src/shared/vision.js'

const { catalog } = loadCatalog()
const level = process.argv[2] ?? catalog.defaults.difficulty
if (!Object.hasOwn(botLevels, level)) throw Error('Choose a level from ' + Object.keys(botLevels).join(', '))
const difficulty = level as keyof typeof botLevels
let ticks = 0,
  played = 0,
  won = 0
const elapsed = performance.now()
for (const map of Object.keys(catalog.maps))
  for (const mode of MODES) {
    const game = new Match(
      catalog,
      {
        ...catalog.defaults,
        // Public rooms can run indefinitely. The lab needs a finite
        // deadline to exercise standings, including scoreless draws.
        minutes: catalog.defaults.minutes || 4,
        mode,
        map,
        difficulty,
        teams: lineupFor(catalog, catalog.maps[map]),
        goal: modeInfo[mode].goal,
      },
      42 + played,
    )
    game.fill()
    let hits = 0,
      grabs = 0,
      takes = 0,
      falls = 0
    for (let i = 0; i <= (game.rules.minutes * 60 + 5) * HZ; i++) {
      game.advance()
      ticks++
      for (const p of game.frame.pilots) {
        assert(Number.isFinite(p.x + p.y + p.z + p.yaw + p.vx + p.vy + p.vz))
        assert(Math.abs(p.x) <= game.map.size[0] / 2 && Math.abs(p.z) <= game.map.size[1] / 2 && p.y >= 0)
        if (p.teamFlag) assert(game.frame.teamFlags.some((b) => b.team === p.teamFlag && b.owner === p.id))
      }
      for (const b of game.frame.teamFlags) if (b.owner) assert.equal(game.player(b.owner)?.teamFlag, b.team)
      for (const e of game.frame.events) {
        if (e.kind === 'hit') hits++
        if (e.kind === 'grab') grabs++
        if (e.kind === 'take') takes++
        if (e.kind === 'blast') falls++
      }
      game.drainEvents()
      if (game.frame.stage === 'over') break
    }
    assert.equal(game.frame.stage, 'over')
    played++
    const leaders = standings(game.frame, game)
    if (game.frame.winner) won++
    console.log(map, mode, Math.round(game.frame.tick / HZ) + 's', leaders.map((t) => t.score).join('-'), {
      hits,
      falls,
      grabs,
      takes,
    })
  }
console.log({ ticks, played, won, wallTime: (performance.now() - elapsed) / 1000 })
