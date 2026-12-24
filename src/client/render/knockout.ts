import { clamp, clear, support } from '../../shared/geometry.js'
import { alive, EYE_HEIGHT, type Arena, type Pilot } from '../../shared/types.js'
import { cockpit } from '../../shared/vision.js'

// Presentation only. The server keeps the downed pilot at the actual
// defeat location. No explosion pose can enter steering or collision.
export class KnockoutView {
  private owner = ''
  private last?: ReturnType<typeof cockpit>
  private velocity = { x: 0, z: 0 }
  private eyeHeight = EYE_HEIGHT
  private launch?: { origin: number; time: number; duration: number; peak: number; clocked: boolean }
  // A defeat snapshot drops local prediction and can be several ticks
  // behind the last visible tank. Follow the same eye throughout the arc,
  // including the wait for a manual restart. Keep live game state intact.
  radar(p: Pilot): Pilot {
    if (alive(p) || this.owner !== p.id || !this.last) return p
    const { from, yaw } = this.last
    const descent = this.launch?.duration ? Math.max(0, (2 * this.launch.time) / this.launch.duration - 1) : 0
    const offset = this.eyeHeight + (EYE_HEIGHT - this.eyeHeight) * descent * descent
    return { ...p, x: from.x, y: Math.max(0, from.y - offset), z: from.z, yaw }
  }
  sample(p: Pilot, arena: Arena, dt: number, enabled: boolean, reduced = false) {
    const pose = cockpit(p, arena)
    if (!enabled || this.owner !== p.id) {
      this.last = this.launch = undefined
      this.owner = p.id
    }
    if (!enabled) return pose
    if (alive(p)) {
      this.last = pose
      this.eyeHeight = pose.from.y - p.y
      this.velocity.x = p.vx
      this.velocity.z = p.vz
      this.launch = undefined
      return pose
    }
    // Don't launch a second time on repeated defeat packets or on
    // entering an observer view of someone who was already out.
    if (!this.last) return pose
    if (reduced) return this.last
    if (!this.launch) {
      // Share the server's delay. For a ballistic arc with period T the
      // apex is gT²/8. Cap the height without shortening a long countdown.
      const duration = arena.catalog.physics.respawn
      const peak = Math.min(49, (arena.map.gravity * duration * duration) / 8)
      this.launch = { origin: this.last.from.y, time: 0, duration, peak, clocked: p.respawn > 0 }
    }
    const path = this.launch
    const prev = this.last
    if (path.time >= path.duration) return prev
    // Interpolate between match snapshots. Catch up after a long stall
    // and stop on the first frame that permits a manual restart.
    const elapsed = path.clocked ? path.duration - p.respawn : 0
    const t = Math.min(path.duration, Math.max(path.time + dt, elapsed))
    const step = t - path.time
    path.time = t
    const u = t / path.duration
    const y = path.origin + 4 * path.peak * u * (1 - u)
    const [width, depth] = arena.map.size
    const next = {
      x: clamp(prev.from.x + this.velocity.x * step, -width / 2 + 0.2, width / 2 - 0.2),
      y,
      z: clamp(prev.from.z + this.velocity.z * step, -depth / 2 + 0.2, depth / 2 - 0.2),
    }
    // Clip lateral travel at a wall. Catch the descending eye on a roof,
    // ramp or ground instead of moving through a ceiling on the way down.
    if (!clear(arena.map, next, 0.08, 0.08)) {
      next.x = prev.from.x
      next.z = prev.from.z
    }
    if (u > 0.5) {
      const floor = support(arena.map, { ...next, y: Math.max(prev.from.y, y) - EYE_HEIGHT }) + EYE_HEIGHT
      const descent = 2 * u - 1
      // End on the surface below the camera even after an airborne loss.
      next.y = Math.max(floor, y + (floor - path.origin) * descent * descent)
    }
    this.last = { ...prev, from: next }
    return this.last
  }
}
