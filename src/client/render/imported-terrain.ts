import * as T from 'three'
import type { ApocalypseFace, ApocalypseMaterial } from '../../shared/apocalypse.js'
import type { Layout } from '../../shared/content.js'
import { worldMesh } from '../../shared/world-mesh.js'
import { triangulate } from '../../shared/triangulate.js'
import { ground } from './ground.js'

// Explicit UVs stay paired to their authored corners. Plain primitives
// without UVs tile in world units, horizontally on decks and up each wall.
function coordinates(face: ApocalypseFace, i: number) {
  if (face.uv[i]) return face.uv[i]
  const [x, y, z] = face.vertices[i]
  const [nx, ny, nz] = face.normal
  if (Math.abs(ny) > 0.999) return [x / 8, -z / 8]
  const length = Math.hypot(nx, nz) || 1
  return [(nz * x - nx * z) / length / 8, y / length / 8]
}

export function importedGeometry(faces: readonly ApocalypseFace[], matrix?: Record<string, number[]>) {
  const geometry = new T.BufferGeometry()
  // Bake static texture coordinates once. Both graphics APIs then read
  // the same UVs, even when a texture is reused with a second matrix.
  const [cx, cy] = matrix?.fixedcenter ?? [0.5, 0.5]
  const [dx, dy] = matrix?.fixedshift ?? [0, 0]
  const [sx, sy] = matrix?.fixedscale ?? [1, 1]
  const angle = (-(matrix?.fixedspin?.[0] ?? 0) * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const position: number[] = [],
    normal: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  for (const face of faces) {
    const base = position.length / 3
    for (const [i, p] of face.vertices.entries()) {
      position.push(...p)
      normal.push(...(face.normals[i] ?? face.normal))
      const [u, v] = coordinates(face, i)
      if (matrix) {
        const x = u - cx - dx,
          y = v - cy - dy
        uv.push(cx + (x * c - y * s) / (sx || 1), cy + (x * s + y * c) / (sy || 1))
      } else uv.push(u, v)
    }
    for (const i of triangulate(face)) indices.push(i + base)
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

export function importedTerrain(root: T.Group, map: Layout, surface: string, low: boolean) {
  const { materials, faces, textureMatrices } = worldMesh(surface)
  const textures = new Map<string, T.Texture>()
  function paint(m: ApocalypseMaterial) {
    let image: T.Texture | null = null
    if (m.texture) {
      // Only the offline converter binds a digest to local art. Never pass
      // a world-authored URL to an image loader, even in the browser.
      if (!/^[a-f0-9]{64}\.(?:png|jpg|webp)$/.test(m.texture)) throw Error('Invalid world texture digest')
      image = textures.get(m.texture) ?? null
      if (!image) {
        image = new T.TextureLoader().load('/art/bzw/' + m.texture)
        image.colorSpace = T.SRGBColorSpace
        image.anisotropy = low ? 2 : 8
        image.wrapS = image.wrapT = T.RepeatWrapping
        textures.set(m.texture, image)
      }
    }
    const [r, g, b, opacity] = m.diffuse
    const settings = {
      color: new T.Color().setRGB(r, g, b, T.SRGBColorSpace),
      map: image,
      opacity,
      transparent: opacity < 1,
      depthWrite: opacity >= 1,
      alphaTest: m.alphaThreshold ?? (image ? 0.015 : 0),
      side: m.noCulling ? T.DoubleSide : T.FrontSide,
    }
    const [er, eg, eb] = m.emission ?? [0, 0, 0]
    return m.noLighting
      ? new T.MeshBasicMaterial(settings)
      : new T.MeshStandardMaterial({
          ...settings,
          emissive: new T.Color().setRGB(er, eg, eb, T.SRGBColorSpace),
          roughness: Math.max(0.25, 1 - m.shininess / 160),
        })
  }
  const floor = materials['@ground']
  if (floor?.texture) {
    const plane = new T.PlaneGeometry(...map.size)
    const uv = plane.getAttribute('uv')
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, (uv.getX(i) * map.size[0]) / 8, (uv.getY(i) * map.size[1]) / 8)
    const grass = new T.Mesh(plane, paint(floor))
    grass.rotation.x = -Math.PI / 2
    grass.receiveShadow = true
    root.add(grass)
  } else {
    root.add(ground(map, low))
  }
  const batches = new Map<string, ApocalypseFace[]>()
  for (const face of faces) {
    if (materials[face.material].diffuse[3] <= 0) continue
    if (face.normal[1] < -0.999 && face.vertices.every((p) => p[1] <= 0)) continue
    let batch = batches.get(face.material)
    if (!batch) batches.set(face.material, (batch = []))
    batch.push(face)
  }
  for (const [key, batch] of batches) {
    const mat = materials[key]
    const mesh = new T.Mesh(importedGeometry(batch, textureMatrices[mat.textureMatrix]), paint(mat))
    mesh.name = 'World · ' + key
    mesh.castShadow = !mat.noShadow
    mesh.receiveShadow = !mat.noLighting
    root.add(mesh)
  }
}
