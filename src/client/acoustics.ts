import type { Arena, Pilot, Position } from '../shared/types.js'
import { alive } from '../shared/types.js'
import { blockTop, footprint, local } from '../shared/geometry.js'
import { hullContact, outline } from '../shared/hull.js'
import { extents, insideCover } from '../shared/motion.js'
import type { Playback } from './cues.js'
import type { Arrival } from './propagation.js'

// One Web Audio source drives every arrival. Rank the whole source by its
// loudest audible path, keeping immediate cockpit feedback above world sounds.
export function voicePriority(space: number, volume: number, rays?: Arrival[]) {
  if (space < 0) return 2 + volume
  if (!rays?.length) return volume
  let peak = 0
  for (const ray of rays) peak = Math.max(peak, ray.gain)
  return volume * peak
}

// A beam can bounce several times in one frame. Suppress a repeat from the
// same emitter only. Never let a quiet return mask a closer, louder impact.
export class RecentSounds {
  private recent = new Map<string, { time: number; priority: number }>()
  accept({ emitter, volume, space, rays, rate }: Playback, time = performance.now()) {
    if (!emitter) return true
    const prior = this.recent.get(emitter)
    const priority = voicePriority(space, volume, rays)
    if (prior && time - prior.time < (rate === 1 ? 35 : 115) && priority <= prior.priority) return false
    if (prior) this.recent.delete(emitter)
    if (this.recent.size >= 128) this.recent.delete(this.recent.keys().next().value!)
    this.recent.set(emitter, { time, priority })
    return true
  }
  clear() {
    this.recent.clear()
  }
}

// 0 is open air. -1 identifies a non-spatial cue in the cockpit.
// Solids use the map's stable indices. Rotated blocks, bridges and ramps
// share the same footprint and height functions as movement.
export function spaceAt(point: Position, arena: Arena, r = 0, h = 0.08) {
  let best = 0,
    nearest = r
  for (const [index, b] of arena.map.blocks.entries()) {
    if (point.y + h <= b.floor || point.y >= b.floor + b.height) continue
    const d = footprint(point, b)
    if (d >= nearest || point.y >= blockTop(b, local(point, b).z) - 0.01) continue
    nearest = d
    best = index + 1
  }
  return best
}
export function listeningSpace(viewer: Pilot, arena: Arena) {
  if (!alive(viewer) || !insideCover(viewer, arena)) return 0
  const hull = outline(viewer.yaw, extents(arena.catalog.flags[viewer.flag].motion))
  const direct = spaceAt(viewer, arena, 0, hull.h)
  if (direct) return direct
  for (const [i, b] of arena.map.blocks.entries()) {
    const hit = hullContact(viewer, b, hull)
    if (
      hit &&
      hit.depth > 0.000001 &&
      viewer.y + hull.h > b.floor + 0.001 &&
      viewer.y < blockTop(b, hit.v) - 0.01
    )
      return i + 1
  }
  return 0
}
export function obstructed(listener: number, source: number) {
  return listener > 0 && source >= 0 && source !== listener
}
export const wallCutoff = 860
export const wallMixSeconds = 0.014

// Split each world voice before the master compressor. The shared stereo
// biquad stays warm as the listener crosses a face. No sample processing
// runs in a render callback and no new audio source is synthesized.
export class BuildingBus {
  readonly filter: BiquadFilterNode
  private room = 0
  private routes = new Set<{ space: number; dry: GainNode; wet: GainNode }>()
  constructor(
    private ctx: AudioContext,
    private master: GainNode,
  ) {
    const lowpass = (this.filter = ctx.createBiquadFilter())
    lowpass.type = 'lowpass'
    lowpass.frequency.value = wallCutoff
    // Web Audio specifies low-pass Q in dB. -3.01 dB is Butterworth.
    lowpass.Q.value = -3.0103
    lowpass.connect(master)
  }
  listen(space: number) {
    if (space === this.room) return
    const now = this.ctx.currentTime
    for (const channel of this.routes) {
      const wet = Number(obstructed(space, channel.space))
      if (wet === Number(obstructed(this.room, channel.space))) continue
      channel.wet.gain.setTargetAtTime(wet, now, wallMixSeconds)
      channel.dry.gain.setTargetAtTime(1 - wet, now, wallMixSeconds)
    }
    this.room = space
  }
  attach(source: AudioNode, space: number) {
    if (space < 0) {
      source.connect(this.master)
      return
    }
    const route = { space, dry: this.ctx.createGain(), wet: this.ctx.createGain() }
    const wet = Number(obstructed(this.room, space))
    route.dry.gain.value = 1 - wet
    route.wet.gain.value = wet
    source.connect(route.dry).connect(this.master)
    source.connect(route.wet).connect(this.filter)
    this.routes.add(route)
    return () => {
      this.routes.delete(route)
      route.wet.disconnect()
      route.dry.disconnect()
    }
  }
}
