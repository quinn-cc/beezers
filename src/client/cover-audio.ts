import type { Cue } from '../shared/samples.js'
import type { Flag } from '../shared/content.js'

type Mix = NonNullable<NonNullable<Flag['audio']>['cover']>
export type Layer = 'cut' | 'warp' | 'hum'
export interface Direction {
  cue: Cue
  gain: number
  rate: number
  finish: number
  seconds: number
  cutoff: number
  start: number
  end: number
  fade: number
}
type Sink = (layer: Layer, part?: Direction) => void

// Playback instructions only. Both clients use the player's original
// recordings and run the same pitch sweeps and envelopes at playback time.
export function arrangement(mix: Mix) {
  const sample = (
    cue: Cue,
    gain: number,
    rate: number,
    finish: number,
    seconds: number,
    cutoff: number,
    start = 0,
    end = 0,
    fade = 0.055,
  ): Direction => ({
    cue,
    gain,
    rate,
    finish,
    seconds,
    cutoff,
    start,
    end,
    fade,
  })
  return {
    enter: sample(mix.cut, 0.82, 1.56, 0.605, 0.273, 7600),
    exit: sample(mix.cut, 0.74, 0.723, 1.65, 0.232, 8600),
    warp: sample(mix.exit, 0.31, 0.91, 2.035, 0.468, 3260, 0, 0, 0.16),
    // Two matching positive zero crossings in the sustained middle of the
    // original mono sample. Avoid looping its attack or its fading tail.
    hum: sample(mix.loop, 0.31, 0.47, 0.47, 0, 196, 23137 / 22050, 43294 / 22050, 0.115),
  }
}

export class CoverAudio {
  private active?: Mix
  private zone?: Cue
  constructor(private sink: Sink) {}
  update(mix: Mix | undefined, space: number, zone?: Cue) {
    // Phase and solid cover share one ambient channel. Never run the wall
    // cutters for a gate transition or restart a loop on every snapshot.
    if (zone !== this.zone) {
      if (this.zone || this.active) this.reset()
      this.zone = zone
      if (zone)
        this.sink('hum', {
          cue: zone,
          gain: 0.114,
          rate: 0.782,
          finish: 0.782,
          seconds: 0,
          cutoff: 620,
          start: 23137 / 22050,
          end: 43294 / 22050,
          fade: 0.26,
        })
    }
    if (zone) return
    // Crossing between overlapping solids changes their indices but does
    // not break the seal. Death, spectating and mute end the bed silently.
    const next = space > 0 ? mix : undefined
    if (next === this.active) return
    const prior = this.active
    this.active = next
    if (prior) this.sink('hum')
    if (next) {
      const sound = arrangement(next)
      this.sink('cut', sound.enter)
      this.sink('warp')
      this.sink('hum', sound.hum)
    } else if (prior && mix === prior) {
      const sound = arrangement(prior)
      this.sink('cut', sound.exit)
      this.sink('warp', sound.warp)
    } else if (prior) {
      this.sink('cut')
      this.sink('warp')
    }
  }
  reset() {
    this.zone = undefined
    this.active = undefined
    this.sink('hum')
    this.sink('cut')
    this.sink('warp')
  }
}
