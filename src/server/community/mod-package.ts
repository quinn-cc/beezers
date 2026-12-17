import { z } from 'zod'
import { id, type Catalog } from '../../shared/content.js'
import {
  applyMods,
  compileMod,
  MAX_SUBMISSION_BYTES,
  MAX_SCREENSHOTS,
  type ModRecord,
} from '../../shared/mods.js'
import { MAX_MOD_SOUNDS, modSoundEvents } from '../../shared/mod-audio.js'
import { readModArchive } from './archive.js'
import { normalizePng } from './mod-image.js'
import { normalizeWave } from './mod-audio.js'
import { Problem } from './db.js'

const path = z.string().min(1).max(128)
const jsonPaths = (limit: number) => z.array(path).min(1).max(limit).optional()
export const filesSchema = z.strictObject({
  script: z.union([path, z.array(path).min(1).max(5)]).optional(),
  cover: path.optional(),
  screenshots: z.array(path).min(1).max(MAX_SCREENSHOTS).optional(),
  art: z
    .array(z.strictObject({ flag: id, file: path }))
    .min(1)
    .max(16)
    .optional(),
  sounds: z
    .array(z.strictObject({ flag: id, event: z.enum(modSoundEvents), file: path }))
    .min(1)
    .max(MAX_MOD_SOUNDS)
    .optional(),
  flags: jsonPaths(16),
  maps: jsonPaths(8),
  variants: jsonPaths(8),
  models: jsonPaths(8),
  teams: jsonPaths(6),
  palettes: jsonPaths(6),
  readme: path.optional(),
  license: path.optional(),
})
const decoder = new TextDecoder('utf-8', { fatal: true })
const dangerous = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u

function text(input: Uint8Array) {
  const value = decoder.decode(input)
  if (dangerous.test(value)) throw new Problem('Remove invisible control characters from text files.')
  return value
}
function decode(source: string) {
  const data = Buffer.from(source, 'base64')
  if (data.toString('base64') !== source) throw new Problem('Use canonical base64 for inline assets.')
  return data
}
function png(source: string, cover: boolean) {
  return normalizePng(decode(source), cover).toString('base64')
}
function json(bytes: Uint8Array) {
  const value: unknown = JSON.parse(text(bytes))
  // Bound schema work before iterating untrusted arrays or reporting errors.
  let budget = 32000
  function check(item: unknown, depth = 0) {
    if (--budget < 0 || depth > 18) throw new Problem('Blueprint is too complex.')
    if (typeof item === 'string' && dangerous.test(item)) throw new Problem('Invalid text in blueprint.')
    if (!item || typeof item !== 'object') return
    const keys = Object.keys(item)
    if (keys.length > 256) throw new Problem('Too many entries in a blueprint field.')
    for (const name of keys) {
      if (
        name.length > 64 ||
        Object.hasOwn(Object.prototype, name) ||
        name === 'prototype' ||
        dangerous.test(name)
      )
        throw new Problem('Invalid blueprint field.')
      check((item as Record<string, unknown>)[name], depth + 1)
    }
  }
  check(value)
  return z.record(z.string(), z.unknown()).parse(value)
}

function assemble(bytes: Uint8Array) {
  const archive = readModArchive(bytes)
  function take(file: string, suffix: RegExp) {
    const data = archive.get(file)
    if (!data || !suffix.test(file))
      throw new Problem('A package file is missing, reused or has the wrong type.')
    archive.delete(file)
    return data
  }
  const manifest = json(take('manifest.json', /\.json$/))
  const files = filesSchema.parse(manifest.files ?? {})
  delete manifest.files
  for (const key of Object.keys(files))
    if (Object.hasOwn(manifest, key)) throw new Problem('Specify ' + key + ' inline or in files only.')
  for (const key of ['maps', 'variants', 'flags', 'models', 'palettes', 'teams'] as const)
    if (files[key]) manifest[key] = files[key].map((file) => json(take(file, /\.json$/)))
  if (files.script) {
    const parts = typeof files.script === 'string' ? [files.script] : files.script
    manifest.script = parts.map((file) => text(take(file, /\.js$/))).join('\n')
  }
  for (const key of ['readme', 'license'] as const)
    if (files[key]) manifest[key] = text(take(files[key], /\.(md|txt)$/))
  const image = (file: string) => Buffer.from(take(file, /\.png$/)).toString('base64')
  if (files.cover) manifest.cover = image(files.cover)
  if (files.screenshots) manifest.screenshots = files.screenshots.map(image)
  if (files.art) manifest.art = files.art.map(({ flag, file }) => ({ flag, image: image(file) }))
  if (files.sounds)
    manifest.sounds = files.sounds.map(({ flag, event, file }) => ({
      flag,
      event,
      wave: Buffer.from(take(file, /\.wav$/)).toString('base64'),
    }))
  if (archive.size) throw new Problem('Reference every file in manifest.json or remove unused files.')
  return manifest
}

// Both JSON and ZIP pass through the same validation. Store only the exact
// normalized bytes a reviewer inspects and an installed client will receive.
export function compileSubmission(bytes: Uint8Array, zip: boolean, author: string, base: Catalog): ModRecord {
  if (!bytes.length || bytes.length > MAX_SUBMISSION_BYTES)
    throw new Problem('Packages must fit in 2 MiB.', 413)
  try {
    const input = zip ? assemble(bytes) : json(bytes)
    if (input.preview !== undefined) throw new Problem('Use a PNG cover instead of a built-in preview.')
    if (typeof input.id !== 'string' || input.id in Object.prototype || input.id === 'prototype')
      throw new Problem('Choose a valid mod ID.')
    input.author = author
    if (input.cover !== undefined) {
      if (typeof input.cover !== 'string') throw new Problem('Invalid cover art.')
      input.cover = png(input.cover, true)
    }
    if (input.screenshots !== undefined)
      input.screenshots = z
        .array(z.string())
        .min(1)
        .max(MAX_SCREENSHOTS)
        .parse(input.screenshots)
        .map((item) => png(item, true))
    if (input.sounds !== undefined) {
      const sounds = z
        .array(z.strictObject({ flag: id, event: z.enum(modSoundEvents), wave: z.string() }))
        .min(1)
        .max(MAX_MOD_SOUNDS)
        .parse(input.sounds)
      input.sounds = sounds.map(({ flag, event, wave }) => ({
        flag,
        event,
        wave: normalizeWave(decode(wave)).toString('base64'),
      }))
    }
    if (input.art !== undefined) {
      const art = z
        .array(z.strictObject({ flag: id, image: z.string() }))
        .max(16)
        .parse(input.art)
      input.art = art.map(({ flag, image }) => ({ flag, image: png(image, false) }))
    }
    const record = compileMod(input)
    applyMods(base, [record.pack])
    return record
  } catch (e) {
    if (e instanceof Problem) throw e
    if (e instanceof SyntaxError)
      throw new Problem('Invalid JSON. Check manifest.json and referenced blueprints.')
    if (e instanceof z.ZodError) throw new Problem(e.issues[0]?.message ?? 'Invalid package fields.')
    throw new Problem(e instanceof Error ? e.message.slice(0, 420) : 'Invalid mod package.')
  }
}
