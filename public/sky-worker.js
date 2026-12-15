// Decode and convert the panorama to texture-ready RGBA away from the
// render thread. Returning a transferred buffer avoids a second pixel copy.
self.onmessage = async ({ data, ports }) => {
  const reply = ports[0] ?? self
  let bitmap
  try {
    bitmap = await createImageBitmap(data, { colorSpaceConversion: 'none' })
    const { width, height } = bitmap
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.translate(0, height)
    context.scale(1, -1)
    context.drawImage(bitmap, 0, 0)
    const pixels = context.getImageData(0, 0, width, height).data.buffer
    canvas.width = 1
    canvas.height = 1
    reply.postMessage({ width, height, pixels }, [pixels])
  } catch {
    reply.postMessage(null)
  } finally {
    bitmap?.close()
    ports[0]?.close()
  }
}
