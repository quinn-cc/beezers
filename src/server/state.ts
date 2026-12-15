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
  readonly map
  readonly random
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
    banners: [],
    echoes: [],
    events: [],
  }
  constructor(
    readonly catalog: Catalog,
    readonly rules: Rules,
    seed: number,
  ) {
    this.map = catalog.maps[rules.map]
    this.random = randomSeed(seed)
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
    if (this.frame.events.length >= 256) return
    const event = { kind, ...position(p), who, ...more }
    this.frame.events.push(event)
    return event
  }
  heal(p: Pilot, amount = 1) {
    if (p.hp <= 0 || p.hp >= this.catalog.physics.health) return
    p.hp = Math.min(p.hp + amount, this.catalog.physics.health)
    this.emit('heal', p, p.id)
  }
}
