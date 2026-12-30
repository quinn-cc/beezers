import { canGrab, grabReach } from '../shared/vision.js'
import { freeFlagSlot } from '../shared/flag-pairs.js'
import { onBase } from '../shared/layout.js'
import { fitShotSlots, ownTeamGeno } from '../shared/launch.js'
import { flightPose, warpHeight, airTime } from '../shared/flag-flight.js'
import type { Point } from '../shared/content.js'
import { cast, dist, distanceTo, lerpPos, support } from '../shared/geometry.js'
import { tickDown } from '../shared/motion.js'
import {
  alive,
  at,
  BEACON_RADIUS,
  canCarryObjective,
  HEIGHT,
  DT,
  HZ,
  type TeamFlag,
  type Pilot,
} from '../shared/types.js'
import type { State } from './state.js'

function teamFlag(team: string, home: Point, floor = 0): TeamFlag {
  return { ...at(home, floor), home, team, owner: '', charged: false, reset: 0, vx: 0, vy: 0, vz: 0 }
}

export class Objectives {
  readonly lifted: TeamFlag[] = []
  private released = new WeakMap<TeamFlag, Pilot>()
  private onPedestal = new WeakSet<Pilot>()
  private away = new WeakSet<TeamFlag>()
  private stolen = new WeakSet<TeamFlag>()
  private crownTicks = 0
  constructor(
    private readonly s: State,
    private readonly eliminateDefender?: (p: Pilot) => void,
  ) {}
  reset() {
    this.lifted.length = 0
    const { rules, map, frame } = this.s
    if (rules.mode === 'capture') frame.captures = {}
    else delete frame.captures
    frame.teamFlags =
      rules.mode === 'capture'
        ? rules.teams.map((t, i) => teamFlag(t, map.bases[i], map.basePlatforms?.[i].floor))
        : rules.mode === 'relay' || rules.mode === 'crown'
          ? [teamFlag('*', map.relay)]
          : []
    this.crownTicks = 0
  }
  lift() {
    for (const b of this.s.frame.teamFlags) this.home(b)
    this.lifted.push(...this.s.frame.teamFlags.splice(0))
  }
  resetMatching(matches: (flag: TeamFlag) => boolean) {
    const { frame, rules } = this.s
    const selected = [...frame.teamFlags, ...this.lifted].filter(matches)
    for (const flag of selected) {
      const prior = this.s.player(flag.owner)
      this.home(flag)
      if (prior) this.released.set(flag, prior)
      const index = this.lifted.indexOf(flag)
      if (index !== -1) frame.teamFlags.push(...this.lifted.splice(index, 1))
    }
    frame.teamFlags.sort((a, b) => rules.teams.indexOf(a.team) - rules.teams.indexOf(b.team))
    return selected.length
  }
  canCarry(p: Pilot) {
    return canCarryObjective(p.team, this.s.rules.mode)
  }
  assign(b: TeamFlag, p: Pilot) {
    if (!this.canCarry(p) || (b.owner !== p.id && (p.teamFlag || !freeFlagSlot(p, this.s)))) return
    this.home(b)
    this.carry(b, p)
  }
  spawned(p: Pilot) {
    // A base spawn can put the hull directly over its own flag. Leave
    // the player's slot free until they deliberately cross it again.
    const own = this.s.frame.teamFlags.find((b) => b.team === p.team)
    if (own && !own.owner && !own.reset && canGrab(p, own, this.s)) this.onPedestal.add(p)
    else this.onPedestal.delete(p)
  }
  private label(b: TeamFlag) {
    if (b.team === '*') return this.s.rules.mode === 'relay' ? 'the baton' : 'the crown'
    return this.s.catalog.teams[b.team].name + ' flag'
  }
  private carry(b: TeamFlag, p: Pilot) {
    this.released.delete(b)
    if (b.team !== '*') {
      if (b.team !== p.team) this.stolen.add(b)
      else if (this.stolen.delete(b)) p.assists++
    }
    b.owner = p.id
    b.reset = b.vx = b.vy = b.vz = 0
    p.teamFlag = b.team
    this.s.capture?.grabbed(b, p)
    if (ownTeamGeno(p, this.s)) {
      fitShotSlots(p, this.s)
      this.s.announce?.('Watch out! ' + p.name + ' is packing genocide!', p.team)
    }
    p.protected = 0
    this.crownTicks = 0
    this.s.report(p, 'grabbed ' + this.label(b))
    this.s.emit('take', p, p.id, { team: b.team })
  }
  home(b: TeamFlag) {
    const prior = this.s.player(b.owner)
    if (prior) this.detach(prior)
    this.released.delete(b)
    this.away.delete(b)
    this.stolen.delete(b)
    delete b.flight
    Object.assign(
      b,
      teamFlag(b.team, b.home, this.s.map.basePlatforms?.[this.s.rules.teams.indexOf(b.team)]?.floor),
    )
  }
  private detach(p: Pilot) {
    const geno = ownTeamGeno(p, this.s)
    p.teamFlag = ''
    if (geno) fitShotSlots(p, this.s)
  }
  transfer(from: Pilot, to: Pilot) {
    const b = this.s.frame.teamFlags.find((b) => b.owner === from.id)
    if (!b || to.teamFlag || !freeFlagSlot(to, this.s) || !this.canCarry(to)) return false
    this.detach(from)
    from.handoff = 0.85
    this.carry(b, to)
    return true
  }
  release(p: Pilot, pass = false) {
    if (!p.teamFlag) return
    const b = this.s.frame.teamFlags.find((b) => b.owner === p.id)
    this.detach(p)
    p.handoff = 0.85
    if (!b) return
    this.crownTicks = 0
    if (!pass) this.released.set(b, p)
    b.owner = ''
    b.x = p.x
    b.z = p.z
    b.y = p.y + 1
    b.vx = pass ? Math.sin(p.yaw) * 24 : 0
    b.vz = pass ? -Math.cos(p.yaw) * 24 : 0
    b.vy = pass ? Math.min(8.3, this.s.map.gravity * 0.36) : 1.8
    if (!pass && b.team !== '*') {
      b.y = p.y + HEIGHT
      b.vy = 0
      b.flight = {
        path: 'drop',
        start: this.s.frame.tick,
        launch: b.y,
        landing: support(this.s.map, p),
        altitude: warpHeight,
      }
    }
    b.reset = this.s.catalog.physics.returnTime
    this.s.report(p, (pass ? 'passed ' : 'dropped ') + this.label(b))
    if (p.hp) this.s.emit(pass ? 'pass' : 'drop', b, p.id, { team: b.team })
  }
  private moveDropped(b: TeamFlag) {
    const { map } = this.s
    b.reset = tickDown(b.reset)
    if (!b.reset) {
      this.s.emit('return', b, '', { team: b.team })
      this.home(b)
      return
    }
    if (b.flight) {
      b.y = flightPose(b.flight, map.gravity, this.s.frame.tick).y
      if ((this.s.frame.tick - b.flight.start) / HZ >= airTime(map.gravity, b.flight.altitude))
        delete b.flight
      return
    }
    if (!b.vx && !b.vy && !b.vz) return
    b.vy -= map.gravity * DT
    const next = { x: b.x + b.vx * DT, y: b.y + b.vy * DT, z: b.z + b.vz * DT }
    const hit = cast(map, b, next, 0.015)
    if (hit) {
      Object.assign(b, lerpPos(b, next, Math.max(0, hit.t - 0.03)))
      if (hit.ny > 0.5) {
        b.y = support(map, b)
        b.vx = b.vy = b.vz = 0
      } else {
        b.x += hit.nx * 0.05
        b.z += hit.nz * 0.05
        b.vx = b.vz = 0
        b.vy = -1
      }
    } else Object.assign(b, next)
  }
  update() {
    const { frame, rules, map } = this.s
    for (const b of frame.teamFlags) {
      if (!b.owner && b.reset > 0) this.moveDropped(b)
      if (!b.owner) {
        const previous = this.released.get(b)
        const neutral = b.team === '*'
        if (
          previous &&
          (!alive(previous) || dist(previous, b) > (neutral ? 2.66 : grabReach(previous, this.s)) + 0.05)
        )
          this.released.delete(b)
        if (b.flight) continue
        for (const p of frame.pilots) {
          if (!this.canCarry(p)) continue
          if (p.team === b.team && this.onPedestal.has(p)) {
            if (!b.reset && !p.teamFlag && freeFlagSlot(p, this.s) && canGrab(p, b, this.s)) continue
            this.onPedestal.delete(p)
          }
          if (
            !alive(p) ||
            p.handoff > 0 ||
            this.released.get(b) === p ||
            (neutral ? dist(p, b) > 2.66 || p.y > b.y + 1.1 || p.y + 2.7 < b.y : !canGrab(p, b, this.s))
          )
            continue
          if (p.teamFlag || !freeFlagSlot(p, this.s) || (p.bot && p.team === b.team && !b.reset)) continue
          this.carry(b, p)
          break
        }
      }
      if (!b.owner) continue
      const p = this.s.player(b.owner)
      if (!p || !alive(p)) {
        this.home(b)
        continue
      }
      b.x = p.x
      b.y = p.y
      b.z = p.z
      if (rules.mode === 'crown') {
        if (++this.crownTicks >= HZ) {
          this.crownTicks = 0
          p.points++
        }
        continue
      }
      if (rules.mode === 'relay' && !b.charged) {
        if (map.beacons.some((a) => distanceTo(p, a) <= BEACON_RADIUS && p.y < 5)) {
          b.charged = true
          this.s.emit('charge', p, p.id, { team: p.team })
        }
        continue
      }
      if (!p.grounded) continue
      if (b.team !== '*' && !onBase(map, rules.teams.indexOf(b.team), p)) this.away.add(b)
      if (!onBase(map, rules.teams.indexOf(p.team), p)) continue
      if (b.team === p.team) {
        // Picking up our flag on its pedestal is legal. Only a trip back
        // from outside the base returns it, and never earns a capture.
        if (!this.away.has(b)) continue
        this.home(b)
        this.released.set(b, p)
        this.s.emit('return', p, p.id, { team: b.team })
        continue
      }
      if (frame.captures) {
        this.s.capture?.captured(b, p)
        const row = (frame.captures[p.team] ??= {})
        row[b.team] = (row[b.team] ?? 0) + 1
        // Don't silently pick up the home flag a tick after a delivery.
        const own = frame.teamFlags.find((item) => item.team === p.team)
        if (own && !own.owner && !own.reset && canGrab(p, own, this.s)) this.released.set(own, p)
      }
      this.home(b)
      frame.scores[p.team]++
      p.points++
      this.s.emit('score', p, p.id, { team: p.team, info: b.team })
      if (rules.mode === 'capture' && rules.captureWipe !== false)
        for (const defender of frame.pilots)
          if (defender.team === b.team && alive(defender)) this.eliminateDefender?.(defender)
      this.s.heal(p, 2)
    }
  }
}
