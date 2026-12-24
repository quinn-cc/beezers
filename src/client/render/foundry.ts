import * as T from 'three'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { grainField, roughness } from './gpu/finishes.js'
import { texture } from './shapes.js'

// Metres per repeat, or per architectural bay for the fitted wall finishes.
export const repeat = {
  concrete: 7,
  brick: 6,
  facade: 7.5,
  timber: 6.4,
  zinc: 6,
  truss: 12,
  steel: 4,
  deck: 5,
  stripe: 5,
  mesh: 5,
  barbs: 3,
  neon: 2,
  sign: 1,
  paving: 10,
}
export type Finish = keyof typeof repeat
type Draw = CanvasRenderingContext2D

// All of the surface art is generated once at load time. Keep these operations
// to the common Canvas 2D subset shared by the web and desktop clients.
class Paint {
  constructor(
    readonly c: Draw,
    readonly random: () => number,
  ) {}
  rect(color: string | CanvasGradient, x = 0, y = 0, w = 512, h = 512) {
    this.c.fillStyle = color
    this.c.fillRect(x, y, w, h)
  }
  line(color: string, width: number, x: number, y: number, x2: number, y2: number) {
    const c = this.c
    c.beginPath()
    c.moveTo(x, y)
    c.lineTo(x2, y2)
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }
  stroke(color: string, width: number) {
    this.c.strokeStyle = color
    this.c.lineWidth = width
    this.c.stroke()
  }
  dot(color: string, x: number, y: number, radius: number) {
    this.c.beginPath()
    this.c.arc(x, y, radius, 0, TAU)
    this.c.fillStyle = color
    this.c.fill()
  }
  fade(x: number, y: number, w: number, h: number, from: string, to: string) {
    const fill = this.c.createLinearGradient(x, y, x, y + h)
    fill.addColorStop(0, from)
    fill.addColorStop(1, to)
    this.rect(fill, x, y, w, h)
  }
  rivet(x: number, y: number, r: number) {
    this.dot('#231c19ab', x, y + 1, r + 1)
    this.dot('#77766b', x, y, r)
    this.dot('#f8efcda0', x - r * 0.23, y - r * 0.35, r * 0.46)
  }
  // Mineral deposits and rust bleed down from a lip, tie hole or bolt.
  drip(x: number, y: number, w: number, h: number, color = '#60230866') {
    for (let i = 0; i < 4; i++) {
      const b = w * (0.14 + this.random() * 0.4)
      this.fade(x + (this.random() - 0.5) * w - b / 2, y, b, h * this.random(), color, '#41180700')
    }
  }
}

// Dark joints, chipped corners and a bevel that catches the low light.
// Draw wrapped copies of the same block along the tile seam.
function masonry(p: Paint, width: number, step: number, stone = false) {
  const { random } = p
  const palette = stone
    ? ['#827986', '#75737f', '#85818b', '#696571', '#74717c', '#8e8990']
    : ['#72595c', '#775959', '#866663', '#694e4e', '#765f68', '#966d61']
  p.rect('#25202b', 0, 0, width)
  for (let y = 0; y < 512; y += step) {
    for (let x = y % (2 * step); x < width; x += 2 * step) {
      const color = palette[Math.floor(random() * palette.length)]
      const size = step * 0.065
      const chip = random() * 0.24 * step
      for (const u of x + 2 * step > width ? [x, x - width] : [x]) {
        p.rect('#39343e', u + size, y + size, 2 * step - size, step - size)
        p.rect(color, u + size, y + size, 2 * step - size * 1.75, step - size * 1.75)
        p.rect('#e5d9c672', u + size, y + size, 2 * step - size * 2, size * 0.8)
        p.rect('#efe8ff34', u + size, y + size, size, step - 2 * size)
        p.line('#302232bb', size * 2, u, y + chip, u + chip, y)
      }
    }
  }
}

