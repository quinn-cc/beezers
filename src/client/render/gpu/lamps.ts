import { apertureTick } from '../../presentation.js'
import { aperture } from '../../../shared/door.js'
import { HZ } from '../../../shared/types.js'
import { shotStyle, shotTint } from '../../../shared/shots.js'
import type { Flares } from './flares.js'
import * as THREE from 'three'
import type { Arena, Frame, GameEvent, Position } from '../../../shared/types.js'
import { paletteFor } from '../../../shared/types.js'
import { cast } from '../../../shared/geometry.js'

// Cover multiple full 24-pilot wipeouts within the smoke lifetime.
export const maxBursts = 64
export interface Fireball extends Position {
  mushroom?: boolean
  scale?: number
  age: number
  seed: number
  volume: number
}
type Lamp = Position & { color: THREE.Color; energy: number; range: number }
type Pulse = Lamp & { age: number; life: number; blast: boolean; mushroom: boolean; melt: boolean }
const ice = new THREE.Color('#72eaff'),
  amber = new THREE.Color('#ff993e'),
  spark = new THREE.Color('#ffbf68')
const white = new THREE.Color('#fffaef')
const start = new THREE.Color('#ffe69d'),
  end = new THREE.Color('#fc5122')

// Keep the number of point lights stable, even during a volley. Shader
// programs therefore do not need recompilation in the middle of a round.
export class Lamps {
  private live: THREE.PointLight[] = []
  private frustum = new THREE.Frustum()
  private clip = new THREE.Matrix4()
  private sphere = new THREE.Sphere()
  private flashes: Pulse[] = []
  readonly bursts: Fireball[] = []
  private hues = new Map<string, THREE.Color>()
  constructor(
    private root: THREE.Scene,
    private arena: Arena,
  ) {
    for (const id of Object.keys(arena.catalog.teams))
      this.hues.set(id, new THREE.Color(paletteFor(arena.catalog, id).hud))
  }
  private color(hex: string) {
    let value = this.hues.get(hex)
    if (!value) this.hues.set(hex, (value = new THREE.Color(hex)))
    return value
  }
  event(e: GameEvent) {
    let plume: Fireball | undefined
    const add = (energy: number, range: number, life: number, color: THREE.Color, offset = 0) => {
      this.flashes.push({
        x: e.x,
        y: e.y + offset,
        z: e.z,
        color: color.clone(),
        energy,
        range,
        life,
        age: 0,
        blast: e.kind === 'blast' && (!e.defeat || e.defeat === 'blast' || e.defeat === 'mushroom'),
        mushroom: e.kind === 'blast' && e.defeat === 'mushroom',
        melt: e.kind === 'blast' && e.defeat === 'melt',
      })
    }
    if (e.kind === 'blast' && e.defeat === 'fracture') return
    if (e.kind === 'blast' && e.defeat === 'melt') {
      add(328, 15, 3.55, amber, 1.48)
    } else if (e.kind === 'blast' && e.defeat === 'incinerate') {
      add(425, 16, 1.07, amber, 1.53)
    } else if (e.kind === 'blast') {
      const mushroom = e.defeat === 'mushroom'
      // Keep the crown inside the expanding front. Scale gently so custom
      // cascades with very large reach never fill the entire arena.
      const scale = mushroom ? THREE.MathUtils.clamp(Math.sqrt((e.value ?? 15) / 15), 0.65, 1.6) : 1
      plume = { mushroom, scale, x: e.x, y: e.y, z: e.z, age: 0, seed: Math.random() * 16, volume: 0 }
      this.bursts.push(plume)
      if (mushroom) add(5750 * scale, 81 * scale, 2.42, amber, 4.7 * scale)
      else add(1610, 56, 1.88, amber, 2.6)
    } else if (e.kind === 'fire' || e.kind === 'wave' || e.kind === 'bounce' || e.kind === 'spark') {
      const visual = shotStyle(this.arena.catalog.flags[e.info ?? '']?.shot)
      const hue = visual.tint
        ? this.color(shotTint(this.arena.catalog, e.team ?? '', e.info ?? ''))
        : undefined
      const gain = visual.brightness ?? 1
      if (e.kind === 'fire')
        add(
          visual.flash ? 87 * gain * visual.flash : 48 * gain,
          visual.flash ? 12 : 10,
          visual.flash ? 0.083 : 0.107,
          hue ?? amber,
        )
      else if (e.kind === 'wave') add(195 * gain, 15, 0.35, hue ?? ice, 0.8)
      else add(38 * gain, 8, 0.19, hue ?? spark, 0.16)
    } else if (e.kind === 'door' && e.info !== 'blocked') add(112, 10, 0.18, ice)
    else if (e.kind === 'warp' && e.end) {
      add(450, 20, 0.42, ice, 1.55)
      this.event({ kind: 'warp', who: e.who, ...e.end })
    } else if (e.kind === 'block' && !e.info) add(336, 17, 0.46, this.color('#3cafff'), 1.65)
    else if (e.kind === 'warp' || e.kind === 'block') add(195, 15, 0.35, ice, 0.8)
    else if (e.kind === 'launch') add(46, 7, 0.25, start, 0.35)
    if (this.flashes.length > 64) this.flashes.shift()
    if (this.bursts.length > maxBursts) this.bursts.shift()!.volume = 0
    return plume
  }
  update(
    frame: Frame,
    camera: THREE.PerspectiveCamera,
    dt: number,
    enabled: boolean,
    reduced: boolean,
    budget = 4,
    flares?: Flares,
  ) {
    const eye = camera.position
    const wanted = enabled ? budget : 0
    if (enabled)
      this.frustum.setFromProjectionMatrix(
        this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
      )
    while (this.live.length > wanted) this.live.pop()!.removeFromParent()
    while (this.live.length < wanted) {
      const light = new THREE.PointLight(0xffffff, 0, 1, 2)
      this.root.add(light)
      this.live.push(light)
    }
    for (let i = this.bursts.length - 1; i >= 0; i--)
      if ((this.bursts[i].age += dt) > 3.36) this.bursts.splice(i, 1)
    const best: { lamp: Lamp; score: number }[] = []
    const candidate = (p: Position, energy: number, range: number, color: THREE.Color) => {
      if (!enabled) return
      const d = (p.x - eye.x) ** 2 + (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2
      this.sphere.center.set(p.x, p.y, p.z)
      this.sphere.radius = range
      // A distant visible burst can illuminate the wall next to it. Nearby
      // off-screen flashes still affect the floor at the cockpit.
      if (d > range * range && !this.frustum.intersectsSphere(this.sphere)) return
      const score = energy / (18 + d)
      if (best.length === wanted && score <= best[wanted - 1].score) return
      // An unseen source on the far side of a wall cannot light the cockpit.
      if (cast(this.arena.map, eye, p, 0, 'shot')) return
      const placement = best.findIndex((other) => score > other.score)
      best.splice(placement === -1 ? best.length : placement, 0, {
        lamp: { x: p.x, y: p.y, z: p.z, color, energy, range },
        score,
      })
      if (best.length > wanted) best.pop()
    }
    this.flashes = this.flashes.filter((f) => {
      f.age += dt
      if (f.age >= f.life) return false
      const t = f.age / f.life
      const intensity = f.melt
        ? (0.35 + 0.65 * THREE.MathUtils.smoothstep(t, 0, 0.1)) *
          (1 - THREE.MathUtils.smoothstep(t, 0.16, 0.96)) *
          (0.94 + 0.06 * Math.sin(77 * t))
        : f.blast
          ? Math.exp(-t * 3.6) *
            (0.78 + 0.18 * Math.sin(t * 35) + (reduced ? 0 : 5.1 * Math.exp(-f.age * 21)))
          : Math.pow(1 - t, 1.8)
      if (f.melt) {
        f.y -= dt * 1.16 * (1 - THREE.MathUtils.smoothstep(t, 0.17, 0.42))
        f.color.copy(amber).lerp(end, Math.min(t * 2, 1))
      }
      if (f.blast) {
        f.color
          .copy(start)
          .lerp(end, Math.min(1, t * (f.mushroom ? 1.57 : 2.35)))
          .lerp(white, reduced ? 0 : Math.exp(-f.age * (f.mushroom ? 5.75 : 18)))
        f.y += dt * 2.4
      }
      candidate(f, f.energy * intensity * (reduced ? 0.28 : 1), f.range, f.color)
      return true
    })
    if (enabled) {
      if (flares)
        for (let i = 0; i < flares.lightCount; i++) {
          const { at, gain, color } = flares.lights[i]
          candidate(at, gain, 3.15, this.color(color))
        }
      const tick = apertureTick(frame)
      for (const p of frame.pilots) {
        const d = p.door
        if (!d || !p.hp || tick < d.start || tick >= d.expires) continue
        const style = this.arena.catalog.flags[p.flag]?.use
        if (style?.kind !== 'door' || style.glow === 0) continue
        const fade = Math.min(1, (d.expires - tick) / (HZ * 0.17))
        candidate(aperture(d, tick), fade * (reduced ? 19 : 69) * (style.glow ?? 1), 11, ice)
      }
      for (const q of frame.shots)
        if (q.kind !== 'wave' && q.kind !== 'pod') {
          const look = shotStyle(this.arena.catalog.flags[q.flag]?.shot)
          const filament = look.body === 'filament',
            flare = look.body === 'flare'
          const paint = look.tint
            ? this.color(shotTint(this.arena.catalog, q.team, q.flag))
            : flare
              ? amber
              : (this.hues.get(q.team) ?? spark)
          candidate(
            q,
            (reduced ? 9 : filament ? 24 : flare ? 28 : 18) * (look.brightness ?? 1),
            filament ? 14 : 10,
            paint,
          )
        }
      for (const [i, light] of this.live.entries()) {
        const slot = best[i]?.lamp
        if (slot) {
          light.position.set(slot.x, slot.y, slot.z)
          light.color.copy(slot.color)
          light.intensity = slot.energy
          light.distance = slot.range
        } else {
          light.intensity = 0
          light.distance = 1
        }
      }
    }
  }
}
