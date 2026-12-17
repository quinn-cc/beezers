import { resolveTriggers, type Trigger } from '../shared/mod-effects.js'
import type { MotionEvents } from '../shared/motion.js'
import { alive, HZ, type Pilot } from '../shared/types.js'
import type { Match } from './match.js'

// Only the server can produce these events. A new round resets cooldowns,
// while switching flags or respawning cannot bypass a pilot's timer.
export function gameplayMods(match: Match) {
  const { triggers, scripts } = resolveTriggers(match.catalog.extensions, match.rules.modSettings)
  if (!triggers.length && !scripts.length) return
  const ready = new WeakMap<Pilot, Map<string, { round: number; tick: number }>>()
  return (p: Pilot, movement: MotionEvents, pickup: boolean) => {
    if (!(pickup || movement.land || movement.jump || movement.dash || movement.warp)) return
    const { round, tick } = match.frame
    const emit = (t: Trigger) => {
      if (!alive(p)) return
      const key = t.on + '/' + t.effect
      let cooldowns = ready.get(p)
      if (!cooldowns) {
        cooldowns = new Map()
        ready.set(p, cooldowns)
      }
      const next = cooldowns.get(key)
      if (next?.round === round && tick < next.tick) return
      cooldowns.set(key, { round, tick: tick + Math.ceil(t.cooldown * HZ) })
      switch (t.effect) {
        case 'pulse':
          p.protected = 0
          match.combat.pulse(p, t.radius)
          break
        case 'mine':
          p.protected = 0
          match.combat.mine(p)
          break
        case 'decoy':
          match.combat.decoy(p, t.duration)
          break
        case 'surge':
          p.surge = Math.max(p.surge, t.duration)
          break
        case 'repair':
          match.heal(p)
          break
      }
    }
    const fired = (on: Trigger['on']) => (on === 'pickup' ? pickup : !!movement[on])
    for (const t of triggers) if (fired(t.on) && (t.on !== 'land' || movement.land! >= t.minImpact)) emit(t)
    for (const { handlers, settings } of scripts)
      for (const [on, handler] of handlers)
        if (fired(on) && alive(p))
          handler({
            pilot: p,
            gravity: match.map.gravity,
            speed: match.catalog.physics.speed,
            jump: match.catalog.physics.jump,
            impact: on === 'land' ? movement.land! : 0,
            settings,
            emit,
          })
  }
}
