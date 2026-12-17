import { earLag, type Arrival } from '../../src/client/propagation.js'
import { CoverAudio } from '../../src/client/cover-audio.js'
import { listeningSpace } from '../../src/client/acoustics.js'
import { guidedThreat, worldCue } from '../../src/client/cues.js'
import { FlagSounds } from '../../src/client/flag-sounds.js'
import { cueIds, type Cue } from '../../src/shared/samples.js'
import { clamp } from '../../src/shared/geometry.js'
import { type Frame, type Pilot, type GameEvent } from '../../src/shared/types.js'
import type { Prefs } from '../../src/client/profile.js'
import type { Room } from './network.js'
import { gpu } from './gpu.js'

export class Audio {
  // Keep local replacements and cockpit layers in their original slots.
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
  private gain = -1
  private last = new Map<string | number, number>()
  private warning = -Infinity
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
  private listen(space: number) {
    if (!this.ready) return
    const gain = this.muted || this.prefs.muted ? 0 : this.prefs.volume
    if (this.lastRoom === space && this.gain === gain) return
    gpu.audioListen(gain, space, !gain)
    this.gain = gain
    this.lastRoom = space
  }
  play(cue: Cue, volume = 1, pan = 0, space = -1, rate = 1, rays?: Arrival[], sample?: string) {
    if (!this.ready || this.gain <= 0 || volume < 0.027) return
    const now = performance.now()
    const custom = this.flags.get(sample)
    const stamp = custom ?? (rate === 1 || cue === 'land' ? cue : 'burn')
    if (volume < 0.7 && now - (this.last.get(stamp) ?? -Infinity) < (rate === 1 ? 35 : 115)) return
    this.last.set(stamp, now)
    const index = custom ?? cueIds.indexOf(cue)
    if (space < 0 || !rays?.length) gpu.audioPlay(index, volume, clamp(pan, -1, 1), space, rate)
    if (rays)
      for (const r of rays) {
        if (!r.order && space < 0) continue
        gpu.audioPlay(
          index,
          volume * r.gain,
          r.pan,
          Math.max(0, space),
          rate,
          r.delay,
          r.cutoff,
          earLag(r.pan),
          r.order,
        )
      }
  }
  update(f: Frame, me: Pilot, now: number) {
    const { arena } = this.room
    const space = listeningSpace(me, arena)
    this.listen(space)
    const ambience =
      this.gain > 0 && !this.room.hello.watch && me.hp > 0 && f.stage === 'play'
        ? arena.catalog.flags[me.flag]?.audio
        : undefined
    this.cover.update(ambience?.cover, space, me.zoned ? ambience?.zoneHum : undefined)
    if (this.room.hello.watch || now - this.warning < 800) return
    const signal = guidedThreat(me, f, arena)
    if (signal) {
      this.warning = now
      this.play(
        'lock',
        0.94,
        ((signal.x - me.x) * Math.cos(me.yaw) + (signal.z - me.z) * Math.sin(me.yaw)) / 36,
      )
    }
  }
  event(e: GameEvent, f: Frame, me: Pilot) {
    const actor = f.pilots.find((p) => p.id === e.who)
    const sound = worldCue(e, me, actor, this.room.arena, this.prefs.reflections)
    if (sound)
      this.play(sound.cue, sound.volume, sound.pan, sound.space, sound.rate, sound.rays, sound.sample)
  }
}
