import { CaptureRules } from './capture-rules.js'
import { randomSeed } from '../shared/geometry.js'
import {
  position,
  type Arena,
  type Frame,
  type GameEvent,
  type Pickup,
  type Pilot,
  type Position,
} from '../shared/types.js'
import type { Catalog, Rules } from '../shared/content.js'

export class State implements Arena {
  announce?: (message: string, opponentsOf?: string) => void
  tell?: (pilot: string, message: string) => void
  readonly capture?: CaptureRules
  readonly map
  readonly random
  readonly pickupRandom
  serial = 0
  readonly frame: Frame<Pickup & { flag: string }> = {
    tick: 0,
    stage: 'ready',
    remaining: 0,
    round: 0,
    winner: '',
    scores: {},
    pilots: [],
    shots: [],
    pickups: [],
    teamFlags: [],
    echoes: [],
    events: [],
  }
  constructor(
    readonly catalog: Catalog,
    readonly rules: Rules,
    seed: number,
  ) {
    this.map = catalog.maps[rules.map]
    if (
      rules.mode === 'capture' &&
      this.map.plugins?.some((id) => id === 'duel-flags' || id === 'capture-bonus')
    )
      this.capture = new CaptureRules(this)
    this.random = randomSeed(seed)
    // A difficult landing search must not change shot rolls or bot decisions.
    this.pickupRandom = randomSeed(seed ^ 0x70616473)
  }
  choose<T>(a: readonly T[]) {
    return a[Math.floor(this.random() * a.length)]
  }
  player(id: string) {
    return this.frame.pilots.find((p) => p.id === id)
  }
  base(p: Pilot) {
    return this.map.bases[this.rules.teams.indexOf(p.team)]
  }
  emit(kind: GameEvent['kind'], p: Position, who: string, more: Partial<GameEvent> = {}) {
    // A burst of shots can fill the effect queue in one broadcast. Keep a
    // capture and each tank's explosion together, even in a full room.
    if (this.frame.events.length >= 256) {
      if (kind !== 'score' && kind !== 'blast') return
      const replace = this.frame.events.findIndex((e) => e.kind !== 'score' && e.kind !== 'blast')
      if (replace < 0) return
      this.frame.events.splice(replace, 1)
    }
    const event = { kind, ...position(p), who, ...more }
    this.frame.events.push(event)
    return event
  }
  // Snapshot the name now. A driver can leave or change flags before the
  // next broadcast. Keep the report independent of spatial effects and audio.
  report(p: Pilot, action: string, by?: Pick<Pilot, 'name' | 'team'>) {
    const reports = (this.frame.reports ??= [])
    if (reports.length >= 256) return
    const report = { team: p.team, nameLength: p.name.length, text: p.name + ' ' + action }
    if (by)
      reports.push({
        ...report,
        text: report.text + ' ' + by.name,
        by: { team: by.team, nameLength: by.name.length },
      })
    else reports.push(report)
  }
  heal(p: Pilot, amount = 1) {
    if (p.hp <= 0 || p.hp >= this.catalog.physics.health) return
    p.hp = Math.min(p.hp + amount, this.catalog.physics.health)
    this.emit('heal', p, p.id)
  }
}
