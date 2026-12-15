import * as THREE from 'three'

const stripBytes = 2 * 1024 * 1024

// When the GPU is behind, another large texSubImage2D can exhaust the
// browser's transfer buffers and stall the render thread. Submit at most
// two pending strips, without limiting gameplay frames or waiting on a fence.
export class SkyTransfer {
  private row = 0
  private offset = new THREE.Vector2()
  private gl?: WebGL2RenderingContext
  private fences: WebGLSync[] = []

  constructor(readonly map: THREE.DataTexture) {}

  advance(renderer: THREE.WebGLRenderer) {
    const gl = (this.gl ??= renderer.getContext() as WebGL2RenderingContext)
    if (gl.isContextLost()) return false
    while (this.fences.length) {
      if (gl.clientWaitSync(this.fences[0], 0, 0) === gl.TIMEOUT_EXPIRED) break
      gl.deleteSync(this.fences.shift()!)
    }
    if (this.fences.length >= 2) return false

    const { map, row } = this
    const { width, height, data } = map.image
    if (row === 0) {
      // These are complete, tightly packed rows. Seed Three's unpack state
      // before the copy to avoid five synchronous getParameter calls.
      const state = renderer.state
      state.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
      state.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0)
      state.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0)
      state.pixelStorei(gl.UNPACK_SKIP_ROWS, 0)
      state.pixelStorei(gl.UNPACK_SKIP_IMAGES, 0)
      map.source.dataReady = false
      map.mipmapsAutoUpdate = false
      renderer.initTexture(map)
    }
    const count = Math.min(Math.max(1, Math.floor(stripBytes / (width * 4))), height - row)
    const last = row + count === height
    const pixels = (data as Uint8Array).subarray(row * width * 4, (row + count) * width * 4)
    const strip = new THREE.DataTexture(pixels, width, count)
    map.mipmapsAutoUpdate = last
    renderer.copyTextureToTexture(strip, map, null, this.offset.set(0, row))
    this.row += count
    if (last) {
      map.source.dataReady = true
      this.clearFences()
    } else {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      if (fence) this.fences.push(fence)
    }
    return last
  }

  private clearFences() {
    if (this.gl && !this.gl.isContextLost()) {
      for (const fence of this.fences) this.gl.deleteSync(fence)
    }
    this.fences.length = 0
    this.gl = undefined
  }

  // Release the partial texture on a map switch or WebGL reset. The original
  // pixel data is still available for a fresh upload on a restored context.
  reset() {
    this.clearFences()
    this.map.dispose()
    this.row = 0
  }
}
