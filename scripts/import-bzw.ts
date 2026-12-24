import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { loadCatalog, quickRules } from '../src/server/catalog.js'
import { lobbySchema, loadLobby } from '../src/server/lobby.js'
import type { InstalledWorld } from '../src/shared/installed-worlds.js'
import { files, read, sha, TextureLibrary } from './bzw/art.js'
import { first, parse, type Node } from './bzw/format.js'
import { convert } from './bzw/layout.js'

const project = fileURLToPath(new URL('../', import.meta.url))
const registry = 'src/shared/maps/imported.json'
const label = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const sidecar = z.strictObject({
  name: label.optional(),
  description: label.optional(),
  author: label.optional(),
  license: label.optional(),
  textures: z.record(z.string().min(1).max(1024), z.string().min(1).max(1024)).default({}),
})
const json = (data: unknown) => JSON.stringify(data, null, 2) + '\n'
type Options = { input: string; textures?: string; output?: string; install?: boolean; lobby?: boolean }

function details(file: string, path: string, source: string, root: Node) {
  const metadata = sidecar.parse(
    existsSync(path + '.json') ? JSON.parse(read(path + '.json', 128 * 1024).toString('utf8')) : {},
  )
  const header = new Map<string, string>()
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue
    if (!line.trimStart().startsWith('#')) break
    const parsed = line.match(/^\s*#+\s*(name|title|description|author|license|licence)\s*:\s*(.+)$/i)
    if (parsed) header.set(parsed[1].toLowerCase(), label.parse(parsed[2]))
  }
  const world = first(root, 'world')
  const name = label.parse(
    metadata.name ??
      header.get('name') ??
      header.get('title') ??
      (world && first(world, 'name')?.args.join(' ')) ??
      basename(file, extname(file)),
  )
  const author = metadata.author ?? header.get('author')
  const license = metadata.license ?? header.get('license') ?? header.get('licence')
  const description =
    metadata.description ?? header.get('description') ?? (author ? 'By ' + author : 'Imported world')
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 19)
    .replace(/^-+|-+$/g, '')
  const id = 'bzw-' + (slug || 'world') + '-' + sha(file).slice(0, 8)
  return { id, name, author, license, description, textures: metadata.textures }
}
function shorten(text: string, length: number) {
  // Respect the schema's UTF-16 limit without splitting a surrogate pair.
  return text.length <= length
    ? text
    : text
        .slice(0, length - 1)
        .replace(/[\ud800-\udbff]$/, '')
        .trimEnd() + '…'
}
function codeFor(id: string, taken: Set<string>) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789'
  for (let salt = 0; ; salt++) {
    const digest = Buffer.from(sha(id + '#' + salt), 'hex')
    const code = Array.from(digest.subarray(0, 6), (b) => chars[b % chars.length]).join('')
    if (!taken.has(code)) return code
  }
}

