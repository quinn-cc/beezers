import { flightLeg, redirect, surfaceEpsilon, SurfaceProgress } from '../shared/surfaces.js'
import {
  hasShotCapacity,
  launchPlan,
  ownTeamGeno,
  pelletOffset,
  projectile,
  readySlot,
  spendSlot,
  turnFlight,
} from '../shared/launch.js'
import { launchView } from './driver.js'
import { rogue } from '../shared/teams.js'
import { useDoor } from './doors.js'
import { aperture, type Door } from '../shared/door.js'
import type { ShotMod } from '../shared/content.js'
import { angleTo, dist, hitVehicle, strike, lerpPos } from '../shared/geometry.js'
import { extents, relocate, tickDown, unstick } from '../shared/motion.js'
import {
  alive,
  allied,
  DT,
  HZ,
  hasTeam,
  type Combatant,
  type GameEvent,
  position,
  type Pilot,
  type Position,
  type Shot,
  type ViewPose,
} from '../shared/types.js'
import { armingDelay, areaRadius, waveRadius, cascadeTicks, inheritLaunch } from '../shared/shots.js'
import { aimPoint, sightSelection, cloaked } from '../shared/vision.js'
import type { Flags } from './flags.js'
import type { Objectives } from './objectives.js'
import type { State } from './state.js'

// Previous contacts stay on the host. A piercing shot or expanding front may
// meet the same vehicle for several steps, but awards only one hit per pilot.
type RayLine = { from: Position; to: Position; reflected: boolean }
interface BeamPath {
  shot: Shot
  owner: Pilot
  mod: ShotMod
  lines: RayLine[]
  end: number
  packet?: GameEvent
}

