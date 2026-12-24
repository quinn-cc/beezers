import { ShapeUtils, Vector2 } from 'three'
import type { InstrumentPen } from '../../src/client/render/instruments.js'
import { Labels } from './labels.js'
import type { Surface } from './panel-surface.js'

// Each row is a single bounded drawing primitive (instruments.vert).
// The shader expands the two triangles and evaluates line and disc coverage.
export const commandStride = 20
const enum Shape {
  Face,
  Line,
  Circle,
  Label,
}
type Color = [number, number, number, number]
type Rect = [number, number, number, number]
const white: Color = [1, 1, 1, 1]
function parsePaint(css: string): Color {
  if (css.startsWith('#')) {
    const rgba = parseInt(css.slice(1, 7), 16)
    return [
      (rgba >> 16) / 255,
      ((rgba >> 8) & 255) / 255,
      (rgba & 255) / 255,
      css.length > 7 ? parseInt(css.slice(7), 16) / 255 : 1,
    ]
  }
  const [r, g, b, a = 1] = css
    .slice(css.indexOf('(') + 1, -1)
    .split(',')
    .map(Number)
  return [r / 255, g / 255, b / 255, a]
}

interface Outline {
  points: number[]
  closed: boolean
  triangles?: number[][]
}
const triangle = [[0, 1, 2]]
class Plot {
  readonly shapes: Outline[] = []
  size = 0
  circle?: [number, number, number]
  // Reuse the short paths built every frame. Long, immutable roof and
  // wall paths live in the shared radar chart and keep their triangulation.
  reset() {
    this.size = 0
    this.circle = undefined
  }
  moveTo(x: number, y: number) {
    const entry = (this.shapes[this.size++] ??= { points: [], closed: false })
    entry.closed = false
    entry.triangles = undefined
    entry.points.length = 2
    entry.points[0] = x
    entry.points[1] = y
  }
  lineTo(x: number, y: number) {
    this.shapes[this.size - 1].points.push(x, y)
  }
  closePath() {
    this.shapes[this.size - 1].closed = true
  }
}

// Positions use logical top-left screen coordinates. Both paths and text
// stay on the camera's current frame, including when turning through north.
export interface InstrumentFrame {
  width: number
  height: number
  atlas: Surface
  commands: Float32Array
}

function initial() {
  return {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    x: 0,
    y: 0,
    scale: 1,
    clip: [0, 0, 0, 0] as Rect,
    clipped: false,
    wet: undefined as
      undefined | { x: number; y: number; a: number; b: number; halfWidth: number; halfHeight: number },
    stroke: '#ffffff',
    fill: '#ffffff',
    width: 1,
    opacity: 1,
    cap: 'butt' as CanvasLineCap,
    round: false,
    font: '13px sans-serif',
    blur: 0,
  }
}
export class InstrumentStream implements InstrumentPen {
  private labels = new Labels()
  private colors = new Map<string, Color>()
  private floats = new Float32Array(commandStride * 1024)
  private used = 0
  private state = initial()
  private stack: ReturnType<typeof initial>[] = []
  private path = new Plot()
  // The shared drawing code uses one alignment, baseline and shadow color.
  textAlign: CanvasTextAlign = 'center'
  textBaseline: CanvasTextBaseline = 'middle'
  shadowColor = '#071813'
  shadowOffsetY = 0
  set lineCap(v: CanvasLineCap) {
    this.state.cap = v
  }
  set lineJoin(v: CanvasLineJoin) {
    this.state.round = v === 'round'
  }
  set fillStyle(v: string) {
    this.state.fill = v
  }
  set strokeStyle(v: string) {
    this.state.stroke = v
  }
  set lineWidth(v: number) {
    this.state.width = v
  }
  set shadowBlur(v: number) {
    this.state.blur = v
  }
  set font(v: string) {
    this.state.font = v
  }
  set globalAlpha(v: number) {
    this.state.opacity = v
  }
  get globalAlpha() {
    return this.state.opacity
  }
  save() {
    this.stack.push({ ...this.state })
  }
  restore() {
    this.state = this.stack.pop()!
  }
  setTransform(a: number, b: number, c: number, d: number, x: number, y: number) {
    Object.assign(this.state, { a, b, c, d, x, y, scale: Math.hypot(a, b) })
  }
  scale(x: number, y: number) {
    const s = this.state
    s.a *= x
    s.b *= x
    s.c *= y
    s.d *= y
    s.scale *= Math.abs(x)
  }
  translate(x: number, y: number) {
    const s = this.state
    s.x += s.a * x + s.c * y
    s.y += s.b * x + s.d * y
  }
  rotate(angle: number) {
    const s = this.state,
      { a, b, c, d } = s,
      cos = Math.cos(angle),
      sin = Math.sin(angle)
    s.a = a * cos + c * sin
    s.b = b * cos + d * sin
    s.c = c * cos - a * sin
    s.d = d * cos - b * sin
  }

