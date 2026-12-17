import { arenaData, directoryData, desktopApp as native, supportsMods } from './transport.js'
import {
  MAX_BANK_MODS,
  MAX_MOD_BYTES,
  MAX_MOD_INDEX_BYTES,
  MAX_ROOM_MODS,
  digestMod,
  modsRequireApp,
  bankSchema,
  modRefSchema,
  verifyMod,
  type ModRef,
  type ModRecord,
} from '../shared/mods.js'

// Cache keys are full content hashes. A recycled mod ID or version cannot select old bytes.
const temporary = new Map<string, Uint8Array>()
const view = () => (native() ? { 'X-Beezers-View': location.pathname } : undefined)
const path = (info: ModRef) => `/api/mods/${modRefSchema.parse(info).sha256}` as const
export function modSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  return bytes < 1024 * 1024
    ? (bytes / 1024).toFixed(1) + ' KiB'
    : (bytes / (1024 * 1024)).toFixed(2) + ' MiB'
}
// Enforce the limit while reading, including for compressed or chunked responses.
async function readBytes(response: Response, limit: number) {
  if (!response.body) throw Error('Missing mod data.')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(limit)
  let position = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return bytes.subarray(0, position)
      if (position + value.length > limit) throw Error('The mod download exceeds its size limit.')
      bytes.set(value, position)
      position += value.length
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
async function readIndex(response: Response, limit: number): Promise<unknown> {
  const bytes = await readBytes(response, limit)
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
}
export async function readBank(signal: AbortSignal, directory = false) {
  const get = directory ? directoryData : arenaData
  const r = await get('/api/mods', { signal, redirect: 'error', headers: view() })
  if (!r.ok) throw Error('The mod bank is unavailable.')
  return bankSchema.parse(await readIndex(r, MAX_MOD_INDEX_BYTES))
}
let storage: Promise<IDBDatabase> | undefined
function database() {
  if (storage) return storage
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('beezers-mods', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('packs')
    request.onsuccess = () => {
      const db = request.result
      if (storage !== opening) return db.close()
      db.onversionchange = db.onclose = () => {
        db.close()
        if (storage === opening) storage = undefined
      }
      resolve(db)
    }
    request.onerror = request.onblocked = () => reject(Error('Cannot open mod storage.'))
  })
  storage = opening
  void opening.catch(() => {
    if (storage === opening) storage = undefined
  })
  return opening
}
// Presence is only a hint for browsing. Verify the selected files on every use.
export async function installedHashes(refs: readonly ModRef[], signal: AbortSignal) {
  const found = new Set<string>()
  if (!refs.length || !supportsMods()) return found
  const keys = [...new Set(refs.map((ref) => ref.sha256))]
  if (native()) {
    const response = await fetch('/api/mods', {
      signal,
      headers: { ...view(), 'X-Beezers-Installed': '1', 'X-Beezers-Keys': keys.join(',') },
      cache: 'no-store',
      redirect: 'error',
    })
    if (!response.ok) throw Error('Could not check installed mods.')
    const entries = await readIndex(response, MAX_BANK_MODS * 68 + 2)
    if (!Array.isArray(entries)) throw Error('Could not check installed mods.')
    for (const key of keys) if (entries.includes(key)) found.add(key)
    return found
  }
  for (const key of keys) if (temporary.has(key)) found.add(key)
  try {
    const db = await database()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('packs', 'readonly')
      const table = tx.objectStore('packs')
      const requests = keys.map((key) => table.getKey(key))
      tx.onabort = tx.onerror = () => reject(Error('Cannot read mod storage.'))
      tx.oncomplete = () => {
        for (const request of requests) if (typeof request.result === 'string') found.add(request.result)
        resolve()
      }
    })
  } catch {
    // Storage can be blocked. Keep session downloads available.
  }
  signal.throwIfAborted()
  return found
}
async function store(key: string, data?: Uint8Array | null) {
  const db = await database()
  return new Promise<Uint8Array | undefined>((resolve, reject) => {
    const tx = db.transaction('packs', data === undefined ? 'readonly' : 'readwrite')
    const table = tx.objectStore('packs')
    const request = data === undefined ? table.get(key) : data ? table.put(data, key) : table.delete(key)
    tx.onabort = tx.onerror = () => reject(Error('Cannot save the mod.'))
    tx.oncomplete = () => resolve(data === undefined ? request.result : undefined)
  })
}
export async function uninstall(info: ModRef) {
  if (!supportsMods()) return
  temporary.delete(info.sha256)
  if (native()) {
    const r = await fetch(path(info), { method: 'DELETE', headers: view(), redirect: 'error' })
    if (!r.ok) throw Error('Could not remove this mod.')
  } else await store(info.sha256, null).catch(() => {})
}
export async function installed(info: ModRef, signal: AbortSignal): Promise<ModRecord | undefined> {
  // Ignore packs cached by older browsers. Only installed apps can mount them.
  if (!supportsMods()) return
  const key = info.sha256
  const data = native()
    ? await fetch(path(info), {
        signal,
        headers: { ...view(), 'X-Beezers-Installed': '1' },
        cache: 'no-store',
        redirect: 'error',
      }).then((r) => (r.ok ? readBytes(r, Math.min(info.bytes, MAX_MOD_BYTES)) : undefined))
    : (temporary.get(key) ?? (await store(key)))
  signal.throwIfAborted()
  if (data === undefined) return
  try {
    if (!(data instanceof Uint8Array)) throw Error('Invalid mod data.')
    return verifyMod(info, data)
  } catch (error) {
    // An untrusted server can advertise the right digest with misleading
    // metadata. Don't remove a good local file in that case.
    if (data instanceof Uint8Array && data.length <= MAX_MOD_BYTES && digestMod(data) === key) throw error
    await uninstall(info)
  }
}
export async function download(info: ModRef, signal: AbortSignal, directory = false): Promise<ModRecord> {
  if (!supportsMods()) throw Error(modsRequireApp)
  const get = directory ? directoryData : arenaData
  const response = await get(path(info), {
    signal,
    headers: view(),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok || !response.body)
    throw Error('Could not download ' + info.name + '. Refresh the list and retry.')
  const bytes = await readBytes(response, Math.min(info.bytes, MAX_MOD_BYTES))
  signal.throwIfAborted()
  const record = verifyMod(info, bytes)
  if (!native()) {
    try {
      await store(info.sha256, bytes)
      temporary.delete(info.sha256)
    } catch {
      if (temporary.size >= MAX_ROOM_MODS) temporary.delete(temporary.keys().next().value!)
      temporary.set(info.sha256, bytes)
    }
  }
  return record
}
