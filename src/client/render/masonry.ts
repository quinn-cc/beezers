import type { Sky } from './sky.js'
import { TunnelSigns } from './tunnel-signs.js'
import { Openings } from './openings.js'
import { hardware } from './gpu/finishes.js'
import * as THREE from 'three'
import { DEG, randomSeed } from '../../shared/geometry.js'
import type { Block, Layout } from '../../shared/content.js'
import { Batch, box, transform, type V3, type Color } from './shapes.js'
import { physicalTile } from './gpu/surfaces.js'
import { surface, Vines } from './landscape.js'

// Develop UVs along each face in world units before applying the block's
// rotation. Sloped decks preserve distance along the slope. All of the
// geometry for a given material goes into the same static buffer.
class TileBatch {
  readonly positions: number[] = []
  readonly rgb: number[] = []
  readonly uv: number[] = []
  private v = new THREE.Vector3()
  cuboid(base: THREE.Matrix4, center: V3, size: V3, color: Color, tile: number, ramp = false, tilt = 0) {
    const p = box().attributes.position,
      n = box().attributes.normal
    const world = base.clone().multiply(transform(center, size, [tilt, 0, 0]))
    const tint = new THREE.Color(color)
    const [w, h, d] = size
    const u0 = (world.elements[12] + world.elements[14]) * 0.017
    for (let i = 0; i < p.count; i++) {
      const v = this.v.fromBufferAttribute(p, i)
      if (ramp && v.z > 0) v.y = -0.5
      const top = Math.abs(n.getY(i)) > 0.9
      const along = Math.abs(n.getX(i)) > 0.9
      this.uv.push(
        u0 + (along ? v.z * d : v.x * w) / tile,
        (top ? v.z * (ramp ? Math.hypot(d, h) : d) : (v.y + 0.5) * h) / tile,
      )
      const c = top ? 1 : v.y < 0 ? 0.8 : 1.04
      this.rgb.push(tint.r * c, tint.g * c, tint.b * c)
      v.applyMatrix4(world)
      this.positions.push(v.x, v.y, v.z)
    }
  }
  add(root: THREE.Group, kind: 'limestone' | 'courtyard', low: boolean) {
    if (!this.positions.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    geometry.computeVertexNormals()
    const map = surface(kind)
    const mat = low
      ? new THREE.MeshLambertMaterial({ map, vertexColors: true })
      : physicalTile(kind, { vertexColors: true })
    const mesh = new THREE.Mesh(geometry, mat)
    mesh.name = 'Architecture • ' + kind
    mesh.userData.trace = kind
    mesh.castShadow = true
    mesh.receiveShadow = true
    root.add(mesh)
  }
}

export class Masonry {
  readonly trim = new Batch()
  private walls = new TileBatch()
  private ivy = new Vines()
  private rng = randomSeed(2268)
  private green: boolean
  private decks = new TileBatch()
  private panes = new Batch()
  readonly openings = new Openings()
  private signs = new TunnelSigns()
  private colors
  constructor(private map: Layout) {
    this.green = map.style.biome === 'coast' || map.style.biome === 'blossom'
    this.colors = {
      limestone: new THREE.Color(map.style.tile).lerp(new THREE.Color('#fff5e5'), 0.43),
      moulding: new THREE.Color(map.style.tile).lerp(new THREE.Color('#e5cf9f'), 0.54),
      footing: new THREE.Color(map.style.lane).lerp(new THREE.Color('#99825f'), 0.46),
      upper: new THREE.Color(map.style.trim).lerp(new THREE.Color('#685a46'), 0.56),
    }
  }

