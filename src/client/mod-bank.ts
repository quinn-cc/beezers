import { arenaData, desktopApp as native, supportsMods } from './transport.js'
import {
  MAX_MOD_BYTES,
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
  return bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB'
}
export async function readBank(signal: AbortSignal) {
  const r = await arenaData('/api/mods', { signal, redirect: 'error', headers: view() })
  if (!r.ok) throw Error('The mod bank is unavailable.')
  return bankSchema.parse(await r.json())
}
let storage: Promise<IDBDatabase> | undefined
function database() {
  return (storage ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('beezers-mods', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('packs')
    request.onsuccess = () => resolve(request.result)
    request.onerror = request.onblocked = () => reject(Error('Cannot open mod storage.'))
  }))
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
export async function installed(info: ModRef): Promise<ModRecord | undefined> {
  // Ignore packs cached by older browsers. Only installed apps can mount them.
  if (!supportsMods()) return
  const key = info.sha256
  try {
    const data = native()
      ? await fetch(path(info), {
          headers: { ...view(), 'X-Beezers-Installed': '1' },
          cache: 'no-store',
          redirect: 'error',
        }).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : undefined))
      : (temporary.get(key) ?? (await store(key)))
    if (!data) return
    try {
      return verifyMod(info, data)
    } catch {
      await uninstall(info)
    }
  } catch {
    /* A blocked cache must never be mistaken for an installed pack. */
  }
}
export async function download(info: ModRef, signal: AbortSignal): Promise<ModRecord> {
  if (!supportsMods()) throw Error(modsRequireApp)
  const response = await arenaData(path(info), {
    signal,
    headers: view(),
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  })
  if (!response.ok || !response.body)
    throw Error('Could not download ' + info.name + '. Refresh the list and retry.')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(Math.min(info.bytes, MAX_MOD_BYTES))
  let position = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      if (position + next.value.length > bytes.length)
        throw Error('The mod download exceeds its advertised size.')
      bytes.set(next.value, position)
      position += next.value.length
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  signal.throwIfAborted()
  const record = verifyMod(info, bytes.subarray(0, position))
  if (!native()) {
    try {
      await store(info.sha256, bytes)
    } catch {
      if (temporary.size >= 32) temporary.delete(temporary.keys().next().value!)
      temporary.set(info.sha256, bytes)
    }
  }
  return record
}
