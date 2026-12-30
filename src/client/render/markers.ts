import { GateViews } from './gateways.js'
import { homeInlay, gatehouse } from './fortifications.js'
import { windHeading } from './gpu/flag-cloth.js'
import { flightPose } from '../../shared/flag-flight.js'
import { FlagPortals } from './flag-portal.js'
import { hardware, material, projected } from './gpu/finishes.js'
import * as THREE from 'three'
import type { Arena, Frame, Pilot, Position } from '../../shared/types.js'
import { BASE_RADIUS, FLAG_RADIUS, HEIGHT, individual, paletteFor } from '../../shared/types.js'
import { DEG } from '../../shared/geometry.js'
import { identifiesFlags, visible } from '../../shared/vision.js'
import { Batch, box, hoop, release, texture, transform } from './shapes.js'
import { type FlagPrints, Pennant } from './pennant.js'

function beacon(color: string, w: number, h: number) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(w * 0.48, w * 0.5, h, 24, 1, true),
    new THREE.MeshBasicMaterial({
      map: texture(16, 128, (c, x, y) => {
        const grad = c.createLinearGradient(0, 0, 0, y)
        grad.addColorStop(0, '#ffffff00')
        grad.addColorStop(0.65, '#ffffff48')
        grad.addColorStop(1, '#ffffffcf')
        c.fillStyle = grad
        c.fillRect(0, 0, x, y)
      }),
      transparent: true,
      color,
      depthWrite: false,
      side: THREE.DoubleSide,
      opacity: 0.68,
    }),
  )
  mesh.position.y = h * 0.5
  return mesh
}
function ring(color: string, r: number, thickness = 0.14) {
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(r - thickness, r, 56),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.04
  return mesh
}
// The two non-team objectives have their own silhouettes. Neither is a flag type.
class Trophy {
  readonly root = new THREE.Group()
  private readonly glow = beacon('#ffc64e', 4.8, 6)
  private readonly circle = ring('#ffd071', 2.5)
  private readonly prize: THREE.Mesh
  private readonly surface = material('bronze')
  constructor(crown: boolean) {
    const model = new Batch()
    const gold = '#ffbf37',
      edge = '#fff2a4',
      enamel = '#005c63'
    if (crown) {
      model.cylinder(gold, [0, -0.32, 0], [2.08, 0.54, 2.08], 24, undefined, 1.09)
      model.cylinder(enamel, [0, -0.3, 0], [2.2, 0.2, 2.2], 24)
      model.cylinder(edge, [0, -0.56, 0], [2.2, 0.09, 2.2], 24)
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4,
          x = Math.sin(a),
          z = Math.cos(a)
        const h = i % 2 === 0 ? 0.93 : 0.62
        model.cylinder(
          gold,
          [x * 1.09, h / 2 - 0.12, z * 1.09],
          [1.08, h, 0.28],
          4,
          [0.14, a, 0],
          0.067,
          true,
        )
        model.sphere(edge, [x * 1.16, h - 0.13, z * 1.16], [0.16, 0.16, 0.16], 8)
        model.box(
          i % 2 === 0 ? '#22dcb0' : '#fff3bc',
          [x * 1.11, -0.3, z * 1.11],
          [0.22, 0.22, 0.09],
          [0, a, Math.PI / 4],
        )
      }
    } else {
      // A fluted relay baton, with a luminous core when it has been charged.
      model.cylinder(enamel, [0, 0, 0], [0.49, 2.96, 0.49], 12)
      model.cylinder(gold, [0, 0, 0], [0.55, 1.45, 0.55], 12)
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3
        model.box(edge, [0.26 * Math.sin(a), 0, 0.26 * Math.cos(a)], [0.06, 1.29, 0.06], [0, a, 0])
      }
      for (const dir of [-1, 1]) {
        model.cylinder(gold, [0, 1.4 * dir, 0], [0.65, 0.34, 0.65], 12)
        model.cylinder(edge, [0, 1.55 * dir, 0], [0.71, 0.1, 0.71], 12)
        model.cylinder(edge, [0, 0.78 * dir, 0], [0.61, 0.09, 0.61], 12)
      }
    }
    this.prize = model.mesh(this.surface)
    projected(this.prize.geometry, 'bronze')
    if (!crown) this.prize.rotation.z = Math.PI / 5
    this.root.add(this.glow, this.circle, this.prize)
  }
  update(item: Frame['teamFlags'][number], carrier: Pilot | undefined, t: number) {
    this.circle.visible = this.glow.visible = !carrier
    const p = carrier ?? item
    this.root.position.set(p.x, p.y + (carrier ? 4.5 : 3.4) + 0.19 * Math.sin(2.6 * t), p.z)
    this.circle.position.y = p.y - this.root.position.y + 0.05
    this.glow.position.y = this.circle.position.y + 3
    this.prize.scale.setScalar(carrier ? 0.74 : 1.34)
    this.surface.emissive.setHex(item.charged ? 0x458377 : 0x2f1b03)
    this.root.rotation.y = 0.93 * t
  }
}

