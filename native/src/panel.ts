import { createServer, type Server } from 'node:http'
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { type Writable, type Readable } from 'node:stream'
import { mkdtempSync, rmSync } from 'node:fs'
import { nativeLan } from './lan.js'
import { issuePath } from '../../src/shared/issues.js'
import { forwardIssue } from './issue-bridge.js'
import { lanPath, publicArena } from '../../src/shared/lan.js'
import { openGarageSite, signIn } from './signin.js'
import { portablePanel } from './portable-panel.js'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { closeSync, openSync, ftruncateSync, unlinkSync } from 'node:fs'
import { panelRaster, readPanel, type PanelImage, type Surface } from './panel-surface.js'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { assets, home } from './platform.js'
import { codeOf, type InputEvent } from './controls.js'
import { gpu, emptySurface, type GraphicsInfo } from './gpu.js'
import type { FromView, ToView, Bounds } from './ipc.js'
import { serveMods, limitedData } from './mods.js'
import type { Endpoint } from './network.js'

const entry = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="game-server"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Beezers</title><link rel="stylesheet" href="/view.css"></head>
<body><div id="ui"></div><script src="/view.js"></script></body></html>`
const policy =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// Only locally built, immutable interface files are executable. The game
// server supplies data, including when connecting to a remote match.
async function localPage(endpoint: Endpoint) {
  const token = '/' + randomUUID()
  const files = new Map([
    [token, ['text/html', Buffer.from(entry)] as const],
    ['/view.js', ['text/javascript', await readFile(resolve(home, 'view.js'))] as const],
    ['/view.css', ['text/css', await readFile(resolve(home, 'view.css'))] as const],
    ['/beezers.svg', ['image/svg+xml', await readFile(resolve(assets, 'beezers.svg'))] as const],
  ])
  let host = ''
  const server = createServer(async (req, res) => {
    const path = req.url ?? ''
    const directory =
      req.headers['x-beezers-public'] === '1' &&
      req.headers['x-beezers-view'] === token &&
      req.method === 'GET'
    if (req.headers.host === host && path.startsWith('/api/mods'))
      return serveMods(req, res, directory ? publicArena : endpoint.url, host, token)
    if (req.headers.host === host && path === lanPath) return nativeLan(req, res, endpoint, host, token)
    if (path === issuePath) return forwardIssue(req, res, host, token)
    if (path.startsWith('/api/garage-site/')) return openGarageSite(req, res, host, token, gpu.openGarage)
    if (req.headers.host === host && path.startsWith('/api/account/'))
      return signIn(req, res, endpoint, host, token)
    if (req.method !== 'GET' || req.headers.host !== host) {
      res.writeHead(403).end()
      return
    }
    const file = files.get(path)
    res.setHeader('Content-Security-Policy', policy)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    if (file) {
      res.writeHead(200, { 'Content-Type': file[0] + ';charset=utf-8' }).end(file[1])
    } else if (/^\/api\/mod-notes\/[a-f0-9]{64}$/.test(path) && directory) {
      try {
        const result = await fetch(publicArena + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        })
        if (!result.ok || !result.headers.get('content-type')?.startsWith('application/json'))
          throw Error('No notes')
        const notes = await limitedData(result, 192 * 1024 + 256)
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(notes)
      } catch {
        res.writeHead(404).end()
      }
    } else if (
      /^\/api\/mod-art\/[a-f0-9]{64}(?:\/[1-3])?$/.test(path) &&
      req.headers['sec-fetch-site'] === 'same-origin'
    ) {
      try {
        const result = await fetch(publicArena + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(6000),
        })
        if (!result.ok || result.headers.get('content-type') !== 'image/png') throw Error('No cover')
        const image = await limitedData(result, 3 * 1024 * 1024)
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(image)
      } catch {
        res.writeHead(404).end()
      }
    } else if (path === '/art/apocalypse.webp' || /^\/art\/mods\/[a-z][a-z0-9-]{0,31}\.webp$/.test(path)) {
      try {
        const image = await readFile(resolve(assets, path.slice(1)))
        res.writeHead(200, { 'Content-Type': 'image/webp' }).end(image)
      } catch {
        res.writeHead(404).end()
      }
    } else if (/^\/(health|api\/rooms(\/[A-Za-z0-9]{1,12})?)$/.test(path)) {
      try {
        const base = directory && path === '/api/rooms' ? publicArena : endpoint.url
        const response = await fetch(base + path, {
          redirect: 'error',
          signal: AbortSignal.timeout(4200),
        })
        res
          .writeHead(response.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(JSON.stringify(JSON.parse((await limitedData(response, 1024 * 1024)).toString('utf8'))))
      } catch {
        res.writeHead(503).end()
      }
    } else res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('No local interface address')
  host = '127.0.0.1:' + addr.port
  return { server, url: 'http://' + host + token }
}
const names: Record<string, string> = {
  Enter: 'Return',
  Escape: 'Escape',
  Tab: 'Tab',
  Backspace: 'BackSpace',
  Space: 'space',
  Minus: 'minus',
  Equal: 'equal',
  BracketLeft: 'bracketleft',
  BracketRight: 'bracketright',
  Backslash: 'backslash',
  Semicolon: 'semicolon',
  Quote: 'apostrophe',
  Backquote: 'grave',
  Comma: 'comma',
  Period: 'period',
  Slash: 'slash',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  PageUp: 'Page_Up',
  PageDown: 'Page_Down',
  ShiftLeft: 'Shift_L',
  ShiftRight: 'Shift_R',
  ControlLeft: 'Control_L',
  ControlRight: 'Control_R',
  NumpadEnter: 'KP_Enter',
  NumpadAdd: 'KP_Add',
  NumpadSubtract: 'KP_Subtract',
  NumpadDivide: 'KP_Divide',
  NumpadMultiply: 'KP_Multiply',
  NumpadDecimal: 'KP_Decimal',
}
function keyName(scan: number) {
  const k = codeOf(scan)
  if (k.startsWith('Key')) return k.slice(3).toLowerCase()
  if (k.startsWith('Digit')) return k.slice(5)
  if (/^Numpad\d$/.test(k)) return 'KP_' + k.slice(6)
  return names[k] ?? k
}
type Viewport = Pick<GraphicsInfo, 'width' | 'height' | 'displayScale'>
let version = 0
export class PanelHost {
  private child?: ChildProcess
  private output?: Writable
  private temp?: string
  private http?: Server
  private fd = -1
  private closed = false
  private readonly gtk = process.platform === 'linux' && !process.env.BEEZERS_PANEL_RUNTIME
  private zoom = 1
  private viewport?: Viewport
  private inMatch = false
  private w = 0
  private h = 0
  private pending?: PanelImage & { field: boolean }
  private surface?: Surface
  private field = false
  showingField = false
  turntable = false
  paintId = 0
  private input: Bounds[] = []
  private over = false
  private grabbed = false
  private failure = ''
  pixelRatio?: number
  get ready() {
    return this.pixelRatio !== undefined
  }
  painted = false
  readonly messages: FromView[] = []
  async open(endpoint: Endpoint, info: GraphicsInfo) {
    const { server, url } = await localPage(endpoint)
    this.http = server
    this.viewport = { width: info.width, height: info.height, displayScale: info.displayScale }
    const { width, height, zoom } = panelRaster(info.width, info.height, info.displayScale)
    this.zoom = zoom
    this.w = width
    this.h = height
    let child: ChildProcess
    let input: Readable
    if (!this.gtk) {
      this.temp = mkdtempSync(resolve(tmpdir(), 'bee-'))
      this.fd = openSync(resolve(this.temp, 'pixels'), 'wx+', 0o600)
      const portable = await portablePanel(home, this.temp, url, this.w, this.h, zoom)
      child = portable.child
      this.output = input = portable.stream
    } else {
      // Hand GTK one private surface with no filesystem name.
      const file = resolve(tmpdir(), 'beezers-' + randomUUID())
      this.fd = openSync(file, 'wx+', 0o600)
      unlinkSync(file)
      ftruncateSync(this.fd, 8192 * 8192 * 4)
      child = spawn(resolve(home, 'beezers-ui'), [url, String(this.w), String(this.h), String(zoom)], {
        env: {
          ...process.env,
          GDK_SCALE: '1',
          GDK_DPI_SCALE: '1',
          ...(info.driver ? { GDK_BACKEND: info.driver } : {}),
        },
        stdio: ['pipe', 'pipe', 'pipe', this.fd],
      })
      input = child.stdout!
      this.output = child.stdin!
      createInterface({ input: child.stderr! }).on('line', (s) => {
        if (s.trim() && !this.closed) console.error('UI ' + s.slice(0, 500))
      })
    }
    this.child = child
    this.output.on('error', () => {
      if (!this.closed) this.failure = 'The interface input pipe closed.'
    })
    child.on('error', (err) => (this.failure = err.message))
    child.on('close', (code, signal) => {
      if (!this.closed)
        this.failure =
          'Interface unavailable (' +
          (code ?? signal) +
          '). ' +
          (this.temp ? 'Reinstall Beezers to restore the interface files.' : 'Check WebKitGTK 4.1 and GTK 3.')
    })
    createInterface({ input }).on('line', (s) => {
      try {
        const message = JSON.parse(s)
        switch (message.type) {
          case 'surface':
            // Associate the layout with its painted image. The game can
            // enter a menu several frames before that image arrives.
            this.pending = { ...message, field: this.field }
            this.paintId = ++version
            return
          case 'ready':
            this.pixelRatio = message.pixelRatio
            break
          case 'painted':
            this.painted = true
            return
          case 'cursor':
            this.turntable = message.turntable
            gpu.cursor(message.cursor)
            return
          case 'layout':
            this.input = message.boxes
            this.field = message.field
            return
          case 'terminated':
            this.failure = 'The interface process exited.'
            return
          case 'failure':
            console.error('UI ' + String(message.message).slice(0, 500))
            return
        }
        this.messages.push(message)
      } catch {
        this.failure = 'Invalid message from the interface.'
      }
    })
  }
  private write(line: string) {
    if (!this.closed && this.output?.writable) this.output.write(line + '\n')
  }
  send(msg: ToView) {
    if (!this.ready) return
    if (msg.type === 'begin' || msg.type === 'lobby') {
      this.inMatch = msg.type === 'begin'
      if (this.viewport) this.updateSize(this.viewport)
    }
    this.write('J' + JSON.stringify(msg))
  }
  get busy() {
    return (this.output?.writableLength ?? 0) > 128 * 1024
  }
  resize({ width, height, displayScale }: Viewport) {
    const last = this.viewport
    if (!last || (width === last.width && height === last.height && displayScale === last.displayScale))
      return
    this.viewport = { width, height, displayScale }
    this.updateSize(this.viewport)
  }
  private updateSize({ width, height, displayScale }: Viewport) {
    const { width: w, height: h, zoom } = panelRaster(width, height, this.inMatch ? 'hud' : displayScale)
    if (w === this.w && h === this.h && zoom === this.zoom) return
    this.zoom = zoom
    this.w = w
    this.h = h
    this.write('V' + w + ' ' + h + ' ' + zoom)
  }
  frame() {
    if (this.failure) throw Error(this.failure)
    if (!this.pending) return this.surface ?? emptySurface
    this.surface = readPanel(this.fd, this.pending, this.surface, this.paintId)
    this.showingField = this.pending.field
    this.pending = undefined
    this.write('A')
    return this.surface
  }

  event(e: InputEvent, menu: boolean) {
    if (e.type === 'blur' || e.type === 'focus') {
      this.grabbed = this.over = false
      this.write(e.type === 'focus' ? 'F1' : 'F0')
      return false
    }
    if (e.type === 'down' || e.type === 'up') {
      if (!menu) return false
      const key = keyName(e.code)
      const mod =
        Number(!!(e.mod & 3)) | (e.mod & 192 ? 4 : 0) | (e.mod & 768 ? 8 : 0) | (e.mod & 8192 ? 2 : 0)
      if (key) this.write((e.type === 'down' ? 'K' : 'U') + key + ' ' + mod)
      return true
    }
    if (e.type === 'wheel') {
      const { clientX: x, clientY: y, scrollX: dx, scrollY: dy } = e
      const captured =
        menu ||
        this.grabbed ||
        this.input.some(([left, top, right, bottom]) => x >= left && x < right && y >= top && y < bottom)
      if (captured && (dx || dy)) this.send({ type: 'wheel', x, y, dx, dy })
      return captured
    }
    if ('x' in e) {
      const over = this.input.some(
        ([left, top, right, bottom]) => e.x >= left && e.x < right && e.y >= top && e.y < bottom,
      )
      const capture = menu || over || this.grabbed
      if (capture || this.over)
        this.write(
          (e.type === 'move' ? 'M' : e.type === 'press' ? 'P' : 'R') + e.x + ' ' + e.y + ' ' + e.button,
        )
      this.over = over
      if (e.type === 'press' && capture) this.grabbed = true
      if (e.type === 'release') {
        const handled = this.grabbed
        this.grabbed = false
        return handled || menu
      }
      return capture
    }
    return menu
  }
  async close() {
    if (this.closed) return
    this.write('X')
    this.closed = true
    this.http?.close()
    this.http?.closeAllConnections()
    if (this.child && this.child.pid && this.child.exitCode === null && !this.child.signalCode) {
      const timeout = setTimeout(() => this.child?.kill(), 1400)
      await once(this.child, 'exit').catch(() => {})
      clearTimeout(timeout)
    }
    this.output?.destroy()
    if (this.fd !== -1) closeSync(this.fd)
    if (this.temp) rmSync(this.temp, { recursive: true, force: true, maxRetries: 4 })
  }
}
