import * as T from 'three'
import { randomSeed, TAU } from '../../shared/geometry.js'
import { grainField, roughness } from './gpu/finishes.js'
import { foundryPbr } from './foundry-pbr.js'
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
  deck: 8,
  stripe: 5,
  mesh: 5,
  barbs: 3,
  neon: 2,
  sign: 1,
  paving: 10,
  pyramid: 1,
  dirt: 9,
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
    : ['#a05f4e', '#97564c', '#965952', '#734749', '#7a5454', '#b67458', '#584154']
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

// The eclipse motif on bronze inlays and the plaques beyond the perimeter.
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

// A continuous stretch of fired brick, including courses of clinker,
// lime runoff and soot. Actual openings are placed separately on the wall.
function facade(p: Paint) {
  masonry(p, 1024, 16)
  for (const y of [32, 256, 480]) {
    p.rect('#38202a76', 0, y, 1024, 16)
    p.rect('#f1b88845', 0, y + 1, 1024, 1)
  }
  for (let i = 0; i < 68; i++) {
    const x = 16 + p.random() * 980
    const y = Math.floor(p.random() * 32) * 16
    p.drip(x, y, 14 + p.random() * 31, 29 + p.random() * 96, i % 4 ? '#281a247a' : '#e7caa441')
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

// Cast limestone piers with seams left by the formwork, anchor holes,
// surface pitting and spalled corners. This stone has no mortar grid.
function concrete(p: Paint) {
  const { c, random } = p
  p.rect('#a89f93')
  for (let y = 0; y < 512; y += 256) {
    p.fade(0, y, 512, 256, '#5349525e', '#cccbbb16')
    p.rect('#342c32', 0, y, 512, 4)
    p.rect('#ded1b8', 0, y + 4, 512, 3)
    for (const x of [40, 215, 297, 472]) {
      for (const v of [y + 29, y + 223]) {
        p.dot('#e0ddc2', x, v + 1, 6)
        p.dot('#59515a', x, v, 5)
        p.dot('#443840', x, v - 1, 3.5)
        p.drip(x, v + 6, 12, 32, '#56433563')
      }
    }
    for (let k = 0; k < 5; k++) {
      const x = random() * 512
      p.drip(x, y + 7, 62, 170, '#5e534e37')
    }
    let x = random() * 512
    c.beginPath()
    c.moveTo(x, y + 4)
    for (let k = 1; k < 10; k++) {
      x += random() * 19 - 7
      c.lineTo(x, y + 4 + k * 8)
    }
    p.stroke('#44343b96', 2.2)
  }
  for (const x of [0, 255]) {
    p.rect('#42384471', x, 0, 4)
    p.rect('#e1ddd690', x + 4, 0, 1.8)
  }
  for (let i = 0; i < 255; i++) {
    const x = random() * 512,
      y = random() * 512
    p.dot('#ddd0b577', x, y + 0.8, 1.4)
    p.dot('#413a4054', x, y, random() * 1.9)
  }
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
  masonry(p, 512, 16, true)
  // Iron ties sit on solid courses, with aged copper at the straps.
  for (const x of [28, 484]) {
    p.rect('#201724af', x - 26, 0, 52, 512)
    p.rect('#49384a', x - 20, 0, 40, 512)
    p.rect('#ba9a74', x - 14, 0, 4, 512)
    p.rect('#687076', x - 7, 0, 14, 512)
    for (let y = 32; y < 512; y += 112) p.rivet(x, y, 6)
  }
  for (const y of [64, 448]) {
    p.rect('#241f27', 0, y - 9, 512, 21)
    p.rect('#79504a', 0, y - 6, 512, 13)
    p.rect('#d2a77d', 0, y - 5, 512, 3)
    for (const x of [28, 484]) {
      p.rect('#534352', x - 16, y - 16, 32, 32)
      p.rivet(x, y, 10)
    }
  }
}

// Riveted iron deck plates with a rebated rim and scuffed anti-slip
// bars. Keep the centre uncluttered under flags and moving tanks.
function deck(p: Paint) {
  const { c, random } = p
  p.rect('#3d3942')
  p.rect('#827d7f', 3, 3, 506, 506)
  p.rect('#6e6a74', 9, 9, 494, 494)
  p.rect('#898b91', 16, 16, 480, 480)
  p.fade(16, 16, 480, 480, '#43373363', '#8b8c985d')
  for (let i = 0; i < 4; i++) {
    c.translate(512, 0)
    c.rotate(Math.PI / 2)
    p.line('#ceb89f91', 3.7, 28, 15, 484, 15)
    p.line('#332c3b8a', 2, 34, 30, 478, 30)
    for (let x = 48; x <= 464; x += 104) {
      p.rivet(x, 18, 5.7)
      p.drip(x, 26, 13, 37)
    }
    p.line('#35262e', 16, 0, 99, 99, 0)
    p.line('#956044', 10, 0, 99, 99, 0)
    p.line('#ca9565', 2, 0, 100, 100, 0)
    p.rivet(47, 47, 7)
  }
  for (let y = 63; y < 479; y += 28) {
    for (let x = 64 + (y % 56); x < 465; x += 56) {
      const s = y % 56 === 7 ? 1 : -1
      const alpha = random()
      if (alpha < 0.11) continue
      p.line('#46485662', 4.4, x - 9, y + 7 * s, x + 9, y - 7 * s)
      p.line('#c9c4b683', 2, x - 8, y + 7 * s - 2, x + 9, y - 7 * s - 2)
    }
  }
  for (let i = 0; i < 110; i++) {
    const x = 31 + random() * 393,
      y = 29 + random() * 446
    p.line('#cbc4ba58', 0.6, x, y, x + random() * 55, y + random() * 9 - 5)
  }
}

// The top and bottom rails pick up each team's colour. The ribs occupy
// the original platform rim, so there is still a crisp edge to aim at.
function stripe(p: Paint) {
  p.rect('#767b82')
  for (const y of [64, 260]) {
    p.rect('#31303a', 0, y, 512, 195)
    p.rect('#7a7a7f', 0, y + 8, 512, 181)
    p.fade(0, y + 8, 512, 160, '#47394998', '#908b821f')
    p.rect('#dbcdb9', 0, y + 8, 512, 5)
    for (let x = 88; x < 512; x += 80) p.rivet(x, y + 31, 8)
  }
  for (const u of [8, 264]) {
    p.rect('#1f1827', u, 0, 39, 512)
    p.rect('#9c8773', u + 5, 0, 29, 512)
    p.rect('#60545f', u + 10, 0, 21, 512)
    for (const y of [94, 412]) p.rivet(u + 19, y, 12)
    p.drip(u + 21, 110, 30, 180, '#43282683')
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

// Gravel sits in pockets of fine chalk and soot. Larger fragments get a
// bright chipped edge above a dark pressure mark, small ones are embedded.
function dirt(p: Paint) {
  const { random, c } = p
  p.rect('#98765b')
  for (let i = 0; i < 400; i++) {
    const x = random() * 512,
      y = random() * 512
    const radius = 5 + random() * 30
    const tone = random() < 0.5 ? '#3a211713' : '#ffe2ad13'
    p.dot(tone, x, y, radius)
    if (x < radius || x > 512 - radius) p.dot(tone, x < radius ? x + 512 : x - 512, y, radius)
    if (y < radius || y > 512 - radius) p.dot(tone, x, y < radius ? y + 512 : y - 512, radius)
  }
  for (let i = 0; i < 230; i++) {
    const u = random() * 512,
      v = random() * 512
    for (let j = 0; j < 9; j++) {
      const x = (u + random() * 42) % 512,
        y = (v + random() * 31) % 512
      const size = 0.45 + random() ** 5 * 3.6
      const shade = random()
      c.save()
      c.translate(x, y)
      c.rotate(random() * TAU)
      c.scale(1, 0.5 + random() * 0.45)
      p.dot('#36221ca3', 0, size * 0.34, size * 1.24)
      p.dot(shade < 0.3 ? '#63524b' : shade < 0.8 ? '#947664' : '#bfaa89', 0, 0, size)
      p.line('#eed5b38f', 0.6 + size * 0.14, -size * 0.62, -size * 0.38, size * 0.31, -size * 0.72)
      c.restore()
    }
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

// A continuous slab with folded graphite veins. The vein pattern changes
// the colour inside the stone. Only the metal inlay stands proud of it.
function marble(c: Draw) {
  const n = c.canvas.width
  const img = c.createImageData(n, n)
  const { sample } = grainField(128, 791)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n,
        v = y / n
      const fold = sample(4 * u, 4 * v, 128)
      const cloud = sample(8 * u + 12, 7 * v, 128)
      const fleck = sample(64 * u, 64 * v, 128)
      const a =
        2.8 * u +
        1.65 * v +
        0.71 * fold +
        0.24 * cloud +
        0.102 * sample(19 * u, 19 * v, 128) +
        0.033 * fleck +
        0.013 * sample(128 * u, 128 * v, 128)
      const b = sample(5 * v + 37, 7 * u + fold, 128)
      const seam = Math.abs(a - Math.round(a))
      const filigree = Math.abs(a + 0.62 * b - Math.round(a + 0.62 * b))
      const slate =
        Math.exp(-seam * 15) * 0.57 +
        Math.exp(-seam * 95) * 0.58 +
        Math.exp(-filigree * 120) * 0.48 +
        0.31 * cloud +
        0.4 * b
      const light = 207 - 91 * slate + 26 * fold + 12 * fleck
      const i = 4 * (y * n + x)
      img.data[i] = light + 8 - 27 * slate
      img.data[i + 1] = light + 5
      img.data[i + 2] = light - 1 + 12 * slate
      img.data[i + 3] = 255
    }
  }
  c.putImageData(img, 0, 0)
}

// Foreshorten the circular bronze inlay to fit the 45° slope.
function pyramid(p: Paint) {
  const { c } = p
  marble(c)
  // A dark inset below the cap and twin courses of beaten copper.
  p.fade(0, 0, 512, 175, '#051121bb', '#15223000')
  p.rect('#846044', 0, 0, 512, 51)
  for (const y of [50, 447, 473]) {
    p.rect('#10151e', 0, y - 3, 512, 10)
    p.rect('#a67245', 0, y, 512, 5)
    p.rect('#e8bb76', 0, y, 512, 1.7)
  }
  for (let i = 0; i < 18; i++) {
    const x = 256 + (i - 8.5) * 23
    p.dot('#1a1822', x, 463, 4)
    p.dot('#b88a57', x, 462, 2.6)
    p.dot('#ebd59f', x - 0.8, 461, 1)
  }
  for (const side of [-1, 1]) {
    for (const [offset, color, width] of [
      [0, '#131822', 9],
      [0, '#ae734a', 4],
      [2, '#efc481', 1.4],
      [10, '#9e815e', 1.5],
    ] as const) {
      const at = (y: number) => 256 + side * ((y - 103) * 0.5 - offset)
      p.line(color, width, at(103 + 2 * offset), 103 + 2 * offset, at(445), 445)
    }
  }
  c.save()
  c.translate(256, 332)
  c.scale(1, Math.SQRT2)
  for (let i = 0; i < 16; i++) {
    c.rotate(TAU / 16)
    const length = i % 4 === 0 ? 77 : i % 2 === 0 ? 64 : 52
    c.beginPath()
    c.moveTo(-6, 32)
    c.lineTo(0, length)
    c.lineTo(6, 32)
    c.fillStyle = i % 2 ? '#c79156' : '#e1b26f'
    c.fill()
    p.stroke('#422732', 1.3)
  }
  rose(p, 0, 0, 45, true)
  c.restore()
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
  pyramid,
  dirt,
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
  const grain =
    kind === 'dirt'
      ? 77
      : kind === 'pyramid'
        ? 11
        : kind === 'paving'
          ? 51
          : kind === 'brick' || kind === 'concrete'
            ? 43
            : 26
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
      const light = variation + stain * (kind === 'pyramid' ? 0.17 : 0.68)
      pixels[i] += light + patina
      pixels[i + 1] += light - patina * 2.2
      pixels[i + 2] += light - patina * 3.2
    }
  c.putImageData(image, 0, 0)
  return pixels
}

function tiled<Tex extends T.Texture>(tex: Tex, name: string) {
  tex.name = 'Apocalypse · ' + name
  tex.wrapS = tex.wrapT =
    name === 'sign' || name.startsWith('pyramid') ? T.ClampToEdgeWrapping : T.RepeatWrapping
  tex.generateMipmaps = true
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}
export function tile(
  kind: Tile,
  low: boolean,
): { map: T.CanvasTexture; normalMap: T.DataTexture | null; orm: T.DataTexture | null } {
  const random = randomSeed(128 + Object.keys(repeat).indexOf(kind) * 71)
  const wide = kind === 'sign' || kind === 'facade'
  const size =
    !low && kind === 'pyramid'
      ? 1024
      : kind === 'neon'
        ? 128
        : wire(kind) || kind === 'deck' || kind === 'stripe'
          ? 256
          : 512
  let normalMap: T.DataTexture | null = null,
    orm: T.DataTexture | null = null
  const map = texture(wide ? size * 2 : size, size, (c, w, h) => {
    c.scale(size / 512, size / 512)
    painters[kind](new Paint(c, random))
    const pixels = wire(kind) ? c.getImageData(0, 0, w, h).data : weather(c, w, h, kind, random)
    if (!low && kind !== 'sign' && kind !== 'neon') {
      const { width, height, normal, orm: properties } = foundryPbr(pixels, w, h, kind)
      const pack = (bytes: Uint8Array, name: string) => {
        const t = new T.DataTexture(bytes, width, height)
        t.flipY = true
        return tiled(t, kind + ' ' + name)
      }
      normalMap = pack(normal, 'relief')
      orm = pack(properties, 'occlusion, roughness and metalness')
    }
  })
  tiled(map, kind)
  if (low) map.anisotropy = 1
  return { map, normalMap, orm }
}

export function foundryMaterial(kind: Finish, low: boolean, bothSides = false) {
  // Honour the original winding where two differently finished solids touch.
  const params = { vertexColors: true, side: bothSides || kind === 'sign' ? T.DoubleSide : T.FrontSide }
  const { map, normalMap, orm } = tile(kind, low)
  if (kind === 'sign' || kind === 'neon') return new T.MeshBasicMaterial({ ...params, map })
  const metal = ['steel', 'zinc', 'deck', 'stripe'].includes(kind)
  const mat = new T.MeshStandardMaterial({
    ...params,
    map,
    normalMap,
    aoMap: orm,
    roughnessMap: orm,
    metalnessMap: orm,
    roughness: orm ? 1 : metal ? 0.49 : kind === 'pyramid' ? 0.32 : 0.87,
    metalness: orm ? 1 : metal ? 0.51 : 0,
    // At the coarsest mip levels, discard the gaps between fence posts
    // instead of letting averaged wire coverage turn into a solid wall.
    alphaTest: kind === 'mesh' ? 0.33 : kind === 'barbs' ? 0.14 : 0,
  })
  if (normalMap) mat.normalScale.setScalar(kind === 'deck' ? 0.42 : metal ? 0.66 : 0.58)
  return roughness(mat)
}