  private ramp(base: THREE.Matrix4, b: Block) {
    const [w, d] = b.size,
      h = b.height
    const slope = Math.atan2(h, d),
      len = Math.hypot(h, d)
    const { limestone, moulding, upper } = this.colors
    this.walls.cuboid(base, [0, h * 0.5, 0], [w, h, d], limestone, 7.7, true)
    this.decks.cuboid(base, [0, h * 0.5 + 0.012, 0], [w - 0.02, 0.023, len], limestone, 8.3, false, slope)
    for (const s of [-1, 1]) {
      if (this.green && d > 5 && h > 2) {
        const face = base.clone().multiply(transform([0, 0, 0], [1, 1, 1], [0, s * Math.PI * 0.5, 0]))
        const t = this.rng() * 0.18 + 0.19
        this.ivy.trail(
          face,
          d * t * s,
          h * (0.5 + t),
          w * 0.5 + 0.023,
          Math.min(d * 0.35, 9),
          Math.min(4.5, h * 0.41),
          (h * s) / d,
        )
      }
      const rail = base
        .clone()
        .multiply(transform([s * (w * 0.5 - 0.33), h * 0.5, 0], [1, 1, 1], [slope, 0, 0]))
      const line = (x: number, width: number, y: number, col: Color) => {
        this.trim.add(box(), col, rail.clone().multiply(transform([s * x, y, 0], [width, 0.042, len])))
      }
      line(0, 0.63, 0.03, moulding)
      line(-0.44, 0.29, 0.023, upper)
      line(-0.45, 0.102, 0.048, this.map.style.paint)
      for (let j = 1; j < Math.floor(len / 3.1); j++) {
        this.trim.add(
          box(),
          upper,
          rail.clone().multiply(transform([0, 0.056, j * 3.1 - len * 0.5], [0.62, 0.02, 0.05])),
        )
      }
    }
  }
  block(b: Block) {
    const [w, d] = b.size,
      h = b.height
    const base = transform([b.at[0], b.floor, b.at[1]], [1, 1, 1], [0, -b.yaw * DEG, 0])
    if (b.kind === 'ramp') return this.ramp(base, b)
    if (b.finish === 'crystal') {
      const wide = w >= d,
        span = Math.max(w, d),
        thickness = Math.min(w, d)
      const mount = base.clone().multiply(transform([0, 0, 0], [1, 1, 1], [0, wide ? 0 : Math.PI / 2, 0]))
      const cols = Math.max(1, Math.round(span / 8.5)),
        rows = Math.max(1, Math.round(h / 10))
      const ledge = (x: number, y: number, w: number, height: number, c: string) => {
        this.trim.add(box(), c, mount.clone().multiply(transform([x, y, 0], [w, height, thickness + 0.119])))
      }
      for (let i = 0; i <= cols; i++) {
        const x = (i / cols - 0.5) * span
        ledge(x, h * 0.5, 0.124, h, '#426171')
        for (let j = 0; j < rows; j++) {
          if (i === cols) continue
          const px = x + (span / cols) * 0.5,
            py = (h * (j + 0.5)) / rows
          this.panes.add(
            box(),
            (i + 3 * j) % 3 === 1 ? '#63ced7' : '#76b8d1',
            mount.clone().multiply(transform([px, py, 0], [span / cols - 0.026, h / rows - 0.02, thickness])),
          )
        }
      }
      for (let j = 0; j <= rows; j++) {
        const y = (h * j) / rows
        ledge(0, y, span, 0.12, '#324359')
        for (let i = 0; i <= cols; i++) {
          this.trim.add(
            box(),
            '#f2be70',
            mount
              .clone()
              .multiply(
                transform(
                  [(i / cols - 0.5) * span, y, 0],
                  [0.51, 0.51, thickness + 0.21],
                  [0, 0, Math.PI / 4],
                ),
              ),
          )
        }
      }
      return
    }
    const { limestone, footing, moulding, upper } = this.colors
    const glass = b.kind === 'glass',
      tower = b.kind === 'tower' || b.kind === 'hangar',
      rock = b.kind === 'rock'
    const facing = glass
      ? new THREE.Color(this.map.style.lane).lerp(new THREE.Color('#82bfb8'), 0.55)
      : rock
        ? new THREE.Color(this.map.style.cliff).lerp(limestone, 0.21)
        : limestone
    const cap = glass ? upper : moulding
    const roof = Math.min(h * 0.08, 0.32)
    this.walls.cuboid(base, [0, (h - roof) / 2, 0], [w, h - roof, d], facing, rock ? 16 : 8.15)
    this.decks.cuboid(base, [0, h - roof / 2, 0], [w + 0.1, roof, d + 0.1], limestone, 9.3)
    if (h < 1.4) return
    for (let side = 0; side < 4; side++) {
      const length = side % 2 ? d : w,
        depth = (side % 2 ? w : d) * 0.5
      const mount = base.clone().multiply(transform([0, 0, 0], [1, 1, 1], [0, (side * Math.PI) / 2, 0]))
      if (this.green && length > 6 && b.kind !== 'glass' && this.rng() < (tower ? 0.93 : 0.82)) {
        const count = Math.max(1, Math.floor(length / 12))
        for (let i = 0; i < count; i++) {
          const span = length / count
          const x = (i + 0.35 + 0.3 * this.rng()) * span - length * 0.5
          if ((tower && Math.abs(x) < length * 0.147) || this.rng() < 0.16) continue
          const w = Math.min(span * 0.77, 5.62 + this.rng() * 6)
          this.ivy.trail(mount, x, h, depth + 0.32, w, Math.min(h * 0.52, w * (0.29 + this.rng() * 0.24)))
        }
      }
      const part = (paint: Color, x: number, y: number, width: number, height: number, front: number) => {
        this.trim.add(
          box(),
          paint,
          mount.clone().multiply(transform([x, y, depth + front * 0.5 - 0.002], [width, height, front])),
          0.14,
        )
      }
      const foot = Math.min(1.28, h * 0.148)
      this.walls.cuboid(mount, [0, foot * 0.5, depth + 0.054], [length + 0.25, foot, 0.13], footing, 6.72)
      part(cap, 0, foot + 0.054, length + 0.31, 0.142, 0.17)
      part(upper, 0, h - roof - 0.06, length + 0.14, 0.123, 0.074)
      part(cap, 0, h - roof - 0.26, length + 0.32, 0.265, 0.17)
      if (length < 3.9 || h < 3) continue
      if (rock) {
        for (let j = 0; j < 3; j++) part(footing, 0, (0.22 + j * 0.265) * h, length + 0.014, 0.173, 0.013)
        continue
      }
      const columns = Math.min(15, Math.max(1, Math.floor(length / (tower ? 7.08 : 9.18) / 2) * 2 + 1))
      const bay = length / columns
      if (b.reflect) {
        part(upper, 0, foot + 0.44, length + 0.11, 0.52, 0.08)
        part('#9cffee', 0, foot + 0.412, length + 0.19, 0.128, 0.118)
        part('#baede4', 0, h - roof - 0.641, length + 0.13, 0.139, 0.088)
      }
      const sill = h - roof - 0.52
      if (tower && h > 6) {
        part(upper, 0, sill - 0.137, length + 0.22, 0.274, 0.115)
        part(cap, 0, sill - 0.366, length + 0.26, 0.17, 0.136)
        part('#b2975f', 0, sill - 0.284, length + 0.3, 0.059, 0.152)
      }
      for (let j = 0; j <= columns; j++) {
        const x = -length * 0.5 + j * bay
        const width = Math.min(bay * 0.21, tower ? 1.24 : 0.691)
        const px = j === 0 ? x + width * 0.4 : j === columns ? x - width * 0.4 : x
        this.walls.cuboid(mount, [px, sill * 0.5, depth + 0.107], [width, sill, 0.235], cap, 6.23)
        part(footing, px, foot * 0.5, width + 0.21, foot + 0.1, 0.306)
        part(moulding, px, foot + 0.094, width + 0.25, 0.23, 0.335)
        part(moulding, px, sill - 0.104, width + 0.23, 0.335, 0.305)
        if (j === columns) continue
        if (glass && h > 4.6) {
          const width = Math.min(bay * 0.65, h * 0.33, 3.34)
          this.openings.place(mount, [x + bay * 0.5, h * 0.502, depth + 0.016], width)
        }
        if (tower && h > 7) {
          if (j === (columns - 1) / 2) {
            const doorWidth = Math.min(bay * 0.74, h * 0.162, 3.56)
            if (doorWidth > 1.74)
              this.openings.place(mount, [0, 0.713 * doorWidth + 0.043, depth + 0.195], doorWidth, true)
            continue
          }
          const width = Math.min(3.03, bay * 0.49, h * 0.177)
          this.openings.place(mount, [x + bay * 0.5, h * 0.601, depth + 0.019], width)
          if (h > 14 && Math.min(j, columns - j - 1) % 2 === 1) {
            const under = Math.min(1.88, bay * 0.3)
            this.openings.place(mount, [x + bay * 0.5, foot + under + 0.69, depth + 0.021], under)
            part(upper, x + bay * 0.5, foot + under * 2 + 0.88, under * 1.23, 0.103, 0.269)
          }
        }
      }
    }
  }

