import type { Arena, Pilot, Position } from '../shared/types.js'
import { alive } from '../shared/types.js'
import { blockTop, footprint, local } from '../shared/geometry.js'
import { hullContact, outline } from '../shared/hull.js'
import { extents, insideCover } from '../shared/motion.js'
import type { Cue, Playback } from './cues.js'
import type { Arrival } from './propagation.js'

// One full broadcast can contain 256 effects. Preserve that many direct
// voices even in an enclosed arena where each sound can have four echoes.
export const directVoices = 256
export const reflectedVoices = 256
const alerts = new Set<Cue>([
  'score',
  'lost',
  'alert',
  'take',
  'lock',
  'friendly',
  'pickup',
  'drop',
  'identify',
  'hunt',
  'chat',
  'teamchat',
  'privatechat',
  'absorb',
])

// Both mixers use this rank for admission only. A close but muffled
// ricochet can displace a distant blast without changing either level.
export function voicePriority(space: number, volume: number, rays?: Arrival[], distanceGain = 0, cue?: Cue) {
  if (space < 0 || cue === 'friendly') return (cue && alerts.has(cue) ? 6 : 4) + Math.min(1, volume)
  let peak = rays?.length ? 0 : 1
  if (rays) for (const ray of rays) peak = Math.max(peak, ray.gain)
  return 2 * distanceGain + Math.min(1, volume * peak)
}

export function reflectionPriority(rank: number, gain: number) {
  return rank * gain
}

// A beam can bounce several times in one frame. Suppress a repeat from the
// same emitter only. Never let a quiet return mask a closer, louder impact.
export class RecentSounds {
  private recent = new Map<string, { time: number; priority: number }>()
  accept({ emitter, volume, space, rays, rate, distanceGain, cue }: Playback, time = performance.now()) {
    if (!emitter) return true
    const prior = this.recent.get(emitter)
    const priority = voicePriority(space, volume, rays, distanceGain, cue)
    if (
      prior &&
      time - prior.time < (rate === 1 || cue === 'machineGun' ? 35 : 115) &&
      priority <= prior.priority
    )
      return false
    if (prior) this.recent.delete(emitter)
    if (this.recent.size >= directVoices * 2) this.recent.delete(this.recent.keys().next().value!)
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

// One stereo delay for the entire surrounding world, including reflections.
// The oscillators modulate delay time only. Both ears move together to
// preserve positional cues. Match the filter and taps in the SDL mixer.
function phaseShift(ctx: AudioContext, input: GainNode, master: GainNode) {
  const now = ctx.currentTime
  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = 620
  filter.Q.value = -3.0103
  const delay = ctx.createDelay(0.024)
  delay.delayTime.value = 0.012
  const wet = ctx.createGain()
  wet.gain.value = 0
  wet.gain.setTargetAtTime(0.9, now, wallMixSeconds)
  input.connect(filter).connect(delay).connect(wet).connect(master)
  function wobble(hz: number, amount: number) {
    const wave = ctx.createOscillator()
    wave.frequency.value = hz
    const scale = ctx.createGain()
    scale.gain.value = amount
    wave.connect(scale).connect(delay.delayTime)
    wave.onended = () => {
      wave.disconnect()
      scale.disconnect()
    }
    wave.start(now)
    return wave
  }
  const slow = wobble(0.87, 0.006)
  const fast = wobble(3.63, 0.002)
  return () => {
    const at = ctx.currentTime
    wet.gain.setTargetAtTime(0, at, wallMixSeconds)
    slow.addEventListener(
      'ended',
      () => {
        input.disconnect(filter)
        filter.disconnect()
        delay.disconnect()
        wet.disconnect()
      },
      { once: true },
    )
    slow.stop(at + 0.15)
    fast.stop(at + 0.15)
  }
}

// Split each world voice before the master compressor. The shared stereo
// biquad stays warm as the listener crosses a face. No sample processing
// runs in a render callback and no new audio source is synthesized.
export class BuildingBus {
  readonly filter: BiquadFilterNode
  private input: GainNode
  private dry: GainNode
  private releasePhase?: () => void
  private room = 0
  private routes = new Map<number, { count: number; dry: GainNode; wet: GainNode }>()
  constructor(
    private ctx: AudioContext,
    private master: GainNode,
  ) {
    const lowpass = (this.filter = ctx.createBiquadFilter())
    lowpass.type = 'lowpass'
    lowpass.frequency.value = wallCutoff
    // Web Audio specifies low-pass Q in dB. -3.01 dB is Butterworth.
    lowpass.Q.value = -3.0103
    this.input = ctx.createGain()
    this.dry = ctx.createGain()
    lowpass.connect(this.input)
    this.input.connect(this.dry).connect(master)
  }
  listen(space: number, zoned = false) {
    const now = this.ctx.currentTime
    if (zoned !== !!this.releasePhase) {
      this.dry.gain.setTargetAtTime(zoned ? 0 : 1, now, wallMixSeconds)
      this.releasePhase?.()
      this.releasePhase = zoned ? phaseShift(this.ctx, this.input, this.master) : undefined
    }
    if (space === this.room) return
    for (const [source, channel] of this.routes) {
      const wet = Number(obstructed(space, source))
      if (wet === Number(obstructed(this.room, source))) continue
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
    // Voices in the same building always share their obstruction state.
    // A burst outdoors needs one dry/wet pair, not one per shooter.
    let route = this.routes.get(space)
    if (!route) {
      route = { count: 0, dry: this.ctx.createGain(), wet: this.ctx.createGain() }
      const wet = Number(obstructed(this.room, space))
      route.dry.gain.value = 1 - wet
      route.wet.gain.value = wet
      route.dry.connect(this.input)
      route.wet.connect(this.filter)
      this.routes.set(space, route)
    }
    route.count++
    source.connect(route.dry)
    source.connect(route.wet)
    return () => {
      if (--route.count) return
      this.routes.delete(space)
      route.wet.disconnect()
      route.dry.disconnect()
    }
  }
}
