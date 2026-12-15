import { readFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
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
  type Rules,
} from '../shared/content.js'
import { lineupRules } from '../shared/layout.js'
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
  validateRules(catalog, config.defaults)
  if (config.defaults.teamDesigns) Object.assign(catalog, roomCatalog(catalog, config.defaults))
  validateDefinitions(catalog)
  // Hash the normalized game data. Server admission limits never affect a client.
  catalog.revision = createHash('sha256').update(JSON.stringify(catalog)).digest('hex').slice(0, 16)
  return { catalog, limits: config.limits }
}
export function quickRules(c: Catalog, map: string, mode: Rules['mode'], goal: number): Rules {
  if (!Object.hasOwn(c.maps, map)) throw new Error('That map is unavailable.')
  return validateRules(c, {
    ...c.defaults,
    ...lineupRules(c, c.maps[map]),
    map,
    mode,
    goal,
  })
}
