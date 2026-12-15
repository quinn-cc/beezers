import * as THREE from 'three'
import { TAU, randomSeed } from '../../shared/geometry.js'
import { warpRadius } from '../../shared/flag-flight.js'
import { texture } from './shapes.js'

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
  mesh.count = 0
  mesh.frustumCulled = false
  mesh.name = 'Flag coronas'
  mesh.renderOrder = 4
  return mesh
}
export class FlagPortals {
  readonly mesh = corona()
  private pose = new THREE.Object3D()
  private tint = new THREE.Color()
  begin() {
    this.mesh.count = 0
  }
  add(x: number, y: number, z: number, size: number, angle: number) {
    const { mesh, pose, tint } = this
    if (size < 0.002 || mesh.count + 3 > mesh.instanceMatrix.count) return
    for (let i = 0; i < 3; i++) {
      const radius = size * warpRadius * (1.08 - 0.157 * i)
      pose.position.set(x, y + size * 0.164 * (i - 1), z)
      pose.rotation.set(-Math.PI / 2, 0, angle * (i === 1 ? -0.86 : 1 + i * 0.2) + 2.47 * i)
      pose.scale.setScalar(radius)
      pose.updateMatrix()
      const strength = Math.min(1, size * 4)
      tint.setHex([0x75efff, 0xb884ff, 0xffe3a1][i]).multiplyScalar(strength * (i === 0 ? 2.5 : 1.7))
      mesh.setMatrixAt(mesh.count, pose.matrix)
      mesh.setColorAt(mesh.count++, tint)
    }
  }
  finish() {
    if (!this.mesh.count) return
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor!.needsUpdate = true
  }
}
