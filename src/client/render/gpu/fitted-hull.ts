import * as THREE from 'three'
import type { Part } from '../../../shared/content.js'
import { DEG } from '../../../shared/geometry.js'
import { Batch, box, drum, orb, transform, type V3 } from '../shapes.js'
import type { Tank } from '../tank.js'

// Reflections, ambient occlusion and sun queries only need the silhouettes.
// Keep the actual sloped hull sections and mounting transforms. Ignore seams,
// glow, bolts and markings, and bound each belt with an articulated solid.
export function fittedHull<T>(
  tank: Tank,
  paint: Record<string, string>,
  loft: (sections: NonNullable<Part['sections']>) => THREE.BufferGeometry,
  draw: (root: THREE.Group) => T,
) {
  const batch = new Batch()
  tank.root.updateWorldMatrix(true, true)
  const inverse = tank.root.matrixWorld.clone().invert()
  const local = (mount: THREE.Object3D) => new THREE.Matrix4().multiplyMatrices(inverse, mount.matrixWorld)
  function shape(p: Part, parent: THREE.Matrix4) {
    const [x, y, z] = p.size
    if (p.detail || p.paint === 'glow' || Math.max(x * y, x * z, y * z) < 0.115 || x * y * z < 0.014) return
    const c = p.paint.startsWith('#') ? p.paint : paint[p.paint]
    let model: THREE.BufferGeometry,
      size = p.size,
      at = p.at
    switch (p.shape) {
      case 'mast':
        model = drum(5)
        size = [0.057, y, 0.057]
        at = [p.at[0], p.at[1] + y * 0.5, p.at[2]]
        break
      case 'drum':
      case 'lathe':
        model = drum(8)
        break
      case 'loft':
        model = x * y * z < 0.25 ? box() : loft(p.sections!)
        break
      case 'oval':
        model = orb(8)
        break
      case 'box':
      case 'round':
      case 'wing':
      case 'extrude':
        model = box()
        break
      default:
        return
    }
    for (const sign of p.mirror ? [1, -1] : [1]) {
      const matrix = parent.clone().multiply(new THREE.Matrix4().makeScale(sign, 1, 1))
      matrix.multiply(transform(at, size, p.rotate.map((x) => x * DEG) as V3))
      batch.add(model, c, matrix)
    }
  }
  const nodes = { hull: tank.chassis, turret: tank.crown, nose: tank.nose }
  let belt = 0
  for (const p of tank.model.parts) {
    if (p.detail) continue
    if (p.shape === 'tracks') {
      for (let i = 0; i < (p.mirror ? 2 : 1); i++) {
        const suspension = tank.belts[belt++]
        if (!suspension) break
        const [w, h, d] = p.size,
          base = local(suspension.joint)
        batch.add(box(), paint.rubber, base.clone().multiply(transform([0, 0, 0], [w, h, d - h])))
        for (const side of [-1, 1])
          batch.add(
            drum(8),
            paint.rubber,
            base.clone().multiply(transform([0, 0, side * (d - h) * 0.5], [h, w, h], [0, 0, Math.PI / 2])),
          )
      }
    } else {
      const mount = p.shape === 'mast' ? tank.mast : nodes[p.mount]
      if (mount.visible) shape(p, local(mount))
    }
  }
  for (const m of tank.attachments.current?.mounts ?? []) {
    if (!m.base.visible) continue
    const pose = local(m.pivot)
    for (const p of m.def.parts) shape(p, pose)
  }
  const root = new THREE.Group(),
    mesh = batch.mesh(new THREE.MeshBasicMaterial())
  mesh.userData.trace = true
  root.add(mesh)
  try {
    return draw(root)
  } finally {
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}
