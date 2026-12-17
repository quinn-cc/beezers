import type { Catalog, Rules } from './content.js'
import { roomCatalog } from './teams.js'
import { roomFlags } from './flag-settings.js'
import type { RoomSettings } from './types.js'

// Each live room owns its physics and gravity, including operator changes.
// Geometry, assets and the rest of the catalog stay shared and immutable.
export function activeCatalog(base: Catalog, rules: Rules, live?: RoomSettings): Catalog {
  const catalog = roomCatalog(base, rules)
  const { gravity, ...physics } = rules.world ?? {}
  const map = catalog.maps[rules.map]
  return {
    ...catalog,
    flags: roomFlags(catalog.flags, rules.flagSettings),
    physics: { ...catalog.physics, ...physics, ...live?.physics },
    maps: {
      ...catalog.maps,
      [rules.map]: { ...map, gravity: live?.gravity ?? gravity ?? map.gravity },
    },
  }
}
