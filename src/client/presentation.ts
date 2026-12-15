import { extents } from '../shared/motion.js'
import { clamp, clear, dist, mix, cast } from '../shared/geometry.js'
import { BROADCAST_EVERY, EYE_HEIGHT, HZ, type Arena, type Pilot, type Frame } from '../shared/types.js'

// WebSocket messages arrive in bursts. Keep the interpolation clock running
// at the simulation rate and trim its phase gently. The late end of the last
// second of arrivals determines the buffer, never a single delayed packet.
const bufferTicks = BROADCAST_EVERY + 0.3
// A portal follows a predetermined path, so it can be drawn on the
// current clock without the interpolation delay of remote tanks.
export function apertureTick(frame: Frame) {
  return frame.presentationTick === undefined ? frame.tick : frame.presentationTick + bufferTicks
}
export class Playback {
  private phases: number[] = []
  private lastTick = -1
  private lastArrival = -Infinity
  private phase = 0
  private shown?: number
  private previousTime = 0
  observe(tick: number, ms: number, fresh: boolean) {
    if (fresh || tick - this.lastTick > HZ * 0.5) {
      this.phases.length = 0
      this.shown = undefined
    }
    // The welcome packet need not coincide with a broadcast boundary.
    if (this.lastTick >= 0 && tick !== this.lastTick) {
      // After a long frame the queue drains much faster than the server
      // broadcasts. Only the newest packet in a burst measures the link's
      // delay. The earlier poses stay available for interpolation.
      if (ms - this.lastArrival < (1000 * BROADCAST_EVERY) / HZ / 4) this.phases.pop()
      this.lastArrival = ms
      this.phases.push(tick - (ms * HZ) / 1000)
      if (this.phases.length > Math.ceil(HZ / BROADCAST_EVERY)) this.phases.shift()
      const sorted = [...this.phases].sort((a, b) => a - b)
      const late = sorted[Math.floor(sorted.length * 0.12)]
      const median = sorted[Math.floor(sorted.length * 0.5)]
      this.phase = Math.max(late, median - 2)
    } else if (!this.phases.length) this.phase = tick - (ms * HZ) / 1000
    this.lastTick = tick
  }
  at(ms: number) {
    const target = this.phase + (ms * HZ) / 1000 - bufferTicks
    const elapsed = Math.max(0, ((ms - this.previousTime) * HZ) / 1000)
    this.previousTime = ms
    if (
      this.shown === undefined ||
      !this.phases.length ||
      elapsed > HZ * 0.3 ||
      target - this.shown > HZ * 0.3
    )
      return (this.shown = Math.min(target, this.lastTick))
    const error = target - (this.shown + elapsed)
    // A missed broadcast may exhaust the buffer. Hold at the last real
    // sample, then catch up without reversing, inventing hits or teleporting.
    const rate = clamp(error * 0.066, -0.035, error > 1.5 ? 0.24 : 0.035)
    return (this.shown = Math.min(this.lastTick, this.shown + elapsed * (1 + rate)))
  }
}

// Only the temporary presentation copy gets an eye offset. The hull, hit
// tests and server launch ray still change scale on the authoritative tick.
interface Ride {
  target: number
  start: number
  height: number
  time: number
  pilot: Pilot
}
export class Suspensions {
  private rides = new Map<string, Ride>()
  constructor(private arena: Arena) {}
  reset() {
    this.rides.clear()
  }
  settle(p: Pilot, dt: number): Pilot {
    const target = EYE_HEIGHT * extents(this.arena.catalog.flags[p.flag]?.motion).height - p.buried
    const prev = this.rides.get(p.id)
    // The low cab already moves continuously in the common simulation. Restarting
    // the resizing curve every frame would hold the camera above its ray.
    if (
      !prev ||
      p.buried > 0 ||
      p.hp <= 0 ||
      prev.pilot.hp <= 0 ||
      p.gateCd > prev.pilot.gateCd ||
      dist(p, prev.pilot) > 7
    ) {
      this.rides.set(p.id, { target, start: target, height: target, time: 1, pilot: p })
      return p
    }
    prev.pilot = p
    if (target !== prev.target) {
      prev.start = prev.height
      prev.target = target
      prev.time = 0
    }
    if (prev.time >= 1) return p
    prev.time = Math.min(1, prev.time + dt / 0.215)
    const k = prev.time
    prev.height = mix(prev.start, target, k * k * (3 - 2 * k))
    const eye = { x: p.x, y: p.y + prev.height, z: p.z }
    const base = { ...eye, y: p.y + target }
    // A shrinking hull may immediately enter a low passage.
    if (!clear(this.arena.map, eye, 0.06, 0.1) || cast(this.arena.map, base, eye, 0.045)) {
      prev.height = target
      prev.time = 1
      return p
    }
    return Object.assign({ ...p }, { eyeHeight: prev.height })
  }
  prune(pilots: Pilot[]) {
    if (this.rides.size > pilots.length)
      for (const id of this.rides.keys()) if (!pilots.some((p) => p.id === id)) this.rides.delete(id)
  }
}
