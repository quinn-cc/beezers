import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cueIds, samples, type Cue } from '../../src/shared/samples.js'
import { wallCutoff, wallMixSeconds } from '../../src/client/acoustics.js'
import { silenced } from '../../src/client/profile.js'
import { assets } from './platform.js'
import { gpu } from './gpu.js'
import type { Profile } from './preferences.js'
import type { AudioStatus } from './ipc.js'

export class AudioOutput {
  connected = false
  constructor(private profile: Profile) {}
  get status(): AudioStatus {
    return { connected: this.connected, peak: this.connected ? gpu.audioInfo().meter : 0 }
  }
  async open() {
    try {
      gpu.audioOpen(wallCutoff, wallMixSeconds)
      await Promise.all(
        cueIds.map(async (cue, id) => {
          const file = samples[cue] + '.wav'
          try {
            gpu.audioLoad(id, await readFile(join(assets, 'sounds', file)))
          } catch (err) {
            console.warn('Could not load ' + file, err)
          }
        }),
      )
      this.connected = gpu.audioInfo().loaded > 0
      this.volume()
      console.log('AUDIO ' + JSON.stringify(gpu.audioInfo()))
    } catch (err) {
      console.warn('Audio unavailable. ' + (err instanceof Error ? err.message : err))
    }
  }
  volume(clear = false) {
    if (!this.connected) return
    const p = this.profile.prefs
    gpu.audioListen(p.muted ? 0 : p.volume, 0, clear || p.muted || !p.volume)
  }
  preview(key: Cue) {
    if (this.connected && !silenced(this.profile.prefs) && cueIds.includes(key))
      gpu.audioPlay(cueIds.indexOf(key), 0.8, 0, -1, 1)
  }
}
