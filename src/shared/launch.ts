import type { ShotMod } from './content.js'
import { pairKey } from './flag-pairs.js'
import { angleTo, cast, clamp, DEG, dist, lerpPos, wrap } from './geometry.js'
import { insideCover, tickDown } from './motion.js'
import { flight } from './shots.js'
import {
  alive,
  DT,
  position,
  type Arena,
  type Pilot,
  type Position,
  type Shot,
  type ViewPose,
} from './types.js'
import { shotOrigin } from './vision.js'

// Own Team Geno changes the ammunition at launch. The objective remains
// a real team flag for scoring, ownership, transfers, drops and returns.
export function ownTeamGeno(p: Pick<Pilot, 'team' | 'teamFlag'>, arena: Arena) {
  return (
    !!p.teamFlag &&
    p.teamFlag === p.team &&
    arena.rules.mode === 'capture' &&
    !!arena.map.plugins?.includes('own-team-geno') &&
    !!arena.catalog.flags.genocide?.shot.teamCascade
  )
}

export function shotFlag(p: Pilot, arena: Arena) {
  if (!ownTeamGeno(p, arena)) return p.flag
  if (!p.flag || p.flag === 'genocide') return 'genocide'
  return pairKey(p.flag, 'genocide')
}

// A flag can have its own slot count. Preserve the cooldowns of shared
// slots when equipping, transferring or dropping the flag.
export function fitShotSlots(p: Pilot, arena: Arena) {
  const { catalog } = arena
  const count = catalog.flags[shotFlag(p, arena)]?.shot.slots ?? catalog.physics.slots
  if (count === p.slots.length) return
  p.slots = Array.from({ length: count }, (_, i) => p.slots[i] ?? 0)
  p.cooldown = Math.min(...p.slots)
}

// Run this clock on owned slots only. A presentation copy must never consume
// a shot on an incoming frame or change a replay.
export function advanceReload(p: Pilot) {
  for (let i = 0; i < p.slots.length; i++) p.slots[i] = tickDown(p.slots[i])
  p.cooldown = Math.min(...p.slots)
  p.fired = Math.min(10, p.fired + DT)
}

// Ability and mod mines share the projectile budget with regular shots.
export function hasShotCapacity(p: Pilot, shots: readonly Shot[], count = 1) {
  if (shots.length + count > 420) return false
  let own = 0
  for (const shot of shots) if (shot.owner === p.id && ++own + count > 30) return false
  return true
}

const activeShots = (m: ShotMod) => (m.kind === 'beam' ? 0 : (m.count ?? 1))

export function readySlot(p: Pilot, arena: Arena, shots: readonly Shot[]) {
  if (!alive(p) || p.cooldown > 0) return -1
  const flag = arena.catalog.flags[shotFlag(p, arena)]
  // The wire carries shot age rounded to the nearest millisecond.
  if (p.fired + 0.00051 < (flag?.shot.interval ?? 0)) return -1
  if ((p.boost > 0 && flag?.motion.phaseDash) || insideCover(p, arena)) return -1
  // Reserve the whole volley before charging the trigger. Beams resolve
  // immediately and leave no active projectile in the next frame.
  const needed = flag?.weapons
    ? activeShots(flag.weapons[0].shot) + activeShots(flag.weapons[1].shot)
    : flag && activeShots(flag.shot)
  if (!hasShotCapacity(p, shots, needed || 1)) return -1
  return p.slots.findIndex((time) => time <= 0)
}

export function spendSlot(p: Pilot, slot: number, reload: number) {
  p.reload = reload
  p.slots[slot] = reload
  p.cooldown = Math.min(...p.slots)
  p.fired = 0
  p.protected = 0
}

export function launchPlan(p: Pilot, arena: Arena, view?: ViewPose, flag = shotFlag(p, arena)) {
  const mod = arena.catalog.flags[flag]?.shot ?? {}
  const fixed = mod.kind === 'wave' || mod.kind === 'pod'
  const { eye, tip, ahead, yaw, pitch } = shotOrigin(p, arena, view)
  const wall = fixed ? null : cast(arena.map, eye, tip, 0.09, mod.through || p.zoned ? 'boundary' : 'shot')
  const from = fixed ? position(p) : wall ? lerpPos(eye, tip, wall.t) : tip
  const reload = arena.catalog.physics.reload * (mod.cooldown ?? 1)
  return { flag, mod, fixed, eye, from, ahead, yaw, pitch, reload, count: mod.count ?? 1 }
}

// Incompatible weapon shapes still share one input, aim, shot slot and
// ammunition cost. The host and the predicting client use identical indices.
export function volley(p: Pilot, arena: Arena, view?: ViewPose) {
  const flag = shotFlag(p, arena)
  const combo = arena.catalog.flags[flag]
  const plans = combo?.weapons
    ? combo.weapons.map((f) => launchPlan(p, arena, view, f.id))
    : [launchPlan(p, arena, view, flag)]
  return { flag, plans, reload: arena.catalog.physics.reload * (combo?.shot.cooldown ?? 1) }
}

export function pelletOffset(m: ShotMod, i: number) {
  const count = m.count ?? 1
  return count === 1 ? 0 : (m.spread ?? 0) * DEG * (i / (m.spread === 360 ? count : count - 1) - 0.5)
}

export function turnFlight(q: ViewPose, target: Position, step: number) {
  const delta = wrap(angleTo(q, target) - q.yaw)
  const pitch = Math.atan2(target.y - q.y, dist(q, target))
  q.yaw = wrap(q.yaw + clamp(delta, -step, step))
  q.pitch += clamp(pitch - q.pitch, -step, step)
}

export function projectile(
  p: Pilot,
  arena: Arena,
  id: number,
  from: Position,
  yaw: number,
  pitch: number,
  m: ShotMod,
  flag: string,
): Shot {
  const q: Shot = {
    ...position(from),
    id,
    owner: p.id,
    zoned: p.zoned || undefined,
    team: p.team,
    flag,
    ...flight(arena.catalog.physics, m, arena.rules.ricochet),
    yaw,
    pitch,
    gateCd: 0,
  }
  if (q.zoned) q.bounces = 0
  return q
}
