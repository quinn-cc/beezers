import { MeltDown } from './melt.js'
import { Incineration } from './incineration.js'
import { debrisScale } from './debris.js'
import * as THREE from 'three'
import { cast, clamp, support, TAU } from '../../shared/geometry.js'
import type { Layout } from '../../shared/content.js'
import type { GameEvent, Position } from '../../shared/types.js'
import { wreckFinish } from './gpu/enamel.js'
import { cascadeLighting } from './gpu/cascades.js'
import type { Flares } from './gpu/flares.js'
import type { Tank } from './tank.js'

interface Joint {
  node: THREE.Bone
  bounds: THREE.Box3
  home: THREE.Vector3
  index: number
}
interface Flight {
  node: THREE.Bone
  axis: THREE.Vector3
  velocity: THREE.Vector3
  spin: number
  fade: number
  radius: number
  half: THREE.Vector3
  visualRadius: number
  basis: THREE.Quaternion
  floor?: number
  bounces: number
  smoke: boolean
}
interface Strip {
  mesh: THREE.InstancedMesh
  nodes: THREE.Bone[]
  offsets: THREE.Matrix4[]
}
interface Wreck {
  finish: ReturnType<typeof wreckFinish>
  initialHeat: number
  root: THREE.Group
  skeleton: THREE.Skeleton
  parts: Flight[]
  age: number
  life: number
  nextCloud: number
  strips: Strip[]
}
const p = new THREE.Vector3(),
  end = new THREE.Vector3(),
  normal = new THREE.Vector3()
const matrix = new THREE.Matrix4()
const span = new THREE.Vector3(),
  local = new THREE.Vector3()
const orientation = new THREE.Quaternion(),
  roll = new THREE.Quaternion(),
  up = new THREE.Vector3(0, 1, 0)

