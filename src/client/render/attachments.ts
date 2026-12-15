import * as THREE from 'three'
import { DEG, clamp } from '../../shared/geometry.js'
import { extents } from '../../shared/motion.js'
import type { Appearance, Attachment, Part } from '../../shared/content.js'
import { Batch, release } from './shapes.js'
import { enamel, coatGeometry } from './gpu/enamel.js'
import type { Tank, Piece } from './tank.js'

// All attachment transforms live below the same root as the animated tank.
// Neither the transmitted pose nor the authoritative hit geometry depends on
// the model, quality level or local display preferences.
type BuildPart = (part: Part, side: number, root: THREE.Group, solid: Batch, lit: Batch) => void
type Mount = {
  base: THREE.Group
  pivot: THREE.Group
  parent: THREE.Group
  def: Attachment
  z: number
  angle: number
}
const ease = (x: number) => x * x * (3 - 2 * x)
const curve = THREE.MathUtils.smoothstep

class Kit {
  readonly mounts: Mount[] = []
  readonly panels = new Map<THREE.Mesh, Piece[]>()
  readonly hot: boolean
  constructor(
    readonly style: Appearance,
    tank: Tank,
    draw: BuildPart,
  ) {
    this.hot = style.modules.some((m) => m.jets?.length)
    for (const def of style.modules) {
      const supports =
        def.anchor === 'tread'
          ? tank.belts.map((b) => b.joint)
          : [def.anchor === 'hull' ? tank.body : tank.turret]
      for (const [index, parent] of supports.entries()) {
        const root = new THREE.Group(),
          pivot = new THREE.Group()
        root.name = 'Attachment · ' + def.id
        const side = def.anchor === 'tread' ? Math.sign(tank.belts[index].pos[0]) || 1 : 1
        root.position.set(...def.pivot)
        if (def.anchor === 'emitter' && tank.model.emitter)
          root.position.add(new THREE.Vector3(...tank.model.emitter))
        const [x, y, z] = def.rotate
        // Local +X on either carriage points out toward its wheel faces.
        if (side < 0) {
          root.position.x *= -1
          root.position.z *= -1
        }
        root.rotation.set(x * DEG, y * DEG + (side < 0 ? Math.PI : 0), z * DEG, 'YXZ')
        root.add(pivot)
        this.mounts.push({ base: root, pivot, parent, def, z: root.position.z, angle: 0 })
        const solid = new Batch(),
          lit = new Batch()
        const pieces: Piece[] = []
        for (const p of def.parts) {
          if (p.detail && !tank.hero) continue
          for (const sign of p.mirror ? [1, -1] : [1]) {
            const start = solid.count
            draw(p, sign, pivot, solid, lit)
            if (solid.count === start) continue
            const assembly =
              'accessory-' +
              def.id +
              (supports.length > 1 ? '-' + index : '') +
              (p.assembly ? '-' + p.assembly : '') +
              (p.mirror ? (p.at[0] * sign < 0 ? '-left' : '-right') : '')
            pieces.push({ name: p.name ?? def.id, assembly, start, end: solid.count })
          }
        }
        if (solid.count) {
          const mesh = solid.mesh(enamel())
          coatGeometry(mesh.geometry, false)
          mesh.userData.trace = true
          pivot.add(mesh)
          this.panels.set(mesh, pieces)
        }
        if (lit.count) pivot.add(lit.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }), false))
      }
    }
  }
  apply(tank: Tank, show: boolean) {
    for (const m of this.mounts) {
      if (show) m.parent.add(m.base)
      else m.base.removeFromParent()
      m.angle = 0
    }
    for (const [mesh, pieces] of this.panels)
      if (show) tank.pieces.set(mesh, pieces)
      else tank.pieces.delete(mesh)
  }
  continueFrom(other: Kit | undefined) {
    if (this.style !== other?.style) return
    for (const [i, mount] of this.mounts.entries()) {
      const prior = other.mounts[i]
      if (!prior) continue
      mount.angle = prior.angle
      mount.pivot.quaternion.copy(prior.pivot.quaternion)
    }
  }
  pose(
    tank: Tank,
    t: number,
    dt: number,
    speed: number,
    turn: number,
    vertical: number,
    recoil: number,
    reduced: boolean,
  ) {
    for (const m of this.mounts) {
      const { anchor, motion } = m.def
      if (anchor === 'nose' || anchor === 'emitter') m.base.position.z = m.z + tank.nose.position.z
      if (!motion) continue
      const axis = motion.axis
      const drive = tank.showroom ? 6 : speed
      let value = 0
      if (!reduced)
        switch (motion.source) {
          case 'time':
            value = t
            break
          case 'travel':
          case 'fire': {
            const rate =
              motion.source === 'travel' ? drive : tank.showroom ? 0.31 : 0.07 + 0.93 * curve(recoil, 0, 0.72)
            m.angle = (m.angle + rate * dt * motion.degrees * DEG) % (Math.PI * 2)
            m.pivot.rotation[axis] = m.angle
            continue
          }
          case 'speed':
            value = clamp(Math.abs(drive) / 25, 0, 1)
            break
          case 'steering':
            value = clamp(turn * 0.8, -1, 1)
            break
          case 'air':
            value = clamp(vertical / 18, -1, 1)
            break
          case 'recoil':
            value = recoil
            break
        }
      m.pivot.rotation[axis] = value * motion.degrees * DEG
    }
  }
  dispose() {
    for (const mount of this.mounts) release(mount.base)
  }
}

