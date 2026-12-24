import type * as THREE from 'three'
import { FlightGear } from './flight-gear.js'
import { dist } from '../../shared/geometry.js'
import { pilotModel } from '../../shared/garage.js'
import type { Catalog, Model, Team } from '../../shared/content.js'
import { alive, type Pilot } from '../../shared/types.js'
import { sceneTeam } from '../../shared/vision.js'
import type { RenderPlan } from './gpu/profile.js'
import type { ClothMode } from './pennant.js'
import { release } from './shapes.js'
import { Tank } from './tank.js'

// Paint is baked into the vertices. Pilots with the same paint and model
// share those buffers, but each gets an independently animated scene graph.
const key = (model: Model, team: Team, hero: boolean) => model.id + '/' + team.id + (hero ? '/high' : '')

export class Fleet {
  readonly live = new Map<string, Tank>()
  private standby = new Map<string, Tank>()
  private templates = new Map<string, { base: Tank; users: number }>()
  readonly flight = new FlightGear()
  private primed = false

  constructor(
    private scene: THREE.Scene,
    private catalog: Catalog,
  ) {}

  private build(model: Model, team: Team, hero: boolean, cloth: ClothMode) {
    const id = key(model, team, hero)
    let template = this.templates.get(id)
    if (!template) {
      template = { base: new Tank(model, team, this.catalog, hero, false, 'fixed'), users: 0 }
      this.templates.set(id, template)
      this.primed = true
    }
    template.users++
    return new Tank(model, team, this.catalog, hero, false, cloth, template.base)
  }
  private retire(tank: Tank) {
    const id = key(tank.model, tank.team, tank.hero)
    const template = this.templates.get(id)!
    tank.dispose()
    if (--template.users === 0) {
      template.base.dispose()
      this.templates.delete(id)
    }
  }
  begin(high: boolean) {
    this.primed = false
    if (!high) {
      for (const [id, tank] of this.standby) {
        if (!tank.hero) continue
        this.retire(tank)
        this.standby.delete(id)
      }
    }
  }
  private remove(id: string) {
    const spare = this.standby.get(id)
    if (spare) this.retire(spare)
    this.retire(this.live.get(id)!)
    this.standby.delete(id)
    this.live.delete(id)
  }
  removeDeparted(active: Set<string>) {
    for (const id of this.live.keys())
      if (!active.has(id)) {
        this.flight.forget(id)
        this.remove(id)
      }
  }
  select(p: Pilot, viewer: Pilot, plan: RenderPlan, preload: boolean, enableStyle = true, shown = true) {
    const { id } = p
    let tank = this.live.get(id)
    const cloth = plan.low ? 'fixed' : 'wave'
    if (!shown || !alive(p)) {
      // Dormant hulls can be reused on respawn, unless a quality change
      // made their cloth buffers and spare detail models obsolete.
      if (tank && tank.cloth !== cloth) this.remove(id)
      else if (tank) tank.root.visible = false
      this.flight.forget(id)
      return
    }
    const team = sceneTeam(viewer, p, this.catalog)
    const style = enableStyle ? p.flag : ''
    const model = pilotModel(this.catalog, p, style)
    const paint = this.catalog.teams[team]
    if (!tank || tank.model !== model || tank.team !== paint || tank.cloth !== cloth) {
      const next = this.build(model, paint, false, cloth)
      next.equipStyle(style)
      if (tank) {
        if (tank.model === model) next.continueFrom(tank)
        this.remove(id)
      }
      this.scene.add(next.root)
      this.live.set(id, next)
      tank = next
    } else tank.equipStyle(style)
    const high = plan.high && viewer.id !== id
    const distance = high ? dist(viewer, p) : Infinity
    const threshold = plan.ultra ? 34 : 21
    const detail = distance < threshold + (tank.hero ? 12 : 0)
    // Never delay a visible spawn for optional detail. A frame that built
    // new base geometry also defers its first high-detail upgrade.
    let other = this.standby.get(id)
    if (high && !this.primed && !other && !tank.hero && (preload || distance < threshold + 44)) {
      other = this.build(model, paint, true, cloth)
      other.proxy = tank
      this.primed = true
      this.standby.set(id, other)
    }
    if (other && (detail || tank.hero)) other.equipStyle(style)
    if (other && detail !== tank.hero) {
      other.continueFrom(tank)
      tank.root.removeFromParent()
      this.scene.add(other.root)
      if (high) this.standby.set(id, tank)
      else {
        this.retire(tank)
        this.standby.delete(id)
      }
      tank = other
      this.live.set(id, tank)
    }
    tank.root.visible = true
    return tank
  }
  invalidate() {
    for (const tank of this.standby.values()) release(tank.root, true)
  }
  dispose() {
    for (const id of this.live.keys()) this.remove(id)
  }
}
