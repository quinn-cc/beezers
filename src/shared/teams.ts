import type { Catalog, Palette, Rules, Team, TeamDesign } from './content.js'

// A shared paint and roster label, never a base, an alliance or a score.
export const rogue = 'rogue'
export const roguePalette: Palette = {
  id: rogue,
  name: 'Grey',
  body: '#969696',
  deep: '#484848',
  light: '#d6d6d6',
  hud: '#dedede',
}
const rogueLabel: Team = { id: rogue, name: 'Rogue', palette: rogue, order: 99, symbol: 'circle' }

export function allowsRogues(rules: Partial<Pick<Rules, 'mode' | 'rogues'>>) {
  return rules.mode === 'solo' || rules.rogues === true
}

export function playableSides(rules: Rules) {
  if (rules.mode === 'solo') return [rogue]
  return allowsRogues(rules) ? [...rules.teams, rogue] : rules.teams
}

export function preferredSide(rules: Rules, team: string) {
  const sides = playableSides(rules)
  return sides.includes(team) ? team : sides[0]
}

// Quick Play, old room configs and practice can all pass a map's suggested
// lineup. Remove it before any side-dependent game state is initialized.
export function matchSides(rules: Rules): Rules {
  if (rules.mode !== 'solo') return rules
  const { maxPerTeam, teamDesigns, ...rest } = rules
  return { ...rest, teams: [], rogues: true }
}

export function reservedTeamName(name: string) {
  return /^rogue(?: team)?$/u.test(name.trim().normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase())
}

// The content pack is the only source of available tank paints. Rooms
// select existing sides and can override their display names only.
export function teamId(c: Catalog, design: TeamDesign) {
  const team = Object.values(c.teams).find((team) => team.id !== rogue && team.palette === design.palette)
  if (!team) throw Error('Choose one of the available team colors.')
  return team.id
}

export function defaultTeamName(palette: Palette) {
  return palette.name.slice(0, 31).trimEnd() + ' Team'
}

export function designRules(c: Catalog, choices: TeamDesign[]) {
  return { teams: choices.map((choice) => teamId(c, choice)), teamDesigns: choices }
}

export function teamFull(rules: Rules, pilots: readonly { team: string; bot: boolean }[], team: string) {
  return (
    team !== rogue &&
    !!rules.maxPerTeam &&
    pilots.filter((p) => !p.bot && p.team === team).length >= rules.maxPerTeam
  )
}

export function roomCatalog(
  c: Catalog,
  rules: Pick<Rules, 'teams' | 'teamDesigns' | 'rogues'> & Partial<Pick<Rules, 'mode'>>,
): Catalog {
  const { teamDesigns: choices, teams: ids } = rules
  const grey = allowsRogues(rules)
  if (!choices && !grey) return c
  if (choices && choices.length !== ids.length) throw Error('Create a team for each selected slot.')
  const teams = { ...c.teams }
  const hues = new Set<string>(),
    labels = new Set<string>()
  for (const [index, choice] of (choices ?? []).entries()) {
    const id = teamId(c, choice)
    if (ids[index] !== id) throw Error('The selected color does not match that team.')
    const palette = c.palettes[choice.palette]
    const body = palette.body.toLowerCase()
    if (hues.has(body)) throw Error('Choose a different tank color for each team.')
    hues.add(body)
    const name = choice.name?.trim() || defaultTeamName(palette)
    const label = name.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()
    if (reservedTeamName(label)) throw Error('Rogue is reserved for independent drivers.')
    if (labels.has(label)) throw Error('Give each team a distinct name.')
    labels.add(label)
    teams[id] = { ...teams[id], name, order: index }
  }
  if (!grey) return { ...c, teams }
  teams[rogue] = rogueLabel
  return { ...c, teams, palettes: { ...c.palettes, [rogue]: roguePalette } }
}
