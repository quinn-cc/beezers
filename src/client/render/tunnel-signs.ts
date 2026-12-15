import * as T from 'three'
import type { Layout } from '../../shared/content.js'
import { signPose } from '../../shared/geometry.js'
import { Batch, box, transform, type V3 } from './shapes.js'
import { hardware } from './gpu/finishes.js'
import type { Sconces } from './gpu/sconces.js'

// All of a map's entrance frames and turn plates share the wall trim draw,
// one bronze batch and one emissive material. The open road stays clear.
export class TunnelSigns {
  add(root: T.Group, map: Layout, low: boolean, stone: Batch, fixtures: Sconces) {
    const metal = new Batch(),
      glass = new Batch()
    const iron = '#27292d',
      cap = '#dbb472',
      slate = '#536379',
      ash = '#aeb9bf'
    for (const block of map.blocks)
      for (const sign of block.signs ?? []) {
        const { x, z, yaw, normal } = signPose(block, sign)
        const mount = transform([x, block.floor, z], [1, 1, 1], [0, -yaw, 0])
        const part = (b: Batch, tint: string, at: V3, size: V3, angle = 0) => {
          b.add(box(), tint, mount.clone().multiply(transform(at, size, [0, 0, angle])), 0.09)
        }
        if (sign.kind !== 'entrance') {
          // The amber paint has no emission. The approaching lamps reveal
          // the curve, while a blind corner remains dark behind the vehicle.
          const dir = sign.kind === 'right' ? 1 : -1
          const y = Math.min(1.98, block.height * 0.43)
          part(metal, cap, [0, y, 0.148], [4.9, 1.58, 0.08])
          part(stone, '#17202b', [0, y, 0.196], [4.77, 1.45, 0.04])
          for (let i = -1; i <= 1; i++)
            for (const top of [-1, 1]) {
              part(
                stone,
                '#ffbf3d',
                [1.39 * i, y + top * 0.271, 0.226],
                [0.84, 0.274, 0.033],
                -dir * top * 0.7854,
              )
              if (!low) part(metal, ash, [2.21 * i, y + top * 0.55, 0.226], [0.045, 0.045, 0.04])
            }
          continue
        }
        const h = block.floor,
          span = sign.width * 0.5
        const band = Math.min(1.66, 0.81 * block.height)
        part(stone, slate, [0, band * 0.53, 0.25], [sign.width + 3.73, band, 0.36])
        part(stone, ash, [0, band * 1.04, 0.33], [sign.width + 3.92, 0.16, 0.55])
        part(metal, cap, [0, band * 0.12, 0.45], [sign.width + 0.12, 0.084, 0.077])
        // The summit mark is inlaid into the central keystone.
        part(stone, iron, [0, 0.55 * band, 0.446], [2.57, band * 0.7, 0.061])
        for (const side of [-1, 1]) {
          const sx = side * (span + 0.97)
          part(metal, cap, [side * 0.297, 0.56 * band, 0.49], [0.921, 0.12, 0.045], -side * 0.83)
          const courses = low ? 3 : Math.ceil(h / 1.14)
          for (let r = 0; r < courses; r++)
            part(
              stone,
              r % 2 ? ash : '#a3adb6',
              [sx, -h + ((r + 0.5) * h) / courses, 0.255],
              [1.67, h / courses - 0.027, 0.509],
            )
          part(stone, slate, [sx, -h + 0.51, 0.299], [1.93, 1.02, 0.57])
          part(stone, ash, [sx, -h + 1.05, 0.325], [1.99, 0.11, 0.64])
          part(stone, ash, [sx, -0.188, 0.292], [1.92, 0.427, 0.55])
          part(metal, iron, [side * (span - 0.366), -0.32, 0.099], [1.66, 0.39, 0.51], side * -0.7854)
          part(metal, cap, [side * (span - 0.366), -0.32, 0.36], [1.66, 0.084, 0.029], side * -0.7854)
          const y = h * 0.458 - h
          part(metal, iron, [sx, y + 0.14, 0.55], [1.142, 1.961, 0.21])
          part(metal, cap, [sx, y, 0.708], [1.019, 1.598, 0.2])
          const bulbs: T.Vector3[] = []
          for (const s of [-1, 1]) {
            const u = sx + s * 0.225
            part(glass, '#ffc870', [u, y, 0.814], [0.389, 1.39, 0.194])
            bulbs.push(new T.Vector3(u, y, 0.988).applyMatrix4(mount))
            if (!low) part(metal, iron, [sx + s * 0.392, y, 0.93], [0.039, 1.409, 0.054])
          }
          fixtures.pair(bulbs, new T.Vector3(normal.x, 0, normal.z), 15.2)
          for (const k of [-1, 1]) part(metal, cap, [sx, y + k * 0.779, 0.805], [1.148, 0.172, 0.525])
          if (!low)
            for (let j = -2; j <= 2; j++) part(metal, iron, [sx, y + j * 0.25, 0.94], [0.98, 0.04, 0.074])
          for (const edge of [-1, 1])
            part(
              metal,
              cap,
              [side * (span + 1.66 * edge * 0.416 + 0.97), -0.515 * h, 0.522],
              [0.059, h * 0.77, 0.079],
            )
          const ribs = Math.floor((span - 2.8) / 0.8)
          for (let r = 0; r < ribs; r++)
            part(
              metal,
              cap,
              [side * (span - 0.8 - r * 0.8), band * 0.58, 0.447],
              [0.228, band * 0.452, 0.047],
              -side * 0.42,
            )
        }
      }
    if (metal.count) root.add(hardware(metal, 'bronze', low))
    if (glass.count) {
      const pane = new T.MeshStandardMaterial({
        vertexColors: true,
        emissive: new T.Color(5.3, 2.16, 0.568),
        roughness: 0.32,
      })
      const lamps = glass.mesh(pane, false)
      lamps.name = 'Pass lanterns'
      root.add(lamps)
    }
  }
}
