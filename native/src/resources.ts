import { isSea, getAsset, getRawAsset } from 'node:sea'
import { createHash, randomUUID } from 'node:crypto'
import { getEnvironmentData, setEnvironmentData, isMainThread } from 'node:worker_threads'
import { dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { mkdirSync, readFileSync, lstatSync, renameSync, writeFileSync } from 'node:fs'

type Entry = { path: string; size: number; sha256: string }
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
function current(path: string, file: Entry) {
  try {
    const st = lstatSync(path)
    return (
      st.isFile() &&
      st.size === file.size &&
      (file.path !== 'beezers-ui' || !!(st.mode & 0o100)) &&
      digest(readFileSync(path)) === file.sha256
    )
  } catch {
    return false
  }
}

// SDL, WebKitGTK and the native addon loader need filesystem paths. Keep
// immutable, versioned data separate from settings, imports and the caller's
// working directory. Another client can safely start at the same time.
export function unpack() {
  if (!isSea()) return resolve(process.env.BEEZERS_BUNDLE || 'artifacts/.native')
  const key = 'Beezers.assets'
  if (!isMainThread) {
    const inherited = getEnvironmentData(key)
    if (typeof inherited === 'string') return inherited
  }
  const manifest = getAsset('index', 'utf8')
  const entries = JSON.parse(manifest) as Entry[]
  const base = resolve(
    process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'Beezers',
    digest(manifest).slice(0, 24),
  )
  for (const file of entries) {
    const out = join(base, file.path)
    if (current(out, file)) continue
    const buffer = new Uint8Array(getRawAsset(file.path))
    if (buffer.byteLength !== file.size || digest(buffer) !== file.sha256)
      throw Error('Damaged executable. Check ' + file.path)
    const dir = dirname(out)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temporary = join(dir, '.build-' + randomUUID())
    writeFileSync(temporary, buffer, { flag: 'wx', mode: file.path === 'beezers-ui' ? 0o700 : 0o600 })
    renameSync(temporary, out)
  }
  setEnvironmentData(key, base)
  return base
}
