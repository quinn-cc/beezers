import type { EventKind, GameEvent, Pilot, Frame, Arena } from '../shared/types.js'
import { allied } from '../shared/types.js'
import { clamp, dist } from '../shared/geometry.js'
import { aimPoint } from '../shared/vision.js'
import { traceSound, type Arrival } from './propagation.js'
import { spaceAt } from './acoustics.js'
import type { Catalog, Defeat, FlagSound } from '../shared/content.js'
import type { Cue } from '../shared/samples.js'
export type { Cue }
export const cueNames: Record<Cue, string> = {
  fire: 'Shot',
  jump: 'Jump',
  land: 'Landing',
  hit: 'Impact',
  blast: 'Explosion',
  ricochet: 'Ricochet',
  laser: 'Laser',
  wave: 'Shock wave',
  identify: 'Identify',
  lock: 'Incoming lock',
  pickup: 'Flag pickup',
  drop: 'Flag drop',
  take: 'Team flag taken',
  score: 'Capture',
  warp: 'Teleporter',
  spawn: 'Respawn',
  chat: 'Message',
  hunt: 'Target found',
  flap: 'Wings',
  missile: 'Guided shot',
  thief: 'Steal',
  roller: 'Contact',
  alert: 'Home flag alert',
  lost: 'Capture against you',
  teamchat: 'Team message',
  privatechat: 'Direct message',
  friendly: 'Friendly knockout',
  reflection: 'Lift pad',
  phantom: 'Phase change',
  burrow: 'Burrow',
  spree1: 'Streak · 3',
  spree2: 'Streak · 5',
  spree3: 'Streak · 7',
  spree4: 'Streak · 10',
}
// Keep the existing beam sound continuously audible through a melt. Replaying
// the beam from the victim on each reflected path creates a second attack.
export const defeatCues: Record<Defeat, Cue | undefined> = {
  blast: 'blast',
  mushroom: 'blast',
  fracture: 'roller',
  incinerate: 'wave',
  melt: undefined,
}
const events: Partial<Record<EventKind, Cue>> = {
  fire: 'fire',
  launch: 'jump',
  dash: 'jump',
  land: 'land',
  bounce: 'ricochet',
  spark: 'hit',
  wave: 'wave',
  block: 'hit',
  grab: 'pickup',
  heal: 'pickup',
  squall: 'pickup',
  drop: 'drop',
  clean: 'drop',
  take: 'take',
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
    case 'sink':
      return audio?.sink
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
  const mine = e.who === self.id
  const global = e.kind === 'take' || e.kind === 'score' || e.kind === 'charge'
  // 'take' names the stolen banner, not the carrier's team. 'score'
  // carries the scoring team in team and the captured banner in info.
  // Use true allegiances even if a radar or paint disguise is active.
  if (global && !mine) {
    const involved =
      e.kind === 'take'
        ? e.team === self.team || (!!actor && allied(self, actor, arena.rules.mode))
        : e.team === self.team || (e.kind === 'score' && e.info === self.team)
    if (!involved) return
  }
  if (e.kind === 'return' && !mine && e.team !== self.team) return
  if (!mine && (e.kind === 'identify' || e.kind === 'spawn' || e.kind === 'clean')) return
  // Also play cleanly against older hosts that announce the automatic release.
  if ((e.kind === 'drop' || e.kind === 'clean') && actor?.hp === 0) return
  let cue = cueFor(e, arena.catalog)
  if (e.kind === 'take' && e.team === self.team) cue = 'alert'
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
  let volume = global || mine ? 1 : clamp(1 - dist(e, self) / 220, 0, 1) ** 2 * 0.56
  if (e.kind === 'land') volume *= clamp((e.value ?? 19) / 19, 0.42, 1.11)
  if (e.kind === 'hit') volume *= 0.62
  if (e.kind === 'spark') volume *= 0.33
  if (e.kind === 'warp') volume *= e.value ?? 1
  // A lower register separates the heat tail from the expanding front,
  // using just the installed shock recording.
  const burn = e.kind === 'blast' && e.defeat === 'incinerate'
  if (burn) volume *= 0.84
  if (volume < 0.027) return
  const pan =
    mine || global
      ? 0
      : clamp(((e.x - self.x) * Math.cos(self.yaw) + (e.z - self.z) * Math.sin(self.yaw)) / 28, -1, 1)
  const internal = mine && e.kind !== 'bounce' && e.kind !== 'spark'
  const playback: Playback = {
    cue,
    volume,
    pan,
    rate: burn ? 0.59 : e.kind === 'blast' && e.defeat === 'mushroom' ? 0.73 : 1,
    space: internal || global ? -1 : spaceAt(e, arena),
  }
  const event = flagSounds[e.kind]
  const sample = event && e.info && arena.catalog.sounds?.[e.info]?.[event]
  if (sample) playback.sample = sample
  if (
    reflections &&
    !global &&
    cue !== 'friendly' &&
    ['fire', 'blast', 'wave', 'bounce', 'spark', 'land', 'jump', 'launch', 'warp', 'block'].includes(e.kind)
  ) {
    const ear = aimPoint(self, arena)
    const y =
      e.y +
      (e.kind === 'blast' ? 1.23 : e.kind === 'fire' || e.kind === 'bounce' || e.kind === 'spark' ? 0 : 0.61)
    const source = { x: e.x, y, z: e.z }
    playback.rays = traceSound(arena.map, source, ear, self.yaw, internal)
  }
  return playback
}
