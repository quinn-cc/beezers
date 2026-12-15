import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Build a cylindrical sky texture from the five original views of each
// valley. The PNGs are optional art inputs. Shipped WebPs need no build step.
// The camera can see high up a slope, so the image edges must also meet at
// the cloud bank, not just along the distant ridges.
const sourceWidth = 1983,
  sourceHeight = 793,
  width = 8192,
  height = 768
const sections = ['north', 'east', 'south', 'west', 'ridge']
const skies = [
  { name: 'coast', key: 'wind', horizons: [425, 424, 422, 416, 414] },
  { name: 'alpine', key: 'ice', horizons: [403, 414, 424, 395, 417] },
  { name: 'mesa', key: 'red', horizons: [412, 429, 432, 438, 391] },
  { name: 'blossom', key: 'petal', horizons: [396, 394, 400, 401, 395] },
]
const art = process.env.SKY_INPUT ?? 'artifacts/art/sky'
const output = process.env.SKY_OUTPUT ?? 'public/art/sky'
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))
const smooth = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}

// Work at the original angular sampling rate. Keep whole texels through
// the detailed ridges, using the unused margin at each pole for alignment.
function panel(file: string, horizon: number) {
  const rgb = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: 8_000_000 },
  )
  const stride = sourceWidth * 3
  if (rgb.length !== sourceHeight * stride) throw Error('Expected 1983 by 793 source pixels in ' + file)
  const out = Buffer.allocUnsafe(stride * height)
  for (let y = 0; y < height; y++) {
    const shift = horizon - 402
    const source =
      y +
      shift +
      Math.max(0, -shift) * (1 - smooth(y / 100)) -
      Math.max(0, height + shift - sourceHeight) * smooth((y - height + 101) / 100)
    const a = clamp(Math.floor(source), 0, sourceHeight - 1) * stride
    const f = source - Math.floor(source)
    if (!f || a + stride >= rgb.length) rgb.copy(out, y * stride, a, a + stride)
    else
      for (let i = 0; i < stride; i++)
        out[y * stride + i] = Math.round(rgb[a + i] * (1 - f) + rgb[a + i + stride] * f)
  }
  return out
}

// Shortest continuous path through the overlap in color space. Favor the
// quiet water or rock between landmarks. Protect the middle from double
// contours, and leave room at the edges for the coarse bands below.
function cut(left: Buffer, right: Buffer, w: number) {
  const prev = new Int8Array(w * height)
  const energy = new Float64Array(w * height)
  const margin = Math.floor(w * 0.17)
  const lo = margin,
    hi = w - margin
  for (let y = 0; y < height; y++) {
    for (let x = lo; x < hi; x++) {
      const i = y * w + x
      const a = (sourceWidth * (y + 1) - w + x) * 3,
        b = (sourceWidth * y + x) * 3
      const r = left[a] - right[b],
        g = left[a + 1] - right[b + 1],
        blue = left[a + 2] - right[b + 2]
      const color = Math.sqrt(0.29 * r * r + 0.54 * g * g + 0.17 * blue * blue)
      const cost = color + 13 * ((x - w / 2) / w) ** 2
      let best = y === 0 ? 0 : energy[i - w]
      if (y > 0)
        for (let d = -3; d <= 3; d++) {
          if (x + d < lo || x + d >= hi) continue
          const trial = energy[i - w + d] + 0.93 * Math.abs(d)
          if (trial < best) {
            best = trial
            prev[i] = d
          }
        }
      energy[i] = cost + best
    }
  }
  const last = w * (height - 1)
  let x = lo
  for (let i = lo + 1; i < hi; i++) if (energy[last + i] < energy[last + x]) x = i
  const mask = new Float32Array(w * height)
  for (let y = height - 1; y >= 0; y--) {
    mask.fill(1, y * w + x, (y + 1) * w)
    x += prev[y * w + x]
  }
  return mask
}

