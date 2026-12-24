import type { EventKind, GameEvent, Pilot, Frame, Arena } from '../shared/types.js'
import { allied } from '../shared/types.js'
import { clamp } from '../shared/geometry.js'
import { aimPoint } from '../shared/vision.js'
import { audibleGain, panFrom, traceSound, worldGain, type Arrival } from './propagation.js'
import { spaceAt } from './acoustics.js'
import type { Catalog, Defeat, FlagSound } from '../shared/content.js'
import type { Cue } from '../shared/samples.js'
export type { Cue }
export const defeatCues: Record<Defeat, Cue> = {
  blast: 'blast',
  mushroom: 'mushroom',
  fracture: 'roller',
  incinerate: 'wave',
  melt: 'melt',
}
const events: Partial<Record<EventKind, Cue>> = {
  fire: 'fire',
  launch: 'jump',
  dash: 'jump',
  land: 'land',
  bounce: 'ricochet',
  spark: 'hit',
  wave: 'wave',
  grab: 'pickup',
  heal: 'pickup',
  squall: 'pickup',
  drop: 'drop',
  clean: 'drop',
  take: 'pickup',
  return: 'drop',
  score: 'score',
  charge: 'score',
  pass: 'drop',
  warp: 'warp',
  spawn: 'spawn',
  echo: 'warp',
}
// Match the flag-specific cue routes below. Look up the flag on the
// event, since a projectile may outlive its shooter's current loadout.
const flagSounds: Partial<Record<EventKind, FlagSound>> = {
  grab: 'pickup',
  squall: 'pickup',
  launch: 'jump',
  fire: 'fire',
  spark: 'impact',
  wave: 'impact',
}
export function cueFor(e: GameEvent, catalog?: Catalog): Cue | undefined {
  const flag = e.info ? catalog?.flags[e.info] : undefined
  const audio = flag?.audio
  switch (e.kind) {
    case 'blast':
      return defeatCues[e.defeat ?? (e.info === 'contact' ? 'fracture' : 'blast')]
    case 'block':
      // A counterattack identifies its flag. An absorbed hit is still
      // a shield event after the last charge has cleared the hull.
      return e.info ? 'hit' : 'absorb'
    case 'hit':
      // Lethal hits have a matching blast event. In multi-health rooms
      // the launch snapshot also identifies a surviving laser hit.
      if (e.defeat) return
      return e.info !== 'contact' && e.source?.flag && catalog?.flags[e.source.flag]?.shot.defeat === 'melt'
        ? 'melt'
        : 'hit'
    case 'sink':
      return audio?.sink
    case 'door':
      return e.info === 'blocked' ? undefined : 'door'
    case 'warp':
      return audio?.warp ?? 'warp'
    case 'launch':
      return e.info === '@lift' ? 'reflection' : (audio?.jump ?? 'jump')
    case 'fire':
      return audio?.fire ?? (flag?.shot.kind === 'wave' ? 'wave' : 'fire')
    case 'wave':
      return e.shot === undefined || flag?.shot.kind !== 'wave' ? (audio?.impact ?? 'wave') : undefined
    case 'bounce':
      return audio?.bounce ?? 'ricochet'
    case 'spark':
      return audio?.impact ?? 'hit'
    case 'grab':
    case 'squall':
      return audio?.pickup ?? 'pickup'
    case 'identify':
      return e.other ? 'hunt' : 'identify'
    default:
      return events[e.kind]
  }
}

// A take names the flag's side. Only another teammate taking a rival's
// flag earns the team cue. Personal pickups always use the ordinary sound.
function flagPickup(e: GameEvent, self: Pilot, actor: Pilot | undefined, arena: Arena) {
  if (self.id && e.who === self.id) return 'pickup'
  if (!actor || !e.team || e.team === '*' || e.team === actor.team) return
  if (e.team === self.team) return 'alert'
  if (allied(self, actor, arena.rules.mode)) return 'take'
}

