import * as T from 'three'
import type { ExitView } from '../../src/client/render/gateways.js'
import { hash } from 'node:crypto'
import { gpu } from './gpu.js'
import { fillMaterial, Materials } from './materials.js'

type Mesh = T.Mesh<T.BufferGeometry, T.Material>
interface Stored {
  id: number
  version: number
}
const empty = new Uint32Array()
const multi = (o: Mesh): o is Mesh & T.InstancedMesh => o instanceof T.InstancedMesh
const point = new T.Vector3()

function pack(o: Mesh, out: Float32Array, start = 0, flat = false) {
  const g = o.geometry,
    a = g.attributes,
    pos = a.position,
    normal = a.normal,
    uv = a.uv
  const color = o.material.vertexColors ? a.color : undefined
  const index = flat ? g.index : null
  const skin = o instanceof T.SkinnedMesh ? o.skeleton : undefined
  const count = index?.count ?? pos.count
  if (count * 12 + start > out.length) throw Error('Scene geometry exceeds streaming budget')
  for (let i = 0; i < count; i++) {
    const j = index ? index.getX(i) : i,
      k = start + i * 12
    out[k] = pos.getX(j)
    out[k + 1] = pos.getY(j)
    out[k + 2] = pos.getZ(j)
    out[k + 3] = normal?.getX(j) ?? 0
    out[k + 4] = normal?.getY(j) ?? 1
    out[k + 5] = normal?.getZ(j) ?? 0
    out[k + 6] = uv?.getX(j) ?? 0
    out[k + 7] = uv?.getY(j) ?? 0
    out[k + 8] = color?.getX(j) ?? 1
    out[k + 9] = color?.getY(j) ?? 1
    out[k + 10] = color?.getZ(j) ?? 1
    if (skin) {
      const part = a.skinIndex.getX(j)
      if (part >= skin.bones.length || a.skinWeight.getX(j) !== 1)
        throw Error('Expected a rigid wreckage assembly')
      out[k + 11] = part
    } else out[k + 11] = color && color.itemSize > 3 ? color.getW(j) : 1
  }
  return count
}
const identity = new T.Matrix4()
const pose = new T.Matrix4(),
  coordinates = new T.Matrix4()