  clearRect(_x: number, _y: number, width: number, height: number) {
    this.used = 0
    this.labels.begin()
    this.state.clip = [0, 0, width, height]
    this.state.clipped = false
    this.state.wet = undefined
  }
  frame(): InstrumentFrame {
    const [, , width, height] = this.state.clip
    return { width, height, atlas: this.labels.atlas, commands: this.floats.subarray(0, this.used) }
  }
  private color(css: string) {
    let paint = this.colors.get(css)
    if (!paint) {
      paint = parsePaint(css)
      this.colors.set(css, paint)
    }
    return paint
  }
  private emit(
    kind: Shape,
    color: Color,
    x: number,
    y: number,
    u: number,
    v: number,
    g = 0,
    h = 0,
    i = 0,
    j = 0,
    p = 0,
    q = 0,
    r = 0,
  ) {
    let f = this.floats
    const n = this.used
    if (n === f.length) {
      this.floats = new Float32Array(f.length * 2)
      this.floats.set(f)
      f = this.floats
    }
    f[n] = x
    f[n + 1] = y
    f[n + 2] = u
    f[n + 3] = v
    f[n + 4] = g
    f[n + 5] = h
    f[n + 6] = i
    f[n + 7] = j
    f[n + 8] = color[0]
    f[n + 9] = color[1]
    f[n + 10] = color[2]
    f[n + 11] = color[3] * this.state.opacity
    const clip = this.state.clip
    f[n + 12] = clip[0]
    f[n + 13] = clip[1]
    f[n + 14] = clip[2]
    f[n + 15] = clip[3]
    f[n + 16] = kind
    f[n + 17] = p
    f[n + 18] = q
    f[n + 19] = r
    this.used += commandStride
  }

