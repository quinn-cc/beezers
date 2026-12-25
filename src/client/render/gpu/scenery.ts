import * as T from 'three'

// Large static batches trade draw calls for poor visibility rejection. Keep
// one draw per material and compact only its index buffer when the set of
// visible cells changes. The original vertex attributes never move.
class Cells {
  private readonly cells: { box: T.Box3; indices: Uint16Array | Uint32Array; visible: boolean }[] = []
  private readonly index: T.BufferAttribute
  constructor(private readonly mesh: T.Mesh) {
    const geometry = mesh.geometry
    const position = geometry.getAttribute('position')
    const source = geometry.index?.array
    const length = source?.length ?? position.count
    const Index = position.count < 65535 ? Uint16Array : Uint32Array
    const buckets = new Map<number, { box: T.Box3; indices: number[] }>()
    const a = new T.Vector3(),
      b = new T.Vector3(),
      c = new T.Vector3()
    for (let i = 0; i < length; i += 3) {
      const x = source?.[i] ?? i,
        y = source?.[i + 1] ?? i + 1,
        z = source?.[i + 2] ?? i + 2
      a.fromBufferAttribute(position, x)
      b.fromBufferAttribute(position, y)
      c.fromBufferAttribute(position, z)
      const key = Math.floor((a.x + b.x + c.x) / 120) * 65536 + Math.floor((a.z + b.z + c.z) / 120)
      let cell = buckets.get(key)
      if (!cell) {
        cell = { box: new T.Box3(), indices: [] }
        buckets.set(key, cell)
      }
      // The centroid chooses a bucket, but all three corners contribute to
      // its bounds, even on a long wall crossing many cells.
      cell.box.expandByPoint(a).expandByPoint(b).expandByPoint(c)
      cell.indices.push(x, y, z)
    }
    for (const cell of buckets.values()) {
      this.cells.push({
        box: cell.box.expandByScalar(1).applyMatrix4(mesh.matrixWorld),
        indices: new Index(cell.indices),
        visible: false,
      })
    }
    this.index = new T.BufferAttribute(new Index(length), 1).setUsage(T.DynamicDrawUsage)
    geometry.setIndex(this.index)
    geometry.setDrawRange(0, 0)
  }
  select(view: T.Frustum, eye: T.Vector3) {
    let changed = false
    const max = this.mesh.userData.fadeDistance
    for (const cell of this.cells) {
      const visible = view.intersectsBox(cell.box) && (!max || cell.box.distanceToPoint(eye) < max)
      if (cell.visible !== visible) {
        cell.visible = visible
        changed = true
      }
    }
    if (!changed) return
    let count = 0
    for (const cell of this.cells)
      if (cell.visible) {
        this.index.array.set(cell.indices, count)
        count += cell.indices.length
      }
    this.mesh.geometry.setDrawRange(0, count)
    if (count) {
      this.index.clearUpdateRanges()
      this.index.addUpdateRange(0, count)
      this.index.needsUpdate = true
    }
  }
}

class Instances {
  private readonly poses: Float32Array
  private readonly bounds: T.Sphere[] = []
  constructor(private readonly mesh: T.InstancedMesh) {
    this.poses = new Float32Array(mesh.instanceMatrix.array)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.geometry.computeBoundingSphere()
    const transform = new T.Matrix4()
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, transform)
      this.bounds.push(
        mesh.geometry.boundingSphere!.clone().applyMatrix4(transform.premultiply(mesh.matrixWorld)),
      )
    }
    mesh.frustumCulled = false
  }
  select(view: T.Frustum) {
    let count = 0
    for (let i = 0; i < this.bounds.length; i++)
      if (view.intersectsSphere(this.bounds[i])) {
        for (let j = 0; j < 16; j++) this.mesh.instanceMatrix.array[count * 16 + j] = this.poses[i * 16 + j]
        count++
      }
    this.mesh.count = count
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

export class Scenery {
  private readonly groups: (Cells | Instances)[] = []
  private readonly view = new T.Frustum()
  private readonly matrix = new T.Matrix4()
  private readonly previous = new T.Matrix4().makeScale(0, 0, 0)
  constructor(root: T.Object3D) {
    root.updateWorldMatrix(true, true)
    const seen = new Set<T.BufferGeometry>()
    const unique = new Map<T.BufferGeometry, T.Mesh>()
    root.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh)) return
      const g = mesh.geometry
      if (seen.has(g)) {
        unique.delete(g)
        return
      }
      seen.add(g)
      if (mesh instanceof T.InstancedMesh) {
        if (mesh.userData.staticInstances && !mesh.instanceColor) this.groups.push(new Instances(mesh))
        return
      }
      if (
        g.groups.length ||
        g.drawRange.count !== Infinity ||
        g.drawRange.start ||
        mesh instanceof T.SkinnedMesh ||
        !g.hasAttribute('position') ||
        g.morphAttributes.position ||
        g.getAttribute('position') instanceof T.InstancedBufferAttribute ||
        Array.isArray(mesh.material) ||
        mesh.material.transparent ||
        !mesh.frustumCulled ||
        (g.index?.count ?? g.getAttribute('position')?.count ?? 0) < 3000
      )
        return
      unique.set(g, mesh)
    })
    for (const item of unique.values()) this.groups.push(new Cells(item))
  }
  select(camera: T.PerspectiveCamera) {
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (this.previous.equals(this.matrix)) return
    this.previous.copy(this.matrix)
    this.view.setFromProjectionMatrix(this.matrix)
    for (const group of this.groups) group.select(this.view, camera.position)
  }
}