// A pennant that cannot be taken because the slot is occupied would
// otherwise sweep across the whole cockpit as the tank drives through it.
// Leave the radar, server pickup test and distant silhouette untouched.
export function looseFlagOpacity(eye: Position, foot: Position) {
  const d = Math.hypot(eye.x - foot.x, eye.y - foot.y - 1.2, eye.z - foot.z)
  return THREE.MathUtils.smoothstep(d, FLAG_RADIUS * 0.78, FLAG_RADIUS * 1.58)
}

/** World-space tip of a visible flagpole, after flight and tank motion. */
type FlagLabel = { point: Position; name: string; color?: string; carried?: boolean }

class Marker {
  readonly root = new THREE.Group()
  readonly label: FlagLabel = { point: new THREE.Vector3(), name: '' }
  private readonly flag: Pennant
  private readonly surfaces: THREE.Material[]
  constructor(low: boolean, color = '#ffffff') {
    const clothHeight = 0.8
    const top = 0.8 + clothHeight
    const b = new Batch()
    b.cylinder('#2b3640', [0, top / 2, 0], [0.038, top, 0.038], 8)
    b.sphere('#e8bc63', [0, top, 0], [0.072, 0.072, 0.072], 8)
    b.cylinder('#273954', [0, 0.034, 0], [0.28, 0.068, 0.28], 8)
    this.flag = new Pennant(1.2, clothHeight, color, low ? 'fixed' : 'wave')
    this.flag.root.position.y = top
    const pole = hardware(b, 'bronze')
    this.surfaces = [pole.material, this.flag.mesh.material]
    for (const surface of this.surfaces) {
      surface.transparent = true
      surface.forceSinglePass = true
    }
    this.flag.mesh.material.alphaTest = 0.015
    this.root.add(pole, this.flag.root)
  }
  power(print?: THREE.Texture) {
    this.flag.paint('#ffffff', print)
  }
  update(camera: THREE.Camera, t: number, item: Position, fade = 1, velocity = 0) {
    const opacity = fade * looseFlagOpacity(camera.position, item)
    this.root.visible = opacity > 0
    if (!this.root.visible) return
    this.root.position.set(item.x, item.y, item.z)
    this.label.point.x = item.x
    this.label.point.z = item.z
    this.label.point.y = item.y + this.flag.root.position.y
    for (const surface of this.surfaces) {
      surface.opacity = opacity
      surface.depthWrite = opacity === 1
    }
    if (this.flag.mode === 'fixed') {
      this.flag.root.rotation.y = camera.rotation.y + Math.PI / 2
      return
    }
    this.flag.root.rotation.y = windHeading(item, t)
    // Distant sheets have a shared wind direction and distinct local gusts.
    const phase = t + 0.019 * item.x + 0.031 * item.z
    this.flag.update(phase, 0, velocity)
  }
}