// Each vertex follows exactly one rigid joint. The whole painted vehicle
// is still one draw after it breaks up. Read the animated mount transforms
// and the per-link tread poses before the live model is hidden or reused.
function disassemble(tank: Tank, at: GameEvent, low: boolean, reduced: boolean): Wreck | undefined {
  const batches = Array.from(tank.pieces.entries()).filter(
    ([mesh, parts]) => mesh.userData.trace && parts.length,
  )
  const count = batches.reduce((n, [mesh]) => n + mesh.geometry.attributes.position.count, 0)
  if (!count) return
  const finish = wreckFinish()
  const coat = finish.material
  const crushed = at.defeat === 'fracture'
  const initialHeat = crushed ? 0 : reduced ? 0.68 : 1
  finish.heat.value = initialHeat
  const root = new THREE.Group()
  root.name = 'Separated ' + tank.model.name
  const parts: Flight[] = [],
    groups = new Map<string, Joint>()
  const strips: Strip[] = []
  const bone = (name: string) => {
    let joint = groups.get(name)
    if (!joint) {
      joint = {
        node: new THREE.Bone(),
        index: groups.size,
        home: new THREE.Vector3(),
        bounds: new THREE.Box3(),
      }
      joint.node.name = name
      groups.set(name, joint)
    }
    return joint
  }
  const geometry = new THREE.BufferGeometry()
  const skin = new Uint16Array(count * 4),
    weight = new Float32Array(count * 4)
  const attributes: Record<string, THREE.BufferAttribute> = {}
  for (const key of ['position', 'normal', 'color', 'uv']) {
    const size = key === 'uv' ? 2 : 3
    attributes[key] = new THREE.BufferAttribute(new Float32Array(count * size), size)
    geometry.setAttribute(key, attributes[key])
  }
  const anchor = new THREE.Vector3(at.x, at.y, at.z)
  const basis = tank.root.quaternion.clone(),
    inverse = basis.clone().invert()
  const shift = anchor.clone().sub(tank.root.position)
  tank.root.updateWorldMatrix(true, true)
  const nMat = new THREE.Matrix3()
  let offset = 0
  for (const [mesh, pieces] of batches) {
    const { position, normal: n, color, uv } = mesh.geometry.attributes
    attributes.color.array.set(color.array, offset * 3)
    attributes.uv.array.set(uv.array, offset * 2)
    nMat.getNormalMatrix(mesh.matrixWorld)
    for (const section of pieces) {
      const joint = bone(section.assembly)
      for (let i = section.start; i < section.end; i++) {
        const k = i + offset
        p.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).add(shift)
        joint.bounds.expandByPoint(local.copy(p).sub(anchor).applyQuaternion(inverse))
        attributes.position.setXYZ(k, p.x, p.y, p.z)
        p.fromBufferAttribute(n, i).applyNormalMatrix(nMat)
        attributes.normal.setXYZ(k, p.x, p.y, p.z)
        skin[k * 4] = joint.index
        weight[k * 4] = 1
      }
    }
    offset += position.count
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin, 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4))
  const body = new THREE.SkinnedMesh(geometry, coat)
  body.frustumCulled = false
  body.receiveShadow = true
  body.castShadow = !low
  root.add(body)
  for (const [side, belt] of tank.belts.entries()) {
    const source = belt.links
    const links = new THREE.InstancedMesh(source.geometry.clone(), coat, source.count)
    const strip: Strip = { mesh: links, nodes: [], offsets: [] }
    links.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    links.frustumCulled = false
    links.receiveShadow = true
    for (let i = 0; i < source.count; i++) {
      source.getMatrixAt(i, matrix)
      matrix.premultiply(source.matrixWorld)
      p.setFromMatrixPosition(matrix).add(shift)
      matrix.setPosition(p)
      const part = bone('links-' + side + '-' + Math.floor((i * (reduced ? 2 : low ? 4 : 8)) / source.count))
      part.bounds.expandByPoint(local.copy(p).sub(anchor).applyQuaternion(inverse))
      strip.nodes.push(part.node)
      strip.offsets.push(matrix.clone())
      links.setMatrixAt(i, matrix)
    }
    root.add(links)
    strips.push(strip)
  }
  const sweep = at.end
    ? new THREE.Vector3(at.x - at.end.x, 0, at.z - at.end.z).normalize()
    : new THREE.Vector3(1, 0, 0)
  const life = reduced ? 1.83 : 3.75
  const joints = Array.from(groups.values())
  for (const joint of joints) {
    const { node, bounds, home } = joint
    if (node.name.startsWith('links-')) bounds.expandByScalar(0.126)
    bounds.getCenter(home).applyQuaternion(basis).add(anchor)
    bounds.getSize(span)
    node.position.copy(home)
    body.add(node)
    const key = node.name
    const track = key.startsWith('track')
    const hull = key === 'hull' || key === 'deck'
    const crown = key === 'turret' || key === 'roof'
    const loose = key.startsWith('wheel-') || key.startsWith('links-')
    const angle = Math.atan2(home.z - at.z, home.x - at.x) + (Math.random() - 0.5) * 1.08
    const impulse =
      (reduced ? 0.45 : 1) *
      (hull
        ? 2.1 + Math.random() * 2.2
        : crown
          ? 5.2 + Math.random() * 4.8
          : track
            ? 8.2 + Math.random() * 3
            : loose
              ? 10 + Math.random() * 13
              : 7.6 + Math.random() * 8)
    const lift =
      (reduced ? 0.56 : 1) *
      (hull
        ? 4.6 + Math.random() * 2
        : track
          ? 6.7 + Math.random() * 5
          : crown
            ? 16.1 + Math.random() * 4.3
            : 8.2 + Math.random() * 10.4)
    const axis = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
    const spin = (hull ? 0.34 : track || crown ? 0.78 : 1.4) * (3 + Math.random() * TAU)
    const velocity = new THREE.Vector3(impulse * Math.cos(angle), lift, impulse * Math.sin(angle))
    if (crushed) {
      // A rolling contact drives the deck down. Heavy pieces skid in
      // the contact direction while tread links scatter to either side.
      velocity
        .multiplyScalar(loose ? 0.59 : 0.45)
        .addScaledVector(sweep, (reduced ? 0.55 : 1) * (hull ? 4 : 6))
      velocity.y = hull || track ? -4.4 : loose ? lift * 0.35 : lift * 0.15
    }
    // The breakup impulse is relative to the moving hull.
    if (at.velocity) velocity.add(at.velocity)
    parts.push({
      node,
      axis,
      spin,
      half: span.clone().multiplyScalar(0.5),
      visualRadius: span.length() * 0.5,
      basis,
      velocity,
      radius: clamp(span.y * 0.42, 0.065, 0.39),
      bounces: 0,
      fade: life * (loose ? 0.48 + Math.random() * 0.42 : 0.82 + Math.random() * 0.18),
      smoke:
        !crushed &&
        !reduced &&
        (key === 'turret' || key === 'nose' || track || key === 'deck' || key === 'roof'),
    })
  }
  const skeleton = new THREE.Skeleton(joints.map((j) => j.node))
  body.bind(skeleton)
  for (const s of strips)
    for (let i = 0; i < s.nodes.length; i++) {
      s.offsets[i].premultiply(
        matrix.makeTranslation(-s.nodes[i].position.x, -s.nodes[i].position.y, -s.nodes[i].position.z),
      )
    }
  return { root, life, skeleton, strips, parts, finish, initialHeat, age: 0, nextCloud: 0.061 }
}