// A front is scheduled only after a confirmed knockout. Share a visited
// set across every branch so a shield cannot be hit twice by one chain.
interface Front {
  owner: Pilot
  source: Combatant
  center: Position
  due: number
  reached: Set<string>
  radius: number
  zone: boolean
  defeat?: ShotMod['defeat']
}
function snapshot({ name, team, flag, teamFlag }: Pilot): Combatant {
  return { name, team, flag, teamFlag }
}
function defeatVelocity({ vx, vy, vz }: Pilot): Position | undefined {
  return vx || vy || vz ? { x: vx, y: vy, z: vz } : undefined
}
interface ImpactOptions {
  trigger?: boolean
  contact?: boolean
  origin?: Position
  reached?: Set<string>
  shot?: Shot
  portal?: boolean
  source?: Combatant
}
const sweepLimit = 4
export class Combat {
  private readonly targetReach: number
  private fronts: Front[] = []
  private readonly launches = new WeakMap<Shot, Combatant>()
  private readonly before = new Map<string, Position>()
  private readonly previousDoors = new Map<Pilot, Door>()
  private readonly doorContacts = new WeakMap<Door, Set<Pilot>>()
  private beams = new Map<number, BeamPath>()
  beginStep() {
    this.before.clear()
    this.previousDoors.clear()
    for (const p of this.s.frame.pilots)
      if (alive(p)) {
        this.before.set(p.id, position(p))
        if (p.door) this.previousDoors.set(p, p.door)
      }
  }
  // The same lingering beam strokes as the renderer. Expose just the
  // distinctive hot core's origin, without an owner, power or target.
  *beamOrigins() {
    for (const path of this.beams.values()) {
      if (path.end > this.s.frame.tick && !path.mod.cloaked && path.mod.visual?.core === 'hot')
        yield position(path.lines[0].from)
    }
  }
  private prior(p: Pilot) {
    const prev = this.before.get(p.id)
    return prev && Math.abs(p.x - prev.x) + Math.abs(p.z - prev.z) + Math.abs(p.y - prev.y) < sweepLimit
      ? prev
      : undefined
  }
  private span(q: Shot, m: ShotMod, owner: Pilot, from: Position, reflected: boolean) {
    const to = position(q)
    if (Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) < 0.0001) return
    let path = this.beams.get(q.id)
    if (!path) {
      const seconds = m.visual?.seconds ?? 0.25
      this.beams.set(
        q.id,
        (path = {
          shot: q,
          mod: m,
          owner,
          lines: [],
          end: this.s.frame.tick + Math.ceil(seconds * HZ - 1e-6),
        }),
      )
    }
    path.lines.push({ from, to, reflected })
    // Keep a long chain of reflections inside one packet. Gate crossings
    // have separate endpoints so no connector appears between portals.
    if (path.lines.length <= 2) {
      const e: GameEvent = {
        kind: 'beam',
        ...from,
        team: q.team,
        end: to,
        who: owner.id,
        info: q.flag,
        shot: q.id,
        request: q.request,
      }
      if (this.s.frame.events.length < 256) this.s.frame.events.push(e)
      path.packet = e
    } else if (path.packet) {
      const v = (path.packet.segments ??= [])
      v.push(from.x, from.y, from.z, to.x, to.y, to.z)
    }
  }
  private persistentRays() {
    const { frame, catalog } = this.s
    for (const [id, path] of this.beams) {
      const { shot: q, owner, lines, mod: m } = path
      // Never mutate a published frame on subsequent steps.
      path.packet = undefined
      if (frame.tick >= path.end || !m.pierce || !this.s.player(owner.id)) {
        this.beams.delete(id)
        continue
      }
      const seen = this.touched.get(q)!
      for (const p of frame.pilots) {
        if (seen.has(p.id) || !this.accepts(owner, p, m, true, !!q.zoned)) continue
        const hull = extents(catalog.flags[p.flag]?.motion)
        for (const line of lines) {
          if (p === owner && !line.reflected) continue
          if (!Number.isFinite(strike(line.from, line.to, p, hull, q.radius))) continue
          seen.add(p.id)
          this.impact(owner, p, m, { shot: q })
          break
        }
      }
    }
  }
  private touched = new WeakMap<Shot, Set<string>>()
  private helpers = new Map<string, Map<string, number>>()
  constructor(
    private readonly s: State,
    private readonly flags: Flags,
    private readonly goals: Objectives,
  ) {
    // A segment can touch the largest enabled hull at its previous position.
    // Keep this conservative for tuned and modded flags, including decoys.
    const hulls = Object.values(s.catalog.flags).map((flag) => extents(flag.motion).radius)
    this.targetReach = Math.max(extents().radius, ...hulls) + sweepLimit
  }
  reset() {
    this.fronts = []
    this.helpers.clear()
    this.before.clear()
    this.beams.clear()
    this.s.frame.shots = []
    this.s.frame.echoes = []
  }
  remove(id: string) {
    this.fronts = this.fronts.filter((f) => f.owner.id !== id)
    this.helpers.delete(id)
    this.s.frame.shots = this.s.frame.shots.filter((shot) => shot.owner !== id)
    this.s.frame.echoes = this.s.frame.echoes.filter((e) => e.owner !== id)
  }
  decoy(p: Pilot, life = 3.25) {
    const { frame } = this.s
    frame.echoes = frame.echoes.filter((e) => e.owner !== p.id)
    frame.echoes.push({
      ...position(p),
      id: 'e' + ++this.s.serial,
      owner: p.id,
      flag: p.flag,
      yaw: p.yaw,
      life,
    })
    this.s.emit('echo', p, p.id, { team: p.team })
  }
  private vulnerable(p: Pilot, other: Pilot, self = false, allowFriendly = false) {
    if (!alive(other) || other.protected > 0) return false
    if (p.id === other.id) return self
    if (!allowFriendly && !this.s.rules.friendlyFire && allied(p, other, this.s.rules.mode)) return false
    return !(other.boost && this.s.catalog.flags[other.flag]?.motion.phaseDash)
  }
  private accepts(owner: Pilot, target: Pilot, m: ShotMod, reflected = false, zone = owner.zoned) {
    return (
      (m.crossZone || target.zoned === zone) &&
      this.vulnerable(owner, target, reflected && m.effect !== 'steal', m.allowFriendlyTransfer) &&
      !(m.passCloaked && cloaked(target, this.s))
    )
  }
  private finish(
    owner: Pilot,
    victim: Pilot,
    shooter: Combatant,
    {
      contact = false,
      defeat,
      source,
      radius,
      transfer,
    }: {
      contact?: boolean
      defeat?: ShotMod['defeat']
      source?: Position
      radius?: number
      transfer?: number
    } = {},
  ) {
    const { frame, rules, catalog } = this.s
    const at = position(victim)
    const velocity = defeatVelocity(victim)
    const friendly = allied(owner, victim, rules.mode)
    const teamPoint = rules.mode === 'skirmish' && owner.team !== rogue
    const knockoutPoint = teamPoint || (owner.team === rogue && rules.mode !== 'crown')
    if (friendly && owner !== victim) owner.teamKills++
    owner.versus[victim.id] = (owner.versus[victim.id] ?? 0) + 1
    if (!friendly) {
      owner.kills++
      // Credit the flag that caused the kill, even if the pilot has swapped flags since firing.
      const wager = catalog.flags[shooter.flag]?.shot.wagerPoints
      if (transfer) this.transferPoints(owner, victim, transfer, true)
      else if (wager) this.rollKillScore(owner, wager)
      else if (knockoutPoint) owner.points++
      if (teamPoint) frame.scores[owner.team]++
      if (catalog.flags[owner.flag]?.sticky) this.flags.clear(owner)
      this.helpers.get(victim.id)?.forEach((when, key) => {
        const assist = this.s.player(key)
        if (assist && key !== owner.id && frame.tick - when <= HZ * 6) assist.assists++
      })
    } else if (knockoutPoint) {
      if (owner.points > 0) owner.points--
      if (teamPoint) frame.scores[owner.team] = Math.max(0, frame.scores[owner.team] - 1)
    }
    this.helpers.delete(victim.id)
    victim.losses++
    victim.hp = 0
    victim.lock = ''
    victim.queued = false
    for (const p of frame.pilots) if (p.lock === victim.id) p.lock = ''
    victim.respawn = catalog.physics.respawn
    this.goals.release(victim)
    this.flags.clear(victim, true)
    if (owner === victim) this.s.report(victim, 'caught a ricochet')
    else this.s.report(victim, contact ? 'got run over by' : 'got shot by', shooter)
    this.s.emit('blast', at, victim.id, {
      source: shooter,
      other: owner.id,
      team: victim.team,
      info: contact ? 'contact' : undefined,
      value: radius,
      defeat,
      velocity,
      end: defeat && source ? position(source) : undefined,
    })
  }
  eliminate(p: Pilot, reason: 'moderated' | 'capture' = 'moderated') {
    if (!alive(p)) return
    const at = position(p)
    const velocity = defeatVelocity(p)
    this.helpers.delete(p.id)
    p.hp = 0
    this.goals.release(p)
    this.flags.clear(p, true)
    for (const pilot of this.s.frame.pilots) if (pilot.lock === p.id) pilot.lock = ''
    if (reason !== 'capture') p.losses++
    p.lock = ''
    p.queued = false
    p.respawn = this.s.catalog.physics.respawn
    this.s.report(p, reason === 'capture' ? 'died in the capture' : 'died')
    this.s.emit('blast', at, p.id, { team: p.team, info: reason, velocity })
  }
  private recover(p: Pilot, m: ShotMod) {
    if (!m.recovery) return
    for (let i = 0; i < p.slots.length; i++) p.slots[i] = Math.max(p.slots[i], m.recovery)
    p.reload = m.recovery
    p.cooldown = Math.min(...p.slots)
  }
  private rollKillScore(p: Pilot, points: number) {
    const delta = this.s.random() < 0.5 ? points : -points
    p.points += delta
    // pilotScore already includes +1 for the kill. Replace it with the roll.
    p.scoreAdjustment = (p.scoreAdjustment ?? 0) + delta - 1
    this.s.tell?.(
      p.id,
      delta > 0 ? 'Congrats, +' + delta + ' points!' : 'May the odds be ever in your favor... next time',
    )
  }
  // Only personal totals transfer. A knockout still counts once towards
  // the team score and the two pilots' actual win/loss records.
  private transferPoints(winner: Pilot, loser: Pilot, points: number, lethal: boolean) {
    if (winner === loser || allied(winner, loser, this.s.rules.mode)) return
    const extra = points - Number(lethal)
    winner.scoreAdjustment = (winner.scoreAdjustment ?? 0) + extra
    loser.scoreAdjustment = (loser.scoreAdjustment ?? 0) - extra
    winner.points += points
    loser.points -= points
  }
  private impact(
    owner: Pilot,
    victim: Pilot,
    m: ShotMod,
    { trigger = true, contact = false, origin = owner, reached, shot, portal, source }: ImpactOptions = {},
  ) {
    const { catalog, frame, map } = this.s
    const shotHit = !!shot
    const shooter = source ?? (shot && this.launches.get(shot)) ?? snapshot(owner)
    const defense = catalog.flags[victim.flag]?.chassis
    // The shooter may have dropped or picked up a flag since firing. Resolve the
    // reversal once, without starting a second hit, blast chain or transfer.
    if (
      shotHit &&
      (m.damage ?? 1) > 0 &&
      defense?.returnHit === 'flagCarrier' &&
      owner.id !== victim.id &&
      alive(owner) &&
      (owner.flag || owner.teamFlag || m.transferPoints)
    ) {
      this.s.emit('block', victim, victim.id, { other: owner.id, team: victim.team, info: victim.flag })
      this.s.emit('hit', owner, owner.id, { other: victim.id, team: victim.team, value: owner.hp })
      this.finish(victim, owner, snapshot(victim), { transfer: m.transferPoints })
      return
    }
    // A transfer exchanges the carried power itself, including a live shield.
    if (victim.shield > 0 && m.effect !== 'steal') {
      victim.shield--
      if (!victim.shield) this.flags.clear(victim, true)
      const direction =
        shot && (shot.kind === 'bolt' || shot.kind === 'beam')
          ? {
              x: -Math.sin(shot.yaw) * Math.cos(shot.pitch),
              y: -Math.sin(shot.pitch),
              z: Math.cos(shot.yaw) * Math.cos(shot.pitch),
            }
          : undefined
      this.s.emit('block', victim, victim.id, {
        other: owner.id,
        team: victim.team,
        shot: shot?.id,
        direction,
      })
      return
    }
    switch (m.effect) {
      case 'slow':
        victim.slow = 1.45
        break
      case 'jam':
        victim.jam = 2.25
        break
      case 'mark':
        victim.marked = 6
        break
      case 'push': {
        const angle = angleTo(owner, victim)
        relocate(victim, { vx: Math.sin(angle) * 25, vz: -Math.cos(angle) * 25, vy: 7, grounded: false })
        break
      }
      case 'swap':
        if (alive(owner) && owner.id !== victim.id) {
          const a = position(owner)
          relocate(owner, position(victim))
          relocate(victim, a)
          for (const p of [owner, victim]) {
            p.boost = 0
            p.gateCd = 0.4
            unstick(p, map, catalog.flags[p.flag]?.motion)
            this.s.emit('warp', p, p.id)
          }
        }
        break
      case 'steal':
        if (
          !alive(owner) ||
          owner.id === victim.id ||
          owner.teamFlag ||
          catalog.flags[owner.flag]?.shot.effect !== 'steal'
        )
          break
        if (victim.teamFlag) {
          if (!this.goals.canCarry(owner)) break
          this.flags.clear(owner)
          this.goals.transfer(victim, owner)
          this.recover(owner, m)
        } else if (victim.flag) {
          const stolen = catalog.flags[victim.flag],
            remaining = victim.duration,
            shield = victim.shield,
            charges = victim.charges
          this.flags.clear(victim, false, owner)
          // Refit only once, directly between the two sets of dimensions.
          // Briefly restoring a full-size hull could push it out of a tunnel.
          this.flags.equip(owner, stolen)
          this.flags.transferUses(victim, owner)
          owner.duration = remaining
          owner.shield = shield
          owner.charges = charges
          this.recover(owner, m)
        }
        break
      case 'drain':
        if (owner !== victim) this.s.heal(owner)
        break
    }
    const damage = m.damage ?? 1
    if (!damage) return
    victim.hp = Math.max(0, victim.hp - damage)
    if (m.transferPoints && victim.hp) this.transferPoints(owner, victim, m.transferPoints, false)
    this.s.emit('hit', victim, victim.id, {
      source: shooter,
      info: contact ? 'contact' : undefined,
      other: owner.id,
      value: damage,
      team: owner.team,
      defeat: victim.hp ? undefined : m.defeat,
    })
    if (!allied(owner, victim, this.s.rules.mode)) {
      if (!this.helpers.has(victim.id)) this.helpers.set(victim.id, new Map())
      this.helpers.get(victim.id)!.set(owner.id, frame.tick)
    }
    if (!victim.hp) {
      const radius = m.cascadeRadius
      // A reflected shot can start a chain at the shooter. Capture the
      // impact before finish releases the flag, even on a self-hit.
      if (radius) {
        const seen = reached ?? new Set<string>([owner.id])
        seen.add(victim.id)
        this.fronts.push({
          owner,
          source: shooter,
          center: position(victim),
          zone: victim.zoned,
          radius,
          reached: seen,
          due: frame.tick + cascadeTicks,
          defeat: m.defeat,
        })
      }
      this.finish(owner, victim, shooter, {
        contact,
        defeat: m.defeat,
        source: origin,
        radius,
        transfer: m.transferPoints,
      })
      // Only the original hostile shot counts. A ram, reversal or
      // secondary Genocide casualty cannot take another power flag.
      if (
        (shot || portal) &&
        !allied(owner, victim, this.s.rules.mode) &&
        this.s.capture?.resetOnKill(owner, victim)
      )
        this.flags.clear(owner)
      // Apply once per confirmed hostile KO. Secondary impacts cannot
      // recursively cascade, bypass spawn protection or create another hit
      // on the original target.
      if (
        m.teamCascade &&
        hasTeam(victim.team, this.s.rules.mode) &&
        !allied(owner, victim, this.s.rules.mode)
      ) {
        // Use the launch snapshot. The carrier may have returned the
        // objective before this projectile arrived.
        if (shot?.flag === 'genocide' && ownTeamGeno(shooter, this.s))
          this.s.announce?.('OUCH! ' + victim.name + ' just got nailed by genocide!')
        for (const ally of frame.pilots) {
          if (ally === victim || ally.team !== victim.team || !this.vulnerable(owner, ally)) continue
          this.impact(owner, ally, { damage: ally.hp, defeat: m.defeat }, { trigger: false, source: shooter })
        }
      }
      return
    }
    if (trigger)
      switch (defense?.onHit) {
        case 'boost':
          victim.surge = 1.8
          break
        case 'vanish':
          victim.hidden = 2
          break
        case 'pulse':
          this.pulse(victim, 7)
          break
      }
  }
  private propagate() {
    const { frame } = this.s
    if (!this.fronts.length) return
    const pending = this.fronts
    this.fronts = []
    for (const f of pending) {
      if (frame.tick < f.due) {
        this.fronts.push(f)
        continue
      }
      const { owner, center, zone, radius, reached, defeat } = f
      if (this.s.player(owner.id) !== owner) continue
      for (const rival of frame.pilots) {
        if (reached.has(rival.id) || !this.accepts(owner, rival, {}, false, zone)) continue
        if (Math.hypot(dist(rival, center), rival.y - center.y) > radius) continue
        reached.add(rival.id)
        this.impact(
          owner,
          rival,
          { damage: rival.hp, defeat, cascadeRadius: radius },
          { trigger: false, origin: center, reached, source: f.source },
        )
      }
    }
  }
  pulse(owner: Pilot, radius: number, center: Position = owner, m: ShotMod = { damage: 1 }, source?: Shot) {
    this.s.emit('wave', center, owner.id, {
      team: owner.team,
      value: radius,
      info: source?.flag,
      shot: source?.id,
    })
    for (const other of this.s.frame.pilots)
      if (
        this.accepts(owner, other, m, false, source ? !!source.zoned : owner.zoned) &&
        Math.hypot(dist(other, center), other.y - center.y) < radius
      ) {
        this.impact(owner, other, m, { trigger: false, origin: center, shot: source })
      }
  }
  ram(p: Pilot) {
    const contact = this.s.catalog.flags[p.flag]?.chassis
    if (p.ramCd || p.buried > 0 || p.zoned) return
    const radius = extents(this.s.catalog.flags[p.flag]?.motion).radius
    for (const other of this.s.frame.pilots) {
      const damage = contact?.ram ?? (other.buried > 0 ? 1 : 0)
      if (
        !damage ||
        other.zoned ||
        !this.vulnerable(p, other) ||
        Math.hypot(p.x - other.x, p.z - other.z, 2 * (p.y - other.y)) >=
          2 * radius + extents(this.s.catalog.flags[other.flag]?.motion).radius
      )
        continue
      p.ramCd = 0.86
      p.protected = 0
      const chain = this.s.catalog.flags[p.flag]?.shot
      this.impact(
        p,
        other,
        {
          damage,
          effect: 'push',
          defeat: contact?.ramDefeat ?? (chain?.cascadeRadius ? chain.defeat : undefined),
          cascadeRadius: chain?.cascadeRadius,
        },
        { contact: true },
      )
      break
    }
  }
  private makeShot(p: Pilot, from: Position, yaw: number, pitch: number, m: ShotMod, flag = p.flag) {
    const shot = projectile(p, this.s, ++this.s.serial, from, yaw, pitch, m, flag)
    this.touched.set(shot, new Set())
    this.launches.set(shot, snapshot(p))
    return shot
  }
  mine(p: Pilot) {
    if (!hasShotCapacity(p, this.s.frame.shots)) return
    this.s.frame.shots.push(this.makeShot(p, { ...position(p), y: p.y + 0.4 }, p.yaw, 0, { kind: 'pod' }, ''))
  }
  fire(p: Pilot, request?: number, view?: ViewPose) {
    const { frame, catalog } = this.s
    const slot = readySlot(p, this.s, frame.shots)
    if (slot < 0) return
    const {
      flag,
      mod: m,
      fixed,
      eye,
      from,
      ahead,
      yaw,
      pitch,
      reload,
      count,
    } = launchPlan(p, this.s, launchView(p, this.s, view))
    const f = catalog.flags[flag]
    spendSlot(p, slot, reload)
    for (let i = 0; i < count; i++) {
      const offset = pelletOffset(m, i)
      const shot = this.makeShot(p, fixed ? from : eye, yaw, pitch, m, flag)
      // Remember the launch flag, then spend it before even a point-blank
      // reversal can drop it. The projectile retains its stake in flight.
      if (!i && m.transferPoints && f?.charges && p.flag === f.id && --p.charges <= 0) this.flags.clear(p)
      if (request !== undefined) {
        shot.request = request
        if (i) shot.pellet = i
      }
      if (i === 0) this.s.emit('fire', from, p.id, { info: flag, team: p.team, shot: shot.id, request })
      if (fixed) {
        if (shot.kind === 'pod') shot.y = p.y + 0.4
        if (shot.kind === 'wave')
          this.s.emit('wave', from, p.id, {
            team: p.team,
            value: areaRadius(m),
            shot: shot.id,
            info: flag,
            request,
          })
      } else {
        // Sweep the gap once at time zero. A nearby wall, gate or pilot
        // must never be skipped when the visible start lies beyond it.
        if (!this.trace(shot, p, m, ahead, true)) continue
        shot.yaw += offset
        if (shot.kind === 'beam') {
          this.trace(shot, p, m, shot.life * shot.speed)
          continue
        }
        if (!this.touched.get(shot)?.has('@reflected')) {
          inheritLaunch(shot, p, m.inheritVertical ?? catalog.physics.inheritVertical)
        }
      }
      frame.shots.push(shot)
    }
    if (!m.transferPoints && f?.charges && p.flag === f.id && --p.charges <= 0) this.flags.clear(p)
  }
  use(p: Pilot, view?: ViewPose) {
    if (!alive(p)) return
    const flag = this.s.catalog.flags[p.flag]
    if (!flag) return
    // Descending is integrated with movement on both host and client.
    if (flag.use?.kind === 'descend') return
    if (flag.use?.kind === 'door') {
      useDoor(this.s, p, flag.use, launchView(p, this.s, view))
      return
    }
    // Older custom packs can still opt into steering with shot.seek.
    if (flag.shot.seek) {
      const { target, locked } = sightSelection(p, this.s.frame, this.s, true)
      p.lock = locked && target ? target.id : ''
      return this.s.emit('identify', p, p.id, {
        other: target?.id,
        source: target && snapshot(target),
        info: p.lock ? 'lock' : undefined,
      })
    }
  }
  identify(p: Pilot) {
    const { target } = sightSelection(p, this.s.frame, this.s, false)
    return this.s.emit('identify', p, p.id, { other: target?.id, source: target && snapshot(target) })
  }
  private guide(q: Shot, owner: Pilot, m: ShotMod) {
    if (!m.seek || !owner.lock) return
    const target = this.s.player(owner.lock)
    if (!target || !alive(target) || this.s.catalog.flags[target.flag]?.sight.noBlip) {
      owner.lock = ''
      return
    }
    turnFlight(q, aimPoint(target, this.s), DT * m.seek)
  }
  // Sweep every segment, including the leftover distance after a bounce or
  // gate transit. Only overlapping contacts can stall the sweep.
  private trace(q: Shot, owner: Pilot, m: ShotMod, length: number, clearance = false) {
    const { map, catalog, frame } = this.s
    const seen = this.touched.get(q)!
    let allowSelf = seen.has('@reflected')
    const progress = new SurfaceProgress()
    const armed = !m.armingDelay || q.maxLife - q.life > m.armingDelay + 1e-8
    const run = length
    for (let iter = 0; length > surfaceEpsilon; iter++) {
      const leg = flightLeg(map, q, length, !!(m.through || q.zoned), q.gateCd <= 0)
      const { start, end } = leg
      // Reject distant targets before eligibility checks, swept-hull work and
      // decoy owner lookups. Keep the original hit order for nearby targets.
      const minX = Math.min(start.x, end.x) - this.targetReach
      const maxX = Math.max(start.x, end.x) + this.targetReach
      const minZ = Math.min(start.z, end.z) - this.targetReach
      const maxZ = Math.max(start.z, end.z) + this.targetReach
      let t = leg.contact,
        victim: Pilot | undefined
      if (armed)
        for (const p of frame.pilots) {
          if (p.x < minX || p.x > maxX || p.z < minZ || p.z > maxZ) continue
          if (!this.accepts(owner, p, m, allowSelf, !!q.zoned) || seen.has(p.id)) continue
          const hull = extents(catalog.flags[p.flag]?.motion)
          const previous = clearance || q.kind === 'beam' ? undefined : this.prior(p)
          const v = strike(
            start,
            end,
            p,
            hull,
            q.radius,
            previous && length < run ? lerpPos(p, previous, length / run) : previous,
            !!m.seek,
          )
          if (v < t) {
            t = v
            victim = p
          }
        }
      // A decoy can soak one ordinary bolt. A penetrating shot clears it
      // and continues without awarding damage, assists or knockout points.
      let decoy: (typeof frame.echoes)[number] | undefined
      if (armed)
        for (const e of frame.echoes) {
          if (e.x < minX || e.x > maxX || e.z < minZ || e.z > maxZ) continue
          const source = this.s.player(e.owner)
          if (!source || allied(owner, source, this.s.rules.mode)) continue
          const v = strike(
            start,
            end,
            e,
            extents(catalog.flags[e.flag]?.motion),
            q.radius,
            undefined,
            !!m.seek,
          )
          if (v < t) {
            t = v
            decoy = e
          }
        }
      Object.assign(q, lerpPos(start, end, Math.min(1, t)))
      if (q.kind === 'beam' && (!clearance || t <= 1 || iter > 0)) this.span(q, m, owner, start, allowSelf)
      if (t > 1) return true
      if (!decoy && !victim && !progress.advances(t * length)) return false
      length *= 1 - t
      if (decoy) {
        frame.echoes.splice(frame.echoes.indexOf(decoy), 1)
        this.s.emit('spark', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
        if (!m.pierce) return false
      } else if (victim) {
        seen.add(victim.id)
        this.impact(owner, victim, m, { shot: q })
        if (!m.pierce) return false
      } else {
        const change = redirect(q, leg, !q.zoned && m.bounces !== 0, q.kind === 'beam')
        if (change === 'stop') {
          this.s.emit('spark', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
          return false
        }
        allowSelf = true
        seen.add('@reflected')
        if (change === 'warp') this.s.emit('warp', q, q.owner, { value: 0.4, shot: q.id })
        else if (q.kind !== 'beam')
          this.s.emit('bounce', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
      }
    }
    return length <= surfaceEpsilon
  }
  private step(q: Shot) {
    const { frame, catalog } = this.s
    const owner = this.s.player(q.owner)
    if (!owner) return false
    const m = catalog.flags[q.flag]?.shot ?? {}
    const remain = q.life
    q.life = tickDown(q.life)
    q.gateCd = tickDown(q.gateCd)
    if (q.kind === 'pod') {
      if (
        q.maxLife - q.life >= armingDelay(m) &&
        frame.pilots.some(
          (p) => this.accepts(owner, p, m, false, !!q.zoned) && dist(p, q) < 3.5 && Math.abs(p.y - q.y) < 2.5,
        )
      ) {
        this.pulse(owner, areaRadius(m, q.kind), q, { ...m, damage: m.damage ?? 2 }, q)
        return false
      }
    } else if (q.kind === 'wave') {
      q.radius = waveRadius(m.startRadius ?? 0, areaRadius(m), q.maxLife - q.life, q.maxLife)
      const hit = this.touched.get(q)!
      for (const p of frame.pilots) {
        if (
          hit.has(p.id) ||
          !this.accepts(owner, p, m, false, !!q.zoned) ||
          Math.hypot(dist(q, p), q.y - p.y) > q.radius
        )
          continue
        hit.add(p.id)
        this.impact(owner, p, m, { trigger: false, origin: q, shot: q })
      }
    } else {
      this.guide(q, owner, m)
      if (!this.trace(q, owner, m, q.speed * Math.min(DT, remain))) return false
    }
    return q.life > 0
  }
  // Sweep the whole aperture between ticks, including the last fraction
  // before expiry or a warp. The portal keeps travelling after a contact.
  private sweepDoor(owner: Pilot, door: Door) {
    const { frame, catalog } = this.s
    const use = catalog.flags[owner.flag]?.use
    if (!alive(owner) || use?.kind !== 'door' || !use.hitZoned) return
    const stop = Math.min(door.expires, door.blockedAt ?? Infinity)
    if (frame.tick - 1 >= stop || door.start >= stop) return
    const opening = frame.tick === door.start
    const start = opening ? aimPoint(owner, this.s) : aperture(door, frame.tick - 1)
    const end = aperture(door, Math.min(stop, frame.tick))
    let touched = this.doorContacts.get(door)
    for (const target of frame.pilots) {
      if (!target.zoned || touched?.has(target) || !this.vulnerable(owner, target)) continue
      const size = extents(catalog.flags[target.flag]?.motion)
      const prior = !opening && this.prior(target)
      const from = prior
        ? {
            x: start.x + target.x - prior.x,
            y: start.y + target.y - prior.y,
            z: start.z + target.z - prior.z,
          }
        : start
      if (!Number.isFinite(hitVehicle(from, end, target, size.r, size.length, size.h, use.radius ?? 0.9)))
        continue
      if (!touched) this.doorContacts.set(door, (touched = new Set()))
      touched.add(target)
      this.impact(owner, target, {}, { origin: start, portal: true })
    }
  }
  update() {
    const { frame } = this.s
    for (const [owner, door] of this.previousDoors) if (owner.door !== door) this.sweepDoor(owner, door)
    for (const owner of frame.pilots) if (owner.door) this.sweepDoor(owner, owner.door)
    this.previousDoors.clear()
    this.propagate()
    this.persistentRays()
    frame.shots = frame.shots.filter((q) => this.step(q))
    this.before.clear()
    if (frame.echoes.length)
      frame.echoes = frame.echoes.filter((e) => {
        e.life = tickDown(e.life)
        return e.life > 0 && !!this.s.player(e.owner)?.hp
      })
  }
}
