import * as THREE from 'three'
import type { Layout } from '../../shared/content.js'
import { clamp, footprint, inside, rampContact, support, TAU } from '../../shared/geometry.js'
import type { GameEvent, Position } from '../../shared/types.js'
import { snapshotSkin } from './incineration.js'
import { moltenVertex, moltenFragment } from './gpu/molten.js'
import type { Tank } from './tank.js'

function material() {
  return new THREE.ShaderMaterial({
    name: 'Liquid metal',
    side: THREE.DoubleSide,
    vertexColors: true,
    uniforms: { thermal: { value: new THREE.Vector4() }, sheet: { value: new THREE.Vector4() } },
    vertexShader:
      moltenVertex +
      `
      uniform vec4 thermal,sheet;
      varying vec3 localPoint,normalW,paint,eye;
      varying vec2 tag;
      void main(){
        vec3 p=pour(position,uv,color,thermal,sheet);
        tag=uv;
        paint=color;
        normalW=normal;
        localPoint=p;
        eye=cameraPosition-(modelMatrix*vec4(p,1.)).xyz;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:
      moltenFragment +
      `
      uniform vec4 thermal,sheet;
      varying vec3 localPoint,normalW,paint,eye;
      varying vec2 tag;
      void main(){
        vec3 n=normalize(normalW);
        gl_FragColor=vec4(forge(localPoint,paint,n,normalize(eye),tag,thermal,sheet),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

export function meltSurface(map: Layout, where: Position) {
  const y = support(map, where)
  const ramp = rampContact(map, { ...where, y }, 0, 0.015)
  const gx = ramp ? Math.sin(ramp.yaw) * ramp.slope : 0
  const gz = ramp ? -Math.cos(ramp.yaw) * ramp.slope : 0
  const drop = Math.max(0, where.y - y)
  return { y, gx, gz, drop, fall: Math.sqrt((2 * drop) / map.gravity) }
}

// Only probe the support on creation. The advancing edge is clipped at
// changes in level so no circle of liquid floats in front of a balcony.
export function pourPool(map: Layout, at: Position, scale: number, seed: number, low: boolean) {
  const { y, gx, gz } = meltSurface(map, at)
  const blockers = map.blocks.filter(
    (b) =>
      b.kind !== 'ramp' &&
      b.floor <= y + 0.15 &&
      b.floor + b.height > y + 0.15 &&
      footprint(at, b) < 3.2 * scale,
  )
  const mesh = new THREE.BufferGeometry()
  const pos: number[] = [],
    norm: number[] = [],
    uv: number[] = [],
    index: number[] = []
  const sides = low ? 36 : 88,
    rings = low ? 6 : 13
  for (let i = 0; i < sides; i++) {
    const a = (i / sides) * TAU,
      c = Math.cos(a),
      s = Math.sin(a)
    const edge =
      scale *
      (2.08 +
        0.19 * Math.sin(a * 3 + seed) +
        0.23 * Math.sin(a * 5 - seed) +
        0.085 * Math.cos(9 * a + seed) +
        0.072 * Math.sin(15 * a) +
        0.043 * Math.cos(22 * a + seed))
    let radius = edge
    for (let j = 1; j <= 9; j++) {
      const step = (edge * j) / 9
      const x = c * step - gx * scale * 0.47,
        z = s * step - gz * scale * 0.47
      const target = y + gx * x + gz * z
      const probe = { x: at.x + x, z: at.z + z, y: target + 0.05 }
      if (
        !inside(map, probe) ||
        Math.abs(support(map, probe) - target) > 0.11 ||
        blockers.some((b) => footprint(probe, b) < 0)
      ) {
        radius = (edge * (j - 1)) / 9
        break
      }
    }
    for (let j = 0; j <= rings; j++) {
      const t = j / rings
      pos.push(c * radius * t, 0, s * radius * t)
      norm.push(-gx + c * t ** 5, 1, -gz + s * t ** 5)
      uv.push(1, t)
      if (j === 0) continue
      const k = i * (rings + 1) + j,
        l = ((i + 1) % sides) * (rings + 1) + j
      if (j > 1) index.push(k - 1, l - 1, l)
      index.push(k - 1, l, k)
    }
  }
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  mesh.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3))
  mesh.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  mesh.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length).fill(1), 3))
  mesh.setIndex(index)
  return mesh
}

