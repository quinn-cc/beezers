import type { Arena, Combatant, GameEvent } from '../shared/types.js'
import type { DriverName } from './console-text.js'

function describe(p: Combatant, { catalog, rules }: Arena) {
  const flag = catalog.flags[p.flag]
  const held =
    p.teamFlag === '*'
      ? rules.mode === 'relay'
        ? 'the baton'
        : 'the crown'
      : p.teamFlag
        ? 'the ' + catalog.teams[p.teamFlag].name + ' flag'
        : flag
          ? flag.name + ' (' + flag.code + ')'
          : 'no flag'
  return p.name + ' (' + catalog.teams[p.team].name + ') with ' + held
}

// Browser and desktop use the same event-time snapshot. A dropped flag, a
// respawn or the shooter leaving before the next frame cannot change a report.
export function combatLine(
  e: GameEvent,
  arena: Arena,
  other?: Combatant,
): { text: string; names?: DriverName[] } {
  const source = e.source ?? other
  if (e.kind === 'blast' && e.info === 'capture') return { text: 'Your flag was captured' }
  if (e.kind !== 'identify' && e.who === e.other) return { text: 'shot myself' }
  if (!source) return { text: e.kind === 'identify' ? 'No tank in sight' : 'Knocked out' }
  const prefix =
    e.kind === 'identify'
      ? e.info === 'lock'
        ? 'Locked on '
        : ''
      : e.info === 'contact'
        ? 'Run over by '
        : 'Shot by '
  return {
    text: prefix + describe(source, arena),
    names: [{ start: prefix.length, length: source.name.length, team: source.team }],
  }
}
export function combatReport(e: GameEvent, arena: Arena, other?: Combatant) {
  return combatLine(e, arena, other).text
}
