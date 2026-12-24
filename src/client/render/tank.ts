import { swatch, roughness } from './gpu/finishes.js'
import * as THREE from 'three'
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js'
import type { Catalog, Model, Palette, Part, Team } from '../../shared/content.js'
import { DEG } from '../../shared/geometry.js'
import { paletteFor } from '../../shared/types.js'
import { windHeading } from './gpu/flag-cloth.js'
import { decal, Pennant, plateArt, type ClothMode } from './pennant.js'
import {
  Batch,
  box,
  drum,
  groundShade,
  hoop,
  orb,
  release,
  roundedPanel,
  transform,
  type V3,
} from './shapes.js'

import { fittedHull } from './gpu/fitted-hull.js'
import { Attachments } from './attachments.js'
import { beltPath, trackCore } from './gear.js'
import { enamel, coatGeometry } from './gpu/enamel.js'
import { PhantomHull } from './gpu/phantom.js'

function painted(batch: Batch, link = false, shadows = true) {
  const material = enamel()
  const mesh = batch.mesh(material, shadows)
  coatGeometry(mesh.geometry, link)
  return mesh
}

const baseColors = {
  rubber: '#232828',
  ink: '#192126',
  steel: '#536266',
  gold: '#c68b41',
  cream: '#efe2bf',
  glass: '#18353c',
  lamp: '#ffdda0',
  glow: '#73d3c4',
}
type PaintBook = Palette & typeof baseColors
const axis: V3 = [0, 0, Math.PI / 2]
const up = new THREE.Vector3(0, 1, 0)
function wheelPose(sign: number, angle: number, x: number, y: number, z: number) {
  return transform([x, y, z], [1, 1, 1], [0, 0, (sign * Math.PI) / 2]).multiply(
    new THREE.Matrix4().makeRotationY(angle),
  )
}

