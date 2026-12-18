import * as THREE from 'three'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { Batch, box, texture, transform, type Color } from './shapes.js'

// The same two circular arcs define the leaded glass, the reveal and the
// three-dimensional stone voussoirs. A window has no transparent rectangle.
const halfArch = Math.PI / 3
const spring = 0.54
function profile(t: number): [number, number] {
  const a = t * halfArch
  return [2 * Math.cos(a) - 1, spring + ((1 - spring) * Math.sin(a)) / Math.sin(halfArch)]
}

function stainedGlass() {
  return texture(512, 1024, (c) => {
    const rng = randomSeed(19183)
    const lead = '#19172a',
      brass = '#e4a65b'
    const jewel = ['#366eaa', '#4888be', '#53569c', '#762c58', '#982f4e', '#c74e36', '#ef8639', '#ffe095']
    const stroke = (color: string, weight: number) => {
      c.strokeStyle = color
      c.lineWidth = weight
      c.stroke()
    }
    const disk = (x: number, y: number, r: number, color: string, border = lead, b = 4) => {
      c.beginPath()
      c.arc(x, y, r, 0, TAU)
      c.fillStyle = color
      c.fill()
      stroke(border, b)
    }
    c.fillStyle = lead
    c.fillRect(0, 0, 512, 1024)
    c.lineJoin = 'round'
    c.lineCap = 'round'
    // Irregular diamond panes and fine variegation in the glass.
    for (let i = 0; i < 44; i++)
      for (let j = -1; j < 13; j++) {
        const x = 10 + j * 43 + (i % 2) * 21.5,
          y = i * 25
        c.beginPath()
        c.moveTo(x, y - 25)
        c.lineTo(x + 21.5, y)
        c.lineTo(x, y + 25)
        c.lineTo(x - 21.5, y)
        c.closePath()
        c.fillStyle =
          jewel[Math.floor(rng() * 3) + (Math.abs(x - 256) < 46 || Math.abs(y - 800) < 39 ? 3 : 0)]
        c.fill()
        stroke(lead, 3)
      }
    const rosette = (x: number, y: number, r: number, n: number) => {
      c.save()
      c.translate(x, y)
      disk(0, 0, r, lead, brass, r * 0.045)
      disk(0, 0, r * 0.91, '#251f39', '#94523d', r * 0.04)
      for (let i = 0; i < n; i++) {
        c.rotate(TAU / n)
        const w = r * Math.sin(Math.PI / n) * 0.75
        c.beginPath()
        c.moveTo(0, -r * 0.84)
        c.bezierCurveTo(w, -r * 0.6, w, -r * 0.42, 0, -r * 0.23)
        c.bezierCurveTo(-w, -r * 0.42, -w, -r * 0.6, 0, -r * 0.84)
        c.fillStyle = i % 2 ? '#c74a36' : '#76b6cc'
        c.fill()
        stroke('#f3c571', r * 0.018)
        disk(0, -r * 0.55, w * 0.32, '#ffe6a3', lead, 2)
        c.rotate(Math.PI / n)
        disk(0, -r * 0.76, w * 0.29, i % 2 ? '#c93932' : '#4076d9', brass, 1.7)
        c.rotate(-Math.PI / n)
      }
      disk(0, 0, r * 0.214, '#c65333', brass, r * 0.04)
      disk(0, 0, r * 0.108, '#ffe6b0', lead, 2)
      c.restore()
    }
    const arch = (x: number, y: number, width: number, height: number) => {
      c.beginPath()
      c.moveTo(x - width, y)
      for (let n = 0; n <= 50; n++) {
        const [u, v] = profile(n / 50)
        c.lineTo(x - u * width, y - v * height)
      }
      for (let n = 50; n >= 0; n--) {
        const [u, v] = profile(n / 50)
        c.lineTo(x + u * width, y - v * height)
      }
      c.lineTo(x + width, y)
      c.closePath()
      stroke(lead, 27)
      stroke(brass, 10)
      stroke('#53293b', 4)
    }
    for (let i = 0; i < 3; i++) {
      const x = 111 + i * 145
      arch(x, 995, 67, i === 1 ? 557 : 503)
      rosette(x, i === 1 ? 640 : 685, 52, 6)
      rosette(x, 892, 45, 6)
      c.beginPath()
      c.moveTo(x, 742)
      c.lineTo(x + 22, 800)
      c.lineTo(x, 842)
      c.lineTo(x - 22, 800)
      c.closePath()
      c.fillStyle = '#ffd379'
      c.fill()
      stroke(lead, 5)
    }
    rosette(256, 329, 125, 12)
    arch(256, 1021, 246, 1008)
    const cast = c.createRadialGradient(260, 570, 80, 260, 570, 587)
    cast.addColorStop(0, '#ffba5718')
    cast.addColorStop(0.65, '#25173711')
    cast.addColorStop(1, '#110c29a8')
    c.fillStyle = cast
    c.fillRect(0, 0, 512, 1024)
    // Subtle mottling breaks up the flat tint at cockpit distances.
    for (let i = 0; i < 9000; i++) {
      c.fillStyle = i % 2 ? '#0a13291c' : '#ffe99714'
      c.fillRect(rng() * 512, rng() * 1024, 1 + rng() * 3, 1 + rng() * 13)
    }
  })
}

