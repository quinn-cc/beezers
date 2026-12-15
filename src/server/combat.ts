import { useDoor } from './doors.js'
import type { ShotMod } from '../shared/content.js'
import { angleTo, cast, clamp, dist, strike, lerpPos, travelGate, wrap, DEG } from '../shared/geometry.js'
import { extents, insideCover, tickDown, unstick } from '../shared/motion.js'
import {
  alive,
  allied,
  DT,
  HZ,
  individual,
  type GameEvent,
  position,
  type Pilot,
  type Position,
  type Shot,
} from '../shared/types.js'
import { armingDelay, areaRadius, waveRadius, flight, cascadeTicks, inheritLaunch } from '../shared/shots.js'
import { aimPoint, shotOrigin, sightSelection, cloaked } from '../shared/vision.js'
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
  center: Position
  due: number
  reached: Set<string>
  radius: number
  zone: boolean
  defeat?: ShotMod['defeat']
}
export class Combat {
  private fronts: Front[] = []
  private readonly before = new Map<string, Position>()
  private beams = new Map<number, BeamPath>()
  beginStep() {
    this.before.clear()
    for (const p of this.s.frame.pilots) if (alive(p)) this.before.set(p.id, position(p))
  }
  private prior(p: Pilot) {
    const prev = this.before.get(p.id)
    return prev && Math.abs(p.x - prev.x) + Math.abs(p.z - prev.z) + Math.abs(p.y - prev.y) < 4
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
          this.impact(owner, p, m)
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
  ) {}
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
  decoy(p: Pilot) {
    const { frame } = this.s
    frame.echoes = frame.echoes.filter((e) => e.owner !== p.id)
    frame.echoes.push({
      ...position(p),
      id: 'e' + ++this.s.serial,
      owner: p.id,
      flag: p.flag,
      yaw: p.yaw,
      life: 3.25,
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
    contact = false,
    defeat?: ShotMod['defeat'],
    source?: Position,
    radius?: number,
  ) {
    const { frame, rules, catalog } = this.s
    const friendly = allied(owner, victim, rules.mode)
    if (friendly && owner !== victim) owner.teamKills++
    owner.versus[victim.id] = (owner.versus[victim.id] ?? 0) + 1
    if (!friendly) {
      owner.kills++
      if (rules.mode === 'solo' || rules.mode === 'skirmish') owner.points++
      if (rules.mode === 'skirmish') frame.scores[owner.team]++
      if (catalog.flags[owner.flag]?.sticky) this.flags.clear(owner)
      this.helpers.get(victim.id)?.forEach((when, key) => {
        const assist = this.s.player(key)
        if (assist && key !== owner.id && frame.tick - when <= HZ * 6) assist.assists++
      })
    } else if (rules.mode === 'solo' || rules.mode === 'skirmish') {
      owner.points = Math.max(0, owner.points - 1)
      if (rules.mode === 'skirmish') frame.scores[owner.team] = Math.max(0, frame.scores[owner.team] - 1)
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
    this.s.emit('blast', victim, victim.id, {
      other: owner.id,
      team: victim.team,
      info: contact ? 'contact' : undefined,
      value: radius,
      defeat,
      end: defeat && source ? position(source) : undefined,
    })
  }
  eliminate(p: Pilot) {
    if (!alive(p)) return
    const at = position(p)
    this.helpers.delete(p.id)
    p.hp = 0
    this.goals.release(p)
    this.flags.clear(p, true)
    for (const pilot of this.s.frame.pilots) if (pilot.lock === p.id) pilot.lock = ''
    p.losses++
    p.lock = ''
    p.queued = false
    p.respawn = this.s.catalog.physics.respawn
    this.s.emit('blast', at, p.id, { team: p.team, info: 'moderated' })
  }
  private recover(p: Pilot, m: ShotMod) {
    if (!m.recovery) return
    for (let i = 0; i < p.slots.length; i++) p.slots[i] = Math.max(p.slots[i], m.recovery)
    p.reload = m.recovery
    p.cooldown = Math.min(...p.slots)
  }
  private impact(
    owner: Pilot,
    victim: Pilot,
    m: ShotMod,
    trigger = true,
    contact = false,
    origin: Position = owner,
    reached?: Set<string>,
  ) {
    const { catalog, frame, map } = this.s
    const defense = catalog.flags[victim.flag]?.chassis
    // A transfer exchanges the carried power itself, including a live shield.
    if (victim.shield > 0 && m.effect !== 'steal') {
      victim.shield--
      if (!victim.shield) this.flags.clear(victim, true)
      this.s.emit('block', victim, victim.id, { other: owner.id, team: victim.team })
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
        victim.vx = Math.sin(angle) * 25
        victim.vz = -Math.cos(angle) * 25
        victim.vy = 7
        victim.grounded = false
        break
      }
      case 'swap':
        if (alive(owner) && owner.id !== victim.id) {
          const a = position(owner)
          Object.assign(owner, position(victim))
          Object.assign(victim, a)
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
          owner.banner ||
          catalog.flags[owner.flag]?.shot.effect !== 'steal'
        )
          break
        if (victim.banner) {
          this.flags.clear(owner)
          this.goals.transfer(victim, owner)
          this.recover(owner, m)
        } else if (victim.flag) {
          const stolen = catalog.flags[victim.flag],
            remaining = victim.duration,
            shield = victim.shield,
            charges = victim.charges
          this.flags.clear(victim)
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
    this.s.emit('hit', victim, victim.id, {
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
          center: position(victim),
          zone: victim.zoned,
          radius,
          reached: seen,
          due: frame.tick + cascadeTicks,
          defeat: m.defeat,
        })
      }
      this.finish(owner, victim, contact, m.defeat, origin, radius)
      // Apply once per confirmed hostile KO. Secondary impacts cannot
      // recursively cascade, bypass spawn protection or create another hit
      // on the original target.
      if (m.teamCascade && !individual(this.s.rules.mode) && !allied(owner, victim, this.s.rules.mode)) {
        for (const ally of frame.pilots) {
          if (ally === victim || ally.team !== victim.team || !this.vulnerable(owner, ally)) continue
          this.impact(owner, ally, { damage: ally.hp, defeat: m.defeat }, false)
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
          false,
          false,
          center,
          reached,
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
        this.impact(owner, other, m, false, false, center)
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
        true,
        true,
      )
      break
    }
  }
  private makeShot(p: Pilot, from: Position, yaw: number, pitch: number, m: ShotMod, flag = p.flag) {
    const { catalog, rules } = this.s
    const shot: Shot = {
      ...position(from),
      id: ++this.s.serial,
      owner: p.id,
      zoned: p.zoned || undefined,
      team: p.team,
      flag,
      ...flight(catalog.physics, m, rules.ricochet),
      yaw,
      pitch,
      gateCd: 0,
    }
    if (shot.zoned) shot.bounces = 0
    this.touched.set(shot, new Set())
    return shot
  }
  mine(p: Pilot) {
    this.s.frame.shots.push(this.makeShot(p, { ...position(p), y: p.y + 0.4 }, p.yaw, 0, { kind: 'pod' }, ''))
  }
  fire(p: Pilot) {
    if (!alive(p) || p.cooldown > 0) return
    const { frame, catalog } = this.s
    const f = catalog.flags[p.flag],
      m = f?.shot ?? {}
    if ((p.boost > 0 && f?.motion.phaseDash) || insideCover(p, this.s)) return
    if (frame.shots.length >= 420 || frame.shots.filter((s) => s.owner === p.id).length >= 30) return
    const slot = p.slots.findIndex((t) => t <= 0)
    if (slot < 0) return
    const { eye, tip, ahead, yaw, pitch } = shotOrigin(p, this.s)
    const fixed = m.kind === 'wave' || m.kind === 'pod'
    const flag = p.flag
    const count = m.count ?? 1,
      spread = (m.spread ?? 0) * DEG
    p.reload = catalog.physics.reload * (m.cooldown ?? 1)
    p.slots[slot] = p.reload
    p.cooldown = Math.min(...p.slots)
    p.fired = 0
    p.protected = 0
    const wall = fixed ? null : cast(this.s.map, eye, tip, 0.09, m.through || p.zoned ? 'boundary' : 'shot')
    const from = fixed ? position(p) : wall ? lerpPos(eye, tip, wall.t) : tip
    for (let i = 0; i < count; i++) {
      const offset = count === 1 ? 0 : spread * (i / (m.spread === 360 ? count : count - 1) - 0.5)
      const shot = this.makeShot(p, fixed ? from : eye, yaw, pitch, m, flag)
      if (i === 0) this.s.emit('fire', from, p.id, { info: flag, team: p.team, shot: shot.id })
      if (fixed) {
        if (shot.kind === 'pod') shot.y = p.y + 0.4
        if (shot.kind === 'wave')
          this.s.emit('wave', from, p.id, { team: p.team, value: areaRadius(m), shot: shot.id, info: flag })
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
          inheritLaunch(shot, p, m.inheritVertical)
        }
      }
      frame.shots.push(shot)
    }
    if (f?.charges && p.flag === f.id && --p.charges <= 0) this.flags.clear(p)
  }
  use(p: Pilot) {
    if (!alive(p)) return
    const flag = this.s.catalog.flags[p.flag]
    if (!flag) return
    // Descending is integrated with movement on both host and client.
    if (flag.use?.kind === 'descend') return
    if (flag.use?.kind === 'door') {
      useDoor(this.s, p, flag.use)
      return
    }
    // Older custom packs can still opt into steering with shot.seek.
    if (flag.shot.seek) {
      const { target, locked } = sightSelection(p, this.s.frame, this.s, true)
      p.lock = locked && target ? target.id : ''
      return this.s.emit('identify', p, p.id, { other: target?.id, info: p.lock ? 'lock' : undefined })
    }
  }
  identify(p: Pilot) {
    const { target } = sightSelection(p, this.s.frame, this.s, false)
    return this.s.emit('identify', p, p.id, { other: target?.id })
  }
  private guide(q: Shot, owner: Pilot, m: ShotMod) {
    if (!m.seek || !owner.lock) return
    const target = this.s.player(owner.lock)
    if (!target || !alive(target) || this.s.catalog.flags[target.flag]?.sight.noBlip) {
      owner.lock = ''
      return
    }
    const delta = wrap(angleTo(q, target) - q.yaw)
    const pitch = Math.atan2(aimPoint(target, this.s).y - q.y, dist(q, target))
    const step = DT * m.seek
    q.yaw = wrap(q.yaw + clamp(delta, -step, step))
    q.pitch += clamp(pitch - q.pitch, -step, step)
  }
  // Sweep every segment, including the leftover distance after a bounce or
  // gate transit. The iteration cap bounds pathological geometry per step.
  private trace(q: Shot, owner: Pilot, m: ShotMod, length: number, clearance = false) {
    const { map, catalog, frame } = this.s
    const seen = this.touched.get(q)!
    let allowSelf = seen.has('@reflected')
    const limit = q.kind === 'beam' ? 100 : 12
    const armed = !m.armingDelay || q.maxLife - q.life > m.armingDelay + 1e-8
    const run = length
    for (let iter = 0; iter < limit && length > 0.0001; iter++) {
      const start = position(q)
      const vx = Math.sin(q.yaw) * Math.cos(q.pitch),
        vz = -Math.cos(q.yaw) * Math.cos(q.pitch),
        vy = Math.sin(q.pitch)
      const end = { x: q.x + vx * length, y: q.y + vy * length, z: q.z + vz * length }
      const wall = cast(map, start, end, 0.09, m.through || q.zoned ? 'boundary' : 'shot')
      const gate = q.gateCd > 0 ? null : travelGate(map, start, end, 0)
      let t = Math.min(wall?.t ?? Infinity, gate?.t ?? Infinity),
        victim: Pilot | undefined
      if (armed)
        for (const p of frame.pilots) {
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
      length *= 1 - t
      if (decoy) {
        frame.echoes.splice(frame.echoes.indexOf(decoy), 1)
        this.s.emit('spark', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
        if (!m.pierce) return false
      } else if (victim) {
        seen.add(victim.id)
        this.impact(owner, victim, m)
        if (!m.pierce) return false
      } else if (gate && gate.t === t) {
        Object.assign(q, gate.next)
        q.yaw = wrap(q.yaw + gate.turn)
        q.gateCd = q.kind === 'beam' ? 0 : 0.1
        seen.add('@reflected')
        allowSelf = true
        this.s.emit('warp', q, q.owner, { value: 0.4, shot: q.id })
      } else if (wall) {
        // An explicit zero opts out even on a reflective surface.
        if (
          q.zoned ||
          m.bounces === 0 ||
          (q.bounces <= 0 && !wall.block?.reflect) ||
          Math.hypot(wall.nx, wall.ny, wall.nz) < 0.5
        ) {
          this.s.emit('spark', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
          return false
        }
        q.bounces = Math.max(0, q.bounces - 1)
        const d = 2 * (vx * wall.nx + vy * wall.ny + vz * wall.nz)
        q.yaw = Math.atan2(vx - d * wall.nx, -(vz - d * wall.nz))
        q.pitch = Math.asin(clamp(vy - d * wall.ny, -1, 1))
        q.x += 0.015 * wall.nx
        q.y += 0.015 * wall.ny
        q.z += 0.015 * wall.nz
        allowSelf = true
        seen.add('@reflected')
        if (q.kind !== 'beam') this.s.emit('bounce', q, q.owner, { team: q.team, shot: q.id, info: q.flag })
      }
    }
    return length <= 0.0001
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
        this.impact(owner, p, m, false, false, q)
      }
    } else {
      this.guide(q, owner, m)
      if (!this.trace(q, owner, m, q.speed * Math.min(DT, remain))) return false
    }
    return q.life > 0
  }
  update() {
    const { frame } = this.s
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
