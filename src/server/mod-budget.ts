import { MAX_BANK_MODS, MAX_MOD_INDEX_BYTES, type ModRecord } from '../shared/mods.js'

// A mounted mod keeps both its serialized document and its parsed blueprints.
// Count canonical bytes across the operator and reviewed catalogs together.
export const MAX_MOUNTED_BYTES = 24 * 1024 * 1024
export function bankLimit(bank: ReadonlyMap<string, ModRecord>) {
  if (bank.size > MAX_BANK_MODS) return 'The Mod Bank is full.'
  let bytes = 0
  const index = []
  for (const { info } of bank.values()) {
    bytes += info.bytes
    if (bytes > MAX_MOUNTED_BYTES) return 'The Mod Bank exceeds the 24 MiB mounted package limit.'
    index.push(info)
  }
  // Match the exact UTF-8 JSON array returned by GET /api/mods.
  if (Buffer.byteLength(JSON.stringify(index)) > MAX_MOD_INDEX_BYTES)
    return 'The Mod Bank index exceeds 512 KiB.'
}
