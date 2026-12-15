// Each socket gets a separate message channel. Only game API requests are
// routed to the worker. All artwork remains ordinary cacheable Site assets.
const pool = new Set()
export let shared = false
let worker
function channel(path) {
  if (!worker) {
    try {
      worker = new SharedWorker(HOST_SCRIPT, { name: HOST_SCRIPT }).port
      worker.start()
      shared = true
    } catch {
      worker = new Worker(HOST_SCRIPT)
    }
  }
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
    this.port = channel('/arena')
    pool.add(this)
    this.port.onmessage = ({ data }) => {
      if (data === null) return this.close()
      if (data.ready) {
        this.readyState = 1
        this.onopen?.()
        return
      }
      if (data.ping !== undefined) {
        this.port.postMessage({ pong: data.ping })
        return
      }
      this.onmessage?.({ data })
    }
    this.port.onmessageerror = () => this.close()
  }
  send(text) {
    if (this.readyState === 1) this.port.postMessage(text)
  }
  close() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.port.postMessage(null)
    this.port.close()
    pool.delete(this)
    this.onclose?.()
  }
}
window.addEventListener('pagehide', () => {
  for (const peer of pool) peer.close()
})
