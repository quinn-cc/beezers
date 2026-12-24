import type { Flag } from '../shared/content.js'
import { hullClear, outline } from '../shared/hull.js'
import { cast, DEG, dist, distanceTo, support, travelGate, wrap } from '../shared/geometry.js'
import { extents, initialMotion } from '../shared/motion.js'
import { alive, HZ, type Pilot } from '../shared/types.js'
import { aimPoint } from '../shared/vision.js'
import type { Match } from './match.js'
import { State } from './state.js'
import { Combat } from './combat.js'
import { Flags } from './flags.js'
import { Objectives } from './objectives.js'

// A private Test Drive can stage one of its bots. Neither the movement
// simulation nor shot resolution is modified for the demonstration.
export class TestDrive {
  private partner?: Pilot
  private formation = new Set<Pilot>()
  private until = 0
  private grace = 0
  constructor(
    private readonly game: Match,
    readonly power: Flag,
  ) {}

  holdFire() {
    return this.game.frame.tick < this.grace
  }
  resting(p: Pilot) {
    if (!this.formation.has(p)) return false
    if (!alive(p) || this.game.frame.tick >= this.until) {
      this.formation.delete(p)
      if (this.partner === p) this.partner = undefined
      return false
    }
    return true
  }

  // A clear lane to the practice partner can still return a piercing
  // beam to the driver's spawn after a long sequence of reflections.
  // Preview in isolation so genuine hits, slots and RNG never change.
  private clearOpening(p: Pilot, yaw: number) {
    const { shot } = this.power
    if (shot.kind !== 'beam' || !shot.pierce) return true
    const preview = new State(this.game.catalog, { ...this.game.rules, flags: 'none', fill: 0 }, 1)
    const combat = new Combat(preview, new Flags(preview), new Objectives(preview))
    preview.frame.scores = { ...this.game.frame.scores }
    const driver = { ...structuredClone(p), yaw, protected: 0, cooldown: 0 }
    driver.slots.fill(0)
    preview.frame.stage = 'play'
    preview.frame.pilots.push(driver)
    combat.fire(driver)
    return driver.hp === p.hp
  }

  prepare(p: Pilot, spawn: boolean) {
    const g = this.game
    g.flags.equip(p, this.power)
    const setup = this.power.practice
    if (!setup || !p.grounded || Math.abs(p.pitch) > 0.001) return
    const { frame, map } = g
    const bot =
      this.partner && alive(this.partner) ? this.partner : frame.pilots.find((q) => q.bot && alive(q))
    if (!bot) return
    const carry = setup.carry ? g.catalog.flags[setup.carry] : undefined
    const size = extents(carry?.motion),
      { r } = size
    const eye = aimPoint(p, g)
    // Only spawn sets an initial heading. Refill never turns or moves the driver.
    // A channel wall, a low ceiling or a randomly chosen roof can block
    // the authored sight line. Try that line in full before other bearings.
    const turns = spawn ? [0, -24, 24, -52, 52, -86, 86, 123, -123, 180] : [0]
    for (const alternate of turns)
      for (const scale of [1, 0.75, 0.5, 0.25]) {
        const yaw = spawn ? wrap(p.yaw + DEG * (setup.turn + alternate)) : p.yaw
        const d = setup.distance * scale
        if (d < 8) break
        const point = { x: p.x + Math.sin(yaw) * d, z: p.z - Math.cos(yaw) * d, y: p.y }
        if (
          !hullClear(map, point, outline(yaw + Math.PI, size)) ||
          Math.abs(support(map, point) - point.y) > 0.01
        )
          continue
        const end = { ...point, y: eye.y }
        if (cast(map, eye, end, 0.09, 'shot') || travelGate(map, eye, end, 0.09)) continue
        if (map.pads.some((pad) => distanceTo(point, pad.at) < pad.radius + r)) continue
        if (
          frame.pilots.some(
            (q) =>
              q !== bot && alive(q) && dist(q, point) < r + extents(g.catalog.flags[q.flag]?.motion).r + 1,
          )
        )
          continue
        if (spawn && !this.clearOpening(p, yaw)) break
        p.yaw = yaw
        g.bots.remove(bot.id)
        g.flags.clear(bot)
        Object.assign(bot, initialMotion(point, wrap(yaw + Math.PI)), { protected: 0, lock: '' })
        if (carry) g.flags.equip(bot, carry)
        this.partner = bot
        this.formation.clear()
        this.formation.add(bot)
        const radius = this.power.shot.cascadeRadius ?? 12
        // Use real bot slots and ordinary collision tests for a chain demo.
        // A staggered line puts the last target outside the first blast.
        let previous = point
        for (const extra of frame.pilots) {
          if (this.formation.size > (setup.neighbors ?? 0)) break
          if (!extra.bot || extra === bot || !alive(extra)) continue
          placement: for (const fraction of [0.78, 0.62, 0.94]) {
          const gap = radius * fraction
          for (const turn of [1.32, -1.32, 0.79, -0.79, 1.8, -1.8, 0.46, -0.46]) {
            const spot = {
              x: previous.x + Math.sin(yaw + turn) * gap,
              z: previous.z - Math.cos(yaw + turn) * gap,
              y: point.y,
            }
            if (this.formation.size > 1 && dist(point, spot) <= radius) continue
            if (
              !hullClear(map, spot, outline(yaw, extents())) ||
              Math.abs(support(map, spot) - spot.y) > 0.01
            )
              continue
            if (frame.pilots.some((q) => q !== extra && alive(q) && dist(q, spot) < 7)) continue
            if (cast(map, eye, { ...spot, y: eye.y }, 0.085)) continue
            g.bots.remove(extra.id)
            g.flags.clear(extra)
            Object.assign(extra, initialMotion(spot, wrap(yaw + Math.PI)), { protected: 0, lock: '' })
            this.formation.add(extra)
            previous = spot
            break placement
          }
          }
        }
        const ready = frame.stage === 'ready' ? frame.remaining : 0
        this.until = frame.tick + Math.ceil((ready + setup.hold) * HZ)
        // Give the driver a chance to try the staged interaction before
        // a nearby bot can knock a demo shield off the partner.
        if (spawn) this.grace = Math.min(this.until, frame.tick + Math.ceil((ready + 2) * HZ))
        return
      }
  }
}
