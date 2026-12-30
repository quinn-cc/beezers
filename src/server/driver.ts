import { cast, dist, inside, lerpPos, travelGate, wrap } from '../shared/geometry.js'
import { hullClear, hullSupport, outline } from '../shared/hull.js'
import { driveTolerance, extents, type DriveSettings } from '../shared/motion.js'
import { DT, HZ, type Arena, type DriverPose, type Pilot, type ViewPose } from '../shared/types.js'
import { aimPoint } from '../shared/vision.js'
import { drivesThrough } from '../shared/flag-pairs.js'

// A late release or two inputs arriving together can change how many steps the
// host spent driving. Accept the driver's actual endpoint. The allowance is
// shared across a run so a constant stream of small edits can't set the speed.
export class DriverTrack {
  readonly life: number
  private placement = -1
  private credit = 0
  private tick = 0
  private states: (DriveSettings & { tick: number })[] = []
  private seen = 0

  constructor(p: Pilot, tick: number) {
    this.life = p.placement ?? 0
    this.released(p, tick)
  }

  // Retain changes, not full snapshots. The driver can only refer to their
  // own recent modifier history and cannot rewind it or choose a flag.
  motion(p: Pilot, tick: number, seen?: number): DriveSettings | undefined {
    const last = this.states[this.states.length - 1]
    if (p.flag !== last.flag || p.teamFlag !== last.teamFlag || !!p.slow !== last.slow) {
      this.states.push({ tick: tick - 1, flag: p.flag, teamFlag: p.teamFlag, slow: !!p.slow })
    }
    if (seen !== undefined) this.seen = Math.max(this.seen, Math.min(tick - 1, seen))
    const cutoff = Math.max(this.seen, tick - 2 * HZ)
    while (this.states.length > 1 && this.states[1].tick <= cutoff) this.states.shift()
    if (seen !== undefined && this.states.length > 1) return this.states[0]
  }

  // A local drop is known immediately, so its old boost can't be claimed
  // again using a delayed snapshot.
  released(p: Pilot, tick: number) {
    this.states = [{ tick, flag: p.flag, teamFlag: p.teamFlag, slow: !!p.slow }]
    this.seen = tick
  }

  accept(p: Pilot, arena: Arena, pose: DriverPose, tick: number) {
    if (pose.placement !== (p.placement ?? 0)) return false
    const speed = Math.max(arena.catalog.physics.speed, Math.hypot(p.vx, p.vz))
    const stride = Math.max(0.1, speed * DT)
    const angle = Math.max(0.01, Math.abs(p.spin) * DT, arena.catalog.physics.turn * DT)
    if (this.placement !== pose.placement) {
      this.placement = pose.placement
      this.credit = 4
      this.tick = tick
    }
    const elapsed = tick - this.tick
    // Only elapsed host time replenishes it. Client timestamps and bursts
    // of commands cannot buy additional travel.
    this.credit = Math.min(7, this.credit + 0.02 * elapsed)
    this.tick = tick
    const distance = Math.hypot(pose.x - p.x, pose.z - p.z)
    const dy = Math.abs(pose.y - p.y)
    const turn = Math.abs(wrap(pose.yaw - p.yaw))
    const tilt = Math.abs(pose.pitch - p.pitch)
    const cost = Math.max(distance / stride, dy / Math.max(stride, Math.abs(p.vy) * DT), turn / angle)
    if (cost <= this.credit + 1e-7 && tilt <= 0.24 && this.clear(p, arena, pose, distance, dy, turn)) {
      this.credit = Math.max(0, this.credit - cost)
      p.x = pose.x
      p.z = pose.z
      p.y = pose.y
      p.yaw = pose.yaw
      // Pitch comes from terrain. Never let a client ratchet it up in place.
      if (tilt < 0.00002) p.pitch = pose.pitch
      return true
    }
    // Refusing an invalid position does not issue a camera placement. Only
    // gameplay events such as a respawn or a scripted warp get to do that.
    return false
  }

  private clear(p: Pilot, arena: Arena, pose: DriverPose, distance: number, dy: number, turn: number) {
    if (distance + dy + turn < 1e-8) return true
    const motion = arena.catalog.flags[p.flag]?.motion
    const hull = outline(pose.yaw, extents(motion))
    const { map } = arena
    if (
      Math.abs(pose.x) + hull.hx > map.size[0] / 2 + 1e-6 ||
      Math.abs(pose.z) + hull.hz > map.size[1] / 2 + 1e-6
    )
      return false
    // Only the host simulation can cross a gate or change floors.
    if (pose.y < 0 || (!p.gateCd && distance > 0.01 && travelGate(map, p, pose, 0))) return false
    if (p.grounded) {
      if (Math.abs(hullSupport(map, pose, hull) - pose.y) > 0.002) return false
    } else if (dy > 0.012) return false
    if (p.zoned || (p.boost && motion?.phaseDash) || p.passingFloor) return distance < 0.08 && dy < 0.012
    if (drivesThrough(motion) && distance < 0.08 && dy < 0.012) return true
    if (!hullClear(map, pose, hull)) return false
    const steps = Math.ceil(Math.max(distance, dy) / 0.2)
    for (let i = 1; i < steps; i++) if (!hullClear(map, lerpPos(p, pose, i / steps), hull)) return false
    return true
  }
}

// A trigger can already be in flight when the driver learns that a move
// was refused. If both the endpoint and the sight disagree with the host
// on the same axis, don't spend ammo or open a portal at a different tank.
// A malformed ray alone still falls back to the host's own muzzle.
export function misplacedTrigger(p: Pilot, arena: Arena, pose: DriverPose, view?: ViewPose) {
  const { position, angle } = driveTolerance
  return (
    (dist(pose, p) > position && (!view || dist(view, p) > position)) ||
    (Math.abs(pose.y - p.y) > position && (!view || Math.abs(view.y - aimPoint(p, arena).y) > position)) ||
    (Math.abs(wrap(pose.yaw - p.yaw)) > angle && (!view || Math.abs(wrap(view.yaw - p.yaw)) > angle)) ||
    (Math.abs(pose.pitch - p.pitch) > angle && (!view || Math.abs(view.pitch - p.pitch) > angle))
  )
}

// A driver can pull the trigger between simulation steps. Accept the sight ray
// within the last rendered step only. The host computes the actual tip, sweeps
// the entire gap and derives the velocity, range, spread and flight from rules.
export function launchView(p: Pilot, arena: Arena, view?: ViewPose) {
  if (!view) return
  const eye = aimPoint(p, arena)
  const speed = Math.max(arena.catalog.physics.speed, Math.hypot(p.vx, p.vz))
  const rate = Math.max(arena.catalog.physics.turn, Math.abs(p.spin))
  if (
    Math.hypot(view.x - eye.x, view.z - eye.z) > speed * DT * 2 + 0.04 ||
    Math.abs(view.y - eye.y) > Math.max(0.4, Math.abs(p.vy) * DT * 2 + 0.1) ||
    Math.abs(wrap(view.yaw - p.yaw)) > rate * DT * 2 + 0.0001 ||
    Math.abs(view.pitch - p.pitch) > 0.12 ||
    !inside(arena.map, view) ||
    cast(arena.map, eye, view, 0.09, p.zoned ? 'boundary' : 'shot') ||
    travelGate(arena.map, eye, view, 0)
  )
    return
  return view
}
