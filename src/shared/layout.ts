import type { Catalog, Layout, Gate, Rules } from './content.js'
import { installedWorld } from './installed-worlds.js'
import { at, BASE_RADIUS, GATE_RADIUS, type Position, type XZ } from './types.js'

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

// Host and client derive Quick Play from the same installed definition.
// The mode picker can override the suggested mode and its score limit.
export function mapRules(c: Catalog, map: Layout, mode: Rules['mode'], goal: number): Rules {
  const preset = installedWorld(map.surface)?.preset
  const rules = {
    ...c.defaults,
    ...preset,
    ...lineupRules(c, map),
    map: map.id,
    mode,
    goal: preset?.mode === mode ? preset.goal : goal,
  }
  if (preset) {
    if (mode !== 'solo') rules.capacity = Math.max(rules.capacity, rules.teams.length)
    rules.fill = Math.min(rules.fill, rules.capacity)
  }
  return rules
}

export function basePosition(map: Layout, index: number) {
  return at(map.bases[index], map.basePlatforms?.[index]?.floor)
}

export function overBase(map: Layout, index: number, p: XZ, margin = 0) {
  const [x, z] = map.bases[index]
  const deck = map.basePlatforms?.[index]
  if (!deck) return Math.hypot(p.x - x, p.z - z) <= BASE_RADIUS + margin
  const angle = ((deck.yaw ?? 0) * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  return (
    Math.abs(c * (p.x - x) + s * (p.z - z)) <= deck.size[0] / 2 + margin &&
    Math.abs(c * (p.z - z) - s * (p.x - x)) <= deck.size[1] / 2 + margin
  )
}

export function onBase(map: Layout, index: number, p: Position) {
  return Math.abs(p.y - (map.basePlatforms?.[index]?.floor ?? 0)) <= 0.25 && overBase(map, index, p)
}

export const halfGate = (gate: Gate) => gate.halfWidth ?? GATE_RADIUS
export const gateHeight = (gate: Gate) => gate.height ?? 5.5
export const gateSide = (face: NonNullable<Gate['entry']>) => (face === 'front' ? 1 : -1)
