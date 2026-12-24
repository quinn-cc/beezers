import * as T from 'three'
import { meshClear } from '../../shared/mesh-collision.js'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { pierPanels } from './apocalypse-dressing.js'
import { Batch, box, drum, transform, texture, type V3 } from './shapes.js'
import { mirrorGlass } from './gpu/silver.js'
import { hardware, material, projected } from './gpu/finishes.js'
import type { Sky } from './sky.js'
import type { Openings } from './openings.js'

type Mount = { foot: T.Vector3; normal: T.Vector3; width: number; height: number }
type Pair = [T.Vector3, T.Vector3]
function local(site: Mount, x: number, y: number, z: number) {
  const { foot: a, normal: n } = site
  return new T.Vector3(a.x + x * n.z + z * n.x, a.y + y, a.z - x * n.x + z * n.z)
}

// One central bay on selected exterior walls. Stay inside its stone ribs,
// below the frieze and away from adjacent solids, corners and gateways.
export function chapelSites() {
  const windows: Mount[] = [],
    seals: Mount[] = [],
    lamps: { bulbs: Pair; normal: T.Vector3 }[] = []
  pierPanels((at, width, height, pin, group) => {
    const center = new T.Vector3(...at(0.5, 0, 0))
    const direction = new T.Vector3(...at(0.5, 1, 0)).sub(center)
    const n = new T.Vector3(direction.x, 0, direction.z).normalize()
    const key = Math.round(Math.abs(center.x) * 101 + Math.abs(center.z) * 19 + width * 37)
    const chance = randomSeed(key)()
    if (pin) {
      // Two opposed lights on each tapered foundation. Each compact
      // lantern has two hot discharges inside one iron cage.
      if (Math.abs(n.z) < 0.956) return
      const foot = new T.Vector3(...at(0.5, 0.38, 3.16))
      const origin = { foot, normal: n, width: 0, height: 0 }
      lamps.push({ bulbs: [local(origin, -0.14, 0, 0), local(origin, 0.14, 0, 0)], normal: n })
      return
    }
    if (width < 14 || height < 7 || center.y > 0.1 || Math.abs(direction.y) > 0.001) return
    const columns = Math.max(1, Math.round(width / 7.5))
    const bay = width / columns
    const u = (Math.floor(columns / 2) + 0.5) / columns
    const foot = new T.Vector3(...at(u, 0, 1.05))
    const w = Math.min(3.9, bay * 0.5)
    const h = Math.min(6.5, height - 2.25)
    const site = { foot, normal: n, width: w, height: h }
    const eye = local(site, 0, 0, 3)
    if (!meshClear('apocalypse', eye, 2.65, h)) return
    if (windows.some((s) => foot.distanceToSquared(s.foot) < 4)) return
    const shrine = (height >= 20 && width >= 30) || (group === 'all/tower' && width > 38)
    if (width >= 18 && (shrine || (chance < 0.23 && height >= 8))) {
      windows.push(site)
      const arm = w * 0.5 + 0.86
      lamps.push({ bulbs: [local(site, -arm, 1.84, 0.46), local(site, arm, 1.84, 0.46)], normal: n })
    } else if (chance > 0.7) seals.push(site)
  })
  return { windows, lamps, seals }
}

// The window recess is modelled outward from the existing wall, so no
// hole in the collision surface or overlapping copy of the wall is needed.
class Panels {
  private position: number[] = []
  private uv: number[] = []
  private color: number[] = []
  private index: number[] = []
  quad(a: T.Vector3, b: T.Vector3, c: T.Vector3, d: T.Vector3, tint: number, v0 = 0, v1 = 1, tip = false) {
    const start = this.position.length / 3,
      paint = new T.Color(tint)
    for (const p of [a, b, c, d]) {
      this.position.push(p.x, p.y, p.z)
      this.color.push(paint.r, paint.g, paint.b)
    }
    this.uv.push(0, v0, 1, v0, tip ? 0.5 : 0, v1, tip ? 0.5 : 1, v1)
    this.index.push(start, start + 1, start + 2)
    if (!tip) this.index.push(start + 1, start + 3, start + 2)
  }
  mesh(mat: T.Material, label: string) {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.position, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.color, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    geo.setIndex(this.index)
    geo.computeVertexNormals()
    const mesh = new T.Mesh(geo, mat)
    mesh.name = 'Apocalypse · ' + label
    return mesh
  }
}

