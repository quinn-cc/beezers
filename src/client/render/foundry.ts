import * as T from 'three'
import { randomSeed } from '../../shared/geometry.js'
import { texture } from './shapes.js'
import { swatch } from './gpu/finishes.js'

export const repeat = {
  concrete: 6,
  plate: 4,
  facade: 14,
  stripe: 3,
  mesh: 3,
  deck: 8,
  steel: 2,
  neon: 3,
  sign: 1,
  asphalt: 32,
}
export type Finish = keyof typeof repeat
type Draw = CanvasRenderingContext2D

// These are local materials, independent of any URLs in a world export.
// The same mipmapped tiles feed the Vulkan and WebGL material paths.
function tile(kind: Finish) {
  const random = randomSeed(1 + Object.keys(repeat).indexOf(kind) * 71)
  const paint = texture(kind === 'sign' ? 1024 : 512, 512, (c, w, h) => {
    const fill = (color: string, x = 0, y = 0, width = w, height = h) => {
      c.fillStyle = color
      c.fillRect(x, y, width, height)
    }
    if (kind === 'sign') {
      sign(c, w, h)
      return
    }
    if (kind === 'mesh') {
      c.lineWidth = 4.5
      for (let i = -512; i <= 512; i += 32) {
        c.beginPath()
        c.moveTo(i, 0)
        c.lineTo(i + 512, h)
        c.strokeStyle = '#6f7c87'
        c.stroke()
        c.beginPath()
        c.moveTo(i, h)
        c.lineTo(i + 512, 0)
        c.strokeStyle = '#c2c8c7'
        c.stroke()
      }
      return
    }
    fill('#e4e4e4')
    if (kind === 'asphalt' || kind === 'concrete') {
      const step = kind === 'asphalt' ? 128 : 256
      for (let y = 0; y < h; y += step)
        for (let x = 0; x < w; x += step) {
          fill('rgba(47,53,59,' + (random() * 0.12 + 0.04) + ')', x, y, step, step)
          fill('#696f75', x, y, step, 1.45)
          fill('#696f75', x, y, 1.45, step)
          fill('#f7f3e9', x + 2, y + 2, step - 2, 1)
          if (kind === 'concrete') {
            for (const u of [22, step - 22])
              for (const v of [22, step - 22]) {
                fill('#8b8c91', x + u - 2, y + v - 2, 5, 5)
                fill('#fcf9e7', x + u - 2, y + v + 3, 5, 1)
              }
          }
        }
      for (let i = 0; i < 40; i++) {
        const x = w * random(),
          y = h * random(),
          r = 15 + random() * 70
        const stain = c.createRadialGradient(x, y, 1, x, y, r)
        stain.addColorStop(0, '#2b231c26')
        stain.addColorStop(1, '#201b1600')
        c.fillStyle = stain
        c.fillRect(x - r, y - r, 2 * r, 2 * r)
      }
    } else if (kind === 'facade') {
      fill('#8a8d93')
      for (let y = 0; y < h; y += 128) {
        fill('#484950', 0, y, w, 10)
        fill('#f5e4cb', 0, y + 10, w, 3)
        for (let x = 0; x < w; x += 128) {
          fill('#5b5e64', x, y, 7, 128)
          for (let k = 0; k < 16; k++)
            fill('#382d2216', x + random() * 128, y + 14, random() * 4, random() * 109)
          fill('#1b2231', x + 19, y + 26, 99, 61)
          fill('#babad4', x + 16, y + 87, 105, 3)
          const lit = random() > 0.68
          for (let u = 0; u < 4; u++)
            for (let v = 0; v < 2; v++) {
              const on = lit && random() > 0.12
              fill(
                on ? (random() > 0.5 ? '#f9c785' : '#ffe1a6') : v ? '#344154' : '#545d73',
                x + 22 + u * 24,
                y + 29 + v * 28,
                21,
                25,
              )
            }
          fill('#242935', x + 17, y + 91, 103, 3)
          fill('#2a2a3126', x + 17, y + 94, 102, 9)
        }
      }
    } else if (kind === 'stripe') {
      fill('#161e24')
      c.strokeStyle = '#ffefce'
      c.lineWidth = 46
      for (let x = -512; x <= 512; x += 128) {
        c.beginPath()
        c.moveTo(x, 512)
        c.lineTo(x + 512, 0)
        c.stroke()
      }
      for (const y of [0, 492]) {
        fill('#202732', 0, y, w, 20)
        fill('#999b9f', 0, y, w, 3)
      }
    } else {
      const step = kind === 'deck' ? 256 : 128
      for (let y = 0; y < h; y += step)
        for (let x = 0; x < w; x += step) {
          fill('#40454b', x, y, step, step)
          fill('#f1eadc', x + 3, y + 3, step - 5, step - 5)
          fill('#c9cdd2', x + 5, y + 6, step - 8, step - 8)
          if (kind === 'plate') {
            for (let j = 0; j < 12; j++) fill('#818692', x + 9, y + 10 + j * 9, step - 18, 2)
          }
          for (const u of [12, step - 12])
            for (const v of [12, step - 12]) {
              fill('#313943', x + u - 2, y + v - 2, 5, 5)
              fill('#ffffff', x + u - 2, y + v + 2, 5, 2)
            }
        }
    }
    const pixels = c.getImageData(0, 0, w, h)
    const grain = kind === 'asphalt' ? 69 : kind === 'stripe' ? 46 : 31
    for (let i = 0; i < pixels.data.length; i += 4) {
      const variation = (random() - 0.5) * grain
      for (let k = 0; k < 3; k++) pixels.data[i + k] += variation
    }
    c.putImageData(pixels, 0, 0)
  })
  paint.wrapS = paint.wrapT = kind === 'sign' ? T.ClampToEdgeWrapping : T.RepeatWrapping
  return paint
}

