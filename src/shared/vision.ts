import type { Flag } from './content.js'
import { clamp, DEG } from './geometry.js'
import { extents } from './motion.js'
import {
  allied,
  alive,
  EYE_HEIGHT,
  FLAG_RADIUS,
  individual,
  type Arena,
  type Frame,
  type Pilot,
  type Position,
  type ViewPose,
} from './types.js'

type Decoy = Pilot & { echoOf: string }
export function isDecoy(p: Pilot): p is Decoy {
  return 'echoOf' in p
}

// Decoys exist outside the roster. They can't take a flag, change the score
// or receive player input. Use the owner's appearance when drawing them.
export function silhouettes(frame: Frame, viewer?: Pilot, arena?: Arena): Pilot[] {
  if (!frame.echoes.length || (viewer && arena?.catalog.flags[viewer.flag]?.sight.reveal)) return frame.pilots
  const result = frame.pilots.slice()
  for (const e of frame.echoes) {
    const source = frame.pilots.find((p) => p.id === e.owner)
    if (!source || !alive(source) || (viewer && arena && allied(source, viewer, arena.rules.mode))) continue
    const echo: Decoy = {
      ...source,
      id: e.id,
      echoOf: e.owner,
      flag: e.flag,
      x: e.x,
      y: e.y,
      z: e.z,
      yaw: e.yaw,
      vx: 0,
      vy: 0,
      vz: 0,
      spin: 0,
      hidden: 0,
      marked: 0,
      boost: 0,
      teamFlag: '',
      shield: 0,
      protected: 0,
      fired: 0,
    }
    result.push(echo)
  }
  return result
}
export function cloaked(other: Pilot, arena: Arena) {
  if (other.marked || isDecoy(other)) return false
  if (arena.catalog.flags[other.flag]?.sight.cloak === 'always') return true
  if (other.fired < 1) return false
  if (other.hidden) return true
  const cloak = arena.catalog.flags[other.flag]?.sight.cloak
  if (!cloak) return false
  const speed = Math.hypot(other.vx, other.vz)
  return (
    (cloak === 'still' && speed < 0.7) ||
    (cloak === 'fast' && speed > arena.catalog.physics.speed * 0.93) ||
    (cloak === 'air' && !other.grounded)
  )
}
export function visible(viewer: Pilot, other: Pilot, arena: Arena, channel: 'radar' | 'scene') {
  if (!alive(other)) return false
  if (isDecoy(other)) return true
  // A carried objective has its own marker. Its location stays public,
  // while a companion power can conceal the tank or change its paint.
  if (viewer.id === other.id || allied(viewer, other, arena.rules.mode) || other.marked) return true
  if (arena.catalog.flags[viewer.flag]?.sight.reveal) return true
  const sight = arena.catalog.flags[other.flag]?.sight
  if (channel === 'radar') return !sight?.noBlip
  return !cloaked(other, arena)
}

// Paint and radar may each impersonate the observer's team. The real team
// remains the authority for scoring, targeting rules and shot colours.
function apparentTeam(
  viewer: Pilot,
  other: Pilot,
  catalog: Arena['catalog'],
  layer: 'disguise' | 'radarDisguise',
) {
  return viewer.id !== other.id &&
    catalog.flags[other.flag]?.sight[layer] &&
    !other.marked &&
    !catalog.flags[viewer.flag]?.sight.reveal
    ? viewer.team
    : other.team
}
export function sceneTeam(viewer: Pilot, other: Pilot, catalog: Arena['catalog']) {
  return apparentTeam(viewer, other, catalog, 'disguise')
}
export function radarTeam(viewer: Pilot, other: Pilot, catalog: Arena['catalog']) {
  return apparentTeam(viewer, other, catalog, 'radarDisguise')
}
// The HUD and both renderers use a vertical projection. Keep the 60-degree
// horizontal sight through 16:9, then add peripheral view on wider displays.
// Explicit mod lenses retain their vertical field in degrees.
export const referenceAspect = 16 / 9
export const defaultHorizontal = 60
export const binocularHorizontal = 15
const halfTangent = Math.tan(defaultHorizontal * DEG * 0.5)
export function cockpitFov(aspect: number, sight?: Flag['sight']) {
  const frame = aspect > 0 ? Math.min(referenceAspect, aspect) : referenceAspect
  return sight?.fov ?? (2 * Math.atan(halfTangent / frame)) / DEG
}
// The lens and keyboard steering share the requested horizontal angle.
export function cockpitAngle(zoom: number) {
  return zoom === 1 ? defaultHorizontal : Math.round((2 * Math.atan(halfTangent / zoom)) / DEG)
}
export function cockpitZoom(zoom: number, action: 'binoculars' | 'zoomIn' | 'zoomOut' | 'zoomReset') {
  const horizontal = cockpitAngle(zoom)
  const desired =
    action === 'zoomReset'
      ? defaultHorizontal
      : action === 'binoculars'
        ? horizontal <= binocularHorizontal
          ? defaultHorizontal
          : binocularHorizontal
        : clamp(horizontal + (action === 'zoomIn' ? -1 : 1), binocularHorizontal, defaultHorizontal)
  return halfTangent / Math.tan(desired * DEG * 0.5)
}
export function radarRange(span: number, zoom: number, sight?: Flag['sight']) {
  return sight?.radar === 'fog' ? 35 : sight?.radar === 'long' ? span : span * 2 ** (zoom - 2)
}
export function aimPoint(p: Position & Pick<Pilot, 'flag' | 'buried'>, arena: Arena): Position {
  return {
    x: p.x,
    y: p.y - p.buried + EYE_HEIGHT * extents(arena.catalog.flags[p.flag]?.motion).height,
    z: p.z,
  }
}
export function cockpit(p: Pilot & { eyeHeight?: number }, arena: Arena) {
  const from = aimPoint(p, arena)
  if (p.eyeHeight !== undefined) from.y = p.y + p.eyeHeight
  return { from, yaw: p.yaw, pitch: p.pitch, bank: p.bank }
}
export function launchDistance(catalog: Arena['catalog'], flag: string) {
  return extents(catalog.flags[flag]?.motion).radius + 0.1
}
// The world position and projection use one center ray on flat ground
// and on ramps. Scaling length never scales the small clearance at the tip.
export function shotOrigin(p: Pilot, arena: Arena, view?: ViewPose) {
  const { yaw, pitch } = view ?? p
  const from = view ? { x: view.x, y: view.y, z: view.z } : cockpit(p, arena).from
  const ahead = launchDistance(arena.catalog, p.flag)
  const run = Math.cos(pitch) * ahead
  return {
    eye: from,
    ahead,
    yaw,
    pitch,
    tip: {
      x: from.x + Math.sin(yaw) * run,
      y: from.y + Math.sin(pitch) * ahead,
      z: from.z - Math.cos(yaw) * run,
    },
  }
}
function concealedFromIdentify(other: Pilot, arena: Arena) {
  const sight = arena.catalog.flags[other.flag]?.sight
  return sight?.noBlip || sight?.cloak === 'always' || cloaked(other, arena)
}