function arch(p: Paint, x: number, bottom: number, w: number, h: number) {
  const c = p.c
  const apex = bottom - h
  const spring = apex + w * 0.93
  c.beginPath()
  c.moveTo(x - w / 2, bottom)
  c.lineTo(x - w / 2, spring)
  c.quadraticCurveTo(x - w / 2, apex + w * 0.31, x, apex)
  c.quadraticCurveTo(x + w / 2, apex + w * 0.31, x + w / 2, spring)
  c.lineTo(x + w / 2, bottom)
  c.closePath()
}

// A black sun with alternating long and short rays repeats in the rose
// windows, stone carvings and the great plaques beyond the perimeter.
function rose(p: Paint, x: number, y: number, r: number, lit: boolean) {
  const c = p.c
  c.save()
  c.translate(x, y)
  p.dot('#1a141e', 0, 0, r)
  p.dot('#bd9060', 0, 0, r * 0.93)
  p.dot('#211929', 0, 0, r * 0.87)
  for (let i = 0; i < 16; i++) {
    c.rotate(TAU / 16)
    const end = (i % 2 ? 0.71 : 0.84) * r
    c.beginPath()
    c.moveTo(0, -end)
    c.quadraticCurveTo(r * 0.19, -r * 0.55, 0, -r * 0.31)
    c.quadraticCurveTo(-r * 0.19, -r * 0.55, 0, -end)
    c.fillStyle = lit ? (i % 2 ? '#fb4c21' : '#ffb139') : i % 2 ? '#5a4755' : '#ae8865'
    c.fill()
    if (i % 2) p.dot(lit ? '#ffb65a' : '#876b64', 0, -r * 0.79, r * 0.044)
  }
  p.dot(lit ? '#ff6c21' : '#907063', 0, 0, r * 0.32)
  p.dot(lit ? '#ffce75' : '#c18c56', 0, 0, r * 0.26)
  p.dot('#110f19', 0, 0, r * 0.21)
  c.restore()
}

// Each bay pairs two lancets below a central rose. Dark panes and holes
// in the leadwork vary across the eight bays of the atlas.
function windowBay(p: Paint, lit: boolean) {
  const { c, random } = p
  p.fade(0, 0, 256, 47, '#140f1ccd', '#1a162100')
  arch(p, 128, 219, 151, 198)
  p.stroke('#251e2a', 31)
  p.stroke('#9a8b84', 25)
  p.stroke('#524959', 18)
  p.stroke('#c79a6b', 10)
  p.stroke('#34252d', 7)
  c.fillStyle = '#19131e'
  c.fill()
  for (const u of [94, 162]) {
    arch(p, u, 211, 56, 115)
    p.stroke('#776673', 9)
    p.stroke('#d2a174', 4)
    c.save()
    c.clip()
    p.fade(u - 28, 96, 56, 115, lit ? '#b52113' : '#201a2f', lit ? '#ffbf60' : '#644354')
    for (let i = -5; i <= 5; i++) {
      for (const d of [-1, 1]) p.line('#291421', 2, u - 36 * d, 79 + 21 * i, u + 36 * d, 195 + 21 * i)
      if (random() < 0.2) p.rect('#16131d', u - 26, 146 + 11 * i, 24, 19)
    }
    p.rect('#211b27', u - 2, 91, 4, 121)
    for (const y of [146, 180]) p.rect('#211b27', u - 28, y, 56, 4)
    c.restore()
  }
  rose(p, 128, 71, 31, lit)
  p.fade(28, 228, 200, 26, '#17121aca', '#17101900')
  p.rect('#312739', 32, 217, 192, 12)
  p.rect('#9b887b', 32, 218, 192, 6)
  for (const x of [41, 177, 211]) p.drip(x, 227, 15, 30, '#27141ebb')
}

function facade(p: Paint) {
  masonry(p, 1024, 16, true)
  for (let i = 0; i < 8; i++) {
    p.c.save()
    p.c.translate((i % 4) * 256, Math.floor(i / 4) * 256)
    windowBay(p, i !== 1 && i !== 3 && i !== 6)
    p.c.restore()
  }
}

