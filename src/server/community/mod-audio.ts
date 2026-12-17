import { validModWave, MAX_WAVE_BYTES } from '../../shared/mod-audio.js'
import { Problem } from './db.js'

const invalid = () => new Problem('Use a mono 16-bit PCM WAV at 22050, 44100 or 48000 Hz, up to 3 seconds.')

// Exporters often include metadata. Keep only a PCM format record and one
// audio chunk. Size and padding checks apply before copying any contents.
export function normalizeWave(bytes: Buffer) {
  if (
    bytes.length < 46 ||
    bytes.length > MAX_WAVE_BYTES + 65536 ||
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 12) !== 'WAVE'
  )
    throw invalid()
  let format: Buffer | undefined, data: Buffer | undefined
  let count = 0
  for (let i = 12; i < bytes.length;) {
    if (++count > 16 || i + 8 > bytes.length) throw invalid()
    const tag = bytes.toString('latin1', i, i + 4)
    const size = bytes.readUInt32LE(i + 4)
    const end = i + 8 + size
    if (end + (size % 2) > bytes.length) throw invalid()
    if (tag === 'fmt ') {
      if (format || !(size === 16 || (size === 18 && !bytes.readUInt16LE(end - 2)))) throw invalid()
      format = bytes.subarray(i + 8, i + 24)
    } else if (tag === 'data') {
      if (!format || data || !size || size > MAX_WAVE_BYTES - 44) throw invalid()
      data = bytes.subarray(i + 8, end)
    } else if (tag !== 'LIST' && tag !== 'JUNK') throw invalid()
    i = end + (size % 2)
  }
  if (!format || !data) throw invalid()
  const canonical = Buffer.alloc(44 + data.length)
  canonical.write('RIFF')
  canonical.writeUInt32LE(canonical.length - 8, 4)
  canonical.write('WAVEfmt ', 8)
  canonical.writeUInt32LE(16, 16)
  format.copy(canonical, 20)
  canonical.write('data', 36)
  canonical.writeUInt32LE(data.length, 40)
  data.copy(canonical, 44)
  if (!validModWave(canonical)) throw invalid()
  return canonical
}