export function guidedThreat(viewer: Pilot, frame: Frame, arena: Arena) {
  if (!viewer.hp) return
  let nearest
  let distance = Infinity
  for (const q of frame.shots) {
    if (q.owner === viewer.id || !arena.catalog.flags[q.flag]?.shot.seek) continue
    const owner = frame.pilots.find((p) => p.id === q.owner)
    if (owner?.lock !== viewer.id) continue
    const d = (q.x - viewer.x) ** 2 + (q.y - viewer.y) ** 2 + (q.z - viewer.z) ** 2
    if (d < distance) {
      nearest = q
      distance = d
    }
  }
  return nearest
}
export type Playback = {
  cue: Cue
  sample?: string
  emitter?: string
  /** Spreading loss before the clip's own level or any obstruction. */
  distanceGain?: number
  volume: number
  pan: number
  space: number
  rate: number
  rays?: Arrival[]
}
export function worldCue(
  e: GameEvent,
  self: Pilot,
  actor: Pilot | undefined,
  arena: Arena,
  reflections = true,
): Playback | undefined {
  const mine = !!self.id && e.who === self.id
  const global = e.kind === 'take' || e.kind === 'score' || e.kind === 'charge'
  // A score carries the scoring side in team and the captured flag in info.
  if (!mine && e.team !== self.team && (e.kind === 'charge' || (e.kind === 'score' && e.info !== self.team)))
    return
  if (e.kind === 'return' && !mine && e.team !== self.team) return
  if (!mine && (e.kind === 'identify' || e.kind === 'clean')) return
  // Also play cleanly against older hosts that announce the automatic release.
  if ((e.kind === 'drop' || e.kind === 'clean' || e.kind === 'hit') && actor?.hp === 0) return
  let cue = e.kind === 'take' ? flagPickup(e, self, actor, arena) : cueFor(e, arena.catalog)
  if (e.kind === 'score' && e.info === self.team) cue = 'lost'
  if (
    e.kind === 'blast' &&
    (!e.defeat || e.defeat === 'blast') &&
    e.info !== 'contact' &&
    e.other === self.id &&
    !mine &&
    actor &&
    allied(self, actor, arena.rules.mode)
  )
    cue = 'friendly'
  if (!cue) return
  // A pilot owns a projectile even after it has travelled across the map.
  // Use the actual contact point for its bounce, impact, warp or detonation.
  const remoteShot =
    e.kind === 'bounce' ||
    e.kind === 'spark' ||
    ((e.kind === 'warp' || e.kind === 'wave') && e.shot !== undefined)
  // Each melted hull is a separate source at its impact position, even
  // when the same beam hits multiple tanks or reflects back to its owner.
  const internal = global || (mine && !remoteShot && e.kind !== 'door' && e.kind !== 'wave' && cue !== 'melt')
  const ear = aimPoint(self, arena)
  const height = e.kind === 'blast' ? 1.23 : e.kind === 'fire' || e.kind === 'door' || remoteShot ? 0 : 0.61
  const source = { x: e.x, y: e.y + height, z: e.z }
  const distanceGain = internal ? 1 : worldGain(source, ear)
  let volume = distanceGain
  if (e.kind === 'land') volume *= clamp((e.value ?? 19) / 19, 0.42, 1.11)
  if (e.kind === 'hit') volume *= 0.62
  if (e.kind === 'spark') volume *= 0.33
  if (e.kind === 'warp') volume *= e.value ?? 1
  // A lower register separates the heat tail from the expanding front,
  // using just the same shock recording.
  const burn = e.kind === 'blast' && e.defeat === 'incinerate'
  if (burn) volume *= 0.84
  if (volume < audibleGain) return
  // Predicted and confirmed launches share a request number. A small
  // pitch variation keeps a held burst from repeating the same attack.
  let rate = burn ? 0.59 : e.kind === 'blast' && e.defeat === 'mushroom' ? 0.73 : 1
  if (cue === 'machineGun' && e.kind === 'fire') {
    const shot = e.request || e.shot || 0
    rate = 1 + (Math.imul(shot, 0x9e3779b1) / 0x80000000) * 0.034
  }
  const playback: Playback = {
    cue,
    distanceGain,
    volume,
    pan: internal ? 0 : panFrom(source, ear, self.yaw),
    rate,
    space: internal ? -1 : spaceAt(source, arena),
  }
  if (!internal && e.who) playback.emitter = e.kind + ':' + e.who + ':' + (e.shot ?? '')
  const event = flagSounds[e.kind]
  const sample = event && e.info && arena.catalog.sounds?.[e.info]?.[event]
  if (sample) playback.sample = sample
  if (
    reflections &&
    !global &&
    cue !== 'friendly' &&
    (!internal || ['fire', 'blast', 'land', 'launch', 'dash', 'warp', 'block', 'hit'].includes(e.kind))
  ) {
    playback.rays = traceSound(arena.map, source, ear, self.yaw, internal)
  }
  return playback
}
