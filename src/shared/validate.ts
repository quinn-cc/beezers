import { allowsRogues, matchSides, reservedTeamName, rogue, roomCatalog } from './teams.js'
import { resolveTriggers } from './mod-effects.js'
import { roomFlags } from './flag-settings.js'
import { botTank, starterModel } from './garage.js'
import { rulesSchema, type Catalog, type Layout } from './content.js'
import { basePosition, gateSide, halfGate } from './layout.js'
import { clear, distanceTo, inside, support, signPose, world } from './geometry.js'
import { at, BASE_RADIUS, CONTACT_RADIUS, HEIGHT, type Position } from './types.js'

export function validateRules(c: Catalog, input: unknown) {
  const rules = matchSides(rulesSchema.parse(input))
  if (rules.modSettings) resolveTriggers(c.extensions, rules.modSettings)
  if (rules.flagSettings) roomFlags(c.flags, rules.flagSettings)
  if (!Object.hasOwn(c.maps, rules.map)) throw new Error('Choose an existing map.')
  if (rules.mode !== 'solo' && rules.teams.length < 2) throw new Error('Choose at least two teams.')
  if (rules.teams.includes(rogue)) throw new Error('Rogue cannot own a base.')
  if (rules.teams.length > c.maps[rules.map].bases.length || new Set(rules.teams).size !== rules.teams.length)
    throw new Error('Each team needs a separate base.')
  if (rules.teamDesigns) roomCatalog(c, rules)
  else if (!rules.teams.every((id) => Object.hasOwn(c.teams, id))) throw new Error('Unknown team.')
  if (!allowsRogues(rules) && rules.maxPerTeam && rules.capacity > rules.maxPerTeam * rules.teams.length)
    throw new Error('The player limit exceeds the available team seats.')
  if (rules.fill > rules.capacity || rules.teams.length > rules.capacity)
    throw new Error('Choose a larger player limit.')
  return rules
}

