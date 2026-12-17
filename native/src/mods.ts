import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync, lstatSync } from 'node:fs'
import { lstat, mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import {
  applyMods,
  bankSchema,
  compileMod,
  digestMod,
  MAX_BANK_MODS,
  MAX_MOD_BYTES,
  MAX_MOD_INDEX_BYTES,
  modHash,
  modSelection,
} from '../../src/shared/mods.js'
import type { Catalog } from '../../src/shared/content.js'
import { profileDirectory } from './preferences.js'

const directory = join(profileDirectory, 'mods')
const file = (hash: string) => join(directory, modHash.parse(hash) + '.json')
function verified(raw: Uint8Array, hash: string) {
  if (raw.byteLength > MAX_MOD_BYTES || digestMod(raw) !== hash)
    throw Error('Corrupt mod. Reinstall it in the mod bank.')
  const record = compileMod(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))
  if (record.info.sha256 !== hash) throw Error('Incompatible mod version.')
  return record
}
function installed(hash: string) {
  const path = file(hash)
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (!entry?.isFile() || entry.size > MAX_MOD_BYTES)
    throw Error('A required mod is missing. Reinstall it in the mod bank.')
  return verified(readFileSync(path), hash)
}
export function selectedCatalog(base: Catalog, hashes?: string[]) {
  if (!hashes?.length) return base
  return applyMods(
    base,
    modSelection.parse(hashes).map((hash) => installed(hash).pack),
  )
}
export async function limitedData(response: Response, limit: number) {
  if (!response.body) throw Error('Missing room data.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return Buffer.concat(chunks)
      total += value.length
      if (total > limit) throw Error('Server response too large.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

// A random page nonce, origin check and fixed paths keep other web pages away
// from the local cache. Never forward cookies or a game login to a mod host.
export async function serveMods(
  req: IncomingMessage,
  res: ServerResponse,
  server: string,
  host: string,
  nonce: string,
) {
  const path = req.url ?? ''
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const hash = path.slice(10)
  if (
    req.headers['x-beezers-view'] !== nonce ||
    (path !== '/api/mods' && !/^\/api\/mods\/[a-f0-9]{64}$/.test(path))
  ) {
    res.writeHead(403).end()
    return
  }
  try {
    if (req.method === 'DELETE' && hash && req.headers.origin === 'http://' + host) {
      await unlink(file(hash)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e
      })
      res.writeHead(204).end()
      return
    }
    if (req.method !== 'GET') {
      res.writeHead(405).end()
      return
    }
    if (req.headers['x-beezers-installed'] === '1') {
      if (!hash) {
        // Bound the lookup to the advertised releases, even if this profile
        // holds many older versions. Never read package bodies for a list.
        const keys = req.headers['x-beezers-keys']
        const requested = typeof keys === 'string' ? keys.split(',') : []
        if (
          !requested.length ||
          requested.length > MAX_BANK_MODS ||
          requested.some((key) => !modHash.safeParse(key).success)
        ) {
          res.writeHead(400).end()
          return
        }
        const matches = await Promise.all(
          [...new Set(requested)].map(async (key) => {
            const entry = await lstat(file(key)).catch(() => undefined)
            if (entry?.isFile() && entry.size > 0 && entry.size <= MAX_MOD_BYTES) return key
          }),
        )
        res.end(JSON.stringify(matches.filter(Boolean)))
        return
      }
      try {
        res.end(installed(hash).payload)
      } catch {
        res.writeHead(404).end()
      }
      return
    }
    const response = await fetch(server + path, {
      headers: { 'X-Beezers-Client': 'desktop' },
      redirect: 'error',
      signal: AbortSignal.timeout(8500),
    })
    if (!response.ok) {
      res.writeHead(response.status).end()
      return
    }
    const raw = await limitedData(response, hash ? MAX_MOD_BYTES : MAX_MOD_INDEX_BYTES)
    if (!hash) {
      res.end(
        JSON.stringify(bankSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))),
      )
      return
    }
    const record = verified(raw, hash)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const temp = join(directory, randomUUID() + '.tmp')
    try {
      await writeFile(temp, record.payload, { mode: 0o600, flag: 'wx' })
      await rename(temp, file(hash))
    } finally {
      await unlink(temp).catch(() => {})
    }
    res.end(record.payload)
  } catch {
    res.writeHead(503).end()
  }
}
