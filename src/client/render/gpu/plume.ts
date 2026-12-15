import * as THREE from 'three'
import { gunzipSync } from 'fflate'

// The atlas fits the minimum WebGL 2 limit of 256 cells on each axis.
// Each 64-cube has a fully transparent border so trilinear filtering cannot
// sample another frame. R carries soot and G carries thermal energy.
export const plumeDimensions = [256, 256, 192] as const
export const plumeTiles = [4, 4, 3] as const
let field: THREE.Data3DTexture | undefined
let request: Promise<boolean> | undefined
export function plumeTexture() {
  return field
}

export function makePlume(bytes: Uint8Array<ArrayBuffer>) {
  const [x, y, z] = plumeDimensions
  if (bytes.byteLength !== x * y * z * 2) throw Error('Invalid plume dimensions')
  const tex = new THREE.Data3DTexture(bytes, x, y, z)
  tex.name = 'Smoke density and heat'
  tex.format = THREE.RGFormat
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

async function read() {
  const response = await fetch('/art/plume.bin')
  if (!response.ok) throw Error('Plume field unavailable')
  if (typeof DecompressionStream === 'function' && response.body) {
    const data = response.body.pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(data).arrayBuffer())
  }
  return new Uint8Array(gunzipSync(new Uint8Array(await response.arrayBuffer())))
}

export function preparePlume() {
  if (!request)
    request = read()
      .then((bytes) => {
        field = makePlume(bytes)
        return true
      })
      .catch(() => {
        // The game can still render fully animated flames on a partial install.
        return false
      })
  return request
}
