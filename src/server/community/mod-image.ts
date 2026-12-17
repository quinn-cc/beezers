import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { Problem } from './db.js'

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const invalid = () => new Problem('Invalid PNG. Use a still, non-interlaced 8-bit RGB or RGBA image.')

function chunk(name: string, data: Buffer) {
  const bytes = Buffer.alloc(12 + data.length)
  bytes.writeUInt32BE(data.length)
  bytes.write(name, 4, 'ascii')
  data.copy(bytes, 8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
  return bytes
}

// Do not hand an uploaded file to an image library, serve it directly, or
// preserve optional chunks. Bound both image dimensions and decompressed
// scanline length, and reconstruct a plain PNG from the validated rows.
export function normalizePng(input: Uint8Array, cover: boolean) {
  const data = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (!signature.equals(data.subarray(0, 8))) throw invalid()
  const parts: Buffer[] = []
  let header: Buffer | undefined,
    width = 0,
    height = 0,
    channels = 0
  let offset = 8,
    ended = false,
    count = 0,
    contiguous = true
  while (offset < data.length) {
    if (++count > 512 || offset + 12 > data.length) throw invalid()
    const size = data.readUInt32BE(offset)
    const last = offset + 8 + size
    if (last + 4 > data.length || crc32(data.subarray(offset + 4, last)) !== data.readUInt32BE(last))
      throw invalid()
    const type = data.toString('latin1', offset + 4, offset + 8)
    const body = data.subarray(offset + 8, last)
    offset = last + 4
    if (!header) {
      if (type !== 'IHDR' || size !== 13) throw invalid()
      header = body
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      if (!width || !height || width > (cover ? 1280 : 512) || height > (cover ? 720 : 512))
        throw new Problem(cover ? 'Cover art must fit in 1280 × 720.' : 'Flag art must fit in 512 × 512.')
      if (body[8] !== 8 || ![2, 6].includes(body[9]) || body[10] || body[11] || body[12]) throw invalid()
      channels = body[9] === 6 ? 4 : 3
    } else if (type === 'IDAT') {
      if (!contiguous) throw invalid()
      parts.push(body)
    } else if (type === 'IEND') {
      if (size || offset !== data.length) throw invalid()
      ended = true
    } else {
      if (!/^[a-z][A-Za-z][A-Z][A-Za-z]$/.test(type) || ['acTL', 'fcTL', 'fdAT', 'tRNS'].includes(type))
        throw invalid()
      if (parts.length) contiguous = false
    }
  }
  if (!header || !parts.length || !ended) throw invalid()
  const stride = 1 + width * channels
  const length = stride * height
  let rows: Buffer
  try {
    const input = Buffer.concat(parts)
    const result = inflateSync(input, { maxOutputLength: length, info: true }) as unknown as {
      buffer: Buffer
      engine: { bytesWritten: number }
    }
    if (result.engine.bytesWritten !== input.length) throw invalid()
    rows = result.buffer
  } catch {
    throw invalid()
  }
  if (rows.length !== length) throw invalid()
  for (let at = 0; at < length; at += stride) if (rows[at] > 4) throw invalid()
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 3 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