export class Meshes {
  private known = new WeakMap<T.BufferGeometry, Stored>()
  private copies = new Map<string, number>()
  private draws = new Float32Array(4096 * 24)
  private instances = new Float32Array(98304 * 24)
  private stream = new Float32Array(180000 * 12)
  private count = 0
  private actors = 0
  private points = 0
  private depth = new Map<Mesh, number>()
  private opaque: Mesh[] = []
  private transparent: Mesh[] = []
  private projection = new T.Matrix4()
  private frustum = new T.Frustum()
  private sphere = new T.Sphere()
  private eye = new T.Vector3()
  private skip?: T.Mesh
  private views: readonly ExitView[] = []
  private viewMask = new Map<Mesh, number>()
  constructor(readonly materials: Materials) {}
  private geometry(o: Mesh) {
    const g = o.geometry
    const version = (g.attributes.position as T.BufferAttribute).version
    const found = this.known.get(g)
    if (found) return found.version === version ? found.id : -1
    const values = new Float32Array(g.attributes.position.count * 12)
    pack(o, values)
    const indices = g.index ? new Uint32Array(g.index.array) : empty
    if (g.userData.transient || o instanceof T.SkinnedMesh) {
      const id = gpu.geometry(values, indices, true)
      this.known.set(g, { id, version })
      const dispose = () => {
        g.removeEventListener('dispose', dispose)
        this.known.delete(g)
        gpu.retire(id)
      }
      g.addEventListener('dispose', dispose)
      return id
    }
    const key = hash('sha256', values) + (indices.length ? hash('sha256', indices) : '')
    let id = this.copies.get(key)
    if (id === undefined) {
      id = gpu.geometry(values, indices)
      this.copies.set(key, id)
    }
    this.known.set(g, { id, version })
    return id
  }
  private quads = new WeakMap<T.Points, T.InstancedMesh>()
  private sprite(o: T.Points) {
    let quad = this.quads.get(o)
    const { position, launch, drift } = o.geometry.attributes
    if (!quad) {
      quad = new T.InstancedMesh(new T.PlaneGeometry(), o.material, position.count)
      quad.count = 0
      quad.frustumCulled = false
      quad.renderOrder = o.renderOrder
      this.quads.set(o, quad)
    }
    // Ash appends swept paths as the burn advances. The first two columns
    // and the fourth are per-point data, the third holds the world anchor.
    const data = quad.instanceMatrix.array
    const count = Math.min(position.count, o.geometry.drawRange.count)
    for (let i = quad.count; i < count; i++) {
      point.fromBufferAttribute(position, i).toArray(data, 16 * i)
      if (launch && drift) {
        point.fromBufferAttribute(drift, i).toArray(data, 16 * i + 4)
        data[16 * i + 7] = drift.getW(i)
        point.fromBufferAttribute(launch, i).toArray(data, 16 * i + 12)
        data[16 * i + 15] = launch.getW(i)
      }
    }
    quad.count = count
    quad.matrixWorld.copy(o.matrixWorld)
    return quad
  }
  private collectExit = (o: T.Object3D) => this.collect(o, true)
  private collect = (o: T.Object3D, exitOnly = false) => {
    if (o instanceof T.Points) o = this.sprite(o)
    if (
      !(o instanceof T.Mesh) ||
      o === this.skip ||
      !o.count ||
      !o.material.visible ||
      !o.geometry.drawRange.count
    )
      return
    const mesh = o as Mesh
    if (Array.isArray(o.material)) throw Error('Unbatched surface: ' + o.name)
    const check = o.frustumCulled && !multi(mesh) && !(mesh instanceof T.SkinnedMesh)
    // drawList uses 4 for shadows, 16 to skip the cockpit and 512 << i
    // for each portal tile. A reflected driver must never shadow the camera.
    let mask = 0
    let flags = exitOnly ? 16 : o.castShadow ? 4 : 0
    if (check) {
      const g = o.geometry
      if (!g.boundingSphere) g.computeBoundingSphere()
      const b = this.sphere.copy(g.boundingSphere!).applyMatrix4(o.matrixWorld)
      for (let i = 0; i < this.views.length; i++)
        if (this.views[i].frustum.intersectsSphere(b)) mask |= 512 << i
      if (exitOnly) {
        if (!mask) return
      } else if (!this.frustum.intersectsSphere(b)) {
        if (!o.castShadow && !mask) return
        flags |= 16
      }
    } else mask = ((1 << this.views.length) - 1) << 9
    if (flags || mask) this.viewMask.set(mesh, flags | mask)
    if (o.material.transparent) {
      this.depth.set(mesh, this.eye.distanceToSquared(point.setFromMatrixPosition(o.matrixWorld)))
      this.transparent.push(mesh)
    } else this.opaque.push(mesh)
  }
  private draw(o: Mesh) {
    const g = o.geometry,
      mat = o.material
    const paint = this.materials.get(o, mat)
    if (paint.kind < 0) return
    const id = this.geometry(o)
    const cmd = this.draws,
      k = this.count * 24
    const data = this.instances
    const stream = id === -1
    const group = multi(o) ? o : undefined
    const begin = this.actors
    const count = group ? group.count : 1
    if ((begin + count) * 24 > data.length && paint.kind === 16) return
    if ((begin + count) * 24 > data.length || k + 24 > cmd.length)
      throw Error('Scene exceeds native instance budget')
    const crest = g.attributes.crest,
      age = g.attributes.age
    const wave = g.userData.pennant as T.Vector4 | undefined
    const heat = mat.userData.wreckHeat?.value ?? 0
    const root = o.matrixWorld
    const raw = group && (root.equals(identity) || mat instanceof T.ShaderMaterial)
    if (group && group.instanceMatrix.count < count) throw Error('Instance count exceeds source')
    for (let i = 0; i < count; i++) {
      const j = 24 * (begin + i)
      if (group) {
        if (raw) {
          const values = group.instanceMatrix.array
          for (let l = 0; l < 16; l++) data[j + l] = values[i * 16 + l]
        } else {
          group.getMatrixAt(i, pose)
          pose.premultiply(root).toArray(data, j)
        }
      } else root.toArray(data, j)
      if (paint.kind === 16) {
        data[j + 8] = root.elements[12]
        data[j + 9] = root.elements[13]
        data[j + 10] = root.elements[14]
      }
      const tint = group?.instanceColor
      data[j + 16] = tint?.getX(i) ?? 1
      data[j + 17] = tint?.getY(i) ?? 1
      data[j + 18] = tint?.getZ(i) ?? 1
      data[j + 19] = 1
      data[j + 20] = heat ? i : (crest?.getX(i) ?? age?.getX(i) ?? 0)
      data[j + 21] = crest?.getY(i) ?? 0
      data[j + 22] = crest?.getZ(i) ?? 0
      data[j + 23] = heat
      wave?.toArray(data, j + 20)
    }
    this.actors += count
    const rigid = o instanceof T.SkinnedMesh
    if (rigid) {
      // The held pose goes up once. Keep each rigid assembly on the GPU,
      // using exactly the same transform palette for the world and both suns.
      const bones = o.skeleton
      if ((this.actors + bones.bones.length) * 24 > data.length) throw Error('Too many rigid assemblies')
      bones.update()
      if (!bones.boneMatrices) throw Error('Missing bone palette')
      coordinates.multiplyMatrices(root, o.bindMatrixInverse)
      for (let i = 0; i < bones.bones.length; i++) {
        pose
          .fromArray(bones.boneMatrices, i * 16)
          .multiply(o.bindMatrix)
          .premultiply(coordinates)
        pose.toArray(data, this.actors++ * 24)
      }
    }
    const start = g.drawRange.start
    const length = Math.min(g.drawRange.count, (g.index?.count ?? g.attributes.position.count) - start)
    if (length <= 0) return
    cmd[k] = id
    cmd[k + 1] = paint.id
    cmd[k + 2] = begin
    cmd[k + 3] = count
    cmd[k + 4] = paint.flags | (this.viewMask.get(o) ?? 0) | (rigid ? 128 : 0) | (wave ? 256 : 0)
    cmd[k + 5] = start + (stream ? this.points : 0)
    cmd[k + 6] = length
    if (stream) {
      const floats = (this.points + (g.index?.count ?? g.attributes.position.count)) * 12
      if (floats > this.stream.length) {
        if (floats > 64 * 1024 * 1024) throw Error('Too many simultaneous animated vertices')
        const pool = new Float32Array(Math.max(floats, Math.min(64 * 1024 * 1024, this.stream.length * 2)))
        pool.set(this.stream)
        this.stream = pool
      }
      this.points += pack(o, this.stream, this.points * 12, true)
    }
    fillMaterial(cmd, k + 8, mat, paint.kind)
    this.count++
  }
  gather(
    scene: T.Scene,
    camera: T.Camera,
    sky?: T.Mesh,
    views: readonly ExitView[] = [],
    reflectionOnly?: T.Group,
  ) {
    this.viewMask.clear()
    this.views = views
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.projection)
    this.opaque.length = this.transparent.length = this.count = this.actors = this.points = 0
    this.depth.clear()
    this.eye.copy(camera.position)
    this.skip = sky
    scene.traverseVisible(this.collect)
    // Bypass only the cockpit's hidden root. Individual meshes still respect
    // their own visibility, attachment deployment and exit frustum.
    if (views.length && reflectionOnly && !reflectionOnly.visible)
      for (const part of reflectionOnly.children) part.traverseVisible(this.collectExit)
    this.transparent.sort((a, b) => a.renderOrder - b.renderOrder || this.depth.get(b)! - this.depth.get(a)!)
    for (const o of this.opaque) this.draw(o)
    for (const o of this.transparent) this.draw(o)
    return {
      draws: this.draws.subarray(0, this.count * 24),
      instances: this.instances.subarray(0, this.actors * 24),
      dynamic: this.stream.subarray(0, this.points * 12),
    }
  }
}