function drop(b: Wreck) {
  b.skeleton.dispose()
  // Release the per-wreck uniform state, retaining the shared paint atlas.
  b.finish.material.dispose()
  b.root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) obj.dispose()
    if (obj instanceof THREE.Mesh) obj.geometry.dispose()
  })
  b.root.removeFromParent()
}
function floorRadius(part: Flight, scale: number) {
  const { half, node, basis } = part
  orientation.multiplyQuaternions(node.quaternion, basis)
  const e = matrix.makeRotationFromQuaternion(orientation).elements
  return Math.max(0.02, scale * (Math.abs(e[1]) * half.x + Math.abs(e[5]) * half.y + Math.abs(e[9]) * half.z))
}
function step(part: Flight, dt: number, map: Layout, age: number) {
  const { node, velocity, radius, half } = part
  const scale = 1 - THREE.MathUtils.smoothstep(age, part.fade - 0.52, part.fade)
  node.scale.setScalar(scale)
  if (!scale) return
  const pos = node.position
  if (part.floor !== undefined) {
    // Lower a long panel onto its broad face after its last bounce.
    const thin = Math.min(half.x, half.y, half.z)
    local.set(
      half.x === thin ? 1 : 0,
      half.y === thin && half.x !== thin ? 1 : 0,
      thin !== half.x && thin !== half.y ? 1 : 0,
    )
    local.applyQuaternion(part.basis).applyQuaternion(node.quaternion)
    if (local.y < 0) local.negate()
    roll.setFromUnitVectors(local, up).multiply(node.quaternion)
    node.quaternion.slerp(roll, 1 - Math.exp(-15 * dt))
    pos.y = part.floor + floorRadius(part, scale)
    return
  }
  velocity.y -= dt * 22
  velocity.multiplyScalar(Math.exp(-0.43 * dt))
  end.copy(pos).addScaledVector(velocity, dt)
  const hit = cast(map, pos, end, radius * scale)
  if (hit) {
    normal.set(hit.nx, hit.ny, hit.nz)
    pos.lerp(end, hit.t).addScaledVector(normal, 0.016)
    velocity.reflect(normal).multiplyScalar(0.47)
    part.spin *= 0.57
    if (hit.ny > 0.35) part.bounces++
  } else pos.copy(end)
  node.rotateOnAxis(part.axis, dt * part.spin)
  const reach = floorRadius(part, scale)
  if (pos.y > reach + 42) return
  const floor = support(map, pos)
  if (pos.y <= floor + reach + 0.012) {
    pos.y = floor + reach
    if (velocity.y < 0) {
      velocity.multiplyScalar(0.53)
      velocity.y *= -0.74
      part.spin *= 0.56
      part.bounces++
    }
    if (part.bounces > 2 || (part.bounces && velocity.y < 1.72)) part.floor = floor
  }
}