function plan(options: Options, repo: string, staging: string) {
  const input = resolve(options.input)
  const folder = lstatSync(input).isDirectory()
  const sourceDir = folder ? input : dirname(input)
  const sources = folder ? files(input, /\.bzw$/i) : [basename(input)]
  if (!sources.length || !sources.every((f) => /\.bzw$/i.test(f)))
    throw Error('Supply a .bzw file or directory of local .bzw files.')
  const library = new TextureLibrary(options.textures ? resolve(options.textures) : undefined)
  const content = join(repo, 'content')
  const { catalog, limits } = loadCatalog(content)
  const manifest = join(content, 'lobby.json')
  const original = JSON.parse(readFileSync(manifest, 'utf8'))
  const lobby = lobbySchema.parse(original)
  const reserved = new Set([...lobby.servers, ...lobby.community].map((s) => s.code))
  const entries: Record<string, InstalledWorld> = JSON.parse(readFileSync(join(repo, registry), 'utf8'))
  const changes = new Map<string, string | Buffer>()
  const reports = []
  const failed: string[] = []
  for (const file of sources)
    try {
      const path = join(sourceDir, file)
      const bytes = read(path, 16 * 1024 * 1024)
      const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      const root = parse(source, true)
      const detailsForMap = details(file, path, source, root)
      const { id, name, description, author, license, textures } = detailsForMap
      if (Object.hasOwn(catalog.maps, id) || changes.has('content/maps/' + id + '.json'))
        throw Error('World ID already exists: ' + id)
      const warnings = new Set<string>()
      const warn = (node: Node, message: string) =>
        warnings.add((node.line ? 'Line ' + node.line + ' · ' : '') + message)
      const info = { id, name: shorten(name, 36), description: shorten(description, 150), textures }
      if (info.name !== name || info.description !== description)
        warn(root, 'Shortened menu text. The complete text is in the import record.')
      const { map, entry, surface, used, counts } = convert(root, info, catalog, library, warn)
      for (const key of Object.keys(textures))
        if (!used.has(key)) warn(root, 'A supplied texture mapping was unused.')
      entries[surface] = entry
      const images = Array.from(used, ([ref, asset]) => ({
        reference: ref.split(/[?#]/)[0],
        ...asset,
      }))
      const report = {
        id,
        name,
        description,
        author,
        license,
        file,
        sha256: sha(bytes),
        surface,
        counts,
        preset: entry.preset,
        textures: images,
        warnings: Array.from(warnings),
      }
      changes.set('content/maps/' + id + '.json', json(map))
      changes.set('content/imports/' + id + '.json', json(report))
      if (options.lobby) {
        const code = codeFor(id, reserved)
        reserved.add(code)
        let title = map.name
        if (lobby.servers.some((s) => s.title.toLowerCase() === title.toLowerCase())) title += ' · ' + code
        lobby.servers.push({
          code,
          title,
          author: author && shorten(author, 48),
          rules: { map: id, ...entry.preset, fill: 0 },
        })
      }
      reports.push(report)
    } catch (e) {
      failed.push(file + ' · ' + (e instanceof Error ? e.message : String(e)))
    }
  if (failed.length) throw Error(failed.join('\n'))
  for (const [name, buffer] of library.assets) changes.set('public/art/bzw/' + name, buffer)
  if (options.lobby && lobby.servers.length > limits.rooms)
    throw Error(
      'Public world count would exceed the ' + limits.rooms + ' configured rooms. No files written.',
    )
  if (options.lobby) changes.set('content/lobby.json', json({ ...original, servers: lobby.servers }))
  changes.set(registry, json(entries))
  // Validate in a full temporary pack before changing any installed file.
  cpSync(content, staging, { recursive: true })
  for (const [key, body] of changes)
    if (key.startsWith('content/')) {
      const file = join(staging, key.slice(8))
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, body)
    }
  const next = loadCatalog(staging)
  loadLobby(next.catalog, next.limits.rooms, staging)
  for (const { id, preset } of reports) quickRules(next.catalog, id, preset.mode, preset.goal)
  return { changes, reports }
}

// Existing worlds are immutable. Only the generated registry and optional
// lobby file may be updated. Refuse links, stale files and name collisions.
function writeOverlay(target: string, changes: Map<string, string | Buffer>, install: boolean) {
  const writes: { file: string; data: string | Buffer; previous?: Buffer }[] = []
  for (const [path, data] of changes) {
    let here = target
    for (const part of path.split('/').slice(0, -1)) {
      here = join(here, part)
      if (!existsSync(here)) mkdirSync(here)
      if (!lstatSync(here).isDirectory()) throw Error('Unexpected output directory ' + here)
    }
    const file = join(target, path)
    if (!existsSync(file)) {
      writes.push({ file, data })
      continue
    }
    if (!lstatSync(file).isFile()) throw Error('Unexpected output file ' + file)
    const previous = readFileSync(file)
    if (previous.equals(Buffer.from(data))) continue
    if (!install || (path !== registry && path !== 'content/lobby.json'))
      throw Error('Refusing to replace ' + file)
    writes.push({ file, data, previous })
  }
  const applied: typeof writes = []
  try {
    for (const op of writes) {
      if (op.previous) {
        const stage = mkdtempSync(join(dirname(op.file), '.import-'))
        try {
          writeFileSync(join(stage, 'next'), op.data)
          renameSync(join(stage, 'next'), op.file)
        } finally {
          rmSync(stage, { recursive: true, force: true })
        }
      } else writeFileSync(op.file, op.data, { flag: 'wx' })
      applied.push(op)
    }
  } catch (e) {
    for (const op of applied.reverse()) {
      if (op.previous) writeFileSync(op.file, op.previous)
      else rmSync(op.file, { force: true })
    }
    throw e
  }
}

export function importWorlds(options: Options, repo = project) {
  if (options.install && options.output) throw Error('Choose --install or --output.')
  const staging = mkdtempSync(join(tmpdir(), 'beezers-convert-'))
  try {
    const { changes, reports } = plan(options, repo, join(staging, 'content'))
    let target = repo
    if (!options.install) {
      if (options.output) {
        target = resolve(options.output)
        mkdirSync(dirname(target), { recursive: true })
        mkdirSync(target)
      } else {
        const parent = join(repo, 'artifacts')
        mkdirSync(parent, { recursive: true })
        target = mkdtempSync(join(parent, 'bzw-'))
      }
    }
    writeOverlay(target, changes, !!options.install)
    return { target, reports }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        textures: { type: 'string' },
        output: { type: 'string' },
        install: { type: 'boolean' },
        lobby: { type: 'boolean' },
        help: { type: 'boolean' },
      },
    })
    const usage =
      'npm run import:bzw -- <file.bzw|directory> [--textures directory] [--output new-directory | --install] [--lobby]'
    if (values.help) console.log(usage)
    else {
      if (positionals.length !== 1) throw Error(usage)
      const { target, reports } = importWorlds({ input: positionals[0], ...values })
      for (const { id, name, counts, textures, warnings } of reports) {
        console.log(
          name +
            ' (' +
            id +
            ') · ' +
            counts.faces +
            ' faces · ' +
            counts.pickups +
            ' pickups · ' +
            textures.length +
            ' texture references',
        )
        for (const message of warnings) console.warn('  ' + message)
      }
      console.log((values.install ? 'Installed in ' : 'Validated overlay at ') + target)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
