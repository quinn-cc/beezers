import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { worldMesh } from '../shared/world-mesh.js'
import factory from '../shared/maps/apocalypse.json' with { type: 'json' }
import { roomCatalog } from '../shared/teams.js'
import { z } from 'zod'
import {
  configSchema,
  flagSchema,
  mapSchema,
  modelSchema,
  paletteSchema,
  teamSchema,
  type Catalog,
  type Layout,
  type Rules,
} from '../shared/content.js'
import { mapRules } from '../shared/layout.js'
import { validateDefinitions, validateRules } from '../shared/validate.js'
export { checkLayout, validateRules } from '../shared/validate.js'

function parse<T>(path: string, schema: z.ZodType<T>): T {
  try {
    const json = JSON.parse(readFileSync(path, 'utf8'))
    return schema.parse(json)
  } catch (error) {
    throw new Error(path + '\n' + (error instanceof z.ZodError ? z.prettifyError(error) : String(error)))
  }
}

function folder<T extends { id: string }>(path: string, schema: z.ZodType<T>) {
  const items: Record<string, T> = Object.create(null)
  for (const file of readdirSync(path)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const def = parse(join(path, file), schema)
    if (items[def.id] || def.id === 'constructor')
      throw new Error(path + ': duplicate or reserved id ' + def.id)
    items[def.id] = def
  }
  if (!Object.keys(items).length) throw new Error(path + ': provide at least one blueprint')
  return items
}
export function loadCatalog(root = process.env.CONTENT_DIR ?? join(process.cwd(), 'content')) {
  const config = parse(join(root, 'server.json'), configSchema)
  const catalog: Catalog = {
    revision: '',
    physics: config.physics,
    defaults: config.defaults,
    models: folder(join(root, 'models'), modelSchema),
    palettes: folder(join(root, 'palettes'), paletteSchema),
    teams: folder(join(root, 'teams'), teamSchema),
    maps: folder(join(root, 'maps'), mapSchema),
    flags: folder(join(root, 'flags'), flagSchema),
  }
  // A solo-first host may specify no sides. Retain a preferred paint and
  // usable lineup for the garage, practice and switching back to team modes.
  if (config.defaults.mode === 'solo' && !config.defaults.teams.length) {
    config.defaults.teams = Object.values(catalog.teams)
      .sort((a, b) => a.order - b.order)
      .slice(0, 6)
      .map((t) => t.id)
  }
  validateRules(catalog, config.defaults)
  if (config.defaults.teamDesigns) {
    const { teams, teamDesigns } = config.defaults
    Object.assign(catalog, roomCatalog(catalog, { teams, teamDesigns }))
  }
  validateDefinitions(catalog)
  // Hash the normalized game data. Server admission limits never affect a client.
  const digest = createHash('sha256').update(JSON.stringify(catalog))
  // Stock mesh data is distributed with the client and host, outside the lobby JSON.
  if (Object.values(catalog.maps).some((map) => map.surface === 'apocalypse')) digest.update(factory.packed)
  catalog.revision = digest.digest('hex').slice(0, 16)
  return { catalog, limits: config.limits }
}
export function quickRules(c: Catalog, map: string, mode: Rules['mode'], goal: number): Rules {
  if (!Object.hasOwn(c.maps, map)) throw new Error('That map is unavailable.')
  return validateRules(c, mapRules(c, c.maps[map], mode, goal))
}

const meshCounts = new Map<string, number>()
export function structureCount(map: Layout) {
  if (!map.surface) return map.blocks.length
  let count = meshCounts.get(map.surface)
  if (count === undefined) {
    count = worldMesh(map.surface).meshes.filter((m) => m.faces.some((f) => !f.driveThrough)).length
    meshCounts.set(map.surface, count)
  }
  return map.blocks.length + count
}
