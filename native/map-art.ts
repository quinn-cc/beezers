// Regenerate with node --import tsx native/map-art.ts after importing a new
// Apocalypse asset. Baking the scenery keeps thousands of faces off the UI
// thread. Team markers and gates stay live SVG elements on top of it.
import { writeFileSync } from 'node:fs'
import { createCanvas, Path2D } from '@napi-rs/canvas'
import { apocalypse } from '../src/shared/apocalypse.js'
import { chartSurfaces } from '../src/client/render/apocalypse-chart.js'
import { mapProjection } from '../src/client/map-projection.js'

function miniature() {
  const { projection: project, angle } = mapProjection(apocalypse().size, 'apocalypse')
  const canvas = createCanvas(840, 504)
  const c = canvas.getContext('2d')!
  c.scale(3, 3)
  c.translate(140, 84)
  c.lineJoin = 'round'
  const { materials } = apocalypse()
  const sin = Math.sin(angle),
    cos = Math.cos(angle)
  const shapes: { depth: number; path: Path2D; fill: string; sky: boolean }[] = []
  const shadow = new Path2D()
  for (const { face } of chartSurfaces()) {
    const [nx, ny, nz] = face.normal
    const facing = nx * sin + nz * cos + ny * 0.52
    if (facing <= 0.02) continue
    let depth = 0
    const path = new Path2D()
    const sky = ny > 0.55
    for (let i = 0; i < face.vertices.length; i++) {
      const [x, y, z] = face.vertices[i]
      depth += x * sin + z * cos + y * 0.52
      const draw = i ? 'lineTo' : 'moveTo'
      path[draw](...project(x, z, y + 3))
      if (sky) shadow[draw](...project(x + y * 0.22, z + y * 0.14, 3))
    }
    path.closePath()
    if (sky) shadow.closePath()
    const [r, g, b] = materials[face.material].diffuse
    const light = Math.max(0, ny * 0.84 - nx * 0.48 + nz * 0.18)
    const tint = 54 + 109 * light
    const fill = 'rgb(' + [r * tint + 35, g * tint + 47, b * tint + 60].map(Math.round).join(',') + ')'
    shapes.push({ depth: depth / face.vertices.length, path, fill, sky })
  }
  c.fillStyle = '#171a3590'
  c.fill(shadow)
  shapes.sort((a, b) => a.depth - b.depth)
  c.lineWidth = 0.3
  for (const { path, fill, sky } of shapes) {
    c.fillStyle = fill
    c.fill(path)
    c.strokeStyle = sky ? '#fff1dbc4' : fill
    c.stroke(path)
  }
  return canvas.toBuffer('image/webp', 96)
}

writeFileSync(new URL('../public/art/apocalypse.webp', import.meta.url), miniature())