function timber(p: Paint) {
  const { c, random } = p
  p.rect('#3d2a21')
  const boards = ['#b69879', '#9c7754', '#a28367', '#ac8c68', '#957359', '#bda17e']
  for (let y = 0; y < 512; y += 32) {
    p.rect(boards[Math.floor(random() * boards.length)], 0, y, 512, 29)
    p.rect('#edd7ae', 0, y, 512, 1)
    p.rect('#64432f', 0, y + 27, 512, 2)
    const knot = 80 + random() * 352
    // Deflect the grain around a knot instead of laying straight stripes.
    for (let j = 0; j < 24; j++) {
      const t = 2 + random() * 24
      c.beginPath()
      c.moveTo(0, y + t)
      c.bezierCurveTo(knot - 62, y + t + 2, knot - 37, y + t, knot, y + t + (t < 14 ? -4 : 4))
      c.bezierCurveTo(knot + 48, y + t, knot + 63, y + t - 2, 512, y + t)
      c.strokeStyle = random() < 0.6 ? '#4d2c1a42' : '#fae5bc44'
      c.lineWidth = 0.33 + random() * 1.6
      c.stroke()
    }
    c.save()
    c.translate(knot, y + 14)
    c.scale(2.7, 1)
    p.dot('#5d371c7d', 0, 0, 5)
    p.dot('#422718bd', 1, -0.5, 2.8)
    c.restore()
    const joint = Math.floor(random() * 4) * 128
    p.rect('#392920', joint, y, 2, 29)
    for (const x of [joint + 8, (joint + 505) % 512]) for (const v of [y + 6, y + 22]) p.rivet(x, v, 1.5)
    p.line('#522c1d9c', 1, joint, y + 15, joint + 48 * random(), y + 13)
  }
}

function concrete(p: Paint) {
  masonry(p, 512, 64, true)
  for (let y = 0; y < 512; y += 64)
    for (let i = 0; i < 15; i++) p.drip(p.random() * 512, y, 24, 58, '#27161e42')
}

function steel(p: Paint) {
  p.rect('#c4c9c7')
  for (const y of [0, 256]) {
    p.fade(0, y + 36, 512, 128, '#1c20244f', '#30231b00')
    p.rect('#64523e', 0, y, 512, 36)
    p.rect('#b4b6b3', 0, y + 3, 512, 29)
    p.rect('#feefd8', 0, y + 3, 512, 3)
    for (let x = 32; x < 512; x += 64) {
      p.drip(x, y + 25, 13, 124)
      p.rivet(x, y + 17, 6)
    }
    const joint = y + 98
    p.rect('#756657', joint, y + 36, 4, 220)
    p.rect('#e4d8c8', joint + 4, y + 36, 3, 220)
  }
}

function zinc(p: Paint) {
  // Standing seams with oxidised edges and occasional rusty fasteners.
  p.rect('#a8b3b5')
  for (let x = 0; x < 512; x += 32) {
    p.rect('#48545a', x, 0, 5)
    p.rect('#dfe0d6', x + 5, 0, 3)
    p.rect('#848c8a', x + 8, 0, 3)
    p.rect('#404f5a36', x + 24, 0, 8)
    for (const y of [16, 240]) {
      if (p.random() < 0.5) p.drip(x + 12, y, 14, 220)
      p.rivet(x + 15, y, 2.5)
    }
  }
  p.rect('#413021', 0, 0, 512, 4)
  p.fade(0, 4, 512, 35, '#2917077c', '#29170700')
}

function truss(p: Paint) {
  masonry(p, 512, 32, true)
  const c = p.c
  for (const x of [28, 484]) {
    p.rect('#201724af', x - 26, 0, 52, 512)
    p.rect('#49384a', x - 20, 0, 40, 512)
    p.rect('#a8907a', x - 14, 0, 3, 512)
    p.rect('#877475', x - 7, 0, 14, 512)
  }
  c.save()
  c.scale(2, 2)
  windowBay(p, true)
  c.restore()
  rose(p, 256, 146, 66, true)
}