function stoneArch(site: Mount, glass: Panels, stone: Panels, fittings: Batch, low: boolean) {
  const { width: w, height: h, normal: n } = site
  const segments = low ? 4 : 9
  const half = w * 0.5,
    spring = h - w * 0.72
  const point = (side: number, i: number, edge: number, depth: number) => {
    const t = Math.max(0, i / segments)
    return local(
      site,
      side * (half + edge) * (1 - t * t),
      i === -1 ? 0 : spring + (h - spring + edge) * t,
      depth,
    )
  }
  for (let i = -1; i < segments; i++) {
    const y = (step: number) => (step < 0 ? 0 : (spring + (step / segments) * (h - spring)) / h)
    const pane = (s: number, j: number) => point(s, j, 0, 0.067)
    glass.quad(
      pane(-1, i),
      pane(1, i),
      pane(-1, i + 1),
      pane(1, i + 1),
      0xffffff,
      y(i),
      y(i + 1),
      i + 1 === segments,
    )
    for (const sign of [-1, 1]) {
      const ledge = (inner: number, outer: number, near: number, far: number, color: number) => {
        const p = (k: number) => point(sign, k, inner, near)
        const q = (k: number) => point(sign, k, outer, far)
        if (sign > 0) stone.quad(p(i), q(i), p(i + 1), q(i + 1), color)
        else stone.quad(q(i), p(i), q(i + 1), p(i + 1), color)
      }
      ledge(0, 0.058, 0.06, 0.134, 0xb57741)
      ledge(0.058, 0.127, 0.134, 0.15, 0x4e3735)
      ledge(0.127, 0.233, 0.15, 0.29, 0x877275)
      ledge(0.233, 0.39, 0.29, 0.29, i % 2 ? 0xa68c7b : 0xc2ad91)
      ledge(0.39, 0.49, 0.29, 0.014, 0x5f515c)
    }
  }
  const yaw = Math.atan2(n.x, n.z)
  const bar = (c: number, y: number, z: number, width: number, height: number, depth: number) => {
    fittings.add(
      box(),
      c,
      transform(local(site, 0, y, z).toArray(), [width, height, depth], [0, yaw, 0]),
      0.18,
    )
  }
  bar(0x584655, -0.13, 0.18, w + 1.18, 0.21, 0.36)
  bar(0xd5ac77, -0.035, 0.21, w + 1.32, 0.09, 0.42)
  bar(0x796754, h * 0.5 + 0.07, 0.106, 0.055, h + 0.17, 0.067)
  bar(0x44333c, spring, 0.1, w, 0.067, 0.08)
  const crown = local(site, 0, h + 0.25, 0.315)
  fittings.add(
    drum(8),
    0xbb8757,
    transform(crown.toArray(), [0.51, 0.14, 0.51], [Math.PI / 2, yaw, 0]),
    0.21,
    true,
  )
  fittings.add(
    drum(8),
    0x456a6a,
    transform(local(site, 0, h + 0.25, 0.407).toArray(), [0.29, 0.081, 0.29], [Math.PI / 2, yaw, 0]),
    0.14,
    true,
  )
}

function lantern(center: T.Vector3, n: T.Vector3, iron: Batch, embers: Batch, low: boolean) {
  const yaw = Math.atan2(n.x, n.z)
  const base = new T.Matrix4().makeRotationY(yaw).setPosition(center)
  const place = (p: V3, size: V3, tilt = 0) => base.clone().multiply(transform(p, size, [tilt, 0, 0]))
  const metal = 0x523937,
    edge = 0xd09151
  iron.add(box(), metal, place([0, -0.12, -0.373], [0.37, 1.18, 0.15]), 0.16)
  iron.add(box(), 0x7e5741, place([0, -0.55, -0.18], [0.135, 0.123, 0.56]), 0.19)
  iron.add(drum(6), 0x835232, place([0, -0.46, 0], [0.55, 0.25, 0.55]), 0.2, true)
  iron.add(drum(6, 0.24), 0x407071, place([0, 0.5, 0], [0.74, 0.4, 0.74]), 0.21, true)
  iron.add(drum(5, 0.05), edge, place([0, 0.8, 0], [0.13, 0.34, 0.13]), 0.18, true)
  embers.add(drum(6, 1.23), new T.Color(4.9, 1.72, 0.24), place([0, 0, 0], [0.435, 0.68, 0.435]))
  for (const s of [-1, 1]) {
    iron.add(drum(6), edge, place([0, s * 0.329, 0], [0.62, 0.073, 0.62]), 0.15, true)
    iron.add(box(), metal, place([s * 0.215, 0, 0.116], [0.051, 0.62, 0.063]))
    if (!low) iron.add(box(), 0x503836, place([0, s * 0.218, 0.237], [0.043, 0.179, 0.04]))
  }
}

