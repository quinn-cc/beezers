import type * as THREE from 'three'
import { FlightGear } from './flight-gear.js'
import { dist } from '../../shared/geometry.js'
import { pilotModel } from '../../shared/garage.js'
import type { Catalog } from '../../shared/content.js'
import type { Pilot } from '../../shared/types.js'
import type { RenderPlan } from './gpu/profile.js'
import { release } from './shapes.js'
import { Tank } from './tank.js'

// Models with independent animation state belong to one live pilot. Build the
// second level of detail ahead of time and switch without disposing meshes,
// reallocating canvases, or restarting recoil and tread animation.
export class Fleet {
  readonly live = new Map<string, Tank>()
  private standby = new Map<string, Tank>()
  readonly flight = new FlightGear()
  private primed = false

  constructor(
    private scene: THREE.Scene,
    private catalog: Catalog,
  ) {}

  begin(high: boolean) {
    this.primed = false
    if (!high) {
      for (const [id, tank] of this.standby) {
        if (!tank.hero) continue
        tank.dispose()
        this.standby.delete(id)
      }
    }
  }
  private remove(id: string) {
    this.standby.get(id)?.dispose()
    this.live.get(id)?.dispose()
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
  select(p: Pilot, viewer: Pilot, plan: RenderPlan, preload: boolean, enableStyle = true) {
    const { id, team } = p
    const style = enableStyle ? p.flag : ''
    const model = pilotModel(this.catalog, p, style)
    const cloth = plan.low ? 'fixed' : 'wave'
    const { teams } = this.catalog
    let tank = this.live.get(id)
    if (tank && (tank.model.id !== model.id || tank.team.id !== team || tank.cloth !== cloth)) {
      this.remove(id)
      tank = undefined
    }
    if (!tank) {
      tank = new Tank(model, teams[team], this.catalog, false, false, cloth)
      this.scene.add(tank.root)
      this.live.set(id, tank)
    }
    tank.equipStyle(style)
    if (viewer.id === id) return tank
    const distance = dist(viewer, p)
    const threshold = plan.ultra ? 34 : 21
    const detail = plan.high && distance < threshold + (tank.hero ? 12 : 0)
    // Stagger builds as pilots approach. Never prepare the entire fleet in
    // one gameplay frame. Each detailed tank keeps the compact ray geometry.
    let other = this.standby.get(id)
    if (
      plan.high &&
      !other &&
      !tank.hero &&
      ((!this.primed && (preload || distance < threshold + 44)) || detail)
    ) {
      other = new Tank(model, teams[team], this.catalog, true, false, cloth)
      other.proxy = tank
      this.primed = true
      this.standby.set(id, other)
    }
    if (other && (detail || tank.hero)) other.equipStyle(style)
    if (other && detail !== tank.hero) {
      other.continueFrom(tank)
      tank.root.removeFromParent()
      this.scene.add(other.root)
      if (plan.high) this.standby.set(id, tank)
      else {
        tank.dispose()
        this.standby.delete(id)
      }
      tank = other
      this.live.set(id, tank)
    }
    return tank
  }
  invalidate() {
    for (const tank of this.standby.values()) release(tank.root, true)
  }
  dispose() {
    for (const id of this.live.keys()) this.remove(id)
  }
}