  boundary(size: number, distance: number, angle: number) {
    const base = transform([0, 0, 0], [1, 1, 1], [0, angle, 0])
    this.walls.cuboid(
      base,
      [0, 0.755, distance + 0.39],
      [size + 0.8, 1.54, 0.81],
      this.colors.limestone,
      8.15,
    )
    this.decks.cuboid(base, [0, 1.57, distance + 0.41], [size + 0.8, 0.193, 1.04], this.colors.moulding, 5.6)
    const n = Math.ceil(size / 11)
    for (let j = 0; j < n; j++) {
      const x = size * (j / n - 0.5)
      const h = j % 3 === 0 ? 2.88 : 1.87
      this.walls.cuboid(base, [x, h * 0.5, distance + 0.521], [1.02, h, 1.17], this.colors.limestone, 6.6)
      this.trim.add(
        box(),
        this.colors.moulding,
        base.clone().multiply(transform([x, h, distance + 0.52], [1.27, 0.234, 1.29])),
      )
    }
  }
  add(root: THREE.Group, low: boolean, sky: Sky) {
    this.signs.add(root, this.map, low, this.trim, this.openings.sconces)
    if (!low) this.ivy.add(root)
    this.decks.add(root, 'courtyard', low)
    this.walls.add(root, 'limestone', low)
    if (this.trim.count) root.add(hardware(this.trim, 'sandstone', low))
    if (this.panes.count) {
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.48,
        roughness: 0.16,
        metalness: 0.34,
        depthWrite: false,
        envMapIntensity: 1.32,
      })
      const glass = this.panes.mesh(mat, false)
      glass.name = 'Curtain wall'
      glass.receiveShadow = true
      root.add(glass)
    }
    this.openings.add(root, sky, low)
  }
}
