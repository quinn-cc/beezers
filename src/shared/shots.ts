import type { Catalog, Physics, ShotMod } from './content.js'
import { HZ, paletteFor, SHOT_RADIUS, type Pilot } from './types.js'
import { wrap } from './geometry.js'

// A proximity cascade is resolved once, on a whole simulation tick. Both
// the expanding dust and the refracted air reach the event radius then.
export const cascadeTicks = Math.round(0.18 * HZ)
export const cascadeTime = cascadeTicks / HZ
export function cascadeProgress(seconds: number) {
  const t = Math.max(0, Math.min(1, seconds / cascadeTime))
  return t * (2 - t)
}

// No runtime lookups by flag name, display code, or team slot. Defaults here
// are properties of the drawing primitive. The same shot may use any paint.
export const shotStyle = (m?: ShotMod) => m?.visual ?? plain
const plain: NonNullable<ShotMod['visual']> = Object.freeze({})

export function shotTint(c: Catalog, team: string, flag: string) {
  const f = c.flags[flag]
  const tint = f?.shot.visual?.tint
  if (tint === 'paint') return paletteFor(c, team).body
  if (!tint || tint === 'team') return paletteFor(c, team).hud
  return tint === 'flag' ? f.color : tint
}
// Negative counts stay finite over the wire and change on every bank so
// interpolation and trails can detect turns between successive snapshots.
export const unlimitedBounces = -1
export function rebounds(m: ShotMod | undefined, enabled: boolean) {
  return m?.bounces ?? (enabled ? (m?.reflectionLimit ?? unlimitedBounces) : 0)
}
export function onRadar(c: Catalog, flag: string, owner: string, viewer: string, reveal?: boolean) {
  return owner === viewer || !!reveal || !c.flags[flag]?.shot.silent
}
// The same blueprint determines launch state on the host and the visual
// lifetime on a browser that receives the event before the next snapshot.
export function armingDelay(m: ShotMod) {
  return m.armingDelay ?? 0.52
}
export function areaRadius(m?: ShotMod, kind = m?.kind) {
  return m?.radius ?? (kind === 'pod' ? 5.5 : 12)
}
export function waveRadius(start: number, end: number, elapsed: number, life: number) {
  return start + (end - start) * Math.max(0, Math.min(1, elapsed / life))
}
export function areaLife(m?: ShotMod) {
  return m?.areaLife ?? (m?.kind === 'pod' ? 9 : 0.36)
}
// Shots and flying abilities inherit the drive vector in the same frame.
// On slopes, drive follows the sight line. Only opted-in effects inherit
// free vertical motion from jumping or falling.
export function inheritLaunch(
  q: { speed: number; yaw: number; pitch: number },
  p: Pick<Pilot, 'vx' | 'vy' | 'vz' | 'grounded'>,
  vertical = false,
) {
  if (p.vx || p.vz) {
    const s = Math.sin(q.yaw),
      c = Math.cos(q.yaw)
    const along = p.vx * s - p.vz * c,
      side = p.vx * c + p.vz * s
    const axial = q.speed + along / Math.max(0.25, Math.cos(q.pitch))
    const cross = p.grounded && Math.abs(side) < 0.38 ? 0 : side
    q.speed = Math.hypot(axial, cross)
    if (cross || axial < 0) {
      q.yaw = wrap(q.yaw + Math.atan2(cross, axial * Math.cos(q.pitch)))
      q.pitch = Math.atan2(axial * Math.sin(q.pitch), Math.hypot(axial * Math.cos(q.pitch), cross))
    }
  }
  if (vertical && p.vy) {
    const flat = q.speed * Math.cos(q.pitch)
    const rise = q.speed * Math.sin(q.pitch) + p.vy
    q.speed = Math.hypot(flat, rise)
    q.pitch = Math.atan2(rise, flat)
  }
}

export function flight(physics: Physics, m: ShotMod, ricochet: boolean) {
  const kind = m.kind ?? 'bolt'
  const fixed = kind === 'pod' || kind === 'wave'
  const speed = fixed ? 0 : physics.shotSpeed * (m.speed ?? 1)
  const life = fixed ? areaLife(m) : (physics.shotRange * (m.range ?? 1)) / speed
  return {
    kind,
    speed,
    life,
    maxLife: life,
    radius:
      kind === 'wave' ? (m.startRadius ?? 0) : kind === 'pod' ? 0.56 : (physics.shotRadius ?? SHOT_RADIUS),
    bounces: fixed ? 0 : rebounds(m, ricochet),
  }
}