function deck(p: Paint) {
  masonry(p, 512, 128, true)
  for (const x of [10, 502]) {
    p.line('#382936', 19, x, 0, x, 512)
    p.line('#bc9564', 5, x, 0, x, 512)
    p.line('#382936', 19, 0, x, 512, x)
    p.line('#bc9564', 5, 0, x, 512, x)
  }
  for (const x of [25, 487]) for (const y of [25, 487]) p.rivet(x, y, 8)
  rose(p, 256, 256, 58, false)
}

// The top and bottom rails pick up each team's colour. The ribs occupy
// the original platform rim, so there is still a crisp edge to aim at.
function stripe(p: Paint) {
  p.rect('#29212b')
  for (let i = 0; i < 4; i++) {
    const u = i * 128 + 64
    arch(p, u, 453, 116, 390)
    p.stroke('#918b8b', 20)
    p.stroke('#ddc8a2', 6)
    p.dot('#c3925e', u, 196, 23)
    p.dot('#372635', u, 196, 14)
    p.line('#ab8471', 6, u, 225, u, 416)
    p.drip(u + 13, 250, 42, 170, '#b357306e')
  }
  for (const y of [0, 455]) {
    p.rect('#473849', 0, y, 512, 57)
    p.rect('#f5ddbb', 0, y, 512, 12)
    p.rect('#b5a7a1', 0, y + 23, 512, 18)
  }
}

function fence(p: Paint, barbs: boolean) {
  if (barbs) {
    for (let y = 56; y < 512; y += 128) {
      p.line('#6c625d', 8, 0, y, 512, y)
      p.line('#e5e2d8', 4, 0, y - 3, 512, y - 3)
      for (let x = 32; x < 512; x += 64) {
        p.line('#aba59b', 7, x - 12, y - 14, x + 12, y + 14)
        p.line('#93837a', 7, x - 12, y + 14, x + 12, y - 14)
      }
    }
  } else {
    for (let x = -512; x <= 512; x += 64) {
      p.line('#736e68', 6, x, 0, x + 512, 512)
      p.line('#cacdc9', 6, x, 512, x + 512, 0)
    }
    p.rect('#686767', 0, 0, 15)
    p.rect('#c2c3c2', 2, 0, 5)
  }
}

// Chipped flagstones. Stagger their size slightly, but keep whole stones
// crossing the seam. Large changes in ash colour come from the floor mesh.
function paving(p: Paint) {
  const { c, random } = p
  p.rect('#302c38')
  for (let y = 0; y < 512; y += 64) {
    const start = y % 128
    for (let i = 0; i < 4; i++) {
      const x = start + 128 * i
      const pigment = ['#6b6670', '#64606a', '#79717a', '#766e77'][Math.floor(random() * 4)]
      const chip = random() * 14
      const split = random() < 0.24
      for (const left of x > 384 ? [x, x - 512] : [x]) {
        c.save()
        c.translate(left, y)
        c.beginPath()
        c.moveTo(chip + 4, 1)
        c.lineTo(119, 1)
        c.lineTo(126, chip + 2)
        c.lineTo(126, 60)
        c.lineTo(122 - chip, 62)
        c.lineTo(2, 62)
        c.lineTo(2, 4 + chip)
        c.closePath()
        c.fillStyle = pigment
        c.fill()
        p.line('#dcd3c448', 2.5, chip + 4, 2.5, 119, 2.5)
        p.line('#17162873', 3.5, 2, 61, 122 - chip, 61)
        if (split) {
          c.beginPath()
          c.moveTo(29, 0)
          c.lineTo(42, 22)
          c.lineTo(39, 29)
          c.lineTo(59 + chip, 47)
          c.lineTo(67, 63)
          p.stroke('#363341b0', 1.6)
        }
        c.restore()
      }
    }
  }
  for (let i = 0; i < 950; i++) {
    const x = random() * 512,
      y = random() * 512
    p.rect('#23203085', x, y, 1 + random() * 2, 2)
    p.rect('#cbc4ac6b', x, y + 2, 2, 1)
  }
}

