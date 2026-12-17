import { structureCount } from '../src/server/catalog.js'
import { loadLobby } from '../src/server/lobby.js'
import { loadCatalog } from '../src/server/catalog.js'

import { CommandPack } from '../src/server/commands/pack.js'
import { createRegistry } from '../src/server/commands/console.js'

const { catalog, limits } = loadCatalog()
const lobby = loadLobby(catalog, limits.rooms)
console.log('Public servers', lobby.servers.size, 'mods', lobby.mods.size)
const commands = createRegistry(new CommandPack(process.env.CONTENT_DIR ?? 'content'))
console.log('commands', commands.describe().length)
for (const key of ['teams', 'palettes', 'models', 'flags', 'maps'] as const)
  console.log(key, Object.keys(catalog[key]).length)
for (const map of Object.values(catalog.maps))
  console.log(
    map.name,
    map.size.join(' × '),
    '·',
    structureCount(map),
    'obstacles ·',
    map.pickups.length,
    'flag pads',
  )
