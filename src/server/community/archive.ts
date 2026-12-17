import { crc32, inflateRawSync } from 'node:zlib'
import { Problem } from './db.js'
import { MAX_SUBMISSION_BYTES as limit, MAX_MOD_FILES as fileLimit } from '../../shared/mod-limits.js'

const invalid = 'Invalid mod ZIP. Use a standard ZIP with stored or deflated files.'

function check(value: unknown, message = invalid): asserts value {
  if (!value) throw new Problem(message)
}

function pathOf(name: string) {
  const directory = name.endsWith('/')
  const path = directory ? name.slice(0, -1) : name
  const parts = path.split('/')
  for (const part of parts) {
    check(
      /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(part) &&
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|__macosx|__proto__)(?:\.|$)/.test(part),
      'Use lowercase ASCII names and relative paths without hidden files or device names.',
    )
  }
  check(
    directory || /\.(?:json|js|png|wav|txt|md)$/.test(path),
    'Use only JSON, JavaScript, PNG, WAV, TXT or Markdown files.',
  )
  return { path, directory }
}

// Common ZIP writers attach timestamps and Unix IDs to ordinary files.
// Check the field boundaries and discard both. Never honor path overrides,
// ZIP64 fields, encryption records or alternate representations of a file.
function extras(bytes: Buffer, central: boolean) {
  const seen = new Set<number>()
  for (let offset = 0; offset < bytes.length;) {
    check(bytes.length - offset >= 4)
    const tag = bytes.readUInt16LE(offset)
    const size = bytes.readUInt16LE(offset + 2)
    offset += 4
    check(offset + size <= bytes.length && !seen.has(tag))
    seen.add(tag)
    const data = bytes.subarray(offset, offset + size)
    if (tag === 0x5455) {
      check(size >= 1 && data[0] <= 7)
      const flags = data[0] & (central ? 1 : 7)
      const times = (flags & 1) + ((flags >> 1) & 1) + ((flags >> 2) & 1)
      check(size === 1 + times * 4)
    } else if (tag === 0x7875) {
      const uid = data[1]
      const gid = data[2 + uid]
      check(data[0] === 1 && uid >= 1 && uid <= 8 && gid >= 1 && gid <= 8 && size === 3 + uid + gid)
    } else throw new Problem('Remove ZIP metadata and use a standard, unencrypted archive.')
    offset += size
  }
}

interface Entry {
  path: string
  directory: boolean
  offset: number
  version: number
  flags: number
  method: number
  checksum: number
  packed: number
  size: number
}

// Validate the complete central directory and total output budget before
// inflating anything. Bound directory records separately from the file cap.
function index(zip: Buffer) {
  const end = zip.length - 22
  check(end >= 0 && zip.readUInt32LE(end) === 0x06054b50)
  check(zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 20) === 0)
  const count = zip.readUInt16LE(end + 10)
  check(count === zip.readUInt16LE(end + 8) && count > 0 && count <= 384)
  const start = zip.readUInt32LE(end + 16)
  check(start + zip.readUInt32LE(end + 12) === end)
  const entries: Entry[] = []
  const names = new Set<string>()
  const files = new Set<string>()
  let total = 0
  let at = start
  for (let n = 0; n < count; n++) {
    check(at + 46 <= end && zip.readUInt32LE(at) === 0x02014b50)
    const version = zip.readUInt16LE(at + 6)
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const checksum = zip.readUInt32LE(at + 16)
    const packed = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const length = zip.readUInt16LE(at + 28)
    const extra = zip.readUInt16LE(at + 30)
    const attrs = zip.readUInt32LE(at + 38)
    const offset = zip.readUInt32LE(at + 42)
    // Permit only compression hints, a data descriptor and the UTF-8 flag.
    // Raw name bytes must still be ASCII. No comments or multiple disks.
    check((version === 10 || version === 20) && !(flags & ~0x080e))
    check(method === 0 || (version === 20 && method === 8))
    check(zip.readUInt32LE(at + 32) === 0 && length > 0 && length <= 240)
    const label = at + 46
    at = label + length + extra
    check(at <= end)
    const { path, directory } = pathOf(zip.toString('latin1', label, label + length))
    extras(zip.subarray(label + length, at), true)
    check(!names.has(path), 'Duplicate path in mod ZIP.')
    names.add(path)
    // Refuse links, devices, special files and DOS reparse points even if
    // the creator field claims an unrelated operating system.
    const kind = attrs >>> 28
    check(!kind || kind === (directory ? 4 : 8))
    const dos = attrs & 0xffff
    check(!(dos & ~(0x01 | 0x10 | 0x20 | 0x80)) && (!(dos & 0x10) || directory))
    check(offset < start && packed <= limit && (method !== 0 || packed === size))
    if (directory) check(!size && !checksum)
    else {
      files.add(path)
      check(files.size <= fileLimit, 'A mod ZIP can contain at most 48 files.')
    }
    total += size
    check(total <= limit, 'Unpacked mod files exceed 2 MiB.')
    entries.push({ path, directory, offset, version, flags, method, checksum, packed, size })
  }
  check(at === end && files.size)
  for (const path of names)
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1))
      check(!files.has(path.slice(0, i)), 'A mod file cannot also be a directory.')
  entries.sort((a, b) => a.offset - b.offset)
  check(entries[0].offset === 0)
  return { entries, start }
}

