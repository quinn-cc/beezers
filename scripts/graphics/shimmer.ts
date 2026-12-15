import type * as THREE from 'three'

// A repeatable subpixel pan of a frozen view. Four phases per pixel let
// us measure detail above the display's sampling limit. The reference is
// a windowed-sinc low pass of this same scene at the finer spacing.
// Readbacks live here only, never in the game loop.
export function shimmer(
  gl: WebGL2RenderingContext,
  camera: THREE.PerspectiveCamera,
  draw: (dt: number) => void,
) {
  const w = gl.drawingBufferWidth,
    h = gl.drawingBufferHeight
  const bytes = new Uint8Array(w * h * 4)
  function phase(x: number, y: number) {
    camera.setViewOffset(w, h, x, y, w, h)
    draw(0)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    const out = new Float32Array(w * h)
    for (let i = 0; i < out.length; i++)
      out[i] = (bytes[4 * i] * 54 + bytes[4 * i + 1] * 183 + bytes[4 * i + 2] * 19) / 256
    return out
  }
  const sinc = (x: number) => (x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1)
  const weights = Array.from({ length: 23 }, (_, i) => sinc((i - 11) / 4) * sinc((i - 11) / 12))
  const scale = 1 / weights.reduce((a, b) => a + b)
  const round = (v: number) => +v.toFixed(3)
  const center = phase(0, 0)
  const repeat = phase(0, 0)
  const staticRms = round(Math.sqrt(repeat.reduce((s, v, i) => s + (v - center[i]) ** 2, 0) / center.length))
  const sweep = (vertical: boolean) => {
    const images = [repeat]
    const stride = vertical ? -w : 1
    for (let i = 1; i < 4; i++) images.push(phase(vertical ? 0 : i / 4, vertical ? i / 4 : 0))
    const taps = weights.map((weight, i) => ({
      row: images[(i - 11) & 3],
      offset: Math.floor((i - 11) / 4) * stride,
      weight: weight * scale,
    }))
    const band = (low: number, high: number) => {
      let sum = 0,
        contrast = 0,
        outliers = 0,
        pixels = 0
      // WebGL starts at the bottom. Ignore the viewport boundary.
      for (let y = Math.max(4, Math.floor(low * h)); y < Math.min(h - 4, high * h); y += 2)
        for (let x = 4 + (y & 2) / 2; x < w - 4; x += 2) {
          const idx = y * w + x
          let reference = 0
          for (const t of taps) reference += t.weight * t.row[idx + t.offset]
          const residue = repeat[idx] - reference
          sum += residue * residue
          contrast += (repeat[idx] - repeat[idx + 3 * stride]) ** 2
          outliers += Number(Math.abs(residue) > 5)
          pixels++
        }
      return {
        rms: round(Math.sqrt(sum / pixels)),
        contrast: round(Math.sqrt(contrast / pixels)),
        outliers: round((100 * outliers) / pixels),
      }
    }
    return { near: band(0, 0.25), middle: band(0.25, 0.46), horizon: band(0.46, 0.68), upper: band(0.68, 1) }
  }
  try {
    return { staticRms, horizontal: sweep(false), vertical: sweep(true) }
  } finally {
    camera.clearViewOffset()
  }
}
