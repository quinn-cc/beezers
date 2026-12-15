// Each socket gets a separate message channel. Only game API requests are
// routed to the worker. All artwork remains ordinary cacheable Site assets.
const pool = new Set()
export let shared = false
let worker
let serial = 0
function channel(path, port) {
  if (!worker) {
    try {
      worker = new SharedWorker(HOST_SCRIPT, { name: HOST_SCRIPT }).port
      worker.start()
      shared = true
    } catch {
      const host = new Worker(HOST_SCRIPT)
      worker = host
      // A crashed local host should fail immediately, even if we allow
      // slow first-time WebGL compilation to take much longer than a join.
      host.onerror = () => {
        if (worker !== host) return
        for (const peer of pool) peer.close('The offline game stopped. Please reload and try again.')
        host.terminate()
        worker = undefined
      }
    }
  }
  if (port) return worker.postMessage(path, [port])
  const wire = new MessageChannel()
  worker.postMessage(path, [wire.port2])
  return wire.port1
}
export function arenaData(path, options) {
  if (path.startsWith('/api/sounds')) return fetch(path, options)
  if (!path.startsWith('/api/') && path !== '/health') return fetch(path, options)
  return new Promise((resolve, reject) => {
    let port = channel(path)
    const abort = () => {
      close()
      reject(new DOMException('Room request stopped', 'AbortError'))
    }
    const close = () => {
      port.close()
      clearTimeout(timer)
      options?.signal?.removeEventListener('abort', abort)
    }
    const timer = setTimeout(abort, 10500)
    if (options?.signal?.aborted) return abort()
    options?.signal?.addEventListener('abort', abort, { once: true })
    port.onmessage = ({ data }) => {
      close()
      resolve(Response.json(data.value, { status: data.status }))
    }
    port.onmessageerror = abort
  })
}
export class ArenaSocket {
  readyState = 0
  bufferedAmount = 0
  constructor() {
    const wire = new MessageChannel()
    this.port = wire.port1
    this.peer = wire.port2
    this.id = ++serial
    this.waitForView = !!document.querySelector('meta[name="beezers-phone"]')
    pool.add(this)
    // No host slot is needed until the first send. The join travels with
    // its return port so a busy WebView cannot delay it between two tasks.
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.onopen?.()
    })
    this.port.onmessage = ({ data }) => {
      if (data === null || data.closed) return this.close(data?.reason)
      if (data.ping !== undefined) {
        this.send({ pong: data.ping })
        return
      }
      this.onmessage?.({ data })
      if (this.waitForView && typeof data === 'string' && JSON.parse(data).op === 'welcome') {
        this.waitForView = false
        // A cold mobile WebGL pipeline may need several seconds before
        // the first cockpit image. Start the countdown after it can paint.
        requestAnimationFrame(() => requestAnimationFrame(() => this.send({ painted: true })))
      }
    }
    this.port.onmessageerror = () => this.close()
  }
  send(text) {
    if (this.readyState !== 1) return
    if (this.peer) {
      channel({ path: '/arena', id: this.id, first: text, waitForView: this.waitForView }, this.peer)
      this.peer = undefined
    } else worker.postMessage({ id: this.id, packet: text })
  }
  close(reason) {
    if (this.readyState === 3) return
    this.readyState = 3
    if (this.peer) this.peer.close()
    else worker.postMessage({ id: this.id, packet: null })
    this.port.close()
    pool.delete(this)
    this.onclose?.({ reason })
  }
}
window.addEventListener('pagehide', () => {
  for (const peer of pool) peer.close()
})
