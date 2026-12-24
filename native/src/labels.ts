import type { Surface } from './panel-surface.js'

// Text is the only instrument that needs rasterization. Cache each small
// outlined label at the display's pixel size, including multi-script names.
// Atlas pixels are straight RGBA, in contrast to the premultiplied WebView.
type Label = { x: number; y: number; width: number; height: number }
let serial = 1
export class Labels {
  readonly atlas: Surface = {
    width: 1024,
    height: 1024,
    pixels: new Uint8Array(4 * 1024 * 1024),
    serial: ++serial,
  }
  private tile = document.createElement('canvas')
  private cache = new Map<string, Label>()
  private left = 0
  private top = 0
  private row = 0
  private full = false

  begin() {
    // Never evict a label that an earlier command in this frame references.
    if (!this.full) return
    this.cache.clear()
    this.left = this.top = this.row = 0
    this.full = false
  }

  get(text: string, font: string, color: string, outline: string, line: number) {
    const key = [font, color, outline, line, text].join('\n')
    const cached = this.cache.get(key)
    if (cached) return cached
    const a = this.atlas
    const c = this.tile.getContext('2d', { willReadFrequently: true })!
    c.font = font
    const metrics = c.measureText(text)
    const border = Math.ceil(line + 3)
    const width = Math.min(a.width, Math.ceil(metrics.width / 2 + border) * 2)
    const height = Math.min(
      a.height,
      2 * (Math.ceil(parseFloat(font.match(/[\d.]+(?=px)/)?.[0] ?? '16')) + border),
    )
    if (this.left + width > a.width) {
      this.left = 0
      this.top += this.row
      this.row = 0
    }
    if (this.top + height > a.height) {
      this.full = true
      return
    }
    const stamp = { x: this.left, y: this.top, width, height }
    this.left += width
    this.row = Math.max(this.row, height)
    if (this.tile.width < width) this.tile.width = width
    if (this.tile.height < height) this.tile.height = height
    c.clearRect(0, 0, width, height)
    c.font = font
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    c.lineWidth = line
    c.strokeStyle = outline
    c.fillStyle = color
    c.strokeText(text, width / 2, height / 2)
    c.fillText(text, width / 2, height / 2)
    const data = c.getImageData(0, 0, width, height).data
    const span = width * 4
    for (let j = 0; j < height; j++)
      a.pixels.set(data.subarray(j * span, (j + 1) * span), 4 * ((stamp.y + j) * a.width + stamp.x))
    this.cache.set(key, stamp)
    a.serial = ++serial
    return stamp
  }
}