export class Markers {
  root = new THREE.Group()
  readonly gateways = new GateViews()
  readonly labels: FlagLabel[] = []
  private trophy?: Trophy
  private teamFlags = new Map<string, Marker>()
  private portals = new FlagPortals()
  private spare: Marker[] = []
  private items = new Map<number, Marker>()
  constructor(
    private arena: Arena,
    private prints: FlagPrints,
  ) {
    const { catalog, map, rules } = arena
    this.root.add(this.portals.mesh, this.portals.glints)
    if (rules.mode === 'crown' || rules.mode === 'relay') {
      this.trophy = new Trophy(rules.mode === 'crown')
      this.root.add(this.trophy.root)
    }
    if (!individual(rules.mode)) {
      rules.teams.forEach((id, i) => {
        const color = paletteFor(catalog, id).body
        const [x, z] = map.bases[i]
        const deck = map.basePlatforms?.[i]
        if (deck) {
          const inlay = homeInlay(color, map.bases[i], deck.floor, deck.size)
          if (deck.yaw) inlay.rotateZ((-deck.yaw * Math.PI) / 180)
          this.root.add(inlay)
          return
        }
        const border = beacon(color, BASE_RADIUS * 2, 0.75)
        border.position.x = x
        border.position.z = z
        const loop = ring(color, BASE_RADIUS, 0.19)
        loop.position.set(x, 0.04, z)
        this.root.add(loop, border)
      })
    }
    if (rules.mode === 'relay')
      map.beacons.forEach(([x, z]) => {
        const mesh = beacon('#ffbe00', 8.2, 7)
        mesh.position.x = x
        mesh.position.z = z
        this.root.add(mesh)
      })
    const b = new Batch(),
      lit = new Batch()
    map.gates.forEach((pair, i) => {
      const glow = ['#9138fc', '#167bd2', '#ff6470', '#16c79d'][i % 4]
      for (const [j, gate] of pair.entries()) {
        this.root.add(this.gateways.add(gate, gate.loop ? gate : pair[1 - j], glow))
        // Imported arenas supply their own posts and lintels.
        if (map.surface) continue
        const [x, z] = gate.at
        if (gate.halfWidth || gate.height || gate.floor) {
          gatehouse(gate, b, lit, glow)
          continue
        }
        const matrix = transform([x, 2.52, z], [1, 1, 1], [0, -gate.yaw * DEG, 0])
        const arc = (to: Batch, color: string, width: number, rad: number, localZ: number) => {
          to.add(hoop(width, 80), color, matrix.clone().multiply(transform([0, 0, localZ], [rad, rad, rad])))
        }
        // Keep the inner bore clear. Match the ring to the full aperture
        // and seat the luminous strips on both faces of the metal.
        arc(b, '#34405a', 0.057, 8.08, 0)
        for (const d of [-1, 1]) {
          arc(b, '#af8153', 0.018, 7.84, 0.32 * d)
          arc(lit, glow, 0.014, 7.41, 0.43 * d)
          arc(lit, '#b0fdff', 0.005, 6.45, 0.21 * d)
          for (let j = -5; j <= 5; j++) {
            const theta = (j * Math.PI) / 8
            const mount = matrix.clone().multiply(transform([0, 0, 0], [1, 1, 1], [0, 0, theta]))
            b.add(
              box(),
              '#776050',
              mount.clone().multiply(transform([0, 3.585, d * 0.35], [0.27, 0.85, 0.36])),
            )
            lit.add(
              box(),
              '#d7fcff',
              mount.clone().multiply(transform([0, 3.57, d * 0.539], [0.092, 0.58, 0.024])),
            )
          }
        }
      }
    })
    if (b.count)
      this.root.add(
        hardware(b, 'bronze'),
        lit.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }), false),
      )
  }

  private low = false
  update(
    frame: Frame,
    camera: THREE.Camera,
    t: number,
    viewer: Pilot,
    showFlags: boolean,
    reduced = false,
    low = false,
  ) {
    if (this.low !== low) {
      for (const mark of [...this.items.values(), ...this.teamFlags.values(), ...this.spare])
        release(mark.root)
      this.items.clear()
      this.teamFlags.clear()
      this.spare.length = 0
      this.low = low
    }
    this.portals.begin()
    this.labels.length = 0
    const identify = identifiesFlags(viewer, this.arena)
    const tick = frame.presentationTick ?? frame.tick
    const gravity = this.arena.map.gravity
    const active = new Set<number>()
    for (const item of frame.pickups) {
      active.add(item.id)
      let mark = this.items.get(item.id)
      const air =
        item.flight && tick >= item.flight.start ? flightPose(item.flight, gravity, tick) : undefined
      if (!showFlags || (item.cooldown > 0 && !air)) {
        if (mark) mark.root.visible = false
        continue
      }
      if (!mark) {
        mark = this.spare.pop() ?? new Marker(low)
        this.root.add(mark.root)
        this.items.set(item.id, mark)
      }
      if (air?.portal) this.portals.add(item, air, tick, camera.position, reduced || low)
      mark.update(
        camera,
        reduced ? 0 : t,
        air ? { ...item, y: air.y } : item,
        air?.opacity,
        reduced ? 0 : air?.velocity,
      )
      if (!mark.root.visible) continue
      const flag = identify && item.flag ? this.arena.catalog.flags[item.flag] : undefined
      // Reset pooled markers when a new pickup or viewer has no disclosed code.
      mark.power(flag ? this.prints.identified(flag.id) : undefined)
      if (flag) {
        mark.label.name = flag.name
        this.labels.push(mark.label)
      }
    }
    this.portals.finish()
    for (const [id, mark] of this.items) {
      if (active.has(id)) continue
      if (this.spare.length < 12) {
        mark.root.visible = false
        this.spare.push(mark)
      } else release(mark.root)
      this.items.delete(id)
    }
    for (const item of frame.teamFlags) {
      if (item.team === '*' && this.trophy) {
        const carrier = frame.pilots.find((p) => p.id === item.owner)
        this.trophy.root.visible = carrier
          ? carrier.id !== viewer.id
          : looseFlagOpacity(camera.position, item) > 0
        this.trophy.update(item, carrier, t)
        continue
      }
      let mark = this.teamFlags.get(item.team)
      if (!mark) {
        mark = new Marker(low, paletteFor(this.arena.catalog, item.team).body)
        this.root.add(mark.root)
        this.teamFlags.set(item.team, mark)
      }
      if (item.owner) {
        // Visible tanks fly the pennant on their own model. Cloaking only
        // hides the hull, so keep the objective visible above its carrier.
        const carrier = frame.pilots.find((p) => p.id === item.owner)
        if (carrier?.hp && !visible(viewer, carrier, this.arena, 'scene'))
          mark.update(camera, reduced ? 0 : t, { x: carrier.x, y: carrier.y + HEIGHT, z: carrier.z })
        else mark.root.visible = false
      } else {
        const air = item.flight ? flightPose(item.flight, gravity, tick) : undefined
        mark.update(
          camera,
          reduced ? 0 : t,
          air ? { ...item, y: air.y } : item,
          air?.opacity,
          reduced ? 0 : (air?.velocity ?? item.vy),
        )
        const team = this.arena.catalog.teams[item.team]
        if (identify && mark.root.visible && team) {
          mark.label.name = team.name + ' flag'
          mark.label.color = paletteFor(this.arena.catalog, item.team).hud
          this.labels.push(mark.label)
        }
      }
    }
  }
}