function sign(c: Draw, w: number, h: number) {
  c.fillStyle = '#18252e'
  c.fillRect(0, 0, w, h)
  c.strokeStyle = '#d78349'
  c.lineWidth = 13
  c.strokeRect(19, 19, w - 38, h - 38)
  c.fillStyle = '#d78349'
  for (let x = 88; x < w - 82; x += 45) {
    c.beginPath()
    c.moveTo(x, 70)
    c.lineTo(x + 21, 70)
    c.lineTo(x + 5, 104)
    c.lineTo(x - 16, 104)
    c.fill()
  }
  c.fillStyle = '#e8c596'
  c.textAlign = 'center'
  c.font = 'bold 113px sans-serif'
  c.fillText('APOCALYPSE', w * 0.5, 266, 902)
  c.fillStyle = '#9fb5b9'
  c.font = 'bold 57px sans-serif'
  c.fillText('KEEP OUT', w * 0.5, 364)
  c.fillStyle = '#d78349'
  c.fillRect(82, 413, w - 164, 13)
}

export function foundryMaterial(kind: Finish, low: boolean, bothSides = false) {
  // An exported solid can abut another with a different paint on the
  // shared plane. Respect winding so only the visible finish is rasterized.
  const params = { vertexColors: true, side: bothSides || kind === 'sign' ? T.DoubleSide : T.FrontSide }
  if (kind === 'neon') return new T.MeshBasicMaterial(params)
  const map = tile(kind)
  if (kind === 'sign') return new T.MeshBasicMaterial({ ...params, map })
  const fence = kind === 'mesh'
  const metal = kind === 'plate' || kind === 'steel'
  const mat = new T.MeshStandardMaterial({
    ...params,
    map,
    roughness: metal ? 0.55 : kind === 'asphalt' ? 0.76 : 0.86,
    metalness: metal ? 0.47 : 0.06,
    alphaTest: fence ? 0.23 : 0,
  })
  if (!low && !fence) {
    mat.normalMap = swatch(metal ? 'bronze' : 'sandstone').normal
    mat.normalScale.setScalar(metal ? 0.62 : 0.36)
  }
  return mat
}
