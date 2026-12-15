import * as THREE from 'three'
import type { Gate, Point } from '../../shared/content.js'
import { DEG, randomSeed, TAU } from '../../shared/geometry.js'
import { halfGate, gateHeight } from '../../shared/layout.js'
import { type Batch, box, texture, transform, type V3 } from './shapes.js'

// Paint onto the upper deck without obscuring its masonry relief.
export function homeInlay(color: string, center: Point, floor: number, size: Point) {
  const sigil = texture(512, 512, (ctx, w) => {
    ctx.fillStyle = '#ffffff55'
    ctx.fillRect(0, 0, w, w)
    ctx.strokeStyle = '#fff'
    for (const edge of [4, 16]) {
      ctx.lineWidth = edge === 4 ? 8 : 2
      ctx.strokeRect(edge, edge, w - edge * 2, w - edge * 2)
    }
    ctx.translate(256, 256)
    for (let k = 0; k < 4; k++) {
      ctx.rotate(Math.PI / 2)
      ctx.fillStyle = '#ffffffdf'
      ctx.beginPath()
      ctx.moveTo(-38, 230)
      ctx.lineTo(0, 187)
      ctx.lineTo(38, 230)
      ctx.lineTo(0, 211)
      ctx.fill()
      ctx.fillRect(136, 224, 98, 10)
      ctx.fillRect(224, 136, 10, 98)
    }
    ctx.rotate(Math.PI * 0.25)
    ctx.lineWidth = 4
    ctx.strokeRect(-80, -80, 160, 160)
    ctx.lineWidth = 2
    ctx.strokeRect(-73, -73, 146, 146)
  })
  const mat = new THREE.MeshBasicMaterial({
    map: sigil,
    color,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), mat)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.set(center[0], floor + 0.036, center[1])
  mesh.name = 'Home inlay'
  mesh.renderOrder = -2
  return mesh
}

// A periodic curtain can flow continuously through the lintel without
// spinning the geometry, even when the two ends have different proportions.
export function gateVeil() {
  const stream = texture(512, 512, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, w, 0)
    for (const k of [0, 0.018, 0.08, 0.23, 0.5, 0.77, 0.92, 0.982, 1]) {
      const a = Math.pow(Math.abs(k * 2 - 1), 4)
      gradient.addColorStop(k, 'rgba(255,255,255,' + (0.18 + a * 0.7) + ')')
    }
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
    const random = randomSeed(872315)
    for (let j = 0; j < 164; j++) {
      const x = random() * w
      const y = random() * h
      const p = random() * TAU
      const r = random() * 7 + 2
      const len = 7 + random() * 136
      ctx.lineWidth = 0.6 + random() * 1.6
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.09 + random() * 0.38) + ')'
      for (const start of [y - h, y]) {
        ctx.beginPath()
        for (let k = 0; k <= 24; k++) {
          const z = start + (k / 24) * len
          ctx.lineTo(x + r * Math.sin(p + (z / 512) * TAU * 2) + 0.38 * r * Math.cos((z / 512) * TAU * 5), z)
        }
        ctx.stroke()
      }
    }
  })
  stream.wrapT = THREE.RepeatWrapping
  return stream
}

export function gatehouse(g: Gate, frame: Batch, light: Batch, veil: THREE.Texture, color: string) {
  const [x, z] = g.at,
    f = g.floor ?? 0,
    w = halfGate(g),
    h = gateHeight(g)
  const base = transform([x, f, z], [1, 1, 1], [0, -g.yaw * DEG, 0])
  const bar = (b: Batch, c: string, p: V3, s: V3) => b.add(box(), c, base.clone().multiply(transform(p, s)))
  for (const sign of [-1, 1]) {
    const side = sign * (w + 0.39)
    bar(frame, '#37424c', [side, h * 0.5, 0], [0.8, h, 1.12])
    bar(light, color, [sign * (w - 0.03), h * 0.5, 0], [0.116, h, 0.81])
    for (const u of [-1, 1]) {
      bar(light, color, [side, h * 0.5, u * 0.566], [0.129, h, 0.025])
      bar(light, '#e1fffd', [side + sign * 0.22, h * 0.5, u * 0.573], [0.032, h, 0.032])
    }
    for (const k of [0.03, 0.086, 0.905, 0.956]) {
      bar(frame, '#eac280', [side, h * k, 0], [1.17, 0.294, 1.47])
    }
    bar(frame, '#6f4e35', [side, h + 0.57, 0], [1.52, 0.44, 1.93])
    bar(light, color, [side, h + 0.94, 0], [0.9, 0.32, 0.9])
  }
  bar(frame, '#454046', [0, h + 0.26, 0], [w * 2 + 1.76, 0.62, 1.29])
  bar(light, color, [0, h - 0.083, 0], [w * 2, 0.12, 0.7])
  bar(light, color, [0, 0.036, 0], [w * 2, 0.052, 0.46])
  for (const k of [-1, 1]) bar(frame, '#edc78a', [0, h + 0.265, k * 0.65], [w * 2 + 0.9, 0.156, 0.07])
  const mat = new THREE.MeshBasicMaterial({
    map: veil,
    color,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, h), mat)
  sheet.rotation.y = -g.yaw * DEG
  sheet.position.set(x, f + h * 0.5, z)
  sheet.name = 'Gatehouse curtain'
  return sheet
}