function guide(p: Paint) {
  p.rect('#242726')
  p.fade(8, 12, 496, 488, '#788082', '#404547')
  p.rect('#92999a', 8, 10, 496, 7)
  for (const x of [37, 475]) for (const y of [43, 469]) p.rivet(x, y, 16)
  for (let x = 88; x <= 424; x += 21) {
    p.rect('#202224', x, 38, 9, 66)
    p.rect('#222628', x, 408, 9, 66)
  }
  p.rect('#161f21', 25, 132, 462, 248)
  p.fade(47, 157, 418, 198, '#708083', '#ebffff')
  p.rect('#f2ffff', 47, 205, 418, 70)
  for (const x of [138, 256, 374]) {
    p.rect('#303539', x - 8, 155, 16, 202)
    p.rect('#919694', x - 7, 155, 4, 202)
  }
}

function sign(p: Paint) {
  const { c, random } = p
  p.rect('#100d17', 0, 0, 1024)
  p.rect('#a66f40', 19, 19, 986, 474)
  p.rect('#271520', 27, 27, 970, 458)
  for (let x = 55; x < 1000; x += 57) {
    p.drip(x, 35, 50, 437, '#0f0b1580')
    p.line('#72362c', 2, x, 80, x, 425)
  }
  rose(p, 512, 167, 119, true)
  for (const dir of [-1, 1]) {
    for (let i = 0; i < 7; i++)
      p.line('#c29158', 9 - i, 512 + dir * 128, 126 + i * 16, 512 + dir * (421 - i * 28), 74 + i * 27)
    rose(p, 512 + dir * 420, 175, 39, false)
    p.line('#bd7740', 4, 512 + dir * 413, 437, 512 + dir * 25, 437)
  }
  c.textAlign = 'center'
  c.font = 'bold 119px serif'
  c.fillStyle = '#efcf95'
  c.fillText('APOCALYPSE', 512, 397, 900)
  for (let x = 45; x <= 1000; x += 115) for (const y of [46, 466]) p.rivet(x, y, 6)
  for (let i = 0; i < 300; i++) p.rect('#20132291', random() * 1024, random() * 512, 12 * random(), 4)
}

const painters = {
  brick: (p: Paint) => masonry(p, 512, 32),
  facade,
  timber,
  concrete,
  steel,
  zinc,
  truss,
  deck,
  stripe,
  paving,
  neon: guide,
  sign,
  mesh: (p: Paint) => fence(p, false),
  barbs: (p: Paint) => fence(p, true),
}
type Tile = keyof typeof painters
const wire = (kind: Tile) => kind === 'mesh' || kind === 'barbs'

// A periodic multiscale stain is shared by the finishes. Shift its origin
// on each tile, then add independent pores and chipped edges at pixel scale.
let stains: Int8Array | undefined
function weather(c: Draw, w: number, h: number, kind: Tile, random: () => number) {
  if (!stains) {
    const { sample } = grainField(128, 984)
    stains = new Int8Array(512 * 512)
    for (let y = 0; y < 512; y++)
      for (let x = 0; x < 512; x++) {
        const tone = 34 * sample(x / 128, y / 128, 4) + 33 * sample(x / 32, y / 32, 16)
        stains[x + 512 * y] = tone + 29 * sample(x / 4, y / 4, 128)
      }
  }
  const image = c.getImageData(0, 0, w, h)
  const pixels = image.data
  const offset = Math.floor(random() * 512)
  const stride = 512 / h
  const grain = kind === 'paving' ? 51 : kind === 'brick' || kind === 'concrete' ? 43 : 26
  // Keep coarse blotches out of the repeating stone. At a distance the
  // world-space ash and wear take over.
  const dust = kind === 'paving' ? grainField(128, 163).sample : undefined
  const rust = ['steel', 'stripe', 'zinc', 'truss'].includes(kind)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const stain = dust
        ? 34 * dust(x / 8, y / 8, 64) + 46 * dust(x / 4, y / 4, 128)
        : stains[((x * stride + offset) & 511) + 512 * ((y * stride + offset) & 511)]
      const variation = (random() - 0.5) * grain
      const patina = rust ? Math.max(0, -stain - 14 - variation) : 0
      const light = variation + stain * 0.68
      pixels[i] += light + patina
      pixels[i + 1] += light - patina * 2.2
      pixels[i + 2] += light - patina * 3.2
    }
  c.putImageData(image, 0, 0)
  return pixels
}

