import { ScreenPass } from '../../src/client/render/gpu/pass.js'

// Only in the graphics lab. Split one frame's elapsed GPU time into
// consecutive (never nested) queries. Never read back a pending result.
export function passTimers(
  gl: WebGL2RenderingContext,
  ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number },
) {
  const frames: [string, WebGLQuery][][] = []
  let running = false
  const end = () => {
    if (running) gl.endQuery(ext.TIME_ELAPSED_EXT)
    running = false
  }
  function start(label: string) {
    end()
    const query = gl.createQuery()
    if (!query) throw Error('GPU query allocation failed')
    frames.at(-1)!.push([label, query])
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    running = true
  }
  const previous = ScreenPass.prototype.draw
  ScreenPass.prototype.draw = function (renderer, target) {
    if (running) start(this.material.name)
    return previous.call(this, renderer, target)
  }
  return {
    begin() {
      frames.push([])
      start('Scene')
    },
    end,
    detach() {
      end()
      ScreenPass.prototype.draw = previous
    },
    results() {
      const data: Record<string, number>[] = []
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT)
      for (const frame of frames) {
        const values: Record<string, number> = {}
        let ok = !disjoint
        for (const [label, query] of frame) {
          if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) ok = false
          if (ok) values[label] = (values[label] ?? 0) + gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6
          gl.deleteQuery(query)
        }
        if (ok) data.push(values)
      }
      return data
    },
  }
}
