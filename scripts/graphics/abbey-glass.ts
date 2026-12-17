import * as T from 'three'
import ashfall from '../../content/maps/ashfall.json' with { type: 'json' }
import { Masonry } from '../../src/client/render/masonry.js'
import { Sky } from '../../src/client/render/sky.js'
import { mapSchema } from '../../src/shared/content.js'

// Compare a solid aperture mask to the same view with limestone enabled.
// This isolates depth loss from shading, texture detail and subpixel motion.
export function measure() {
  const map = mapSchema.parse(ashfall)
  const tower = map.blocks.find((b) => b.kind === 'tower' && b.at[0] === 0 && b.at[1] === 326)!
  const masonry = new Masonry({ ...map, blocks: [tower] })
  masonry.block(tower)
  const root = new T.Group()
  masonry.add(root, true, new Sky(map))
  const panes = root.getObjectByName('Leaded lancets') as T.Mesh
  const walls = root.getObjectByName('Architecture • limestone') as T.Mesh
  const scene = new T.Scene()
  walls.material = new T.MeshBasicMaterial({ color: 0x000000 })
  panes.material = new T.MeshBasicMaterial({ color: 0xffffff })
  // A slightly inset rectangle marks pixels that should always be filled
  // by either stone or glass, excluding the antialiased silhouette.
  const boundary = new T.Mesh(new T.PlaneGeometry(tower.size[0] - 0.2, tower.height - 0.6), panes.material)
  const z = tower.at[1] - tower.size[1] / 2
  boundary.rotation.y = Math.PI
  boundary.position.set(tower.at[0], tower.height / 2 - 0.16, z)
  scene.add(walls, panes, boundary)
  const width = 160,
    height = 152
  const renderer = new T.WebGLRenderer({ antialias: false })
  renderer.setSize(width, height)
  renderer.setClearColor(0x0000ff)
  const context = renderer.getContext()
  const debug = context.getExtension('WEBGL_debug_renderer_info')
  const device = String(context.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? context.RENDERER))
  const camera = new T.PerspectiveCamera(63, 16 / 9, 0.065, 1800)
  camera.setViewOffset(1920, 1080, (1920 - width) / 2, (1080 - height) / 2, width, height)
  const measured = new Uint8Array(width * height * 4)
  const reference = new Uint8Array(measured.length)
  const mask = new Uint8Array(measured.length)
  const draw = (data: Uint8Array) => {
    walls.visible = data === measured
    boundary.visible = data === mask
    panes.visible = !boundary.visible
    renderer.render(scene, camera)
    context.readPixels(0, 0, width, height, context.RGBA, context.UNSIGNED_BYTE, data)
  }
  const tests = []
  for (const distance of [120, 250, 340, 480, 620]) {
    let samples = 0,
      missing = 0,
      gaps = 0
    for (let i = 0; i < 20; i++) {
      camera.position.set(distance * (i % 2 ? 0.19 : 0) + 0.013 * i, 2 + 0.053 * i, z - distance - i * 0.23)
      camera.lookAt(0, 23, z)
      // Both orders are possible in the browser and desktop renderers.
      panes.renderOrder = i % 4 < 2 ? -1 : 1
      draw(mask)
      draw(reference)
      draw(measured)
      let total = 0,
        lost = 0
      for (let k = 0; k < reference.length; k += 4) {
        if (mask[k] && !measured[k] && measured[k + 2]) gaps++
        if (!reference[k]) continue
        total++
        if (!measured[k]) lost++
      }
      samples += total
      missing = Math.max(missing, lost / total)
    }
    tests.push({ distance, samples, missing, gaps })
  }
  renderer.dispose()
  return { device, tests }
}
