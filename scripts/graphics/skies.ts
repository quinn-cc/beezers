import * as THREE from 'three'
import { Sky } from '../../src/client/render/sky.js'
import type { Layout } from '../../src/shared/content.js'
import { release } from '../../src/client/render/shapes.js'

const w = 482,
  h = 430
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(28, w / h, 0.1, 1800)
const renderer = new THREE.WebGLRenderer({ powerPreference: 'high-performance', preserveDrawingBuffer: true })
renderer.setSize(w, h)
const gl = renderer.getContext()
const pixels = new Uint8Array(w * h * 4)
const before = renderer.info.memory.textures

async function test(map: Layout, full: boolean, collect: boolean, stream = false) {
  let ready!: () => void
  const loaded = new Promise<void>((resolve) => (ready = resolve))
  THREE.DefaultLoadingManager.onLoad = () => ready()
  const sky = new Sky(map, full, renderer.capabilities.maxTextureSize)
  scene.add(sky.root)
  if (stream) sky.prepare(renderer, true)
  await loaded
  const u = sky.root.material.uniforms
  let uploads = 0
  if (stream) {
    while (!u.skyReady.value && uploads < 128) {
      await new Promise(requestAnimationFrame)
      sky.prepare(renderer, true)
      uploads++
      if (uploads === 2) sky.invalidate()
    }
  }
  const actual = u.sky.value as THREE.Texture
  const width = (actual.image as HTMLImageElement | null)?.width ?? 0
  const shots: Record<string, string> = {}
  // Rotate the dome around the poles and the south meridian. Offset the
  // image by ONE pixel between reads without changing any sampled rays.
  // This moves the discontinuity between derivative pairs on the GPU.
  const render = (angle: number, offset: number, roll = 0, pitch = 0.114) => {
    camera.setViewOffset(w + 4, h, 2 + offset, 0, w, h)
    camera.rotation.set(pitch, -angle, roll, 'YXZ')
    sky.animate(camera)
    renderer.render(scene, camera)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    return pixels.slice()
  }
  const check = (angle: number, label: string, roll = 0) => {
    const a = render(angle, 0, roll)
    if (collect) shots[label] = renderer.domElement.toDataURL('image/png').split(',')[1]
    const b = render(angle, 1, roll)
    let peak = 0,
      delta = 0,
      zero = 0
    const half = w >> 1
    for (let y = 0; y < h; y++) {
      const cx = half + Math.round((y - h * 0.5) * Math.tan(roll))
      for (let x = cx - 2; x < cx + 2; x++) {
        const k = 4 * (y * w + x)
        for (let c = 0; c < 3; c++) {
          const diff = Math.abs(a[k + c] - b[k + c - 4])
          peak = Math.max(peak, diff)
          delta += diff
        }
        if (a[k] + a[k + 1] + a[k + 2] === 0) zero++
      }
    }
    return { label, peak, mean: Math.round((delta * 1000) / (h * 12)) / 1000, zero }
  }
  const turn = Math.PI * 2,
    start = (turn * (map.style.panorama?.heading ?? 5)) / 360
  const measured = [check(Math.PI, 'south'), check(Math.PI, 'bank', 0.236), check(start, 'wrap')]
  for (let i = 0; i < 5; i++) measured.push(check(start + ((i + 0.5) * turn) / 5, 'join' + i))
  const poles = [-Math.PI / 2, Math.PI / 2].map((p) => {
    const a = render(0, 0, 0, p)
    const k = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4
    return a[k] + a[k + 1] + a[k + 2]
  })
  // Positive control for the test. Deliberately put the old implicit
  // derivative back, using the identical geometry and identical painting.
  const mat = sky.root.material
  mat.fragmentShader = mat.fragmentShader.replace('textureGrad(sky,uv,dx,dy)', 'texture2D(sky,uv)')
  mat.needsUpdate = true
  const control = check(Math.PI, 'implicit')
  const error = gl.getError()
  sky.dispose()
  release(sky.root)
  scene.clear()
  const leaked = renderer.info.memory.textures - before
  return { map: map.id, width, uploads, measured, poles, control, leaked, error, shots }
}
declare global {
  interface Window {
    skyTest: typeof test
  }
}
window.skyTest = test
