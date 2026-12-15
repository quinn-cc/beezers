import { canGrab, grabReach } from '../shared/vision.js'
import { onBase } from '../shared/layout.js'
import { flightPose, warpHeight, airTime } from '../shared/flag-flight.js'
import type { Point } from '../shared/content.js'
import { cast, dist, distanceTo, lerpPos, support } from '../shared/geometry.js'
import { tickDown } from '../shared/motion.js'
import { alive, at, BEACON_RADIUS, HEIGHT, DT, HZ, type Banner, type Pilot } from '../shared/types.js'
import type { State } from './state.js'

function banner(team: string, home: Point, floor = 0): Banner {
  return { ...at(home, floor), home, team, owner: '', charged: false, reset: 0, vx: 0, vy: 0, vz: 0 }
}

export class Objectives {
  private released = new WeakMap<Banner, Pilot>()
  private crownTicks = 0
  constructor(private readonly s: State) {}
  reset() {
    const { rules, map, frame } = this.s
    frame.banners =
      rules.mode === 'capture'
        ? rules.teams.map((t, i) => banner(t, map.bases[i], map.basePlatforms?.[i].floor))
        : rules.mode === 'relay' || rules.mode === 'crown'
          ? [banner('*', map.relay)]
          : []
    this.crownTicks = 0
  }
  assign(b: Banner, p: Pilot) {
    this.home(b)
    b.owner = p.id
    p.banner = b.team
    p.protected = 0
    this.crownTicks = 0
    this.s.emit('take', p, p.id, { team: b.team })
  }
  home(b: Banner) {
    const prior = this.s.player(b.owner)
    if (prior) prior.banner = ''
    this.released.delete(b)
    delete b.flight
    Object.assign(
      b,
      banner(b.team, b.home, this.s.map.basePlatforms?.[this.s.rules.teams.indexOf(b.team)]?.floor),
    )
  }
  transfer(from: Pilot, to: Pilot) {
    const b = this.s.frame.banners.find((b) => b.owner === from.id)
    if (!b || to.banner || to.flag) return false
    from.banner = ''
    from.handoff = 0.85
    if (b.team === to.team) {
      this.home(b)
      to.assists++
      this.s.emit('return', to, to.id, { team: b.team })
    } else {
      b.owner = to.id
      to.banner = b.team
      to.protected = 0
      this.crownTicks = 0
      this.s.emit('take', to, to.id, { team: b.team })
    }
    return true
  }
  release(p: Pilot, pass = false) {
    if (!p.banner) return
    const b = this.s.frame.banners.find((b) => b.owner === p.id)
    p.banner = ''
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
    if (p.hp) this.s.emit(pass ? 'pass' : 'drop', b, p.id, { team: b.team })
  }
  private moveDropped(b: Banner) {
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
    for (const b of frame.banners) {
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
          if (
            !alive(p) ||
            p.handoff > 0 ||
            this.released.get(b) === p ||
            (neutral ? dist(p, b) > 2.66 || p.y > b.y + 1.1 || p.y + 2.7 < b.y : !canGrab(p, b, this.s))
          )
            continue
          if (p.team === b.team) {
            if (!b.reset) continue
            this.home(b)
            p.assists++
            this.s.emit('return', p, p.id, { team: b.team })
            break
          }
          if (p.banner || p.flag) continue
          this.released.delete(b)
          p.banner = b.team
          b.owner = p.id
          b.reset = 0
          p.protected = 0
          b.vx = b.vy = b.vz = 0
          this.s.emit('take', p, p.id, { team: b.team })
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
      if (!p.grounded || !onBase(map, rules.teams.indexOf(p.team), p)) continue
      this.home(b)
      frame.scores[p.team]++
      p.points++
      this.s.emit('score', p, p.id, { team: p.team, info: b.team })
      this.s.heal(p, 2)
    }
  }
}
