import { tr } from './i18n.js'
import type { Arena, Combatant, GameEvent } from '../shared/types.js'
import type { DriverName } from './console-text.js'

function describe(p: Combatant, { catalog, rules }: Arena) {
  const flag = catalog.flags[p.flag]
  const objective =
    p.teamFlag === '*'
      ? rules.mode === 'relay'
        ? tr('the baton')
        : tr('the crown')
      : p.teamFlag
        ? tr('the {team} flag', { team: catalog.teams[p.teamFlag].name })
        : ''
  const powers = flag ? (flag.components ?? [flag]).map((f) => tr(f.name) + ' (' + f.code + ')') : []
  const held = [objective, ...powers].filter(Boolean).join(' + ') || tr('no flag')
  return p.name + tr(' ({team}) with {flag}', { team: catalog.teams[p.team].name, flag: held })
}

// Browser and desktop use the same event-time snapshot. A dropped flag, a
// respawn or the shooter leaving before the next frame cannot change a report.
export function combatLine(
  e: GameEvent,
  arena: Arena,
  other?: Combatant,
): { text: string; names?: DriverName[] } {
  const source = e.source ?? other
  if (e.kind === 'blast' && e.info === 'capture') return { text: tr('Your flag was captured') }
  if (e.kind !== 'identify' && e.who === e.other) return { text: tr('shot myself') }
  if (!source) return { text: e.kind === 'identify' ? tr('No tank in sight') : tr('Knocked out') }
  const prefix =
    e.kind === 'identify'
      ? e.info === 'lock'
        ? tr('Locked on ')
        : ''
      : e.info === 'contact'
        ? tr('Run over by ')
        : tr('Shot by ')
  return {
    text: prefix + describe(source, arena),
    names: [{ start: prefix.length, length: source.name.length, team: source.team }],
  }
}
export function combatReport(e: GameEvent, arena: Arena, other?: Combatant) {
  return combatLine(e, arena, other).text
}