// Sample the actual joints, fasteners and fibres for normal detail. Wrapping
// neighbours keeps the edges continuous under minification on either renderer.
function relief(source: Uint8ClampedArray, w: number, h: number) {
  const step = h / 256
  const width = w / step
  const heights = new Float32Array(width * 256)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      heights[Math.floor(y / step) * width + Math.floor(x / step)] +=
        (source[i] + 2 * source[i + 1] + source[i + 2]) / (step * step * 512)
    }
  const bytes = new Uint8Array(heights.length * 4)
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const dx = heights[y * width + ((x - 1) & (width - 1))] - heights[y * width + ((x + 1) & (width - 1))]
      const dy = heights[((y + 1) & 255) * width + x] - heights[((y - 1) & 255) * width + x]
      const strength = 127 / Math.sqrt(1 + dx * dx + dy * dy)
      bytes[i] = 128 + dx * strength
      bytes[i + 1] = 128 + dy * strength
      bytes[i + 2] = 128 + strength
      bytes[i + 3] = 255
    }
  const normal = new T.DataTexture(bytes, width, 256)
  normal.flipY = true
  return normal
}

function tiled<Tex extends T.Texture>(tex: Tex, name: string) {
  tex.name = 'Apocalypse · ' + name
  tex.wrapS = tex.wrapT = name === 'sign' ? T.ClampToEdgeWrapping : T.RepeatWrapping
  tex.generateMipmaps = true
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}
function tile(kind: Tile, low: boolean) {
  const random = randomSeed(128 + Object.keys(repeat).indexOf(kind) * 71)
  const wide = kind === 'sign' || kind === 'facade'
  const size = kind === 'neon' ? 128 : wire(kind) || kind === 'deck' || kind === 'stripe' ? 256 : 512
  let normalMap: T.DataTexture | null = null
  const map = texture(wide ? size * 2 : size, size, (c, w, h) => {
    c.scale(size / 512, size / 512)
    painters[kind](new Paint(c, random))
    if (wire(kind)) return
    const pixels = weather(c, w, h, kind, random)
    if (!low && kind !== 'sign' && kind !== 'neon') normalMap = tiled(relief(pixels, w, h), kind + ' relief')
  })
  return { map: tiled(map, kind), normalMap }
}

export function foundryMaterial(kind: Finish, low: boolean, bothSides = false) {
  // Honour the original winding where two differently finished solids touch.
  const params = { vertexColors: true, side: bothSides || kind === 'sign' ? T.DoubleSide : T.FrontSide }
  const { map, normalMap } = tile(kind, low)
  if (kind === 'sign' || kind === 'neon') return new T.MeshBasicMaterial({ ...params, map })
  const metal = ['steel', 'zinc'].includes(kind)
  const mat = new T.MeshStandardMaterial({
    ...params,
    map,
    normalMap,
    roughness: metal ? 0.59 : 0.88,
    metalness: metal ? 0.32 : 0.025,
    // At the coarsest mip levels, discard the gaps between fence posts
    // instead of letting averaged wire coverage turn into a solid wall.
    alphaTest: kind === 'mesh' ? 0.33 : kind === 'barbs' ? 0.14 : 0,
  })
  if (kind === 'facade' || kind === 'truss') {
    mat.emissiveMap = map
    mat.emissive.set('#ffbe90')
    mat.emissiveIntensity = 0.48
  }
  if (normalMap) mat.normalScale.setScalar(metal ? 0.78 : 0.58)
  return roughness(mat)
}