  createPath() {
    return new Plot()
  }
  beginPath() {
    this.path.reset()
  }
  moveTo(x: number, y: number) {
    this.path.moveTo(x, y)
  }
  lineTo(x: number, y: number) {
    this.path.lineTo(x, y)
  }
  closePath() {
    this.path.closePath()
  }
  arc(x: number, y: number, r: number) {
    this.path.circle = [x, y, r]
  }
  rect(x: number, y: number, w: number, h: number) {
    this.moveTo(x, y)
    this.lineTo(x + w, y)
    this.lineTo(x + w, y + h)
    this.lineTo(x, y + h)
    this.closePath()
  }
  clip() {
    // The outer clip is the radar square. The only nested clip is the
    // rotating map boundary around the wide wetland strokes.
    const [x, y, right, , , bottom] = this.path.shapes[0].points,
      s = this.state
    if (s.clipped) {
      s.wet = {
        x: s.x,
        y: s.y,
        a: s.a / s.scale,
        b: s.b / s.scale,
        halfWidth: ((right - x) * s.scale) / 2,
        halfHeight: ((bottom - y) * s.scale) / 2,
      }
    } else {
      s.clip = [s.x + s.a * x, s.y + s.d * y, s.x + s.a * right, s.y + s.d * bottom]
      s.clipped = true
    }
  }
  private line(x: number, y: number, u: number, v: number, paint: Color, joined = false) {
    const s = this.state,
      w = s.width * s.scale
    const [l, t, r, b] = s.clip
    if (Math.max(x, u) < l - w || Math.max(y, v) < t - w || Math.min(x, u) > r + w || Math.min(y, v) > b + w)
      return
    if (s.wet) {
      const m = s.wet
      this.emit(Shape.Line, paint, x, y, u, v, m.x, m.y, m.a, m.b, w, m.halfWidth, m.halfHeight)
    } else
      this.emit(
        Shape.Line,
        paint,
        x,
        y,
        u,
        v,
        0,
        0,
        0,
        0,
        w,
        s.cap === 'round' || (s.round && joined) ? -1 : 0,
        -s.blur,
      )
  }
  private quad(x: number, y: number, w: number, h: number, fill: boolean) {
    const s = this.state
    const x0 = s.a * x + s.c * y + s.x,
      y0 = s.b * x + s.d * y + s.y
    const x1 = x0 + s.a * w,
      y1 = y0 + s.b * w,
      x2 = x0 + s.c * h,
      y2 = y0 + s.d * h
    const x3 = x1 + s.c * h,
      y3 = y1 + s.d * h
    if (fill) this.emit(Shape.Face, this.color(s.fill), x0, y0, x1, y1, x2, y2, x3, y3)
    else {
      const color = this.color(s.stroke)
      this.line(x0, y0, x1, y1, color)
      this.line(x1, y1, x3, y3, color)
      this.line(x3, y3, x2, y2, color)
      this.line(x2, y2, x0, y0, color)
    }
  }
  fillRect(x: number, y: number, w: number, h: number) {
    this.quad(x, y, w, h, true)
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    this.quad(x, y, w, h, false)
  }
  private circle([x, y, r]: [number, number, number], color: Color, width: number) {
    const s = this.state
    this.emit(
      Shape.Circle,
      color,
      s.a * x + s.c * y + s.x,
      s.b * x + s.d * y + s.y,
      r * s.scale,
      width * s.scale,
    )
  }
  stroke(path = this.path) {
    const s = this.state,
      paint = this.color(s.stroke)
    if (path.circle) this.circle(path.circle, paint, s.width)
    for (let i = 0; i < path.size; i++) {
      const { points: v, closed } = path.shapes[i]
      let x = s.a * v[0] + s.c * v[1] + s.x,
        y = s.b * v[0] + s.d * v[1] + s.y
      const startX = x,
        startY = y
      for (let k = 2; k < v.length; k += 2) {
        const u = s.a * v[k] + s.c * v[k + 1] + s.x,
          q = s.b * v[k] + s.d * v[k + 1] + s.y
        this.line(x, y, u, q, paint, v.length > 4)
        x = u
        y = q
      }
      if (closed) this.line(x, y, startX, startY, paint, true)
    }
  }
  fill(path = this.path) {
    const s = this.state,
      paint = this.color(s.fill)
    if (path.circle) this.circle(path.circle, paint, 0)
    const [left, top, right, bottom] = s.clip
    for (let index = 0; index < path.size; index++) {
      const shape = path.shapes[index],
        v = shape.points
      if (v.length === 6) shape.triangles = triangle
      // Triangulate each static roof just once, including concave sections.
      if (!shape.triangles) {
        const points = []
        for (let j = 0; j < v.length; j += 2) points.push(new Vector2(v[j], v[j + 1]))
        shape.triangles = ShapeUtils.triangulateShape(points, [])
      }
      for (const tri of shape.triangles) {
        const a = 2 * tri[0],
          b = 2 * tri[1],
          c = 2 * tri[2]
        const x = s.a * v[a] + s.c * v[a + 1] + s.x,
          y = s.b * v[a] + s.d * v[a + 1] + s.y
        const u = s.a * v[b] + s.c * v[b + 1] + s.x,
          q = s.b * v[b] + s.d * v[b + 1] + s.y
        const i = s.a * v[c] + s.c * v[c + 1] + s.x,
          j = s.b * v[c] + s.d * v[c + 1] + s.y
        if (
          Math.max(x, u, i) < left ||
          Math.min(x, u, i) > right ||
          Math.max(y, q, j) < top ||
          Math.min(y, q, j) > bottom
        )
          continue
        this.emit(Shape.Face, paint, x, y, u, q, i, j, i, j)
      }
    }
  }
  // All labels have an outline and fill. Cache the two paints as one tile.
  strokeText() {}
  fillText(text: string, x: number, y: number) {
    const s = this.state
    const label = this.labels.get(text, s.font, s.fill, s.stroke, s.width)
    if (!label) return
    const { width, height } = label
    this.emit(
      Shape.Label,
      white,
      Math.round(s.a * x + s.c * y + s.x - width / 2),
      Math.round(s.b * x + s.d * y + s.y - height / 2),
      width,
      height,
      label.x,
      label.y,
    )
  }
}
