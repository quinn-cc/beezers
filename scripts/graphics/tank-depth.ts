import * as T from 'three'
import type { Tank } from '../../src/client/render/tank.js'

// Identical surfaces can flicker on both WebGL and Vulkan.
// Detect same-facing, coplanar triangles with overlapping interiors. Shared
// edges and the back faces of enclosed panels are harmless.
type Face = { name: string; points: T.Vector2[]; bounds: T.Box2 }
function separated(a: Face, b: Face) {
  return a.points.some((p, i) => {
    const q = a.points[(i + 1) % 3]
    return b.points.every((r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) <= 1e-6)
  })
}

function checkPose(tank: Tank, flag: string) {
  tank.root.updateMatrixWorld()
  const planes = new Map<string, Face[]>()
  const tri = new T.Triangle(),
    n = new T.Vector3(),
    transform = new T.Matrix4()
  const xyz = [tri.a, tri.b, tri.c]
  const place = [tank.model.id, tank.hero ? 'high' : 'low', flag || 'stock'].join(' ')
  tank.root.traverseVisible((mesh) => {
    if (!(mesh instanceof T.Mesh) || mesh.material.transparent) return
    // A close parallel backing plate can also tie at ordinary play
    // distances. There must be a real opening beneath the printed face.
    if (!flag && mesh.material.name === 'Team flag enamel') {
      if (!mesh.userData.trace || !tank.pieces.has(mesh))
        throw Error(place + ' · flag plate open during breakup')
      const normal = mesh.getWorldDirection(new T.Vector3())
      const start = mesh.getWorldPosition(new T.Vector3()).addScaledVector(normal, 0.001)
      const probe = new T.Raycaster(start, normal.negate(), 0, 0.012)
      if (probe.intersectObjects(mesh.parent!.children, false).some((hit) => hit.object !== mesh))
        throw Error(place + ' · overlapping flag backing on ' + mesh.name)
    }
    if (mesh.material.polygonOffset) return
    const parts = tank.pieces.get(mesh)
    const { index, attributes } = mesh.geometry
    const copies = mesh instanceof T.InstancedMesh ? mesh.count : 1
    for (let j = 0; j < copies; j++) {
      if (mesh instanceof T.InstancedMesh) {
        mesh.getMatrixAt(j, transform)
        transform.premultiply(mesh.matrixWorld)
      } else transform.copy(mesh.matrixWorld)
      let section = 0
      for (let k = 0; k < (index?.count ?? attributes.position.count); k += 3) {
        for (let i = 0; i < 3; i++) {
          xyz[i]
            .fromBufferAttribute(attributes.position, index ? index.getX(k + i) : k + i)
            .applyMatrix4(transform)
        }
        // Use the dominant axis for a stable 2D projection and wind
        // every triangle counterclockwise for the separating-edge test.
        tri.getNormal(n)
        const axis =
          Math.abs(n.z) >= Math.max(Math.abs(n.x), Math.abs(n.y)) ? 2 : Math.abs(n.x) > Math.abs(n.y) ? 0 : 1
        const sign = n.getComponent(axis) > 0 ? 1 : 2
        const points = xyz.map(
          (v) => new T.Vector2(v.getComponent((axis + sign) % 3), v.getComponent((axis + 3 - sign) % 3)),
        )
        const key = [n.x, n.y, n.z, n.dot(tri.a)].map((v) => Math.round(v * 1e5)).join(',')
        const other = planes.get(key) ?? []
        while (parts?.[section] && k >= parts[section].end) section++
        const face = {
          name: parts?.[section]?.name ?? mesh.name,
          points,
          bounds: new T.Box2().setFromPoints(points),
        }
        for (const prev of other) {
          if (!face.bounds.intersectsBox(prev.bounds) || separated(prev, face) || separated(face, prev))
            continue
          throw Error(place + ' · overlapping faces on ' + prev.name + ' and ' + face.name)
        }
        other.push(face)
        if (other.length === 1) planes.set(key, other)
      }
    }
  })
}

export function verifyTankDepth(tank: Tank) {
  // Keep the suspension, turret and wheels in the same rest pose when
  // comparing each fitting. Leave the rig ready for the movement tests.
  for (const flag of Object.values(tank.catalog.flags)) {
    if (!flag.appearance?.modules.length) continue
    tank.animate(0, 0, 0, 0, flag.id, '', false, true, true, flag.motion.bury ?? 0)
    checkPose(tank, flag.id)
  }
  tank.animate(0, 0, 0, 0, '', '', false, true)
  checkPose(tank, '')
}
