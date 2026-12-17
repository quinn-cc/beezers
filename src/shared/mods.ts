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
import { resolveTriggers, settingsSchema, triggersSchema } from './mod-effects.js'
import { MAX_SCRIPT_BYTES } from './mod-script.js'
import { MAX_MOD_SOUNDS, MAX_WAVE_BASE64, modSoundEvents, modWave } from './mod-audio.js'
import { tankOffer } from './garage.js'
import { MAX_BANK_MODS, MAX_MOD_BYTES, MAX_ROOM_MODS, MAX_SCREENSHOTS } from './mod-limits.js'
export * from './mod-limits.js'

// An install is one canonical, hash-checked document with self-contained
// assets. No external references, dynamic imports or executable modules.
export const modsRequireApp = 'Download Beezers to join worlds that require mods.'
export { MAX_SCRIPT_BYTES }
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
  // Only an approved same-site art slug can be displayed in the bank.
  preview: id.optional(),
})
export const modRefSchema = header.extend({
  settings: settingsSchema.optional(),
  cover: z.literal(true).optional(),
  screenshots: z.int().min(1).max(MAX_SCREENSHOTS).optional(),
  notes: z.literal(true).optional(),
  sounds: z.int().min(1).max(MAX_MOD_SOUNDS).optional(),
  scripted: z.literal(true).optional(),
  sha256: modHash,
  bytes: z.int().min(1).max(MAX_MOD_BYTES),
})
export const bankSchema = z.array(modRefSchema).max(MAX_BANK_MODS)
export type ModRef = z.infer<typeof modRefSchema>

// Check header bounds even on installed clients connecting to an independent
// host. The marketplace additionally validates and re-encodes every image.
function png(width: number, height: number) {
  return z
    .string()
    .max(MAX_MOD_BYTES)
    .refine((data) => {
      if (data.length < 60 || data.length % 4 || !/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data)) return false
      const head = Uint8Array.from(atob(data.slice(0, 40)), (c) => c.charCodeAt(0))
      const view = new DataView(head.buffer)
      return (
        view.getUint32(8) === 13 &&
        view.getUint32(12) === 0x49484452 &&
        view.getUint32(16) > 0 &&
        view.getUint32(16) <= width &&
        view.getUint32(20) > 0 &&
        view.getUint32(20) <= height &&
        head[24] === 8 &&
        (head[25] === 2 || head[25] === 6) &&
        !head[26] &&
        !head[27] &&
        !head[28]
      )
    }, 'Use a non-interlaced 8-bit RGB or RGBA PNG within the image size limit.')
}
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
    cover: png(1280, 720).optional(),
    screenshots: z.array(png(1280, 720)).min(1).max(MAX_SCREENSHOTS).optional(),
    art: z
      .array(z.strictObject({ flag: id, image: png(512, 512) }))
      .max(16)
      .optional(),
    sounds: z
      .array(
        z.strictObject({
          flag: id,
          event: z.enum(modSoundEvents),
          wave: z
            .string()
            .max(MAX_WAVE_BASE64)
            .refine(
              (value) => !!modWave(value),
              'Use a canonical mono 16-bit PCM WAV up to three seconds long.',
            ),
        }),
      )
      .min(1)
      .max(MAX_MOD_SOUNDS)
      .optional(),
    script: z.string().min(1).max(MAX_SCRIPT_BYTES, 'Script exceeds 12 KiB.').optional(),
    readme: z.string().max(16384).optional(),
    license: z.string().max(16384).optional(),
    variants: z.array(variant).max(8).optional(),
    maps: z.array(mapSchema).max(8).optional(),
    flags: z.array(flagSchema).max(16).optional(),
    models: z.array(modelSchema).max(8).optional(),
    teams: z.array(teamSchema).max(6).optional(),
    palettes: z.array(paletteSchema).max(6).optional(),
    tuning: tuning.optional(),
    settings: settingsSchema.optional(),
    triggers: triggersSchema.optional(),
  })
  .refine(
    (m) =>
      m.variants?.length ||
      m.maps?.length ||
      m.flags?.length ||
      m.teams?.length ||
      m.models?.length ||
      m.palettes?.length ||
      m.script ||
      m.triggers?.length ||
      Object.keys(m.tuning ?? {}).length,
    'Include at least one blueprint, tuning value or gameplay trigger.',
  )
export type ModPack = z.infer<typeof modSchema>
export type ModInput = z.input<typeof modSchema>
export type ModRecord = { info: ModRef; pack: ModPack; payload: string }
export const digestMod = (bytes: Uint8Array) => bytesToHex(sha256(bytes))

export function compileMod(input: unknown): ModRecord {
  const parsed = modSchema.safeParse(input)
  if (!parsed.success) throw Error(z.prettifyError(parsed.error).slice(0, 520))
  const pack = parsed.data
  if (pack.flags?.some((flag) => flag.appearance?.model && tankOffer(flag.appearance.model)))
    throw Error('A flag cannot replace the tank with a supporter model.')
  if (pack.screenshots && !pack.cover) throw Error('Choose a cover image before adding more screenshots.')
  const effects = new Set<string>()
  for (const { flag, event } of pack.sounds ?? []) {
    const key = flag + ':' + event
    if (effects.has(key) || !pack.flags?.some((f) => f.id === flag))
      throw Error('Each sound must target a different event on a flag defined in this pack.')
    effects.add(key)
  }
  const painted = new Set<string>()
  for (const { flag } of pack.art ?? []) {
    if (painted.has(flag) || !pack.flags?.some((f) => f.id === flag))
      throw Error('Each flag image must target a different flag defined in this pack.')
    painted.add(flag)
  }
  resolveTriggers([pack])
  if (pack.maps?.some((m) => m.pickups.some((p) => p.pool)))
    throw Error('Downloaded maps cannot include private flag pools.')
  const payload = JSON.stringify(pack)
  const bytes = new TextEncoder().encode(payload)
  const { api, id, version, name, author, description, preview, settings } = pack
  const info = modRefSchema.parse({
    api,
    id,
    version,
    name,
    author,
    description,
    ...(preview && { preview }),
    ...(settings && { settings }),
    ...(pack.cover && { cover: true }),
    ...(pack.screenshots && { screenshots: pack.screenshots.length }),
    ...((pack.readme || pack.license) && { notes: true }),
    ...(pack.sounds && { sounds: pack.sounds.length }),
    ...(pack.script && { scripted: true }),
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
    extensions: [...(base.extensions ?? [])],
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
    if (pack.triggers || pack.settings || pack.script)
      result.extensions!.push({
        id: pack.id,
        settings: pack.settings,
        triggers: pack.triggers,
        script: pack.script,
      })
    for (const key of Object.keys(pack.tuning ?? {})) {
      if (used.has(key)) throw Error('Two mods change ' + key + '. Choose one.')
      used.add(key)
    }
    Object.assign(result.physics, pack.tuning)
    for (const item of pack.flags ?? []) add(result.flags, item)
    if (pack.art?.length) {
      result.art = { ...result.art }
      for (const { flag, image } of pack.art) result.art[flag] = image
    }
    if (pack.sounds?.length) {
      result.sounds = { ...result.sounds }
      for (const { flag, event, wave } of pack.sounds)
        result.sounds[flag] = { ...result.sounds[flag], [event]: wave }
    }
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
  resolveTriggers(result.extensions)
  validateDefinitions(result)
  return result
}
