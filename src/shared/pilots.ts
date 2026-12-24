import { initialMotion } from './motion.js'
import type { Pilot, Position } from './types.js'

// Host placements start at one. Zero reserves a team seat without a life,
// a knockout or an active spawn-protection timer.
export function awaitingSpawn(p: Pilot) {
  return p.placement === 0 && !p.hp
}

export function newPilot(
  position: Position,
  id: string,
  name: string,
  team: string,
  model: string,
  bot = false,
): Pilot {
  return {
    ...initialMotion(position),
    id,
    name,
    team,
    model,
    bot,
    hp: 0,
    respawn: 0,
    protected: 0,
    cooldown: 0,
    reload: 0,
    slots: [],
    lock: '',
    queued: false,
    flag: '',
    duration: 0,
    charges: 0,
    shield: 0,
    repair: 0,
    teamFlag: '',
    handoff: 0,
    ramCd: 0,
    fired: 0,
    kills: 0,
    losses: 0,
    teamKills: 0,
    versus: {},
    points: 0,
    assists: 0,
    seq: 0,
    age: 0,
  }
}

// Score is the same net total in the live HUD, full table and observer camera.
// Objective points remain separate so they can still decide the match.
export function pilotScore(p: Pilot) {
  return p.kills - p.losses - p.teamKills + (p.scoreAdjustment ?? 0)
}

export function byScore(a: Pilot, b: Pilot) {
  return (
    pilotScore(b) - pilotScore(a) ||
    b.kills - a.kills ||
    b.points - a.points ||
    a.name.localeCompare(b.name, 'en') ||
    a.id.localeCompare(b.id, 'en')
  )
}
