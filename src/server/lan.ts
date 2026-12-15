import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { isIPv4, type Socket } from 'node:net'
import { z } from 'zod'
import { advertise, discoverLan, interfaces, type Link } from './beacon.js'
import { localHost, type LanStatus } from '../shared/lan.js'

export type LanOptions = {
  announce?: boolean
  label?: string
  links?: () => Link[]
  multicastPort?: number
  disableSharing?: boolean
}
const schema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('status') }),
  z.strictObject({ kind: z.literal('scan') }),
  z.strictObject({ kind: z.literal('stop') }),
  z.strictObject({ kind: z.literal('share'), address: z.string().max(15) }),
])
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 512) throw Error()
    chunks.push(chunk)
  }
  return schema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}
function reply(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(data))
}
function bind(server: Server, port: number, ip: string) {
  return new Promise<number>((resolve, reject) => {
    const fail = (e: Error) => reject(e)
    server.once('error', fail)
    server.listen(port, ip, () => {
      server.off('error', fail)
      const result = server.address()
      if (!result || typeof result === 'string') reject(Error('No IPv4 address.'))
      else resolve(result.port)
    })
  })
}
export class LanHost {
  private bridge?: Server
  private beacon?: Awaited<ReturnType<typeof advertise>>
  private sockets = new Set<Socket>()
  private addresses: string[] = []
  private links: () => Link[]
  private fixed = false
  private port = 0
  private note?: string
  private transition?: Promise<void>
  private scanAt = 0
  private closing = false
  constructor(
    private server: Server,
    private stats: () => { rooms: number; players: number },
    private config: LanOptions = {},
  ) {
    this.links = config.links ?? interfaces
  }
  private async publish(links: Link[], port: number) {
    this.addresses = links.map((l) => 'http://' + l.address + ':' + port)
    try {
      this.beacon = await advertise(links, port, this.stats, {
        label: this.config.label,
        port: this.config.multicastPort,
      })
      this.note = undefined
    } catch {
      this.note = 'Automatic discovery is unavailable. Share the address below.'
    }
  }
  async listen(hostname: string, tcp: number) {
    this.port = tcp
    if (this.config.announce && !localHost(hostname)) {
      const available = this.links().filter((l) => hostname === '0.0.0.0' || hostname === l.address)
      this.fixed = true
      if (available.length) await this.publish(available, tcp)
    }
  }
  private async share(link: Link) {
    // Add a temporary listener on this one interface, keeping the local
    // listener, rooms and simulation alive when sharing stops.
    const bridge = createServer((req, res) => this.server.emit('request', req, res))
    bridge.on('upgrade', (req, socket, head) => this.server.emit('upgrade', req, socket, head))
    bridge.on('connection', (socket) => {
      this.sockets.add(socket)
      socket.once('close', () => this.sockets.delete(socket))
    })
    const port = await bind(bridge, this.port, link.address).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EADDRINUSE') throw e
      return bind(bridge, 0, link.address)
    })
    this.bridge = bridge
    await this.publish([link], port)
  }
  private async stop() {
    this.beacon?.close()
    this.beacon = undefined
    this.addresses = []
    this.note = undefined
    const bridge = this.bridge
    this.bridge = undefined
    if (bridge) {
      for (const socket of this.sockets) socket.destroy()
      await new Promise<void>((done) => bridge.close(() => done()))
    }
  }
  async close() {
    this.closing = true
    await this.transition?.catch(() => {})
    await this.stop()
  }
  private status(): LanStatus {
    return {
      local: true,
      sharing: !!this.addresses.length,
      fixed: this.fixed,
      addresses: this.addresses,
      choices: this.config.disableSharing || this.fixed ? [] : this.links().map((n) => n.address),
      note: this.note,
    }
  }
  async handle(req: IncomingMessage, res: ServerResponse) {
    const host = req.headers.host ?? ''
    const headers = req.headers
    const native = headers['x-beezers-native'] === '1' && !headers.origin && !headers['sec-fetch-site']
    if (
      this.closing ||
      req.method !== 'POST' ||
      headers['x-beezers'] !== 'lan' ||
      headers['content-type'] !== 'application/json' ||
      !(native || headers.origin === 'http://' + host) ||
      !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?$/i.test(host) ||
      !localHost(req.socket.remoteAddress ?? '') ||
      !localHost(req.socket.localAddress ?? '')
    )
      return reply(res, 403, { error: 'Manage LAN sharing from the computer running Beezers.' })
    const request = await body(req).catch(() => null)
    if (!request) return reply(res, 400, { error: 'Invalid LAN request.' })
    if (request.kind === 'status') return reply(res, 200, this.status())
    if (request.kind === 'scan') {
      if (performance.now() < this.scanAt)
        return reply(res, 429, { error: 'Wait a moment before searching again.' })
      this.scanAt = performance.now() + 1000
      const servers = await discoverLan(this.links(), { port: this.config.multicastPort })
      return reply(res, 200, {
        ...this.status(),
        servers: servers.filter((s) => !this.addresses.includes(s.url)),
      })
    }
    if (this.fixed || this.config.disableSharing)
      return reply(res, 403, { error: 'This host manages sharing at launch.' })
    if (this.closing || this.transition)
      return reply(res, 409, { error: 'The LAN host is changing. Try again.' })
    if (request.kind === 'share') {
      const link = this.links().find((l) => l.address === request.address)
      if (!link || !isIPv4(link.address))
        return reply(res, 400, { error: 'Choose an available local network.' })
      if (this.bridge) return reply(res, 409, { error: 'This game is already shared.' })
      this.transition = this.share(link)
    } else this.transition = this.stop()
    try {
      await this.transition
      reply(res, 200, this.status())
    } catch {
      reply(res, 503, { error: 'Could not start sharing. Check your network connection and try again.' })
    } finally {
      this.transition = undefined
    }
  }
}
