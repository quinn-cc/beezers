// A single vector original drives the desktop icons, file associations and SDL window.
// Run from the repository root with the native build dependencies installed.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const build = 'artifacts/.native'
const dir = join(build, 'icons')
mkdirSync(dir, { recursive: true })
const svg = readFileSync('public/crest.svg', 'utf8')
const png = new Map()
for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
  const edge = Math.max(256, size)
  const original = await loadImage(
    Buffer.from(svg.replace('width="256" height="256"', `width="${edge}" height="${edge}"`)),
  )
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(original, 0, 0, size, size)
  const data = canvas.toBuffer('image/png')
  png.set(size, data)
  writeFileSync(join(dir, `beezers-${size}.png`), data)
  if (size === 128) {
    const pixels = ctx.getImageData(0, 0, size, size).data
    const lines = []
    for (let i = 0; i < pixels.length; i += 32) lines.push(pixels.subarray(i, i + 32).join(','))
    writeFileSync(
      join(build, 'beezers-icon.hpp'),
      `static constexpr int iconSize = ${size};\nstatic unsigned char appIcon[] = {\n${lines.join(',\n')}\n};\n`,
    )
  }
}
const windows = [16, 24, 32, 48, 64, 128, 256]
const table = Buffer.alloc(6 + windows.length * 16)
table.writeUInt16LE(1, 2)
table.writeUInt16LE(windows.length, 4)
let offset = table.length
const files = windows.map((size, i) => {
  const start = i * 16 + 6,
    data = png.get(size)
  table[start] = table[start + 1] = size % 256
  table.writeUInt16LE(1, start + 4)
  table.writeUInt16LE(32, start + 6)
  table.writeUInt32LE(data.length, start + 8)
  table.writeUInt32LE(offset, start + 12)
  offset += data.length
  return data
})
writeFileSync(join(dir, 'Beezers.ico'), Buffer.concat([table, ...files]))
function entry(tag, bytes) {
  const header = Buffer.alloc(8)
  header.write(tag, 0, 'ascii')
  header.writeUInt32BE(bytes.length + 8, 4)
  return Buffer.concat([header, bytes])
}
const sizes = {
  icp4: 16,
  icp5: 32,
  icp6: 64,
  ic07: 128,
  ic08: 256,
  ic09: 512,
  ic10: 1024,
  ic11: 32,
  ic12: 64,
  ic13: 256,
  ic14: 512,
}
writeFileSync(
  join(dir, 'Beezers.icns'),
  entry('icns', Buffer.concat(Object.entries(sizes).map(([tag, size]) => entry(tag, png.get(size))))),
)
