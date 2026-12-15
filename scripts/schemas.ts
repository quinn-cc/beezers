import { mkdirSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import {
  configSchema,
  flagSchema,
  mapSchema,
  modelSchema,
  paletteSchema,
  teamSchema,
} from '../src/shared/content.js'

import { modSchema } from '../src/shared/mods.js'
import { lobbySchema } from '../src/server/lobby.js'
import { commandsSchema, policySchema } from '../src/server/commands/pack.js'

const groups = {
  mods: modSchema,
  lobby: lobbySchema,
  commands: commandsSchema,
  'room-policy': policySchema,
  flags: flagSchema,
  maps: mapSchema,
  models: modelSchema,
  palettes: paletteSchema,
  teams: teamSchema,
  server: configSchema,
}
mkdirSync('docs/schemas', { recursive: true })
for (const [name, schema] of Object.entries(groups)) {
  const data = z.toJSONSchema(schema, { io: 'input', target: 'draft-7', reused: 'ref' })
  writeFileSync('docs/schemas/' + name + '.json', JSON.stringify(data, null, 2) + '\n')
}
