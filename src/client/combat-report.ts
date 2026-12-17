import type { Arena, Combatant, GameEvent } from '../shared/types.js'

function describe(p: Combatant, { catalog, rules }: Arena) {
  const flag = catalog.flags[p.flag]
  const held =
    p.banner === '*'
      ? rules.mode === 'relay'
        ? 'the baton'
        : 'the crown'
      : p.banner
        ? 'the ' + catalog.teams[p.banner].name + ' flag'
        : flag
          ? flag.name + ' (' + flag.code + ')'
          : 'no flag'
  return p.name + ' (' + catalog.teams[p.team].name + ') with ' + held
}

// Browser and desktop use the same event-time snapshot. A dropped flag, a
// respawn or the shooter leaving before the next frame cannot change a report.
export function combatReport(e: GameEvent, arena: Arena, other?: Combatant) {
  const source = e.source ?? other
  if (e.kind === 'identify')
    return source ? (e.info === 'lock' ? 'Locked on ' : '') + describe(source, arena) : 'No tank in sight'
  if (e.kind === 'blast' && e.info === 'capture') return 'Your flag was captured'
  if (e.who === e.other) return 'Hit by your own ricochet'
  if (!source) return 'Knocked out'
  return (e.info === 'contact' ? 'Run over by ' : 'Shot by ') + describe(source, arena)
}
