// Five sounds per pack × six packs leaves 30 slots in the desktop mixer.
export const MAX_MOD_SOUNDS = 5
export const MAX_WAVE_BYTES = 44 + 3 * 48000 * 2
export const MAX_WAVE_BASE64 = Math.ceil(MAX_WAVE_BYTES / 3) * 4
export const modSoundEvents = ['pickup', 'jump', 'fire', 'impact'] as const

// Check even hash-verified bytes from independent hosts before using a
// platform audio decoder. The installed format has exactly two chunks.
export function validModWave(data: Uint8Array) {
  if (data.byteLength < 46 || data.byteLength > MAX_WAVE_BYTES || data.byteLength % 2) return false
  const header = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const hz = header.getUint32(24, true)
  return (
    header.getUint32(0) === 0x52494646 && // RIFF
    header.getUint32(4, true) === data.byteLength - 8 &&
    header.getUint32(8) === 0x57415645 && // WAVE
    header.getUint32(12) === 0x666d7420 && // fmt
    header.getUint32(16, true) === 16 &&
    header.getUint16(20, true) === 1 &&
    header.getUint16(22, true) === 1 &&
    (hz === 22050 || hz === 44100 || hz === 48000) &&
    header.getUint32(28, true) === hz * 2 &&
    header.getUint16(32, true) === 2 &&
    header.getUint16(34, true) === 16 &&
    header.getUint32(36) === 0x64617461 && // data
    header.getUint32(40, true) === data.byteLength - 44 &&
    data.byteLength - 44 <= hz * 6
  )
}

export function modWave(data: string): Uint8Array | undefined {
  if (data.length > MAX_WAVE_BASE64 || !data.startsWith('UklGR')) return
  try {
    const raw = atob(data)
    if (btoa(raw) !== data) return
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    if (validModWave(bytes)) return bytes
  } catch {
    /* Invalid base64. */
  }
}