export class Wreckage {
  private ash: Incineration
  private melt: MeltDown
  private coat = wreckFinish().material
  private live: Wreck[] = []
  private hidden = new Map<string, number>()
  constructor(
    private root: THREE.Group,
    private map: Layout,
  ) {
    this.ash = new Incineration(root, map)
    this.melt = new MeltDown(root, map)
  }
  prepare(scene: THREE.Scene, shadow: boolean) {
    // A position and a normal both select shader variants in Three. Enter
    // the real depth and color passes once with an empty draw range. This
    // keeps their exact lighting, fog, target format and skinning settings.
    const removeAsh = this.ash.prepare(scene)
    const removeMelt = this.melt.prepare(scene)
    if (shadow) cascadeLighting(this.coat)
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0], 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1], 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0], 2))
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0], 4))
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0], 4))
    g.setDrawRange(0, 0)
    const rig = new THREE.SkinnedMesh(g, this.coat)
    const joint = new THREE.Bone()
    rig.add(joint)
    rig.bind(new THREE.Skeleton([joint]))
    rig.castShadow = shadow
    rig.receiveShadow = true
    rig.frustumCulled = false
    const links = new THREE.InstancedMesh(g, this.coat, 1)
    links.frustumCulled = false
    links.receiveShadow = true
    scene.add(rig, links)
    return () => {
      links.removeFromParent()
      links.dispose()
      removeAsh()
      removeMelt()
      rig.removeFromParent()
      rig.skeleton.dispose()
      g.dispose()
    }
  }
  hide(id: string) {
    return this.hidden.has(id)
  }
  burst(e: GameEvent, tank: Tank, low: boolean, reduced: boolean) {
    this.hidden.set(e.who, 0.21)
    if (e.defeat === 'melt') return this.melt.burst(e, tank, low, reduced)
    if (e.defeat === 'incinerate') return this.ash.burst(e, tank, low, reduced)
    // Fire sheets already cover this kill. On Low, scatter the six pooled fragments
    // instead of copying every hull vertex and simulating joints and tread links.
    // A crushing impact has no fire, so keep its collapsing hull.
    if (low && e.defeat !== 'fracture') return
    const wreck = disassemble(tank, e, low, reduced)
    if (!wreck) return
    this.root.add(wreck.root)
    this.live.push(wreck)
    while (this.live.length > (low ? 4 : 9)) drop(this.live.shift()!)
  }
  update(dt: number, smoke: (position: Position, t: number) => void, eye?: Position) {
    this.ash.update(dt)
    this.melt.update(dt, smoke)
    for (const [key, t] of this.hidden) {
      if (t <= dt) this.hidden.delete(key)
      else this.hidden.set(key, t - dt)
    }
    for (let k = this.live.length - 1; k >= 0; k--) {
      const w = this.live[k]
      w.age += dt
      if (w.age >= w.life) {
        drop(w)
        this.live.splice(k, 1)
        continue
      }
      // Keep the exposed alloy dark after it has stopped glowing.
      w.finish.heat.value = w.initialHeat * (1 - 0.99 * THREE.MathUtils.smoothstep(w.age / w.life, 0.05, 0.9))
      const trail = w.age > w.nextCloud && w.age < 1.34
      for (const part of w.parts) {
        step(part, dt, this.map, w.age)
        const node = part.node
        node.scale.multiplyScalar(debrisScale(eye, node.position, part.visualRadius))
        if (trail && part.smoke && part.bounces < 2) smoke(part.node.position, w.age)
      }
      if (trail) w.nextCloud = w.age + 0.038
      for (const strip of w.strips) {
        for (let i = 0; i < strip.mesh.count; i++) {
          const node = strip.nodes[i]
          node.updateMatrix()
          strip.mesh.setMatrixAt(i, matrix.multiplyMatrices(node.matrix, strip.offsets[i]))
        }
        strip.mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
  // A depth-tested envelope along the longest dimension of each fragment.
  // Reuse the additive effects batch. Only large pieces request a light.
  glow(flares: Flares, eye: THREE.Vector3) {
    for (const w of this.live) {
      const heat = w.finish.heat.value
      if (heat < 0.12) continue
      for (const { node, half, basis, visualRadius } of w.parts) {
        const scale = node.scale.x
        if (scale < 0.05 || visualRadius < 0.1 || node.position.distanceToSquared(eye) > 125 ** 2) continue
        const long = Math.max(half.x, half.y, half.z)
        const mid = half.x + half.y + half.z - long - Math.min(half.x, half.y, half.z)
        const radius = (0.21 + mid * 1.08) * scale
        const length = Math.max(0, long - mid * 0.71) * scale
        if (long === half.x) local.set(length, 0, 0)
        else if (long === half.y) local.set(0, length, 0)
        else local.set(0, 0, length)
        local.applyQuaternion(basis).applyQuaternion(node.quaternion)
        flares.afterglow(node.position, local, radius, heat)
      }
    }
  }
  dispose() {
    for (const wreck of this.live) drop(wreck)
    this.live = []
    this.ash.dispose()
    this.melt.dispose()
    this.coat.dispose()
    this.hidden.clear()
  }
}
