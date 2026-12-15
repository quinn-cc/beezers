import { clamp } from '../../shared/geometry.js'
import { hullSupport, outline } from '../../shared/hull.js'
import { extents } from '../../shared/motion.js'
import type { Flag, Layout } from '../../shared/content.js'
import type { Pilot } from '../../shared/types.js'

// Flight fittings stay latched through the apex. A free fall off a ledge
// only activates them if the driver actually pumps while falling.
export class FlightGear {
  private flying = new Map<string, string>()
  forget(id: string) {
    this.flying.delete(id)
  }
  sample(p: Pilot, flag: Flag | undefined, map: Layout) {
    const style = flag?.appearance
    if (!flag || !style?.flightOnly || p.grounded || !p.hp) {
      this.forget(p.id)
      return style?.flightOnly ? 0 : 1
    }
    if (p.vy > 0 || p.jumps > 0) this.flying.set(p.id, flag.id)
    if (this.flying.get(p.id) !== flag.id) return 0
    if (p.vy >= 0 || !style.transition) return 1
    // Look ahead over the folding interval. Use the physics footprint so
    // a corner landing on a roof and a descending ramp both count.
    const gravity = map.gravity * (flag.motion.gravity ?? 1)
    const end = style.transition + 0.025
    const shape = extents(flag.motion)
    const falling = (dt: number) => p.y + (p.vy - 0.5 * gravity * dt) * dt
    let previous = 0,
      clearance = p.y - hullSupport(map, p, outline(p.yaw, shape))
    if (clearance <= 0) return 0
    const probe = { x: p.x, y: p.y, z: p.z }
    for (let i = 1; i <= 4; i++) {
      const dt = (end * i) / 4
      probe.x = p.x + p.vx * dt
      probe.z = p.z + p.vz * dt
      probe.y = falling(previous)
      const floor = hullSupport(map, probe, outline(p.yaw + p.spin * dt, shape))
      const remaining = falling(dt) - floor
      if (remaining <= 0) {
        const until = previous + ((dt - previous) * clearance) / (clearance - remaining)
        return clamp((until - 0.025) / style.transition, 0, 1)
      }
      previous = dt
      clearance = remaining
    }
    return 1
  }
}
