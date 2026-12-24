import * as T from 'three'
import { randomSeed } from '../../shared/geometry.js'
import { Batch } from './shapes.js'

// The tallest silhouettes are beyond the four boundary fences, well clear
// of the playable square, the billboards and all the suspended gate exits.
export function ruinedSkyline(half: number, low: boolean) {
  const city = new Batch()
  const dark = '#171324',
    slate = '#2b2031',
    cap = '#3c2a38'
  for (let side = 0; side < 4; side++) {
    const dx = [1, 0, -1, 0][side],
      dz = [0, 1, 0, -1][side]
    const yaw = (-side * Math.PI) / 2
    const building = (u: number, v: number, y: number) =>
      [dx * u - dz * v, y, dz * u + dx * v] as [number, number, number]
    const random = randomSeed(1937 + side)
    for (let i = -5; i <= 5; i++) {
      const x = i * 83 + (random() - 0.5) * 34
      const depth = half + 97 + random() * 66
      const w = 13 + random() * 12
      const h = 25 + random() * 62
      const roof = 23 + random() * 42
      const paint = random() < 0.5 ? dark : slate
      const block = (
        color: string,
        along: number,
        out: number,
        y: number,
        width: number,
        height: number,
        length: number,
      ) => city.box(color, building(x + along, depth + out, y), [width, height, length], [0, yaw, 0])
      const point = (u: number, v: number, y: number, r: number, height: number) =>
        city.cylinder(
          dark,
          building(x + u, depth + v, y + height * 0.5),
          [r, height, r],
          6,
          undefined,
          0.02,
          true,
        )
      block(paint, 0, 0, h / 2 - 4, w, h + 8, w)
      block(cap, 0, 0, h - 1, w + 2, 2.5, w + 2)
      block(paint, 0, 0, h + 4, w * 0.81, 8, w * 0.81)
      if (i % 3) point(0, 0, h + 7, w * 1.11, roof)
      else block(dark, w * 0.19, 0, h + 10, w * 0.45, 7, w * 0.85)
      // Uneven broken transepts interrupt the base of the towers.
      for (const sign of [-1, 1]) {
        const wing = h * (0.15 + random() * 0.52)
        block(dark, sign * (w / 2 + 11), 4, wing / 2 - 3, 24, wing + 6, w * 0.85)
        const p = sign * w * 0.47
        block(slate, p, -w * 0.47, h / 2, w * 0.21, h + 10, w * 0.21)
        point(p, -w * 0.47, h + 5, w * 0.3, roof * 0.41)
        if (!low) {
          block(slate, p, w * 0.47, h / 2, w * 0.21, h + 10, w * 0.21)
          point(p, w * 0.47, h + 5, w * 0.3, roof * 0.41)
          block(cap, sign * 4, 0, h * 0.67, w * 0.6, 1.8, w + 1.5)
        }
      }
      for (const u of [-0.19, 0, 0.19]) {
        block('#ca5029', w * u, -w / 2, h * 0.8, 0.92, h * 0.13, 0.37)
        if (!low && i % 2) block('#863528', -w * 0.5, w * u, h * 0.78, 0.37, h * 0.14, 0.92)
      }
    }
  }
  const mesh = city.mesh(new T.MeshBasicMaterial({ vertexColors: true }), false)
  mesh.name = 'Apocalypse · distant spires'
  return mesh
}