export function identifiesFlags(viewer: Pilot, arena: Arena) {
  return alive(viewer) && !!arena.catalog.flags[viewer.flag]?.sight.identify
}

export function identifiesCarrier(viewer: Pilot, other: Pilot, arena: Arena) {
  return (
    identifiesFlags(viewer, arena) &&
    visible(viewer, other, arena, 'scene') &&
    (!concealedFromIdentify(other, arena) || !!arena.catalog.flags[viewer.flag]?.sight.reveal)
  )
}

// The forward sight is horizontal. Height and surfaces can block a shot
// without preventing a pilot from identifying or tracking a driver.
export function sightSelection(p: Pilot, frame: Frame, arena: Arena, guide: boolean) {
  const sin = Math.sin(p.yaw),
    cos = Math.cos(p.yaw)
  const reveal = arena.catalog.flags[p.flag]?.sight.reveal
  let target: Pilot | undefined,
    best = Infinity,
    locked = false
  for (const q of silhouettes(frame, p, arena)) {
    if (q.id === p.id || !alive(q)) continue
    const hidden = concealedFromIdentify(q, arena)
    if (hidden && !reveal) continue
    const dx = q.x - p.x,
      dz = q.z - p.z
    const forward = sin * dx - cos * dz
    const d2 = dx * dx + dz * dz
    if (forward <= 0 || d2 >= best) continue
    const side = dx * cos + dz * sin
    const lateral = side * side
    if (lateral >= 0.3 * 0.3 * d2) continue
    const eligible = guide && !hidden && lateral < 0.15 * 0.15 * d2
    if (locked && !eligible) continue
    best = d2
    locked = eligible
    target = q
  }
  return { target, locked }
}
export function identifyTarget(p: Pilot, frame: Frame, arena: Arena, guide = false) {
  return sightSelection(p, frame, arena, guide).target
}
export function grabReach(p: Pilot, arena: Arena) {
  return FLAG_RADIUS + extents(arena.catalog.flags[p.flag]?.motion).radius
}
export function canGrab(p: Pilot, site: Position, arena: Arena) {
  if (!p.grounded || Math.abs(p.y - site.y) >= 0.1) return false
  const reach = grabReach(p, arena)
  return (p.x - site.x) ** 2 + (p.z - site.z) ** 2 < reach * reach
}
export function aimFor(p: Pilot, frame: Frame, arena: Arena) {
  return { ...cockpit(p, arena), target: identifyTarget(p, frame, arena) }
}
export function standings(frame: Frame, arena: Arena) {
  return individual(arena.rules.mode)
    ? frame.pilots
        .map((p) => ({ id: p.id, name: p.name, team: p.team, score: p.points }))
        .sort((a, b) => b.score - a.score)
    : arena.rules.teams
        .map((team) => ({
          id: team,
          team,
          name: arena.catalog.teams[team].name,
          score: frame.scores[team] ?? 0,
        }))
        .sort((a, b) => b.score - a.score)
}

/** For each rival, show your team's captures first and theirs second.
 * The own-team row and spectator rows show totals for and against. */
export function captureRecord(frame: Frame, team: string, viewer?: string) {
  const { captures, scores } = frame
  if (captures && viewer && viewer !== team) {
    return [captures[viewer]?.[team] ?? 0, captures[team]?.[viewer] ?? 0] as const
  }
  let against = 0
  for (const rival in captures) against += captures[rival][team] ?? 0
  return [scores[team] ?? 0, against] as const
}
