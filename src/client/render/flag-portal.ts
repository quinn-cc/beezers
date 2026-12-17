import * as THREE from 'three'
import { TAU, randomSeed } from '../../shared/geometry.js'
import { warpRadius, type flightPose } from '../../shared/flag-flight.js'
import { HZ, type Pickup } from '../../shared/types.js'
import { texture } from './shapes.js'

const layerColors = [0x75efff, 0xb884ff, 0xffe3a1]
const sparkColors = [0x94fcff, 0xffd781, 0xccafff, 0xfff7df]
const goldenAngle = Math.PI * (3 - Math.sqrt(5))
const seed = randomSeed(791)
const paths = Array.from({ length: 52 }, (_, i) => ({
  azimuth: i * goldenAngle,
  phase: seed(),
  speed: 0.8 + seed() * 0.72,
  radius: 0.38 + seed() * 0.67,
  spread: (seed() - 0.5) * 0.28,
  fall: i % 4 ? 1.45 + 3.4 * seed() : -1.1 - 1.5 * seed(),
  width: 0.08 + seed() ** 2 * 0.24,
  tint: new THREE.Color(sparkColors[i % sparkColors.length]),
}))

// Three intersecting tapered crystals keep a bright center from above,
// below and edge-on. The tips fade to black under additive blending.
function star() {
  const shape = new THREE.OctahedronGeometry()
  const points = shape.attributes.position
  const vertices: number[] = []
  const colors: number[] = []
  const v = new THREE.Vector3()
  for (let axis = 0; axis < 3; axis++) {
    for (let i = 0; i < points.count; i++) {
      v.fromBufferAttribute(points, i)
      const tip = v.getComponent(axis) !== 0
      if (!tip) v.multiplyScalar(0.15)
      vertices.push(v.x, v.y, v.z)
      const glow = tip ? 0 : 1
      colors.push(glow, glow, glow)
    }
  }
  shape.dispose()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return geometry
}

