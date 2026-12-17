import { modWave } from '../shared/mod-audio.js'

// Packs have a fixed clip budget. Decode only audible clips and share
// identical recordings, including their platform slot, across flags.
export class FlagSounds<T> {
  private clips = new Map<string, T | undefined>()
  constructor(private load: (wav: Uint8Array, slot: number) => T) {}
  get(sample?: string) {
    if (!sample) return
    if (this.clips.has(sample)) return this.clips.get(sample)
    let clip: T | undefined
    try {
      const wav = modWave(sample)
      if (wav) clip = this.load(wav, this.clips.size)
    } catch {
      // Keep the normal cue if this output cannot load the recording.
    }
    this.clips.set(sample, clip)
    return clip
  }
  clear(release?: (clip: T) => void) {
    if (release) for (const clip of this.clips.values()) if (clip !== undefined) release(clip)
    this.clips.clear()
  }
}

// modWave checks the exact 44-byte header and mono PCM16 format. Copy
// samples directly so a first shot never waits for an asynchronous decoder.
export function flagBuffer(ctx: BaseAudioContext, wav: Uint8Array) {
  const bytes = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const buffer = ctx.createBuffer(1, (wav.length - 44) / 2, bytes.getUint32(24, true))
  const channel = buffer.getChannelData(0)
  for (let i = 0; i < channel.length; i++) channel[i] = bytes.getInt16(44 + i * 2, true) / 32768
  return buffer
}