// Horizontal sections give the artist independent control of the shoulders,
// taper, clipped corners and length of the top and bottom surfaces.
function loft(sections: NonNullable<Part['sections']>) {
  const rings = sections.map(([y, w, d, z, b]) => {
    const ext = w / 2,
      cut = b * w,
      fore = z - d / 2,
      aft = z + d / 2,
      step = d * b
    return [
      [-ext + cut, y, fore],
      [ext - cut, y, fore],
      [ext, y, fore + step],
      [ext, y, aft - step],
      [ext - cut, y, aft],
      [-ext + cut, y, aft],
      [-ext, y, aft - step],
      [-ext, y, fore + step],
    ]
  })
  const positions: number[] = []
  for (let k = 0; k < rings.length - 1; k++) {
    const lo = rings[k],
      hi = rings[k + 1]
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8
      positions.push(...lo[i], ...hi[i], ...hi[j], ...lo[i], ...hi[j], ...lo[j])
      if (k === 0) positions.push(0, lo[i][1], sections[0][3], ...lo[i], ...lo[j])
      if (k === rings.length - 2) positions.push(0, hi[i][1], sections[k + 1][3], ...hi[j], ...hi[i])
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.computeVertexNormals()
  return geo
}

export interface Piece {
  assembly: string
  name: string
  start: number
  end: number
}
export interface Belt {
  links: THREE.InstancedMesh
  pos: V3
  r: number
  straight: number
  length: number
  phase: number
  joint: THREE.Group
}
export function placeLinks(b: Belt) {
  const matrix = new THREE.Matrix4()
  const [x, y, z] = b.pos
  const d = b.straight,
    r = b.r,
    cap = Math.PI * r
  for (let i = 0; i < b.links.count; i++) {
    const u = ((i / b.links.count) * b.length + b.phase + b.length) % b.length
    let v = 0,
      h = 0,
      a = 0
    if (u < d) {
      v = d / 2 - u
      h = r
    } else if (u < d + cap) {
      a = -(u - d) / r
      h = r * Math.cos(a)
      v = -d / 2 + r * Math.sin(a)
    } else if (u < d * 2 + cap) {
      h = -r
      v = -d / 2 + (u - d - cap)
      a = -Math.PI
    } else {
      a = -Math.PI - (u - d * 2 - cap) / r
      h = r * Math.cos(a)
      v = d / 2 + r * Math.sin(a)
    }
    matrix.makeRotationX(a).setPosition(x, y + h, z + v)
    b.links.setMatrixAt(i, matrix)
  }
  b.links.instanceMatrix.needsUpdate = true
}

export class Tank {
  readonly root = new THREE.Group()
  proxy?: Tank
  trace<T>(draw: (root: THREE.Group) => T) {
    const source = this.proxy ?? this
    return source.attachments.trace(() =>
      this.rayVariant === this.model.id
        ? draw(source.root)
        : fittedHull(source, { ...baseColors, ...source.palette }, loft, draw),
    )
  }
  readonly attachments: Attachments
  rayVariant: string
  private heldStyle = ''
  readonly body = new THREE.Group()
  readonly chassis = new THREE.Group()
  readonly mast = new THREE.Group()
  readonly crown = new THREE.Group()
  readonly turret = new THREE.Group()
  readonly nose = new THREE.Group()
  readonly shade: ReturnType<typeof groundShade>
  readonly palette: Palette
  readonly pieces = new Map<THREE.Mesh, Piece[]>()
  private mats: THREE.MeshStandardMaterial[] = []
  private platePaint = new Map<boolean, THREE.MeshStandardMaterial>()
  readonly belts: Belt[] = []
  readonly eyes: THREE.Group[] = []
  readonly pennants: Pennant[] = []
  readonly rings: { hub: THREE.Group; radius: number; offset: number }[] = []
  readonly spinners: { node: THREE.Group; axis: 'x' | 'y' | 'z'; rate: number }[] = []
  private lift = 0
  private recoil = 0
  private hurt = 0
  private phantom?: PhantomHull
  private lastTime = 0
  constructor(
    readonly model: Model,
    readonly team: Team,
    readonly catalog: Catalog,
    readonly hero = false,
    readonly showroom = hero,
    readonly cloth: ClothMode = showroom ? 'bake' : 'wave',
    private readonly template?: Tank,
  ) {
    this.rayVariant = model.id
    this.palette = paletteFor(catalog, team.id)
    this.root.name = model.name + ' · ' + team.name
    const paints = { ...baseColors, ...this.palette }
    if (template) {
      this.shade = template.shade.clone()
      this.shade.material = template.shade.material.clone()
      this.instantiate(template)
    } else {
      this.shade = groundShade(5.3, 8.9)
      this.assemble(paints)
    }
    this.attachments = new Attachments(this, (p, side, node, batch, lit) =>
      this.part(p, side, paints, node, batch, lit, []),
    )
  }
  // A fleet template stays off-scene in its rest pose. Geometry and printed
  // plates never change. Recoil, damage, cloth, treads and fittings do.
  private instantiate(source: Tank) {
    const nodes = new Map<THREE.Object3D, THREE.Object3D>([
      [source.body, this.body],
      [source.chassis, this.chassis],
      [source.mast, this.mast],
      [source.crown, this.crown],
      [source.turret, this.turret],
      [source.nose, this.nose],
      [source.shade, this.shade],
    ])
    const finishes = new Map(
      source.mats.map((mat) => {
        const copy = mat.clone()
        // Material.clone does not preserve the custom enamel shader.
        copy.onBeforeCompile = mat.onBeforeCompile
        this.mats.push(copy)
        return [mat, copy]
      }),
    )
    const copy = (from: THREE.Object3D, parent: THREE.Object3D) => {
      for (const child of from.children) {
        const cloth = source.pennants.find((flag) => child === flag.root)
        if (cloth) {
          const { width, height } = cloth.mesh.geometry.parameters
          const fresh = new Pennant(width, height, '#ffffff', this.cloth)
          fresh.root.copy(child, false)
          this.pennants.push(fresh)
          parent.add(fresh.root)
          continue
        }
        const fixed = nodes.get(child)
        const instance = fixed ?? child.clone(false)
        if (fixed && fixed !== this.shade) fixed.copy(child, false)
        if (!fixed) nodes.set(child, instance)
        if (instance instanceof THREE.Mesh && child instanceof THREE.Mesh) {
          const finish = finishes.get(child.material)
          if (finish) instance.material = finish
          const pieces = source.pieces.get(child)
          if (pieces) this.pieces.set(instance, pieces)
        }
        parent.add(instance)
        if (child.children.length) copy(child, instance)
      }
    }
    copy(source.root, this.root)
    const node = <T extends THREE.Object3D>(original: T) => nodes.get(original) as T
    for (const belt of source.belts)
      this.belts.push({ ...belt, joint: node(belt.joint), links: node(belt.links) })
    for (const ring of source.rings) this.rings.push({ ...ring, hub: node(ring.hub) })
    for (const rotor of source.spinners) this.spinners.push({ ...rotor, node: node(rotor.node) })
    for (const eyes of source.eyes) this.eyes.push(node(eyes))
  }
  private assemble(paints: PaintBook) {
    const { model, hero, showroom } = this
    this.body.name = 'Hull'
    this.turret.name = 'Turret'
    this.nose.name = 'Nose'
    this.root.add(this.shade, this.body)
    this.chassis.name = 'Deck'
    this.crown.name = 'Cupola'
    this.mast.name = 'Standard'
    this.body.add(this.chassis, this.turret, this.mast)
    this.turret.add(this.crown, this.nose)
    const nodes = { hull: this.chassis, turret: this.crown, nose: this.nose }
    const batches = { hull: new Batch(), turret: new Batch(), nose: new Batch() }
    const lit = { hull: new Batch(), turret: new Batch(), nose: new Batch() }
    const sections = new Map<Batch, Piece[]>()
    const paintBatch = (batch: Batch, parent: THREE.Group) => {
      if (!batch.count) return
      const mesh = painted(batch)
      mesh.userData.trace = true
      this.mats.push(mesh.material)
      this.pieces.set(mesh, sections.get(batch) ?? [])
      parent.add(mesh)
      return mesh
    }
    for (const [index, p] of model.parts.entries()) {
      if (p.detail && !hero) continue
      for (const sign of p.mirror ? [1, -1] : [1]) {
        // Preserve the position of every wheel and link in hull coordinates.
        // Rotating the joint now moves the entire suspension as one unit.
        const separate = p.shape === 'tracks' || p.shape === 'mast'
        const mount =
            p.shape === 'tracks' ? new THREE.Group() : p.shape === 'mast' ? this.mast : nodes[p.mount],
          batch = separate ? new Batch() : batches[p.mount],
          glow = lit[p.mount]
        const start = batch.count,
          lightStart = glow.count,
          childStart = mount.children.length
        const wheels: Piece[] = []
        this.part(p, sign, paints, mount, batch, glow, wheels)
        if (p.shape === 'tracks') {
          const { joint, pos } = this.belts.at(-1)!
          joint.name = pos[0] > 0 ? 'Right suspension' : 'Left suspension'
          joint.position.set(...pos)
          mount.position.copy(joint.position).negate()
          joint.add(mount)
          this.body.add(joint)
        }
        if (hero || !showroom) {
          const name =
            (p.name ?? p.shape + ' ' + (index + 1)) + (p.mirror ? (p.at[0] * sign < 0 ? ' L' : ' R') : '')
          const suffix = p.mirror && p.assembly ? (p.at[0] * sign < 0 ? '-l' : '-r') : ''
          const assembly = (p.assembly ?? p.mount) + suffix
          const mark = (b: Batch, i: number) => {
            if (b.count === i) return
            if (!sections.has(b)) sections.set(b, [])
            const split = b === batch && !showroom && wheels.length
            sections.get(b)!.push({ name, assembly, start: i, end: split ? wheels[0].start : b.count })
            if (split) sections.get(b)!.push(...wheels)
          }
          mark(batch, start)
          mark(glow, lightStart)
          for (const obj of mount.children.slice(childStart)) {
            obj.name = (obj.name || name) + (obj.name && p.mirror ? (p.at[0] * sign < 0 ? ' L' : ' R') : '')
            // In play the print closes the plate, so keep its triangles
            // with the rim when the tank breaks into untextured pieces.
            if (!showroom && p.shape === 'flag-plate' && obj instanceof THREE.Mesh) {
              obj.userData.trace = true
              this.pieces.set(obj, [
                { name, assembly, start: 0, end: obj.geometry.attributes.position.count },
              ])
            }
          }
        }
        if (separate) paintBatch(batch, mount)
      }
    }
    for (const k of ['hull', 'turret', 'nose'] as const) {
      if (batches[k].count) {
        const mesh = paintBatch(batches[k], nodes[k])!
        for (const stripe of model.parts.filter(
          (p) => p.mount === k && p.shape === 'stripe' && (hero || !p.detail),
        )) {
          const paint = swatch('bronze')
          const m = roughness(
            new THREE.MeshStandardMaterial({
              roughness: 0.96,
              metalness: 0.12,
              roughnessMap: paint.orm,
              metalnessMap: paint.orm,
              normalMap: paint.normal,
              normalScale: new THREE.Vector2(0.12, 0.12),
              map: paint.pigment,
              color: stripe.paint.startsWith('#') ? stripe.paint : paints[stripe.paint as keyof PaintBook],
              polygonOffset: true,
              polygonOffsetFactor: -1,
              polygonOffsetUnits: -2,
            }),
          )
          const geo = new DecalGeometry(
            mesh,
            new THREE.Vector3(...stripe.at),
            new THREE.Euler(...(stripe.rotate.map((v) => v * DEG) as V3)),
            new THREE.Vector3(...stripe.size),
          )
          const accent = new THREE.Mesh(geo, m)
          accent.name = stripe.name ?? 'Racing stripe'
          this.mats.push(m)
          accent.receiveShadow = true
          nodes[k].add(accent)
        }
      }
      if (lit[k].count) {
        const mesh = lit[k].mesh(new THREE.MeshBasicMaterial({ vertexColors: true }), false)
        mesh.name = 'Running lights'
        nodes[k].add(mesh)
        if (hero) this.pieces.set(mesh, sections.get(lit[k])!)
      }
    }
  }
  equipStyle(flag: string) {
    if (flag === this.heldStyle) return
    this.phantom?.hide()
    this.heldStyle = flag
    const style = this.catalog.flags[flag]?.appearance
    this.attachments.select(style, this.catalog.flags[flag]?.motion.bury ?? 0)
    this.rayVariant = this.model.id + (style ? '/' + flag : '')
  }

  private part(
    p: Part,
    sign: number,
    paint: PaintBook,
    node: THREE.Group,
    b: Batch,
    lit: Batch,
    wheels: Piece[],
  ) {
    const { shape, size } = p,
      [w, h, d] = size
    const color = p.paint.startsWith('#') ? p.paint : paint[p.paint as keyof PaintBook]
    const at: V3 = [sign * p.at[0], p.at[1], p.at[2]]
    const rotation = p.rotate.map((v) => v * DEG) as V3
    const pose = new THREE.Matrix4().makeScale(sign, 1, 1)
    let rotor: THREE.Group | undefined
    if (p.spin) {
      // Keep animated parts separate, and let static parts share a draw.
      const mount = new THREE.Group()
      mount.position.set(...at)
      mount.rotation.set(rotation[0], rotation[1] * sign, rotation[2] * sign, 'YXZ')
      rotor = new THREE.Group()
      node.add(mount)
      mount.add(rotor)
      this.spinners.push({ node: rotor, axis: p.spin.axis, rate: p.spin.degreesPerSecond * DEG })
      b = new Batch()
      lit = new Batch()
    } else pose.multiply(transform(p.at, [1, 1, 1], rotation))
    const add = (
      geo: THREE.BufferGeometry,
      c = color,
      scale: V3 = size,
      offset: V3 = [0, 0, 0],
      target = b,
    ) => {
      target.add(geo, c, pose.clone().multiply(transform(offset, scale)), 0.12)
    }
    const finish = this.hero ? 2 : 1
    switch (shape) {
      case 'stripe':
        break
      case 'box':
        add(box())
        break
      case 'round':
        add(roundedPanel(size, p.radius ?? 0.12, finish), color, [1, 1, 1])
        break
      case 'drum':
        add(drum(this.hero ? 40 : 16), color, size, [0, 0, 0], p.paint === 'glow' ? lit : b)
        break
      case 'oval':
        add(orb(this.hero ? 36 : 14))
        break
      case 'hoop':
        add(hoop(0.09, 24))
        break
      case 'loft':
        add(loft(p.sections!))
        break
      case 'lathe': {
        const points = p.profile!.map(([r, y]) => new THREE.Vector2(r, y))
        add(new THREE.LatheGeometry(points, this.hero ? 40 : 16))
        break
      }
      case 'extrude': {
        const shape = new THREE.Shape(p.profile!.map(([x, y]) => new THREE.Vector2(x, y)))
        const radius = Math.min(0.1, p.radius ?? 0)
        const g = new THREE.ExtrudeGeometry(shape, {
          depth: 1,
          bevelEnabled: radius > 0,
          bevelSize: radius,
          bevelThickness: radius,
          bevelSegments: finish,
        })
        add(g.translate(0, 0, -0.5))
        break
      }
      case 'wing': {
        const g = box().clone(),
          points = g.attributes.position
        for (let i = 0; i < points.count; i++)
          if (points.getY(i) > 0.4) points.setZ(i, points.getZ(i) * 0.53 + 0.32)
        g.computeVertexNormals()
        add(g)
        break
      }
      case 'tracks':
        this.track(node, b, at, size, paint, wheels)
        break
      case 'mast': {
        const [x, y, z] = at
        b.cylinder(paint.ink, [x, y + h * 0.5, z], [0.052, h, 0.052], 10, [0.095, 0, 0])
        b.cylinder(paint.steel, [x, y + 0.22, z], [0.13, 0.51, 0.13], 12, [0.095, 0, 0])
        b.cylinder(paint.gold, [x, y + 0.47, z + 0.025], [0.15, 0.12, 0.15], 12, [0.095, 0, 0])
        b.sphere(paint.gold, [x, y + h, z + h * 0.048], [0.112, 0.112, 0.112])
        const pennant = new Pennant(w, d, color, this.cloth)
        pennant.root.name = 'Pennant'
        pennant.root.position.set(x, y + h - 0.072, z + h * 0.048)
        pennant.root.rotation.y = -0.32
        this.pennants.push(pennant)
        node.add(pennant.root)
        break
      }
      case 'light':
        add(roundedPanel(p.size, 0.04, finish), color, [1, 1, 1], [0, 0, 0], lit)
        break
      case 'eyes': {
        const eyes = new THREE.Group()
        eyes.position.set(...at)
        eyes.rotation.set(...rotation, 'YXZ')
        const iris = new Batch()
        for (const i of [-1, 1]) {
          const x = i * w * 0.36
          iris.add(
            roundedPanel([w * 0.135, h, 0.05], 0.045, finish),
            color,
            transform([x, 0, 0], [1, 1, 1], [0, 0, i * -0.11]),
          )
          if (this.hero) iris.box('#e5ffff', [x, h * 0.16, -0.028], [w * 0.085, h * 0.28, 0.008])
        }
        eyes.add(iris.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }), false))
        this.eyes.push(eyes)
        node.add(eyes)
        break
      }
      case 'vent': {
        const bar = Math.min(0.057, w / 11)
        for (let i = -3; i <= 3; i++) add(box(), color, [bar, h, d], [(i * w) / 7, 0, 0])
        break
      }
      case 'flag-plate': {
        // Inset the paint in a chamfered surround which breaks away with
        // its parent assembly. Mirror the mount, never the artwork.
        const numbered = !!p.numbered
        let surface = this.platePaint.get(numbered)
        if (!surface) {
          const print = swatch('bronze')
          surface = roughness(
            new THREE.MeshStandardMaterial({
              map: plateArt(this.palette.body, numbered ? this.model.number : undefined),
              roughness: 0.79,
              roughnessMap: print.orm,
              metalness: 0.09,
              metalnessMap: print.orm,
              normalMap: print.normal,
              normalScale: new THREE.Vector2(0.09, 0.09),
            }),
          )
          surface.name = 'Team flag enamel'
          this.platePaint.set(numbered, surface)
        }
        // The printed face replaces the flat front of the rounded plate.
        // A second face just behind the enamel wins some distant depth
        // tests, especially on renderers without polygon offset.
        const radius = Math.min(w * 0.044, h * 0.075, d * 0.44, 0.024)
        const frame = roundedPanel(size, radius, finish)
        const n = frame.attributes.normal,
          rim: number[] = []
        for (let i = 0; i < n.count; i += 3) {
          if (n.getZ(i) === -1 && n.getZ(i + 1) === -1 && n.getZ(i + 2) === -1) continue
          rim.push(i, i + 1, i + 2)
        }
        add(frame.setIndex(rim), color, [1, 1, 1])
        const face = new THREE.PlaneGeometry(w - 2 * radius, h - 2 * radius).toNonIndexed()
        if (!this.showroom) {
          const backing = new THREE.Color(color).toArray()
          face.setAttribute(
            'color',
            new THREE.Float32BufferAttribute(Array(face.attributes.position.count).fill(backing).flat(), 3),
          )
        }
        const sticker = new THREE.Mesh(face, surface)
        sticker.name = p.name ?? 'Team flag'
        sticker.position.set(...at)
        sticker.rotation.set(rotation[0], rotation[1] * sign, rotation[2] * sign, 'YXZ')
        sticker.rotateY(Math.PI)
        sticker.translateZ(d * 0.5)
        sticker.castShadow = sticker.receiveShadow = true
        node.add(sticker)
        break
      }
      case 'number':
      case 'badge': {
        const print = swatch('bronze')
        const m = roughness(
          new THREE.MeshStandardMaterial({
            roughness: 1,
            roughnessMap: print.orm,
            metalnessMap: print.orm,
            metalness: 0.08,
            normalMap: print.normal,
            normalScale: new THREE.Vector2(0.26, 0.26),
            map: decal(shape === 'number' ? this.model.number : this.team.symbol, shape),
            transparent: true,
            alphaTest: 0.05,
            depthWrite: false,
            side: THREE.DoubleSide,
          }),
        )
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m)
        mesh.position.set(...at)
        mesh.rotation.set(rotation[0], rotation[1] * sign, rotation[2] * sign, 'YXZ')
        mesh.rotateY(Math.PI)
        node.add(mesh)
        break
      }
    }
    if (rotor) {
      if (b.count) rotor.add(painted(b))
      if (lit.count) rotor.add(lit.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }), false))
    }
  }

  private track(node: THREE.Group, b: Batch, at: V3, size: V3, p: PaintBook, split: Piece[]) {
    const [x, y, z] = at,
      [w, h] = size
    const side = Math.sign(x) || 1,
      { r, straight, length, links: detail } = beltPath(size)
    b.add(
      trackCore(Math.max(w - 0.17, w * 0.6), h - 0.145, straight, this.hero ? 7 : 3),
      p.rubber,
      transform(at),
    )
    const wheels = Math.max(4, Math.min(8, Math.round(straight / (h * 0.75)) + 1))
    for (let i = 0; i < wheels; i++) {
      const start = b.count
      const s = i === 0 || i === wheels - 1
      const wz = z - straight / 2 + (i * straight) / (wheels - 1),
        wy = y - (s ? 0 : 0.108)
      const rad = Math.min((straight / (wheels - 1)) * 0.965, (s ? 0.8 : 0.64) * h)
      const wx = x + side * (w / 2 - 0.108)
      b.cylinder(p.ink, [wx, wy, wz], [rad, 0.09, rad], this.hero ? 24 : 12, axis)
      b.cylinder(
        '#626a65',
        [wx + side * 0.045, wy, wz],
        [rad * 0.81, 0.093, rad * 0.81],
        this.hero ? 24 : 12,
        axis,
      )
      b.cylinder(
        p.deep,
        [wx + side * 0.084, wy, wz],
        [rad * 0.61, 0.12, rad * 0.61],
        this.hero ? 24 : 10,
        axis,
      )
      b.cylinder(
        '#71766b',
        [wx + side * 0.134, wy, wz],
        [rad * 0.45, 0.086, rad * 0.45],
        this.hero ? 24 : 10,
        axis,
      )
      if (this.hero) {
        b.cylinder('#9e8252', [wx + side * 0.19, wy, wz], [rad * 0.22, 0.054, rad * 0.22], 6, axis)
        const hubs = new THREE.Group(),
          bolts = new Batch()
        hubs.name = 'Hub ' + (i + 1)
        hubs.position.set(wx + side * 0.115, wy, wz)
        for (let j = 0; j < 6; j++) {
          const a = (j * Math.PI) / 3,
            rr = rad * 0.355
          bolts.add(
            drum(6),
            p.ink,
            wheelPose(side, a, 0, Math.cos(a) * rr, Math.sin(a) * rr).multiply(
              transform([0, 0, 0], [0.052, 0.075, 0.052]),
            ),
          )
        }
        hubs.add(painted(bolts, true, false))
        this.rings.push({ hub: hubs, radius: rad * 0.5, offset: x })
        node.add(hubs)
      }
      const label = 'wheel-' + this.belts.length + '-' + i
      split.push({ name: label, assembly: label, start, end: b.count })
    }
    const count = this.hero ? detail : 40
    const plate = (length / count) * 0.89
    const tread = new Batch()
    if (this.hero) {
      tread.add(roundedPanel([w * 0.97, 0.092, plate * 0.94], 0.014, 1), '#444946', transform([0, 0, 0]))
      // Paired pads, a worn transverse bar, hinge shoulders and a
      // recessed axle end. All are still one instanced mesh per belt.
      for (const sign of [-1, 1]) {
        const a = sign * Math.atan((plate * 0.24) / w)
        tread.box(
          '#29332f',
          [sign * w * 0.184, 0.062, -plate * 0.075],
          [w * 0.335, 0.044, plate * 0.59],
          [0, a, 0],
        )
        tread.box('#444946', [sign * w * 0.43, 0.017, 0], [w * 0.144, 0.107, plate * 0.72])
        tread.box(
          '#7b7b66',
          [sign * w * 0.184, 0.075, plate * 0.285],
          [w * 0.351, 0.022, plate * 0.083],
          [0, a, 0],
        )
      }
      tread.box('#444946', [0, 0.061, plate * 0.36], [w * 0.95, 0.028, plate * 0.16])
      tread.cylinder('#404944', [side * w * 0.49, 0.004, -plate * 0.245], [0.094, 0.041, 0.094], 10, axis)
      tread.cylinder(
        '#978770',
        [side * (w * 0.49 + 0.022), 0.004, -plate * 0.245],
        [0.056, 0.018, 0.056],
        6,
        axis,
      )
    } else tread.box('#3a4140', [0, 0, 0], [w, 0.12, plate])
    const { geometry, material } = painted(tread, true)
    const links = new THREE.InstancedMesh(geometry, material, count)
    links.name = 'Tread'
    links.castShadow = this.hero
    links.receiveShadow = true
    node.add(links)
    const belt = { links, pos: at, r, straight, length, phase: 0, joint: new THREE.Group() }
    this.belts.push(belt)
    placeLinks(belt)
  }
  continueFrom(source: Tank) {
    this.lastTime = source.lastTime
    this.recoil = source.recoil
    this.hurt = source.hurt
    this.lift = source.lift
    this.attachments.continueFrom(source.attachments)
    for (const [i, belt] of this.belts.entries()) {
      belt.phase = source.belts[i]?.phase ?? 0
      placeLinks(belt)
    }
  }
  shoot() {
    this.recoil = 1
  }
  hit() {
    this.hurt = 1
  }
  zone(active: boolean, time: number, reduced: boolean, pilot: string) {
    if (!active) return this.phantom?.hide()
    this.phantom ??= new PhantomHull(this.palette.body, pilot)
    this.phantom.show(this.body, this.pennants, this.root.position.y, time, reduced)
    this.shade.visible = false
  }
  animate(
    t: number,
    speed = 0,
    spin = 0,
    vertical = 0,
    flag = '',
    teamFlag = '',
    immune = false,
    reduced = false,
    showStyle = true,
    compression = 0,
    deployment = 1,
    print?: THREE.Texture,
  ) {
    this.equipStyle(showStyle ? flag : '')
    const dt = Math.min(0.06, Math.max(0, t - this.lastTime))
    this.lastTime = t
    this.recoil = Math.max(0, this.recoil - dt * 4.5)
    this.hurt = Math.max(0, this.hurt - dt * 4)
    this.nose.position.z = this.recoil * this.recoil * 0.31
    this.lift += (vertical * 0.003 - this.lift) * Math.min(1, dt * 12)
    this.body.rotation.z = -spin * speed * 0.00078
    this.body.rotation.x = this.lift + this.recoil * 0.042
    this.turret.position.y =
      Math.sin(t * 3.7) * 0.009 + Math.sin(t * 16) * Math.min(Math.abs(speed) * 0.001, 0.014)
    if (this.showroom) this.turret.rotation.y = 0.039 * Math.sin(t * 0.57) + 0.012
    const blink = t % 4.35
    for (const iris of this.eyes) iris.scale.y = blink < 0.125 ? 0.08 + Math.abs(blink - 0.0625) * 14 : 1
    for (const mat of this.mats) {
      mat.emissive.setRGB(this.hurt * 0.76, this.hurt * 0.36, this.hurt * 0.23)
      if (immune) mat.emissive.addScalar(0.023 + 0.015 * Math.sin(t * 7))
    }
    for (const belt of this.belts) {
      if (Math.abs(speed) + Math.abs(spin) < 0.03) continue
      belt.phase = (belt.phase + (speed - belt.pos[0] * spin) * dt) % belt.length
      placeLinks(belt)
    }
    for (const { hub, radius, offset } of this.rings)
      hub.rotation.x -= ((speed - offset * spin) * dt) / radius
    for (const spin of this.spinners) spin.node.rotation[spin.axis] = t * spin.rate
    this.attachments.animate(
      t,
      dt,
      speed,
      spin,
      vertical,
      this.recoil,
      flag,
      compression,
      reduced,
      showStyle,
      deployment,
    )
    for (const pennant of this.pennants) {
      const f = this.catalog.flags[flag],
        team = this.catalog.teams[teamFlag]
      if (!this.showroom) {
        pennant.root.visible = !!(team || f)
        if (!pennant.root.visible) continue
        const color = teamFlag ? paletteFor(this.catalog, teamFlag).body : '#ffffff'
        pennant.paint(color, f && !teamFlag ? print : undefined)
        if (this.cloth === 'fixed') continue
        const wind = windHeading(this.root.position, reduced ? 0 : t) - this.root.rotation.y
        const heading = Math.atan2(5.4 * Math.sin(wind), 5.4 * Math.cos(wind) + speed)
        const delta = heading - pennant.root.rotation.y
        pennant.root.rotation.y +=
          Math.atan2(Math.sin(delta), Math.cos(delta)) * (reduced ? 1 : 1 - Math.exp(-dt * 9))
      }
      pennant.update(reduced ? 0 : t, reduced ? 0 : Math.abs(speed), reduced ? 0 : vertical)
    }
  }
  animateGarage(angle: number, t: number, flag = '', reduced = false) {
    this.root.quaternion.setFromAxisAngle(up, angle)
    this.animate(t, 0, 0, 0, flag, '', false, reduced, true, this.catalog.flags[flag]?.motion.bury ?? 0)
  }
  dispose() {
    this.phantom?.dispose()
    this.attachments.dispose()
    if (!this.template) return release(this.root)
    // The fleet releases shared geometry and textures with the template.
    this.root.removeFromParent()
    for (const flag of this.pennants) release(flag.root)
    for (const belt of this.belts) belt.links.dispose()
    for (const material of this.mats) material.dispose()
    this.shade.material.dispose()
  }
}
