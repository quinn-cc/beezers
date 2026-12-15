import type { Catalog, Palette, Rules, TeamDesign } from './content.js'

// The content pack is the only source of available tank paints. Rooms
// select existing sides and can override their display names only.
export function teamId(c: Catalog, design: TeamDesign) {
  const team = Object.values(c.teams).find((team) => team.palette === design.palette)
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
  return !!rules.maxPerTeam && pilots.filter((p) => !p.bot && p.team === team).length >= rules.maxPerTeam
}

export function roomCatalog(c: Catalog, rules: Pick<Rules, 'teams' | 'teamDesigns'>): Catalog {
  const { teamDesigns: choices, teams: ids } = rules
  if (!choices) return c
  if (choices.length !== ids.length) throw Error('Create a team for each selected slot.')
  const teams = { ...c.teams }
  const hues = new Set<string>(),
    labels = new Set<string>()
  for (const [index, choice] of choices.entries()) {
    const id = teamId(c, choice)
    if (ids[index] !== id) throw Error('The selected color does not match that team.')
    const palette = c.palettes[choice.palette]
    const body = palette.body.toLowerCase()
    if (hues.has(body)) throw Error('Choose a different tank color for each team.')
    hues.add(body)
    const name = choice.name?.trim() || defaultTeamName(palette)
    const label = name.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()
    if (labels.has(label)) throw Error('Give each team a distinct name.')
    labels.add(label)
    teams[id] = { ...teams[id], name, order: index }
  }
  return { ...c, teams }
}
