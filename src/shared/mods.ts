import { z } from 'zod'
import { bytesToHex } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import {
  configSchema,
  flagSchema,
  id,
  mapSchema,
  modelSchema,
  paletteSchema,
  teamSchema,
  type Catalog,
  type Layout,
} from './content.js'
import { validateDefinitions } from './validate.js'

// Mods are limited to the same declarative building blocks used by the base game.
// Neither scripts nor external assets are part of the download protocol.
export const modsRequireApp = 'Download Beezers to join worlds that require mods.'
export const MAX_MOD_BYTES = 512 * 1024
export const MAX_ROOM_MODS = 6
export const MAX_BANK_MODS = 64
export const modHash = z.string().regex(/^[a-f0-9]{64}$/)
export const modSelection = z
  .array(modHash)
  .max(MAX_ROOM_MODS)
  .refine((items) => new Set(items).size === items.length)
const text = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const header = z.strictObject({
  api: z.literal(1),
  id,
  version: z.string().regex(/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/),
  name: text(36),
  author: text(36),
  description: text(240),
})
export const modRefSchema = header.extend({
  sha256: modHash,
  bytes: z.int().min(1).max(MAX_MOD_BYTES),
})
export const bankSchema = z.array(modRefSchema).max(MAX_BANK_MODS)
export type ModRef = z.infer<typeof modRefSchema>
const variant = z.strictObject({
  from: id,
  id,
  name: text(36),
  description: text(150),
  gravity: z.number().min(1).max(50).optional(),
  colors: z
    .strictObject({
      sky: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
      horizon: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
      mist: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
      trim: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
      paint: z
        .string()
        .regex(/^#[0-9a-f]{6}$/i)
        .optional(),
    })
    .optional(),
})
// Pick only mandatory base fields so omitted keys don't inject schema defaults.
const tuning = configSchema.shape.physics
  .pick({
    speed: true,
    turn: true,
    jump: true,
    protection: true,
    shotSpeed: true,
    shotRange: true,
    reload: true,
    health: true,
    returnTime: true,
    carrySpeed: true,
  })
  .partial()
export const modSchema = header
  .extend({
    variants: z.array(variant).max(8).optional(),
    maps: z.array(mapSchema).max(8).optional(),
    flags: z.array(flagSchema).max(16).optional(),
    models: z.array(modelSchema).max(8).optional(),
    teams: z.array(teamSchema).max(6).optional(),
    palettes: z.array(paletteSchema).max(6).optional(),
    tuning: tuning.optional(),
  })
  .refine(
    (m) =>
      m.variants?.length ||
      m.maps?.length ||
      m.flags?.length ||
      m.teams?.length ||
      m.models?.length ||
      m.palettes?.length ||
      Object.keys(m.tuning ?? {}).length,
    'Include at least one blueprint or tuning value.',
  )
export type ModPack = z.infer<typeof modSchema>
export type ModInput = z.input<typeof modSchema>
export type ModRecord = { info: ModRef; pack: ModPack; payload: string }
export const digestMod = (bytes: Uint8Array) => bytesToHex(sha256(bytes))

export function compileMod(input: unknown): ModRecord {
  const parsed = modSchema.safeParse(input)
  if (!parsed.success) throw Error(z.prettifyError(parsed.error).slice(0, 520))
  const pack = parsed.data
  if (pack.maps?.some((m) => m.pickups.some((p) => p.pool)))
    throw Error('Downloaded maps cannot include private flag pools.')
  const payload = JSON.stringify(pack)
  const bytes = new TextEncoder().encode(payload)
  const { api, id, version, name, author, description } = pack
  const info = modRefSchema.parse({
    api,
    id,
    version,
    name,
    author,
    description,
    sha256: digestMod(bytes),
    bytes: bytes.length,
  })
  return { info, pack, payload }
}

export function verifyMod(info: ModRef, bytes: Uint8Array) {
  if (bytes.length !== info.bytes || digestMod(bytes) !== info.sha256)
    throw Error('The download for ' + info.name + ' failed its SHA-256 check.')
  const record = compileMod(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  if (JSON.stringify(record.info) !== JSON.stringify(modRefSchema.parse(info)))
    throw Error('The mod details changed. Refresh the server list.')
  return record
}

export function applyMods(base: Catalog, packs: readonly ModPack[]): Catalog {
  if (!packs.length) return base
  if (packs.length > MAX_ROOM_MODS) throw Error('Choose up to ' + MAX_ROOM_MODS + ' mods per room.')
  const result: Catalog = {
    ...base,
    physics: { ...base.physics },
    flags: { ...base.flags },
    maps: { ...base.maps },
    teams: { ...base.teams },
    models: { ...base.models },
    palettes: { ...base.palettes },
  }
  const used = new Set<string>()
  function add<T extends { id: string }>(table: Record<string, T>, item: T) {
    if (item.id in table) throw Error('Duplicate or reserved blueprint ID ' + item.id + '.')
    table[item.id] = item
  }
  for (const pack of packs) {
    if (used.has('mod:' + pack.id)) throw Error('Select a single version of ' + pack.name + '.')
    used.add('mod:' + pack.id)
    for (const key of Object.keys(pack.tuning ?? {})) {
      if (used.has(key)) throw Error('Two mods change ' + key + '. Choose one.')
      used.add(key)
    }
    Object.assign(result.physics, pack.tuning)
    for (const item of pack.flags ?? []) add(result.flags, item)
    for (const item of pack.models ?? []) add(result.models, item)
    for (const item of pack.palettes ?? []) add(result.palettes, item)
    for (const item of pack.teams ?? []) add(result.teams, item)
    for (const item of pack.maps ?? []) add(result.maps, item)
    for (const { from, id, name, description, gravity, colors } of pack.variants ?? []) {
      if (!Object.hasOwn(base.maps, from)) throw Error('Unknown base world ' + from + '.')
      const original = base.maps[from]
      const world: Layout = {
        ...original,
        id,
        name,
        description,
        gravity: gravity ?? original.gravity,
        style: { ...original.style, ...colors },
      }
      add(result.maps, world)
    }
  }
  validateDefinitions(result)
  return result
}