function droplets(skin: THREE.BufferGeometry, count: number) {
  const bead = new THREE.SphereGeometry(1, 7, 5)
  const pos = bead.attributes.position
  const points = skin.attributes.position,
    face = skin.attributes.normal
  const g = new THREE.BufferGeometry()
  const directions = new Float32Array(count * pos.count * 3),
    roots = new Float32Array(directions.length)
  const tags = new Float32Array(count * pos.count * 2)
  const indices: number[] = []
  for (let i = 0; i < count; i++) {
    let index = 0
    for (let j = 0; j < 15; j++) {
      index = Math.floor(Math.random() * points.count)
      if (points.getY(index) > 0.57 && face.getY(index) < 0.67) break
    }
    const lag = Math.random(),
      width = 0.046 + 0.152 * Math.random() ** 2
    for (let j = 0; j < pos.count; j++) {
      const k = i * pos.count + j
      directions[k * 3] = pos.getX(j)
      directions[k * 3 + 1] = pos.getY(j)
      directions[k * 3 + 2] = pos.getZ(j)
      roots[k * 3] = points.getX(index)
      roots[k * 3 + 1] = points.getY(index)
      roots[k * 3 + 2] = points.getZ(index)
      tags[k * 2] = 2 + lag
      tags[k * 2 + 1] = width
    }
    for (let j = 0; j < bead.index!.count; j++) indices.push(i * pos.count + bead.index!.getX(j))
  }
  g.setAttribute('position', new THREE.BufferAttribute(directions, 3))
  g.setAttribute('normal', g.attributes.position)
  g.setAttribute('color', new THREE.BufferAttribute(roots, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(tags, 2))
  g.setIndex(indices)
  bead.dispose()
  return g
}
type Melt = {
  root: THREE.Group
  shell: THREE.Mesh
  pool: THREE.Mesh
  beads: THREE.Mesh
  paint: THREE.ShaderMaterial
  time: THREE.Vector4
  smoke: number
}

function release(m: Melt) {
  m.root.removeFromParent()
  m.shell.geometry.dispose()
  m.pool.geometry.dispose()
  m.beads.geometry.dispose()
  m.paint.dispose()
}

export class MeltDown {
  private active: Melt[] = []
  private shader = material()
  constructor(
    private parent: THREE.Group,
    private map: Layout,
  ) {}
  prepare(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry()
    for (const key of ['position', 'normal', 'color', 'uv']) {
      const sz = key === 'uv' ? 2 : 3
      g.setAttribute(key, new THREE.BufferAttribute(new Float32Array(sz), sz))
    }
    g.setDrawRange(0, 0)
    const shell = new THREE.Mesh(g, this.shader)
    shell.frustumCulled = false
    scene.add(shell)
    return () => {
      shell.removeFromParent()
      g.dispose()
    }
  }
  burst(e: GameEvent, tank: Tank, low: boolean, reduced: boolean) {
    const skin = snapshotSkin(tank)
    if (!skin) return
    skin.setAttribute(
      'uv',
      new THREE.BufferAttribute(new Float32Array(skin.attributes.position.count * 2), 2),
    )
    const { y, gx, gz, drop, fall } = meltSurface(this.map, e)
    const root = new THREE.Group()
    root.name = 'Molten · ' + tank.model.name
    root.position.set(e.x, y, e.z)
    const paint = this.shader.clone()
    const seed = Math.random() * 6.28
    const scale = clamp(tank.root.scale.z, 0.47, 1.62)
    const time = paint.uniforms.thermal.value.set(0, reduced ? 0.34 : 1, scale, fall) as THREE.Vector4
    paint.uniforms.sheet.value.set(gx, gz, drop, seed)
    const shell = new THREE.Mesh(skin, paint)
    const pool = new THREE.Mesh(pourPool(this.map, e, scale, seed, low), paint)
    const beads = new THREE.Mesh(droplets(skin, reduced ? 12 : low ? 27 : 86), paint)
    for (const o of [shell, pool, beads]) {
      // Volatile, unique geometry is not a permanent map resource.
      o.geometry.userData.transient = true
      o.frustumCulled = false
      root.add(o)
    }
    beads.visible = pool.visible = false
    this.parent.add(root)
    this.active.push({ root, shell, pool, beads, paint, time, smoke: reduced ? Infinity : 0.42 })
    while (this.active.length > (low ? 3 : 8)) release(this.active.shift()!)
  }
  update(dt: number, smoke: (p: Position, t: number) => void) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const m = this.active[i]
      m.time.x += dt
      const flow = m.time.x - Math.max(0, m.time.w - 0.32)
      if (flow >= 5.28) {
        release(m)
        this.active.splice(i, 1)
        continue
      }
      m.shell.visible = flow < 1.86
      m.beads.visible = flow > 0.21 && flow < 1.57
      m.pool.visible = flow > 0.28
      if (flow > m.smoke && flow < 2.62) {
        m.smoke = flow + 0.143 + Math.random() * 0.13
        const { x, y, z } = m.root.position
        smoke({ x: x + 0.99 * Math.sin(31 * flow), y: y + 0.21, z: z + 1.1 * Math.cos(flow * 18) }, flow)
      }
    }
  }
  dispose() {
    for (const m of this.active) release(m)
    this.active = []
    this.shader.dispose()
  }
}