export class PortalGlints extends THREE.InstancedMesh {
  private pose = new THREE.Object3D()
  private tint = new THREE.Color()
  constructor() {
    super(
      star(),
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      }),
      1536,
    )
    this.count = 0
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.frustumCulled = false
    this.name = 'Flag portal glints'
    this.renderOrder = 5
  }
  addBurst(x: number, y: number, z: number, size: number, time: number, distance: number) {
    if (size < 0.04 || distance >= 135) return
    const { pose, tint } = this
    const budget = Math.min(paths.length, (135 - distance) * 0.54, this.instanceMatrix.count - this.count)
    const span = Math.sqrt(size)
    for (let i = 0; i < budget; i++) {
      const p = paths[i]
      // Evaluating the orbit from the flight clock keeps it continuous
      // across dropped frames and avoids a particle list per pickup.
      const cycle = p.phase + time * p.speed
      const age = cycle - Math.floor(cycle)
      const light = Math.sin(age * Math.PI) * Math.min(1, budget - i)
      const a = p.azimuth + time * 0.76 + age * p.spread
      const r = warpRadius * span * (p.radius + p.spread * age)
      const height = 0.19 * Math.sin(3 * a) - (0.25 * age + 0.75 * age * age) * p.fall
      pose.position.set(x + r * Math.cos(a), y + height * span, z + r * Math.sin(a))
      pose.rotation.set(0.14 * Math.cos(a), a + age, 0.18 * Math.sin(a))
      const width = p.width * span * light
      pose.scale.set(width, width * (1.2 + age * 0.95), width)
      pose.updateMatrix()
      this.setMatrixAt(this.count, pose.matrix)
      this.setColorAt(this.count++, tint.copy(p.tint).multiplyScalar(5 * light * light * span))
    }
  }
}
// One mesh for all circulating layers. The iridescent outer edge frames a
// transparent opening so the white cloth stays readable through it.
function corona() {
  const tex = texture(512, 512, (c, w) => {
    c.translate(w / 2, w / 2)
    const light = c.createRadialGradient(0, 0, 0, 0, 0, 252)
    for (const [stop, color] of [
      [0, '#f0ffffde'],
      [0.06, '#c9ffff88'],
      [0.17, '#87cdfd2a'],
      [0.54, '#7d55ed23'],
      [0.63, '#ff90b13f'],
      [0.72, '#ffcf9368'],
      [0.8, '#927bff6e'],
      [0.85, '#84fffa8d'],
      [0.895, '#e7fffcb6'],
      [0.905, '#65fce889'],
      [0.94, '#68d4fd23'],
      [1, '#61ddff00'],
    ] as const)
      light.addColorStop(stop, color)
    c.fillStyle = light
    c.fillRect(-256, -256, w, w)
    const random = randomSeed(1452)
    c.lineCap = 'round'
    for (let i = 0; i < 72; i++) {
      const start = random() * TAU
      c.strokeStyle = ['#ffffffed', '#fff7c4df', '#85ffeecc', '#ff95e59c'][i % 4]
      c.beginPath()
      c.arc(0, 0, 142 + random() * 87, start, start + 0.055 + 0.79 * random() ** 2)
      c.lineWidth = 0.63 + random() ** 3 * 2.85
      c.stroke()
    }
    for (let j = 0; j < 110; j++) {
      const a = random() * TAU,
        r = 85 + random() * 152,
        s = 0.5 + random() * 2.4
      c.fillStyle = '#fffaffcd'
      c.beginPath()
      c.arc(Math.sin(a) * r, Math.cos(a) * r, s, 0, TAU)
      c.fill()
    }
  })
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
  })
  mat.forceSinglePass = true
  const geometry = new THREE.PlaneGeometry(2, 2, 28, 28)
  const p = geometry.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      r = Math.hypot(x, y),
      angle = Math.atan2(y, x)
    const ripple = 0.018 * Math.cos(7 * angle + r * 4) + 0.013 * Math.sin(13 * angle - r * 3)
    p.setXYZ(
      i,
      x * (1 + ripple),
      y * (1 + ripple),
      r * (0.024 * Math.sin(angle * 5 + r * 7) + 0.022 * Math.cos(angle * 8 - r * 3)),
    )
  }
  const mesh = new THREE.InstancedMesh(geometry, mat, 384)
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.name = 'Flag coronas'
  mesh.renderOrder = 4
  return mesh
}
export class FlagPortals {
  readonly mesh = corona()
  readonly glints = new PortalGlints()
  private pose = new THREE.Object3D()
  private tint = new THREE.Color()
  begin() {
    this.glints.count = this.mesh.count = 0
  }
  add(item: Pickup, air: ReturnType<typeof flightPose>, tick: number, eye: THREE.Vector3, reduced: boolean) {
    const { mesh, pose, tint } = this
    const { x, z, flight } = item
    const { y, portal: size } = air
    if (size < 0.002 || mesh.count + 3 > mesh.instanceMatrix.count) return
    const elapsed = (tick - (flight?.start ?? 0)) / HZ
    const angle =
      ((item.id * goldenAngle) % TAU) + (reduced ? 0 : flight?.path === 'depart' ? -elapsed : elapsed)
    const opening = air.opacity < 1
    for (let i = 0; i < 3; i++) {
      const orbit = angle * (i === 1 ? -1.5 : 1.21) + i * 2.47
      // The outer lip opens first. The inner lip stays behind briefly
      // as the opening closes around the cloth.
      const stagger = reduced ? 0 : (opening ? 1 - i : i - 1) * 0.48
      const radius = size * (1 + stagger * (1 - size)) * warpRadius * (1.08 - 0.157 * i)
      const offset = reduced ? 0 : 0.19 * size
      pose.position.set(x + offset * Math.cos(orbit), y + size * 0.32 * (i - 1), z + offset * Math.sin(orbit))
      pose.rotation.set(
        -Math.PI / 2 + (reduced ? 0 : 0.063 + i * 0.029),
        orbit,
        angle * (i === 1 ? -0.86 : 1 + i * 0.2) + 2.47 * i,
        'YXZ',
      )
      pose.scale.setScalar(radius)
      pose.updateMatrix()
      const strength = Math.min(1, size * 4)
      tint.setHex(layerColors[i]).multiplyScalar(strength * (i === 0 ? 2.5 : 1.7))
      mesh.setMatrixAt(mesh.count, pose.matrix)
      mesh.setColorAt(mesh.count++, tint)
    }
    if (!reduced) this.glints.addBurst(x, y, z, size, angle, Math.hypot(eye.x - x, eye.y - y, eye.z - z))
  }
  finish() {
    if (!this.mesh.count) return
    for (const batch of [this.mesh, this.glints]) {
      if (!batch.count) continue
      for (const attr of [batch.instanceMatrix, batch.instanceColor!]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0, batch.count * attr.itemSize)
        attr.needsUpdate = true
      }
    }
  }
}