// Separable sliding filters. Two boxes approximate a Gaussian at each
// level, with replicated edges to preserve even a long clear horizon.
function blur(input: Float32Array, w: number, r: number) {
  const pass = (a: Float32Array, rows: number, cols: number, stride: number, step: number) => {
    const b = new Float32Array(a.length)
    for (let j = 0; j < rows; j++) {
      const start = j * stride
      let total = 0
      for (let i = -r; i <= r; i++) total += a[start + Math.max(0, i) * step]
      for (let i = 0; i < cols; i++) {
        b[start + i * step] = total / (2 * r + 1)
        total += a[start + Math.min(cols - 1, i + r + 1) * step] - a[start + Math.max(0, i - r) * step]
      }
    }
    return b
  }
  return pass(pass(input, height, w, w, 1), w, height, 1, w)
}

// Multiband blending of a difference field. Detail gets a tight transition
// through the path. Changes in exposure and the blue of the sky can blend
// across the entire overlap without a ghost image of the mountains.
function stitch(a: Buffer, b: Buffer, w: number) {
  const seam = cut(a, b, w)
  const filters = [2, 6, 17, 47]
  let weight = seam
  const masks = [...filters, 102].map((radius) => {
    weight = blur(blur(weight, w, radius), w, radius)
    return Float32Array.from(weight, (v, i) => {
      const t = (i % w) / (w - 1)
      return smooth(t / 0.13) * (v + (1 - v) * smooth((t - 0.87) / 0.13))
    })
  })
  const out = Buffer.allocUnsafe(w * height * 3)
  const left = (i: number) => 3 * ((Math.floor(i / w) + 1) * sourceWidth - w + (i % w))
  const right = (i: number) => 3 * (Math.floor(i / w) * sourceWidth + (i % w))
  for (let c = 0; c < 3; c++) {
    const total = new Float32Array(w * height)
    let delta = new Float32Array(w * height)
    for (let i = 0; i < total.length; i++) delta[i] = b[right(i) + c] - a[left(i) + c]
    for (const [band, r] of filters.entries()) {
      const next = blur(blur(delta, w, r), w, r)
      for (let i = 0; i < total.length; i++) total[i] += (delta[i] - next[i]) * masks[band][i]
      delta = next
    }
    const low = masks.at(-1)!
    for (let i = 0; i < total.length; i++) {
      out[i * 3 + c] = clamp(Math.round(a[left(i) + c] + total[i] + low[i] * delta[i]), 0, 255)
    }
  }
  return out
}

function bake(sky: (typeof skies)[number]) {
  const pano = Buffer.alloc(width * height * 3)
  const views = sections.map((key, i) => panel(join(art, sky.key + '-' + key + '.png'), sky.horizons[i]))
  // The texture wraps inside a single source view. Treat the last-first
  // artwork overlap exactly like the other four, away from that wrap.
  const center = (i: number) => Math.round((i * width) / views.length)
  const half = Math.floor(sourceWidth / 2)
  for (const [i, a] of views.entries()) {
    const b = views[(i + 1) % views.length]
    const start = center(i),
      span = center(i + 1) - start,
      w = sourceWidth - span
    const blend = stitch(a, b, w)
    for (let y = 0; y < height; y++) {
      const base = sourceWidth * y
      let dest = (y * width + start) * 3
      dest += a.copy(pano, dest, (base + half) * 3, (base + span) * 3)
      dest += blend.copy(pano, dest, y * w * 3, (y + 1) * w * 3)
      dest += b.copy(pano, dest, (base + w) * 3, (base + half) * 3)
      if (dest !== 3 * (y * width + center(i + 1))) throw Error('Bad ring placement')
    }
  }
  return pano
}
mkdirSync(output, { recursive: true })
for (const sky of skies) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(sky.name)) continue
  console.log('Packing', sky.name)
  const rgb = bake(sky)
  for (const [suffix, scale, quality] of [
    ['8k', 1, 94],
    ['4k', 2, 90],
  ] as const) {
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-s',
        width + 'x' + height,
        '-i',
        'pipe:0',
        '-vf',
        'scale=' + width / scale + ':' + height / scale + ':flags=lanczos',
        '-c:v',
        'libwebp',
        '-compression_level',
        '6',
        '-quality',
        String(quality),
        join(output, sky.name + '-' + suffix + '.webp'),
      ],
      { input: rgb },
    )
  }
}
