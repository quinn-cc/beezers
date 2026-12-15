// Keep at most one timer outstanding. Only diagnostics request the extension.
// A result normally arrives several animation frames after the draw. Never
// wait for one, and throw it away if the GPU clock was interrupted.
interface TimerExtension {
  TIME_ELAPSED_EXT: number
  GPU_DISJOINT_EXT: number
}
export class SceneTimer {
  private ext?: TimerExtension | null
  private query?: WebGLQuery
  private after = 0
  private started = false
  constructor(private gl: WebGL2RenderingContext) {}
  begin(now: number): number | undefined {
    if (now < this.after || this.started) return
    const gl = this.gl
    if (this.ext === undefined) this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const ext = this.ext
    if (!ext) return
    this.after = now + 105
    let ms: number | undefined
    if (this.query) {
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        const ns = gl.getQueryParameter(this.query, gl.QUERY_RESULT)
        if (Number.isFinite(ns) && ns > 0) ms = ns / 1e6
      }
      gl.deleteQuery(this.query)
      this.query = undefined
    }
    const query = gl.createQuery()
    if (query) {
      this.query = query
      this.started = true
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    }
    return ms
  }
  end() {
    if (!this.started || !this.ext) return
    this.started = false
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
  }
  reset(lost = false) {
    if (!lost && this.query) {
      this.end()
      this.gl.deleteQuery(this.query)
    }
    this.after = 0
    this.started = false
    this.query = this.ext = undefined
  }
}
