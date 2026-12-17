import type { Sky } from './sky.js'
import { Tracery } from './tracery.js'
import { TunnelSigns } from './tunnel-signs.js'
import { Openings } from './openings.js'
import { hardware } from './gpu/finishes.js'
import * as THREE from 'three'
import { DEG, randomSeed } from '../../shared/geometry.js'
import type { Block, Layout } from '../../shared/content.js'
import { Batch, box, transform, type V3, type Color } from './shapes.js'
import { physicalTile } from './gpu/surfaces.js'
import { surface, Vines } from './landscape.js'

type Bay = { windows: THREE.Vector2[][] }

// Develop UVs along each face in world units before applying the block's
// rotation. Sloped decks preserve distance along the slope. All of the
// geometry for a given material goes into the same static buffer.
class TileBatch {
  readonly positions: number[] = []
  readonly rgb: number[] = []
  readonly uv: number[] = []
  private v = new THREE.Vector3()
  private facades: { first: number; end: number; normal: THREE.Vector3 }[] = []
  cuboid(
    base: THREE.Matrix4,
    center: V3,
    size: V3,
    color: Color,
    tile: number,
    ramp = false,
    tilt = 0,
    openings?: Bay[][],
  ) {
    const p = box().attributes.position,
      n = box().attributes.normal
    const world = base.clone().multiply(transform(center, size, [tilt, 0, 0]))
    const tint = new THREE.Color(color)
    const [w, h, d] = size
    const u0 = (world.elements[12] + world.elements[14]) * 0.017
    const emit = (v: THREE.Vector3, top: boolean, along: boolean) => {
      this.uv.push(
        u0 + (along ? v.z * d : v.x * w) / tile,
        (top ? v.z * (ramp ? Math.hypot(d, h) : d) : (v.y + 0.5) * h) / tile,
      )
      const c = top ? 1 : 0.8 + (v.y + 0.5) * 0.24
      this.rgb.push(tint.r * c, tint.g * c, tint.b * c)
      v.applyMatrix4(world)
      this.positions.push(v.x, v.y, v.z)
    }
    for (let i = 0; i < p.count; i++) {
      const v = this.v.fromBufferAttribute(p, i)
      if (ramp && v.z > 0) v.y = -0.5
      const top = Math.abs(n.getY(i)) > 0.9
      if (openings && !top) continue
      emit(v, top, Math.abs(n.getX(i)) > 0.9)
    }
    // At the far end of the Abbey, a depth-buffer step is wider than the
    // gap between a pane and its wall. Tile right up to each glass outline
    // so the two materials never compete for a fragment, in either renderer.
    openings?.forEach((bays, side) => {
      const along = side % 2 === 1
      const s = side < 2 ? 1 : -1
      const first = this.positions.length / 3
      const length = along ? d : w
      const count = Math.max(1, bays.length)
      // A whole row of level sills would be merged into a single long edge
      // by the triangulator. Keep their endpoints to avoid T-junctions.
      for (let j = 0; j < count; j++) {
        const left = (j / count - 0.5) * length
        const right = ((j + 1) / count - 0.5) * length
        const border = [
          new THREE.Vector2(left, 0),
          new THREE.Vector2(right, 0),
          new THREE.Vector2(right, h),
          new THREE.Vector2(left, h),
        ]
        const holes = bays[j]?.windows ?? []
        const triangles = THREE.ShapeUtils.triangulateShape(border, holes)
        const points = border.concat(...holes)
        for (const triangle of triangles)
          for (const i of triangle) {
            const { x, y } = points[i]
            emit(
              this.v.set(along ? 0.5 * s : (s * x) / w, y / h - 0.5, along ? (-s * x) / d : 0.5 * s),
              false,
              along,
            )
          }
      }
      const normal = new THREE.Vector3(along ? s : 0, 0, along ? 0 : s).transformDirection(base)
      this.facades.push({ first, end: this.positions.length / 3, normal })
    })
  }
  add(root: THREE.Group, kind: 'limestone' | 'courtyard', low: boolean) {
    if (!this.positions.length) return
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.rgb, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    geometry.computeVertexNormals()
    // Tiny triangles beside the arches lose normal precision when rounded
    // to the GPU's float coordinates. Each wall has one exact orientation.
    const normals = geometry.getAttribute('normal')
    for (const { first, end, normal } of this.facades)
      for (let i = first; i < end; i++) normals.setXYZ(i, normal.x, normal.y, normal.z)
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
  private tracery?: Tracery
  private rng = randomSeed(2268)
  private green: boolean
  private decks = new TileBatch()
  private panes = new Batch()
  readonly openings = new Openings()
  private signs = new TunnelSigns()
  private colors
  constructor(private map: Layout) {
    const gothic = map.style.architecture === 'gothic'
    if (gothic) this.tracery = new Tracery(this.trim)
    this.green = !gothic && (map.style.biome === 'coast' || map.style.biome === 'blossom')
    this.colors = gothic
      ? {
          limestone: new THREE.Color(map.style.tile),
          moulding: new THREE.Color('#a89e94'),
          footing: new THREE.Color('#555361'),
          upper: new THREE.Color(map.style.trim),
        }
      : {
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
    if (b.finish === 'slate') {
      // Each course has its own matching solid footprint. Neither shots nor
      // vehicles see a solid box around the tapered part of the steeple.
      const band = Math.min(h / 5, 0.22)
      this.walls.cuboid(base, [0, (h - band) / 2, 0], [w, h - band, d], '#323e52', 5.4)
      this.decks.cuboid(base, [0, h - band * 0.5, 0], [w + 0.22, band, d + 0.22], '#697184', 5.1)
      this.trim.add(
        box(),
        '#bd8859',
        base.clone().multiply(transform([0, h - band * 1.4, 0], [w + 0.12, band * 0.63, d + 0.12])),
      )
      for (const sx of [-1, 1])
        for (const sz of [-1, 1])
          this.trim.add(
            box(),
            '#65747b',
            base.clone().multiply(transform([sx * w * 0.5, h * 0.5, sz * d * 0.5], [0.19, h, 0.19])),
          )
      return
    }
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
    const openings: Bay[][] | undefined = this.tracery && tower && h > 7 ? [[], [], [], []] : undefined
    if (!openings) this.walls.cuboid(base, [0, (h - roof) / 2, 0], [w, h - roof, d], facing, rock ? 16 : 8.15)
    this.decks.cuboid(base, [0, h - roof / 2, 0], [w + 0.1, roof, d + 0.1], limestone, 9.3)
    if (this.map.style.architecture === 'viaduct' && b.kind === 'bridge') {
      // Set-in strips mark the two long edges of a high crossing.
      const wide = w > d
      const span = wide ? w : d
      if (span > Math.min(w, d) * 1.7)
        for (const s of [-1, 1]) {
          const edge = wide ? d * 0.5 : w * 0.5
          for (const [offset, strip, color] of [
            [0.54, 0.34, this.map.style.trim],
            [0.91, 0.13, this.map.style.paint],
          ] as const) {
            const coord = s * (edge - offset)
            this.trim.add(
              box(),
              color,
              base
                .clone()
                .multiply(
                  transform(
                    [wide ? 0 : coord, h + 0.008, wide ? coord : 0],
                    wide ? [span, 0.016, strip] : [strip, 0.016, span],
                  ),
                ),
            )
          }
        }
    }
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
      if (b.kind === 'bridge' && this.map.style.architecture && length >= 6 && h > 2) {
        // Stone and bronze diagonals are shallow relief within the deck
        // height. They never hang into a driveable space.
        const n = Math.max(2, Math.ceil(length / 6.5) * 2)
        const run = length / n,
          rise = h - foot - roof - 0.64,
          mid = foot + rise * 0.5 + 0.14
        const paint = this.tracery ? '#a68b67' : this.map.style.trim
        part(upper, 0, mid, length, rise, 0.043)
        for (let i = 0; i < n; i++) {
          const x = (i + 0.5) * run - length * 0.5
          this.trim.add(
            box(),
            paint,
            mount
              .clone()
              .multiply(
                transform(
                  [x, mid, depth + 0.084],
                  [Math.hypot(run, rise), 0.143, 0.11],
                  [0, 0, (i % 2 ? -1 : 1) * Math.atan2(rise, run)],
                ),
              ),
          )
          if (i % 2 === 0) part(cap, x - run * 0.5, mid, 0.33, rise + 0.05, 0.18)
        }
        continue
      }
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
        if (this.tracery && tower && h > 12) {
          part(footing, px, sill * 0.5, width * 0.5, sill - 0.48, 0.32)
          part('#b3986c', px, sill * 0.56, width * 1.12, 0.25, 0.355)
        }
        if (j === columns) continue
        if (this.tracery && openings) {
          const windows: THREE.Vector2[][] = []
          openings[side].push({ windows })
          const middle = j === (columns - 1) / 2
          const x0 = x + bay * 0.5
          const doorWidth = Math.min(bay * 0.63, h * 0.165, 3.64)
          let bottom = Math.min(foot + 1.31, h * 0.23)
          if (middle && doorWidth > 1.7) {
            this.openings.place(mount, [x0, 0.713 * doorWidth + 0.043, depth + 0.195], doorWidth, true)
            bottom = doorWidth * 1.45 + 1.16
          }
          // The embroidered banner is centered in the middle bay.
          const room =
            (middle ? h * 0.858 - Math.min(bay * 0.79, h * 0.402, 6.18) * 1.5 : sill) - bottom - 1.35
          if (room > 3.4) {
            const pane = Math.min(bay * 0.59, room * 0.49, 5.2)
            const n = Math.min(3, Math.max(1, Math.floor(room / (pane * 2.48))))
            const height = Math.min(pane * 2.59, room / n - (n > 1 ? 0.96 : 0))
            for (let k = 0; k < n; k++) {
              const y = bottom + (room / n) * (k + 0.5) - height * 0.5
              const phase = (k + 3 * j + side + Math.round(Math.abs(b.at[0]))) % 7
              const lit = phase === 1 ? 0.17 : phase === 4 ? 0.46 : 1.28
              const rose =
                (height < pane * 1.55 || (k === n - 1 && n > 1 && j % 2 === 0)) && height > pane * 0.98
              windows.push(
                rose
                  ? this.tracery.rose(mount, x0, y + height * 0.5, depth, pane * 0.54, lit)
                  : this.tracery.place(mount, x0, y, depth, pane, height, lit),
              )
            }
          }
          continue
        }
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
    if (openings)
      this.walls.cuboid(base, [0, (h - roof) / 2, 0], [w, h - roof, d], facing, 8.15, false, 0, openings)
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
    this.tracery?.add(root)
    this.openings.add(root, sky, low)
  }
}
