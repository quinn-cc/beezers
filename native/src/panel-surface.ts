import { readSync } from 'node:fs'

// Keep the existing HUD layout and its relationship to the radar in a match.
export function panelSize(width: number, height: number) {
  const scale = Math.max(1, Math.min(width / 1600, height / 900), height / 1000, width / 3200)
  return {
    width: Math.max(1, Math.round(width / scale)),
    height: Math.max(1, Math.round(height / scale)),
  }
}

// Paint text at exact drawable dimensions, including odd window sizes.
// Bound software painting and uploads to a 4K pixel budget on larger screens.
export function panelRaster(width: number, height: number, scale: number | 'hud' = 1) {
  // The lobby uses the actual window density. Inferring it from resolution
  // alone magnifies the entire menu on large desktop monitors.
  if (scale === 'hud') {
    const size = panelSize(width, height)
    scale = Math.min(width / size.width, height / size.height)
  }
  const ratio = Math.min(1, Math.sqrt((3840 * 2160) / (width * height)))
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    zoom: Math.max(1, ratio * scale),
  }
}

export interface Surface {
  pixels: Uint8Array | Uint8ClampedArray
  width: number
  height: number
  serial: number
}

export interface PanelImage {
  width: number
  height: number
  firstRow?: number
  endRow?: number
}

// GTK publishes the union of damage since the last acknowledgement. Other
// hosts publish full images. The shared file stays immutable until we reply.
export function readPanel(
  fd: number,
  image: PanelImage,
  previous: Surface | undefined,
  serial: number,
): Surface {
  const { width, height, firstRow = 0, endRow = height } = image
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 8192 ||
    height > 8192 ||
    !Number.isInteger(firstRow) ||
    !Number.isInteger(endRow) ||
    firstRow < 0 ||
    firstRow >= endRow ||
    endRow > height
  )
    throw Error('Invalid UI frame dimensions')
  const stride = width * 4
  const same = width === previous?.width && height === previous.height
  const pixels = same ? previous.pixels : new Uint8Array(stride * height)
  const end = (same ? endRow : height) * stride
  for (let i = same ? firstRow * stride : 0; i < end;) {
    const used = readSync(fd, pixels, i, end - i, i)
    if (!used) throw Error('UI surface incomplete')
    i += used
  }
  return { width, height, pixels, serial }
}
