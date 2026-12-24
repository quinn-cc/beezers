import { audibleGain, earLag, type Arrival } from '../../src/client/propagation.js'
import { CoverAudio } from '../../src/client/cover-audio.js'
import {
  listeningSpace,
  RecentSounds,
  reflectionPriority,
  voicePriority,
} from '../../src/client/acoustics.js'
import type { Playback } from '../../src/client/cues.js'
import { FlagSounds } from '../../src/client/flag-sounds.js'
import { cueIds, type Cue } from '../../src/shared/samples.js'
import { clamp } from '../../src/shared/geometry.js'
import { type Frame, type Pilot } from '../../src/shared/types.js'
import type { Prefs } from '../../src/client/profile.js'
import type { Room } from './network.js'
import { gpu } from './gpu.js'

export class Audio {
  // Approved flag sounds occupy slots after the shipped recordings.
  private flags = new FlagSounds((wav, slot) => {
    const id = cueIds.length + slot
    gpu.audioLoad(id, wav)
    return id
  })
  private cover = new CoverAudio((name, p) => {
    if (!this.ready) return
    const slot = name === 'cut' ? 0 : name === 'warp' ? 1 : 2
    if (!p) {
      gpu.audioLayer(slot)
      return
    }
    gpu.audioLayer(
      slot,
      cueIds.indexOf(p.cue),
      p.gain,
      p.rate,
      p.finish,
      p.seconds,
      p.cutoff,
      p.start,
      p.end,
      p.fade,
    )
  })
  private ready = false
  private lastRoom = -1
  private lastZone = false
  private gain = -1
  private recent = new RecentSounds()
  private muted = false
  constructor(
    private prefs: Prefs,
    private room: Room,
  ) {}
  open(connected: boolean) {
    this.ready = connected
    this.listen(0)
    return this.status()?.loaded
  }
  status() {
    return this.ready ? gpu.audioInfo() : undefined
  }
  close() {
    this.suspend(true)
    this.flags.clear((id) => gpu.audioLoad(id, new Uint8Array()))
    this.ready = false
  }
  suspend(muted: boolean) {
    if (muted) this.cover.reset()
    this.muted = muted
    this.listen(this.lastRoom)
  }
  private listen(space: number, zoned = false) {
    if (!this.ready) return
    const gain = this.muted || this.prefs.muted ? 0 : this.prefs.volume
    if (this.lastRoom === space && this.lastZone === zoned && this.gain === gain) return
    if (!gain) this.recent.clear()
    gpu.audioListen(gain, space, !gain, zoned)
    this.lastZone = zoned
    this.gain = gain
    this.lastRoom = space
  }
  play(
    cue: Cue,
    volume = 1,
    pan = 0,
    space = -1,
    rate = 1,
    rays?: Arrival[],
    sample?: string,
    distanceGain?: number,
  ) {
    if (!this.ready || this.gain <= 0 || volume < audibleGain) return
    const custom = this.flags.get(sample)
    const index = custom ?? cueIds.indexOf(cue)
    const priority = voicePriority(space, volume, rays, distanceGain, cue)
    if (space < 0 || !rays?.length) {
      if (!gpu.audioPlay(index, volume, clamp(pan, -1, 1), space, rate, 0, 0, 0, -1, priority)) return
    }
    if (rays)
      for (const r of rays) {
        if (!r.order && space < 0) continue
        const started = gpu.audioPlay(
          index,
          volume * r.gain,
          r.pan,
          Math.max(0, space),
          rate,
          r.delay,
          r.cutoff,
          earLag(r.pan),
          r.order,
          r.order ? reflectionPriority(priority, r.gain) : priority,
        )
        if (!started && !r.order) return
      }
  }
  update(f: Frame, me: Pilot) {
    const { arena } = this.room
    const space = listeningSpace(me, arena)
    const cockpit = !this.room.watching && me.hp > 0 && f.stage === 'play'
    this.listen(space, cockpit && me.zoned)
    const ambience = this.gain > 0 && cockpit ? arena.catalog.flags[me.flag]?.audio : undefined
    this.cover.update(ambience?.cover, space, me.zoned ? ambience?.zoneHum : undefined)
  }
  event(sound: Playback) {
    if (!this.recent.accept(sound)) return
    this.play(
      sound.cue,
      sound.volume,
      sound.pan,
      sound.space,
      sound.rate,
      sound.rays,
      sound.sample,
      sound.distanceGain,
    )
  }
}
