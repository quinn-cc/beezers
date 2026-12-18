import { readSync } from 'node:fs'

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
