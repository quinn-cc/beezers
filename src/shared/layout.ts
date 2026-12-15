import type { Catalog, Layout, Gate } from './content.js'
import { at, BASE_RADIUS, GATE_RADIUS, type Position } from './types.js'

export function lineupFor(c: Catalog, map: Layout) {
  return (map.lineup ?? c.defaults.teams).slice(0, map.bases.length)
}

// Keep overrides paired with their IDs when a map changes the lineup.
export function lineupRules(c: Catalog, map: Layout) {
  const teams = lineupFor(c, map)
  const choices = c.defaults.teamDesigns
  if (!choices) return { teams, teamDesigns: undefined }
  const indices = teams.map((id) => c.defaults.teams.indexOf(id))
  return { teams, teamDesigns: indices.every((i) => i >= 0) ? indices.map((i) => choices[i]) : undefined }
}

export function basePosition(map: Layout, index: number) {
  return at(map.bases[index], map.basePlatforms?.[index]?.floor)
}

export function onBase(map: Layout, index: number, p: Position) {
  const [x, z] = map.bases[index]
  const deck = map.basePlatforms?.[index]
  if (Math.abs(p.y - (deck?.floor ?? 0)) > 0.25) return false
  return deck
    ? Math.abs(p.x - x) <= deck.size[0] / 2 && Math.abs(p.z - z) <= deck.size[1] / 2
    : Math.hypot(p.x - x, p.z - z) <= BASE_RADIUS
}

export const halfGate = (gate: Gate) => gate.halfWidth ?? GATE_RADIUS
export const gateHeight = (gate: Gate) => gate.height ?? 5.5
export const gateSide = (face: NonNullable<Gate['entry']>) => (face === 'front' ? 1 : -1)