function payload(zip: Buffer, entry: Entry, boundary: number) {
  const { offset, version, flags, method, packed, size, checksum } = entry
  check(offset + 30 <= boundary && zip.readUInt32LE(offset) === 0x04034b50)
  check(zip.readUInt16LE(offset + 4) === version && zip.readUInt16LE(offset + 6) === flags)
  check(zip.readUInt16LE(offset + 8) === method)
  const length = zip.readUInt16LE(offset + 26)
  const extra = zip.readUInt16LE(offset + 28)
  const label = offset + 30
  const from = label + length + extra
  const end = from + packed
  check(end <= boundary && length <= 240)
  check(zip.toString('latin1', label, label + length) === entry.path + (entry.directory ? '/' : ''))
  extras(zip.subarray(label + length, from), false)
  const descriptor = !!(flags & 8)
  const fields = [checksum, packed, size]
  for (const [i, value] of fields.entries()) {
    const local = zip.readUInt32LE(offset + 14 + 4 * i)
    check(local === value || (descriptor && !local))
  }
  // Enforce an exact, non-overlapping partition of the local records. The
  // optional descriptor signature is independent of the actual CRC value.
  if (descriptor) {
    check(end + 12 === boundary || (end + 16 === boundary && zip.readUInt32LE(end) === 0x08074b50))
    for (const [i, value] of fields.entries()) check(zip.readUInt32LE(boundary - 12 + 4 * i) === value)
  } else check(end === boundary)
  return zip.subarray(from, end)
}

function inflate(data: Buffer, size: number) {
  try {
    // Node returns an object with info enabled. Stop even a lying entry at
    // its own pre-budgeted size, including empty compressed directories.
    const { buffer, engine } = inflateRawSync(data, {
      info: true,
      maxOutputLength: Math.max(1, size),
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } }
    check(engine.bytesWritten === data.length)
    return buffer
  } catch {
    throw new Problem('Invalid or oversized compressed mod data.')
  }
}

function nestedArchive(data: Buffer) {
  const magic = data.toString('hex', 0, 6)
  const end = data.lastIndexOf('PK\x05\x06')
  return (
    /^(?:504b(?:0304|0506|0708|0606)|1f8b|377abcaf271c|52617221|425a68|fd377a585a00)/.test(magic) ||
    (end >= 0 && end + 22 <= data.length && end + 22 + data.readUInt16LE(end + 20) === data.length) ||
    (data.length >= 512 && data.toString('latin1', 257, 262) === 'ustar')
  )
}

export function readModArchive(input: Uint8Array): Map<string, Uint8Array> {
  if (input.byteLength > limit) throw new Problem('Mod ZIP exceeds 2 MiB.', 413)
  const zip = Buffer.from(input)
  const { entries, start } = index(zip)
  const files = new Map<string, Uint8Array>()
  for (const [i, entry] of entries.entries()) {
    const bytes = payload(zip, entry, entries[i + 1]?.offset ?? start)
    const content = entry.method === 8 ? inflate(bytes, entry.size) : bytes
    check(
      content.length === entry.size && crc32(content) === entry.checksum,
      'Mod file size or checksum mismatch.',
    )
    if (entry.directory) continue
    check(!nestedArchive(content), 'Nested archives are not allowed.')
    files.set(entry.path, new Uint8Array(content))
  }
  return files
}
