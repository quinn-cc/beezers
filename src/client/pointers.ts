/** Original pixel artwork shared by the web canvas and SDL hardware cursor.
 *  The first two bytes are the hotspot. The remaining cells are RGBA8. */
export const cursorSize = 27
export const cursorNames = ['aim', 'pressed', 'hover', 'pointing', 'grab', 'grabbing'] as const
export type CursorName = (typeof cursorNames)[number]
const ink = [9, 26, 29],
  ivory = [255, 251, 227],
  gold = [255, 189, 54],
  bronze = [201, 108, 24],
  shade = [181, 182, 151]
export function pointerImage(kind: CursorName) {
  const n = cursorSize
  const bytes = new Uint8Array(2 + 4 * n * n)
  const hover = kind === 'hover' || kind === 'pointing'
  const aim = kind === 'aim' || kind === 'pressed'
  const down = kind === 'pressed' || kind === 'pointing' || kind === 'grabbing'
  const x = (bytes[0] = hover ? 10 : 13),
    y = (bytes[1] = hover ? 5 : aim ? 13 : 14)
  const put = (u: number, v: number, color: number[]) => {
    if (u < 0 || v < 0 || u >= n || v >= n) return
    const at = 2 + (v * n + u) * 4
    bytes.set(color, at)
    bytes[at + 3] = 255
  }
  function rect(l: number, t: number, r: number, b: number, color: number[], cut = 0) {
    for (let v = t; v <= b; v++)
      for (let u = l; u <= r; u++)
        if (Math.min(u - l, r - u) + Math.min(v - t, b - v) >= cut) put(u, v, color)
  }
  function diamond(radius: number, color: number[]) {
    for (let v = -radius; v <= radius; v++) {
      const span = radius - Math.abs(v)
      rect(x - span, y + v, x + span, y + v, color)
    }
  }
  if (aim) {
    diamond(2, ink)
    diamond(1, gold)
    const start = down ? 3 : 5
    for (const sign of [-1, 1]) {
      const d = sign * start
      for (let i = -1; i <= 6; i++)
        for (let j = -2; j <= 2; j++) {
          const color = i < 0 || i > 5 || Math.abs(j) > 1 ? ink : down ? gold : ivory
          put(x + d + i * sign, y + j, color)
          put(x + j, y + d + i * sign, color)
        }
    }
    return bytes
  }
  // Finger plates share an outline with the palm at the lower joint.
  const finger = (left: number, top: number, length: number) => {
    rect(left, top, left + 4, top + length, ink, 1)
    rect(left + 1, top + 1, left + 3, top + length - 1, down ? gold : ivory)
    rect(left + 3, top + 2, left + 3, top + length - 1, down ? bronze : shade)
  }
  const left = hover ? 7 : 5
  const right = left + 16
  rect(left, 11, right, 22, ink, 3)
  rect(left + 1, 12, right - 1, 21, ivory, 3)
  if (hover) {
    finger(8, 5, 11)
    finger(12, 10, 6)
    finger(16, 11, 6)
    finger(20, 13, 5)
  } else if (down) {
    finger(5, 7, 6)
    finger(9, 6, 6)
    finger(13, 6, 6)
    finger(17, 8, 6)
  } else {
    finger(5, 4, 10)
    finger(9, 1, 12)
    finger(13, 2, 11)
    finger(17, 5, 9)
  }
  // Separate the thumb from the forefinger, then taper into the gauntlet.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < 8; i++) {
      const l = left - 4 + i
      const t = (hover ? 12 : down ? 11 : 10) + i
      if (!pass) rect(l, t, l + 4, t + 4, ink, 1)
      else rect(l + 1, t + 1, l + 3, t + 3, down ? gold : ivory)
    }
  rect(left + 3, 16, right - 2, 21, ivory, 1)
  rect(left + 4, 21, right - 3, 25, ink, 1)
  rect(left + 5, 22, right - 4, 24, gold)
  rect(left + 5, 24, right - 4, 24, bronze)
  put(left + 6, 23, ink)
  put(right - 5, 23, ink)
  if (hover) {
    const d = down ? 4 : 5
    for (const side of [-1, 1]) {
      const a = x + side * (d + 1)
      rect(a - 2, y - 1, a + 2, y + 1, ink)
      rect(a - 1, y, a + 1, y, down ? gold : ivory)
    }
    rect(x - 1, 0, x + 1, 2, ink)
    put(x, 1, down ? gold : ivory)
    diamond(2, ink)
    diamond(1, gold)
  } else {
    diamond(2, ink)
    diamond(1, gold)
    for (const sign of [-1, 1]) {
      const a = x + sign * (down ? 4 : 5)
      rect(a - 1, y - 1, a + 1, y + 1, ink)
      put(a, y, down ? gold : ivory)
    }
    rect(x - 1, y + 3, x + 1, y + 5, ink)
    put(x, y + 4, down ? gold : ivory)
  }
  return bytes
}

export function installPointers() {
  if (!matchMedia('(any-pointer: fine)').matches) return
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = cursorSize
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  for (const name of cursorNames) {
    const data = pointerImage(name)
    const raw = ctx.createImageData(cursorSize, cursorSize)
    raw.data.set(data.subarray(2))
    ctx.putImageData(raw, 0, 0)
    const fallback =
      name === 'aim' || name === 'pressed'
        ? 'crosshair'
        : name === 'hover' || name === 'pointing'
          ? 'pointer'
          : name
    document.documentElement.style.setProperty(
      '--cursor-' + name,
      'url("' + canvas.toDataURL() + '") ' + data[0] + ' ' + data[1] + ', ' + fallback,
    )
  }
}