export function checkLayout(map: Layout, flags: Catalog['flags']) {
  const errors: string[] = []
  function requireSpace(p: Position, what: string, r = CONTACT_RADIUS) {
    if (!clear(map, p, r, HEIGHT))
      errors.push(what + ' at (' + p.x + ', ' + p.z + ') overlaps solid geometry or the boundary')
  }
  function requireSurface(p: Position, what: string, r = CONTACT_RADIUS) {
    requireSpace(p, what, r)
    if (Math.abs(support(map, p) - p.y) > 0.01)
      errors.push(what + ' at (' + p.x + ', ' + p.z + ') must sit on a solid surface at height ' + p.y)
  }
  if (map.basePlatforms && map.basePlatforms.length !== map.bases.length)
    throw new Error(map.id + ': Each base needs a platform.')
  if (map.lineup && (map.lineup.length > map.bases.length || new Set(map.lineup).size !== map.lineup.length))
    errors.push('Each suggested team needs a separate base.')
  map.bases.forEach((b, i) => {
    const deck = map.basePlatforms?.[i]
    const center = basePosition(map, i)
    requireSurface(center, 'Base', deck ? CONTACT_RADIUS : BASE_RADIUS)
    if (deck) {
      for (const dx of [-0.5, 0.5])
        for (const dz of [-0.5, 0.5]) {
          const { x, z } = world(
            (deck.size[0] - 2 * CONTACT_RADIUS) * dx,
            (deck.size[1] - 2 * CONTACT_RADIUS) * dz,
            { at: b, yaw: deck.yaw ?? 0 },
          )
          requireSurface({ x, z, y: center.y }, 'Base corner')
        }
      if (deck.spawn) requireSurface(at(deck.spawn.at, deck.spawn.floor), 'Spawn point')
    }
    for (const other of map.bases.slice(i + 1))
      if (distanceTo(at(b), other) < BASE_RADIUS * 2) errors.push('Bases must be separate')
  })
  requireSpace(at(map.relay), 'Relay objective')
  for (const b of map.beacons) requireSpace(at(b), 'Beacon')
  const roofs = map.blocks.filter((b) => b.blackout)
  if (roofs.length > 12) errors.push('A map can include up to 12 unlit ceilings')
  for (const roof of roofs)
    if (roof.floor <= HEIGHT || roof.kind === 'ramp')
      errors.push('An unlit ceiling needs a flat underside with clearance for a tank')
  for (const b of map.blocks) {
    for (const sign of b.signs ?? []) {
      const { span } = signPose(b, sign)
      const width = sign.kind === 'entrance' ? sign.width : 5
      if (Math.abs(sign.offset) + width / 2 > span / 2 || b.kind === 'ramp')
        errors.push('A sign must fit on a flat wall')
      if (sign.kind === 'entrance' && !b.blackout) errors.push('A tunnel entrance needs an unlit ceiling')
    }
  }
  for (const b of map.blocks)
    for (const x of [-0.5, 0.5])
      for (const z of [-0.5, 0.5]) {
        if (!inside(map, world(x * b.size[0], z * b.size[1], b), -0.001))
          errors.push('Block ' + b.at + ' extends outside the map')
      }
  if (map.plugins?.includes('own-team-geno') && !flags.genocide?.shot.teamCascade)
    errors.push('Own Team Geno requires the Genocide flag.')
  for (const s of map.pickups) {
    requireSurface(at(s.at, s.floor), 'Pickup')
    for (const id of s.pool ?? []) if (!Object.hasOwn(flags, id)) errors.push('Unknown flag ' + id)
  }
  for (const pad of map.pads) requireSpace(at(pad.at), pad.kind + ' pad')
  for (const g of map.gates.flat()) {
    const y = g.floor ?? 0
    // The imported loop portals have physical posts inside the visual
    // opening. Probe a hull width in from either end. Actual crossings
    // still require the entire oriented hull to clear the destination.
    const inset = map.surface && g.loop ? 2 * CONTACT_RADIUS : CONTACT_RADIUS
    requireSpace(at(g.at, y), 'Gate')
    for (const side of g.exit ? [gateSide(g.exit)] : [-1, 1])
      for (const d of [0, 1, -1])
        requireSpace(
          {
            ...world(
              d * Math.max(0, halfGate(g) - inset),
              side * (CONTACT_RADIUS + 0.35 + (g.halfDepth ?? 0)),
              g,
            ),
            y,
          },
          'Gate exit',
        )
  }
  if (errors.length) throw new Error(map.id + '\n' + errors.join('\n'))
}
export function validateDefinitions(catalog: Catalog) {
  if (Object.hasOwn(catalog.models, botTank.id)) throw Error(botTank.name + ' is reserved for bots.')
  starterModel(catalog.models)
  if (
    catalog.teams[rogue] ||
    catalog.palettes[rogue] ||
    Object.values(catalog.teams).some((t) => reservedTeamName(t.name))
  )
    throw new Error('Rogue is reserved for independent drivers.')
  for (const t of Object.values(catalog.teams))
    if (!Object.hasOwn(catalog.palettes, t.palette))
      throw new Error(t.id + ' has unknown palette ' + t.palette)
  const codes = new Set<string>()
  for (const f of Object.values(catalog.flags)) {
    if (codes.has(f.code)) throw new Error('Duplicate flag code ' + f.code)
    if (f.appearance?.model && !Object.hasOwn(catalog.models, f.appearance.model))
      throw new Error(f.id + ' has unknown replacement model ' + f.appearance.model)
    if (f.practice?.carry && !Object.hasOwn(catalog.flags, f.practice.carry))
      throw new Error(f.id + ' has unknown practice flag ' + f.practice.carry)
    codes.add(f.code)
  }
  for (const map of Object.values(catalog.maps)) {
    checkLayout(map, catalog.flags)
    if (map.lineup?.some((t) => !Object.hasOwn(catalog.teams, t)))
      throw new Error(map.id + ': Unknown team in lineup.')
  }
}