// Four long faces of a stone with mitred ends. A shared edge separates
// the differently coloured fronts at each joint.
// End caps would only face each other inside the joint.
type Point = [number, number]
const bandIndices = [0, 1, 2, 0, 2, 3, 7, 6, 5, 7, 5, 4, 1, 5, 6, 1, 6, 2, 4, 0, 3, 4, 3, 7]
export class Tracery {
  private positions: number[] = []
  private uv: number[] = []
  private colors: number[] = []
  private v = new THREE.Vector3()
  private band = new THREE.BufferGeometry().setAttribute(
    'position',
    new THREE.Float32BufferAttribute(new Float32Array(bandIndices.length * 3), 3),
  )
  constructor(private stone: Batch) {}
  private voussoir(face: THREE.Matrix4, paint: Color, corners: Point[], front: number, back: number) {
    const positions = this.band.attributes.position
    for (let i = 0; i < bandIndices.length; i++) {
      const index = bandIndices[i],
        point = corners[index % 4]
      positions.setXYZ(i, point[0], point[1], index < 4 ? front : back)
    }
    this.stone.add(this.band, paint, face, 0.15, true)
  }
  place(
    mount: THREE.Matrix4,
    center: number,
    base: number,
    depth: number,
    width: number,
    height: number,
    light: number,
  ) {
    const rib = Math.min(0.34, width * 0.083)
    const face = mount.clone().multiply(transform([center, base, depth]))
    const edge = (u: number, v: number) => new THREE.Vector2(center + u * width * 0.5, base + v * height)
    const right = [edge(1, 0)],
      left = [edge(-1, 0)]
    const point = (u: number, v: number) => {
      const p = this.v.set(u * width * 0.5, v * height, 0).applyMatrix4(face)
      this.positions.push(p.x, p.y, p.z)
      this.uv.push((u + 1) * 0.5, v)
      this.colors.push(light, light * 0.89, light * 0.78)
    }
    const stone = (
      x: number,
      y: number,
      l: number,
      h: number,
      angle: number,
      paint: Color,
      z = 0.14,
      d = 0.2,
    ) => {
      this.stone.add(
        box(),
        paint,
        face.clone().multiply(transform([x, y, z], [l, h, d], [0, 0, angle])),
        0.15,
      )
    }
    let u0 = 1,
      v0 = 0
    const parts = 8
    for (let i = 0; i <= parts; i++) {
      const [u, v] = profile(i / parts)
      left.push(edge(-u, v))
      if (i < parts) right.push(edge(u, v))
      point(-u0, v0)
      point(u0, v0)
      point(-u, v)
      if (i < parts) {
        point(u0, v0)
        point(u, v)
        point(-u, v)
      }
      for (const s of [-1, 1]) {
        const section = (x: number, y: number): Point[] => {
          const rise = Math.max(0, (y - spring) / (1 - spring))
          return [
            [s * x * (width * 0.5 - rib * 0.125), y * height - rise * rib * 0.125],
            [s * x * (width * 0.5 + rib * 1.125), y * height + rise * rib * 1.125],
          ]
        }
        const corners = [...section(u0, v0), ...section(u, v).reverse()]
        this.voussoir(face, i % 2 ? '#777680' : '#93929a', s > 0 ? corners : corners.reverse(), 0.24, 0.04)
      }
      u0 = u
      v0 = v
    }
    stone(0, -rib * 0.44, width + rib * 3.7, rib * 1.35, 0, '#ada9a4', 0.18, 0.37)
    stone(0, height, rib * 1.45, rib * 1.45, Math.PI / 4, '#bf945b', 0.18, 0.33)
    for (const s of [-1, 1]) {
      stone(s * (width + rib) * 0.5, spring * height, rib * 2.05, rib * 1.3, 0, '#ada9a4', 0.15, 0.31)
      stone(s * width * 0.142, 0.248 * height, 0.42 * height, rib * 0.42, Math.PI / 2, '#393146', 0.11, 0.14)
    }
    return right.concat(left.reverse())
  }
  rose(mount: THREE.Matrix4, x: number, y: number, depth: number, r: number, light: number) {
    // Reuse the central rosette from the lancet atlas. The stone ring is
    // independent of the luminous panes and casts real shadows.
    const n = 24,
      step = TAU / n
    const outline: THREE.Vector2[] = []
    const point = (u: number, v: number) => {
      const p = this.v.set(x + u * r, y + v * r, depth).applyMatrix4(mount)
      this.positions.push(p.x, p.y, p.z)
      this.uv.push((256 + u * 130) / 512, 1 - (329 - v * 130) / 1024)
      this.colors.push(light, light * 0.8, light * 0.6)
    }
    const face = mount.clone().multiply(transform([x, y, depth]))
    const corner = (a: number, scale: number): Point => [r * scale * Math.cos(a), r * scale * Math.sin(a)]
    for (let i = 0; i < n; i++) {
      const a = i * step
      outline.push(new THREE.Vector2(x + r * Math.cos(a), y + r * Math.sin(a)))
      point(0, 0)
      point(Math.cos(a), Math.sin(a))
      point(Math.cos(a + step), Math.sin(a + step))
      this.voussoir(
        face,
        i % 3 ? '#938d8f' : '#c6b8ac',
        [corner(a, 0.975), corner(a, 1.125), corner(a + step, 1.125), corner(a + step, 0.975)],
        0.29,
        0.03,
      )
    }
    return outline
  }
  add(root: THREE.Group) {
    if (!this.positions.length) return
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    g.computeVertexNormals()
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, map: stainedGlass() }))
    mesh.name = 'Leaded lancets'
    // These faces complete the wall, including for shadow and reflection rays.
    mesh.castShadow = true
    mesh.userData.trace = 'glass'
    root.add(mesh)
  }
}