// An ochre eclipse stencilled into the mortar. Weathering removes the
// pigment itself, leaving the underlying brick and its normal map visible.
function eclipseStencil() {
  const random = randomSeed(83177)
  return texture(256, 256, (c) => {
    c.translate(128, 116)
    c.strokeStyle = '#eab981'
    c.fillStyle = '#ce8b53'
    for (let i = 0; i < 16; i++) {
      c.rotate(TAU / 16)
      c.beginPath()
      c.moveTo(-8, 61)
      c.lineTo(0, i % 4 === 0 ? 109 : i % 2 === 0 ? 93 : 75)
      c.lineTo(8, 61)
      c.fill()
    }
    for (const r of [30, 46, 56]) {
      c.lineWidth = r === 46 ? 9 : 4
      c.beginPath()
      c.arc(0, 0, r, 0, TAU)
      c.stroke()
    }
    for (const x of [-19, 0, 19]) {
      c.fillRect(x - 2, 86 - Math.abs(x), 4, 48)
    }
    c.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < 3400; i++) {
      c.globalAlpha = random() * 0.9
      c.fillRect(random() * 256 - 128, random() * 256 - 116, random() * 8, 1 + random() * 4)
    }
  })
}

export function lightCitadel(root: T.Group, openings: Openings, sky: Sky, low: boolean) {
  const { windows, lamps, seals } = chapelSites()
  const glass = new Panels(),
    stone = new Panels(),
    marks = new Panels()
  const iron = new Batch(),
    embers = new Batch()
  for (const site of windows) {
    stoneArch(site, glass, stone, iron, low)
    openings.views.register(local(site, 0, site.height / 2, 0.067), site.normal, site.width * 1.25)
  }
  for (const site of seals) {
    const edge = site.width * 0.52
    const point = (x: number, y: number) => local(site, x * edge, site.height * 0.51 + y * edge, 0.055)
    marks.quad(point(-1, -1), point(1, -1), point(-1, 1), point(1, 1), 0xffd6a0)
  }
  for (const { bulbs, normal } of lamps) {
    const single = bulbs[0].distanceToSquared(bulbs[1]) < 1
    const places = single ? [bulbs[0].clone().lerp(bulbs[1], 0.5)] : bulbs
    for (const p of places) lantern(p, normal, iron, embers, low)
    openings.sconces.pair(bulbs, normal, single ? 7.5 : 15)
  }
  const casing = stone.mesh(
    low
      ? new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
      : material('sandstone', { side: T.DoubleSide }),
    'bevelled archivolts',
  )
  if (!low) {
    const panels = casing.geometry
    casing.geometry = projected(panels.toNonIndexed(), 'sandstone', 1.7)
    panels.dispose()
  }
  casing.receiveShadow = true
  const copper = hardware(iron, 'bronze', low, false)
  copper.receiveShadow = true
  copper.name = 'Apocalypse · copper sconces and mullions'
  const cores = embers.mesh(new T.MeshBasicMaterial({ vertexColors: true }), false)
  cores.name = 'Apocalypse · amber lanterns'
  const signs = marks.mesh(
    new T.MeshStandardMaterial({
      map: eclipseStencil(),
      transparent: true,
      opacity: 0.73,
      depthWrite: false,
      roughness: 1,
    }),
    'worn eclipse stencils',
  )
  signs.receiveShadow = true
  root.add(casing, copper, cores, signs, glass.mesh(mirrorGlass(sky, openings.views), 'silvered windows'))
}
