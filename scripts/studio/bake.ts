import * as THREE from 'three'
import { computeMikkTSpaceTangents } from 'three/addons/utils/BufferGeometryUtils.js'
import * as MikkTSpace from 'three/addons/libs/mikktspace.module.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import type { Catalog } from '../../src/shared/content.js'
import { Tank, type Piece } from '../../src/client/render/tank.js'
import { release } from '../../src/client/render/shapes.js'
import { modelAnimations } from './animate.js'
import '@fontsource/barlow-condensed/latin-700.css'

// Split the batches used by the fast in-game renderer back into named parts.
function slice(g: THREE.BufferGeometry, { start, end }: Piece) {
  const out = new THREE.BufferGeometry()
  for (const [key, a] of Object.entries(g.attributes)) {
    out.setAttribute(
      key,
      new THREE.BufferAttribute(
        a.array.slice(start * a.itemSize, end * a.itemSize),
        a.itemSize,
        a.normalized,
      ),
    )
  }
  return out
}
function editable(tank: Tank) {
  const nodes = new Map<THREE.Object3D, THREE.Object3D>()
  const paints = new Map<THREE.Material, THREE.Material>()
  function paint(source: THREE.Material) {
    if (!paints.has(source)) {
      if (source instanceof THREE.MeshPhongMaterial) {
        paints.set(
          source,
          new THREE.MeshStandardMaterial({
            color: source.color,
            vertexColors: source.vertexColors,
            map: source.map,
            transparent: source.transparent,
            alphaTest: source.alphaTest,
            side: source.side,
            roughness: source.shininess > 20 ? 0.38 : 0.75,
            metalness: 0.08,
          }),
        )
      } else paints.set(source, source)
    }
    return paints.get(source)!
  }
  function add(node: THREE.Object3D, parent: THREE.Object3D) {
    if (node === tank.shade || !node.visible) return
    let out: THREE.Object3D
    if (node instanceof THREE.Mesh) {
      if (node.material.side === THREE.BackSide || node.geometry.attributes.position.count === 0) return
      const surface = paint(node.material),
        parts = tank.pieces.get(node)
      if (parts) {
        for (const part of parts) {
          const geometry = slice(node.geometry, part)
          const mesh = new THREE.Mesh(geometry, surface)
          mesh.name = part.name
          geometry.computeBoundingBox()
          geometry.boundingBox!.getCenter(mesh.position)
          geometry.translate(-mesh.position.x, -mesh.position.y, -mesh.position.z)
          parent.add(mesh)
        }
        return
      }
      if (node instanceof THREE.InstancedMesh) {
        // Share mesh data, while retaining individually transformable links.
        out = new THREE.Group()
        for (let i = 0; i < node.count; i++) {
          const link = new THREE.Mesh(node.geometry, surface),
            matrix = new THREE.Matrix4()
          node.getMatrixAt(i, matrix)
          matrix.decompose(link.position, link.quaternion, link.scale)
          link.name = node.name + ' ' + (i + 1)
          out.add(link)
        }
      } else {
        const geometry = node.geometry as THREE.BufferGeometry
        if (node.material.polygonOffset) {
          // glTF lacks polygon offset. Lift the silk-screened trim slightly.
          const { position, normal } = geometry.attributes
          const v = new THREE.Vector3(),
            n = new THREE.Vector3()
          for (let i = 0; i < position.count; i++) {
            v.fromBufferAttribute(position, i).addScaledVector(
              n.fromBufferAttribute(normal, i).normalize(),
              0.003,
            )
            position.setXYZ(i, v.x, v.y, v.z)
          }
        }
        out = new THREE.Mesh(geometry, surface)
      }
    } else out = new THREE.Group()
    parent.add(out)
    nodes.set(node, out)
    out.name = node.name || parent.name + ' mesh'
    out.position.copy(node.position)
    out.quaternion.copy(node.quaternion)
    out.scale.copy(node.scale)
    for (const child of node.children) add(child, out)
  }
  const scene = new THREE.Scene()
  scene.name = 'SkyTreads'
  add(tank.root, scene)
  return { scene, animations: modelAnimations(tank, nodes) }
}

export async function bake(c: Catalog, model: string, team: string) {
  await document.fonts.load('700 226px "Barlow Condensed"')
  const tank = new Tank(c.models[model], c.teams[team], c, true)
  await MikkTSpace.ready
  const { scene, animations } = editable(tank)
  // Embed a portable tangent basis once per shared part. A viewer can use
  // the normal map without reconstructing tangent space at load time.
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.material.normalMap && !obj.geometry.attributes.tangent)
      computeMikkTSpaceTangents(obj.geometry, MikkTSpace)
  })
  try {
    const data = await new GLTFExporter().parseAsync(scene, { binary: true, trs: true, animations })
    if (!(data instanceof ArrayBuffer)) throw new Error('Expected a binary glTF model.')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'model/gltf-binary' }))
    link.download = model + '-' + team + '.glb'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  } finally {
    release(scene)
    tank.dispose()
  }
}