// A telescoping transition retains the undercarriage, emblem, wheels, and
// cloth. The original panels tuck into the new shell as it extends, and
// reversing at any point retraces the same movement.
function shell(group: THREE.Group, amount: number, anchor: number, compression = 1, shift = 0) {
  const shown = amount > 0.001
  if (group.visible !== shown) {
    group.visible = shown
    group.traverse((o) => {
      if (o instanceof THREE.Mesh && 'trace' in o.userData) o.userData.trace = shown
    })
  }
  group.scale.set(Math.max(0.01, amount), Math.max(0.01, amount) * compression, Math.max(0.01, amount))
  group.position.y = anchor * (1 - amount) + shift
}

export class Attachments {
  private stored = new Map<Appearance, Kit>()
  current?: Kit
  private requested?: Appearance
  private phase = 0
  private fullyLowered = 0
  private heightLoss = 0
  private sizeStart = new THREE.Vector3(1, 1, 1)
  private sizeEnd = this.sizeStart.clone()
  private sizeTime = 1
  private duration = 0
  private previousDuration = 0
  private sizeKey = ''
  private normalAim: number
  constructor(
    private tank: Tank,
    private draw: BuildPart,
  ) {
    this.normalAim = tank.model.emitter?.[1] ?? 1.7
  }
  get deployment() {
    return ease(this.phase)
  }
  worldEmitter(out: THREE.Vector3) {
    const { tank, requested } = this
    if (requested?.emitter) {
      // Replacement modules sit under the turret. The stock nose can
      // be retracted to almost zero scale and only supplies recoil.
      out.set(...requested.emitter)
      out.z += tank.nose.position.z
      return tank.turret.localToWorld(out)
    }
    if (tank.model.emitter) return tank.nose.localToWorld(out.set(...tank.model.emitter))
  }
  select(style?: Appearance, lowered = 0) {
    this.fullyLowered = lowered
    if (this.requested === style) return
    this.requested = style
    if (this.current?.style === style) return
    if (!style && this.current?.style.transition) return
    this.remove()
    if (!style) return
    let kit = this.stored.get(style)
    if (!kit) {
      // Keep the two most recent fittings so picking the same flag back up
      // never rebuilds its geometry. A busy room has bounded mesh storage.
      if (this.stored.size >= 2) {
        const first = this.stored.keys().next().value!
        this.stored.get(first)!.dispose()
        this.stored.delete(first)
      }
      kit = new Kit(style, this.tank, this.draw)
    }
    this.stored.delete(style)
    this.stored.set(style, kit)
    this.current = kit
    kit.apply(this.tank, true)
    this.phase = style.transition ? 0 : 1
    this.articulate(this.deployment, this.heightLoss)
  }
  private remove() {
    if (!this.current) return
    this.current.apply(this.tank, false)
    this.current = undefined
    this.phase = 0
    this.articulate(0, this.heightLoss)
  }
  continueFrom(other: Attachments) {
    if (other.current && !this.current && !this.requested) {
      this.select(other.current.style)
      this.requested = undefined
    }
    if (this.current?.style === other.current?.style) {
      this.current?.continueFrom(other.current)
      this.phase = other.phase
    }
    this.heightLoss = other.heightLoss
    this.sizeTime = other.sizeTime
    this.duration = other.duration
    this.previousDuration = other.previousDuration
    this.sizeKey = other.sizeKey
    this.sizeStart.copy(other.sizeStart)
    this.sizeEnd.copy(other.sizeEnd)
    this.tank.root.scale.copy(other.tank.root.scale)
    this.articulate(this.deployment, this.heightLoss)
  }
  // Acceleration structures cache only a fully deployed, compact pose.
  // Never bake in a half-folded carriage or a partially stowed turret.
  trace<T>(draw: () => T): T {
    const pose = this.deployment,
      loss = this.heightLoss
    const desired = this.requested ? 1 : 0
    const rest = this.fullyLowered
    if (pose === desired && loss === rest) return draw()
    this.articulate(desired, rest)
    try {
      return draw()
    } finally {
      this.articulate(pose, loss)
      this.tank.root.updateWorldMatrix(true, true)
    }
  }
  private articulate(fit: number, loss: number) {
    const { tank, current } = this,
      style = current?.style
    const retract = 1 - curve(fit, 0.18, 0.92)
    const folded = style?.treads
    const squat = clamp(loss / 1.14, 0, 1)
    const deck = 1 - 0.73 * squat
    const turret = 1 - 0.46 * squat
    // Keep the optical axis at the height of the low cockpit and both
    // bottom runs just above their contact plane, even on a banked roof.
    const y = squat * (0.43 - this.normalAim * 0.54)
    shell(tank.chassis, style?.hideHull ? retract : 1, 1.03, deck)
    shell(tank.crown, style?.hideTurret ? retract : 1, 1.24, turret, y)
    shell(tank.nose, style?.hideNose ? retract : 1, 1.24, turret, y)
    tank.mast.position.y = -1.03 * squat
    for (const { pos, joint } of tank.belts) {
      const side = Math.sign(pos[0]) || 1
      joint.rotation.z = -side * (folded?.roll ?? 0) * DEG * fit
      joint.scale.y = 1 - 0.22 * squat
      joint.position.set(
        pos[0] + side * (folded?.spread ?? 0) * fit,
        pos[1] * joint.scale.y + (folded?.lift ?? 0) * fit,
        pos[2],
      )
    }
    if (!current) return
    for (const m of current.mounts) {
      const k = m.def.anchor === 'tread' ? curve(fit, 0.18, 0.96) : curve(fit, 0.04, 0.74)
      m.base.visible = k > 0.001
      m.pivot.scale.setScalar(Math.max(0.001, k))
      // Retract toward the centre of the deck rather than below the floor.
      m.pivot.position.y = (m.def.anchor === 'tread' ? 0 : 1.04 - m.base.position.y) * (1 - k)
    }
    for (const panel of current.panels.keys()) panel.userData.trace = panel.parent!.parent!.visible
  }
  animate(
    t: number,
    dt: number,
    speed: number,
    turn: number,
    vertical: number,
    recoil: number,
    flag: string,
    compression: number,
    reduced: boolean,
    enabled: boolean,
    limit = 1,
  ) {
    const { tank, requested } = this
    if (
      flag !== this.sizeKey ||
      (requested?.height !== undefined && this.sizeEnd.y !== requested.height) ||
      (!enabled && this.previousDuration)
    ) {
      const size = extents(tank.catalog.flags[flag]?.motion)
      this.sizeKey = flag
      this.sizeStart.copy(tank.root.scale)
      this.sizeEnd.set(size.scale * size.width, requested?.height ?? size.height, size.scale)
      const custom = requested?.height !== undefined ? requested.transition : 0
      this.duration = enabled ? Math.max(this.previousDuration, custom) : 0
      this.previousDuration = custom
      this.sizeTime = this.duration ? 0 : 1
    }
    if (this.sizeTime < 1) this.sizeTime = reduced ? 1 : Math.min(1, this.sizeTime + dt / this.duration)
    tank.root.scale.lerpVectors(this.sizeStart, this.sizeEnd, ease(this.sizeTime))
    const kit = this.current
    const before = this.phase
    if (kit) {
      const target = requested ? limit : 0
      const travel = kit.style.transition ? dt / kit.style.transition : 1
      this.phase = !enabled
        ? 0
        : reduced
          ? Number(target > 0.5)
          : clamp(target, Math.max(0, this.phase - travel), Math.min(1, this.phase + travel))
      kit.pose(tank, t, dt, speed, turn, vertical, recoil, reduced)
    }
    if (tank.showroom && !reduced) compression += (this.heightLoss - compression) * Math.exp(-dt * 10)
    if (Math.abs(compression - this.heightLoss) < 0.00001) compression = this.heightLoss
    if (this.heightLoss !== compression || before !== this.phase) {
      this.heightLoss = compression
      this.articulate(this.deployment, compression)
    }
    if (kit && !requested && !this.phase) this.remove()
  }
  dispose() {
    this.remove()
    for (const kit of this.stored.values()) kit.dispose()
    this.stored.clear()
  }
}
