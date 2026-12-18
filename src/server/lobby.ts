import { createPublicKey, type KeyObject } from 'node:crypto'
import { communityOrigin, publicListingIP } from '../shared/lan.js'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { id, rulesSchema, type Catalog, type Rules } from '../shared/content.js'
import {
  applyMods,
  compileMod,
  MAX_BANK_MODS,
  MAX_MOD_BYTES,
  MAX_ROOM_MODS,
  type ModRecord,
  type ModRef,
} from '../shared/mods.js'
import { lineupRules } from '../shared/layout.js'
import { validateRules } from '../shared/validate.js'
import { defaultGoal } from '../shared/types.js'
import { codePattern } from './protocol.js'
import { bankLimit } from './mod-budget.js'

// The operator supplies public slots and built-in packs. Reviewed additions
// are mounted separately and cannot replace these definitions.
export type PublicServer = {
  code: string
  title: string
  rules: Rules
  mods: ModRef[]
  catalog: Catalog
  author?: string
  publicIPs?: string[]
}
export type Partner = { origin: string; key: KeyObject; slot: PublicServer }
export type Lobby = { servers: Map<string, PublicServer>; mods: Map<string, ModRecord> }
const label = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const definition = z.strictObject({
  code: z.string().regex(codePattern),
  title: label,
  author: label.optional(),
  publicIPs: z
    .array(z.union([z.ipv4(), z.ipv6()]).refine(publicListingIP, 'Use a public IP address.'))
    .max(8)
    .optional(),
  rules: rulesSchema.partial().optional(),
  mods: z.array(id).max(MAX_ROOM_MODS).optional(),
})
const partner = definition.extend({
  origin: z.string().refine(communityOrigin, 'A canonical public HTTPS origin is required.'),
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{59}$/),
})
export const lobbySchema = z.strictObject({
  version: z.literal(1),
  servers: z.array(definition).max(64),
  community: z.array(partner).max(32).default([]),
})

function read(path: string) {
  if (statSync(path).size > MAX_MOD_BYTES) throw Error('File too large: ' + path)
  return JSON.parse(readFileSync(path, 'utf8'))
}

export function loadLobby(
  base: Catalog,
  limit: number,
  root = process.env.CONTENT_DIR ?? join(process.cwd(), 'content'),
): Lobby & { community: Map<string, Partner> } {
  const mods = new Map<string, ModRecord>(),
    byId = new Map<string, ModRecord>()
  const dir = join(root, 'mods')
  if (existsSync(dir)) {
    const files = readdirSync(dir, { withFileTypes: true })
      .filter((f) => f.isFile() && f.name.endsWith('.json'))
      .map((f) => f.name)
      .sort()
    if (files.length > MAX_BANK_MODS) throw Error('Mod bank is too large.')
    for (const file of files) {
      try {
        const mod = compileMod(read(join(dir, file)))
        if (byId.has(mod.info.id)) throw Error('Duplicate mod ID ' + mod.info.id)
        applyMods(base, [mod.pack])
        mods.set(mod.info.sha256, mod)
        const over = bankLimit(mods)
        if (over) throw Error(over)
        byId.set(mod.info.id, mod)
      } catch (e) {
        throw Error(file + '\n' + (e instanceof Error ? e.message : 'Invalid mod'))
      }
    }
  }
  const servers = new Map<string, PublicServer>()
  const path = join(root, 'lobby.json')
  const config = lobbySchema.parse(
    existsSync(path) ? read(path) : { version: 1, servers: [{ code: 'ARENA2', title: 'Open Arena' }] },
  )
  const names = new Set<string>()
  if (config.servers.length > limit) throw Error('Public server count exceeds the room limit.')
  const build = (entry: z.infer<typeof definition>): PublicServer => {
    const { title, code } = entry
    if (names.has(title.toLowerCase())) throw Error('Duplicate public server name.')
    names.add(title.toLowerCase())
    const packs = (entry.mods ?? []).map((key) => {
      const selected = byId.get(key)
      if (!selected) throw Error('Unknown mod ' + key + ' in ' + title)
      return selected
    })
    const catalog = applyMods(
      base,
      packs.map((item) => item.pack),
    )
    const patch = entry.rules ?? {}
    const defaults = catalog.defaults
    const map = patch.map ?? defaults.map
    const mode = patch.mode ?? defaults.mode
    if (!Object.hasOwn(catalog.maps, map)) throw Error('Unknown world ' + map + ' in ' + title + '.')
    const lineup = patch.teams ? { teamDesigns: undefined } : lineupRules(catalog, catalog.maps[map])
    const rules = validateRules(catalog, {
      ...defaults,
      ...lineup,
      goal: defaultGoal(defaults, mode),
      ...patch,
      // Listed matches have human drivers only. Ignore legacy lobby fill
      // values and the solo default, including for approved partner slots.
      fill: 0,
      randomSpawn: patch.randomSpawn ?? defaults.randomSpawn,
    })
    return {
      code,
      title,
      author: entry.author,
      publicIPs: entry.publicIPs,
      rules,
      mods: packs.map((m) => m.info),
      catalog,
    }
  }
  for (const entry of config.servers) {
    if (servers.has(entry.code)) throw Error('Duplicate public server code.')
    servers.set(entry.code, build(entry))
  }
  const community = new Map<string, Partner>()
  for (const entry of config.community) {
    const id = entry.origin + '/' + entry.code
    if (community.has(id)) throw Error('Duplicate community invitation.')
    const key = createPublicKey({
      key: Buffer.from(entry.publicKey, 'base64url'),
      type: 'spki',
      format: 'der',
    })
    if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 listing key.')
    community.set(id, { origin: entry.origin, key, slot: build(entry) })
  }
  return { servers, mods, community }
}
