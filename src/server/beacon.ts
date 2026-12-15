import { createSocket, type Socket } from 'node:dgram'
import { randomBytes } from 'node:crypto'
import { networkInterfaces } from 'node:os'
import { isIPv4 } from 'node:net'
import { PROTOCOL } from '../shared/types.js'
import { privateIP, type LanEntry } from '../shared/lan.js'

export interface Link {
  address: string
  netmask: string
}
const group = '239.255.41.73'
const port = 41735
const magic = 'BEEZERS/1 '
const sampleBytes = 200
const challenge = /^BEEZERS\/1 ([0-9a-f]{32}) *$/
export function interfaces(): Link[] {
  const found = Object.values(networkInterfaces()).flatMap((value) => value ?? [])
  return found
    .filter((n) => n.family === 'IPv4' && !n.internal && privateIP(n.address))
    .map(({ address, netmask }) => ({ address, netmask }))
    .slice(0, 24)
}
function sameNetwork(link: Link, ip: string) {
  if (!isIPv4(ip)) return false
  const local = link.address.split('.').map(Number),
    mask = link.netmask.split('.').map(Number)
  return ip.split('.').every((n, i) => (+n & mask[i]) === (local[i] & mask[i]))
}
function bind(socket: Socket, port: number, ip: string) {
  return new Promise<void>((resolve, reject) => {
    const failed = (e: Error) => reject(e)
    socket.once('error', failed)
    socket.bind(port, ip, () => {
      socket.off('error', failed)
      resolve()
    })
  })
}
function stop(sock: Socket) {
  try {
    sock.close()
  } catch {
    /* The socket failed before binding. */
  }
}
type Advertise = () => { players: number; rooms: number }
export async function advertise(
  links: Link[],
  httpPort: number,
  stats: Advertise,
  config: { label?: string; port?: number } = {},
) {
  const label =
    (config.label || 'Beezers')
      .replace(/[^a-zA-Z0-9 ._-]/g, '')
      .trim()
      .slice(0, 42) || 'Beezers'
  const sock = createSocket({ type: 'udp4', reuseAddr: true })
  try {
    await bind(sock, config.port ?? port, '0.0.0.0')
    sock.on('error', () => stop(sock))
    const active = links.filter((link) => {
      try {
        sock.addMembership(group, link.address)
        return true
      } catch {
        return false
      }
    })
    if (!active.length) throw Error('Multicast unavailable on this network.')
    let windowAt = 0,
      budget = 0
    const seen = new Set<string>()
    sock.on('message', (data, peer) => {
      if (
        data.length !== sampleBytes ||
        peer.port < 1024 ||
        !active.some((link) => sameNetwork(link, peer.address))
      )
        return
      const code = challenge.exec(data.toString('utf8'))?.[1]
      if (!code) return
      if (performance.now() >= windowAt) {
        windowAt = performance.now() + 1000
        budget = 64
        seen.clear()
      }
      if (seen.has(peer.address) || budget <= 0) return
      budget--
      seen.add(peer.address)
      const { rooms, players } = stats()
      const reply = magic + JSON.stringify([code, PROTOCOL, httpPort, label, rooms, players])
      if (Buffer.byteLength(reply) <= data.length) sock.send(reply, peer.port, peer.address, () => {})
    })
    return { port: sock.address().port, close: () => stop(sock) }
  } catch (e) {
    stop(sock)
    throw e
  }
}
export async function discoverLan(links = interfaces(), options: { port?: number; duration?: number } = {}) {
  const entries = new Map<string, LanEntry>()
  const key = randomBytes(16).toString('hex')
  const query = Buffer.from((magic + key).padEnd(sampleBytes))
  const sockets: Socket[] = []
  const destination = options.port ?? port
  try {
    await Promise.all(
      links.map(async (link) => {
        const sock = createSocket('udp4')
        sockets.push(sock)
        try {
          await bind(sock, 0, link.address)
          sock.on('error', () => {})
          sock.setMulticastTTL(1)
          sock.setMulticastInterface(link.address)
          sock.on('message', (data, peer) => {
            if (
              peer.port !== destination ||
              data.length > sampleBytes ||
              entries.size >= 64 ||
              !sameNetwork(link, peer.address)
            )
              return
            const text = data.toString('utf8')
            if (!text.startsWith(magic)) return
            try {
              const answer: unknown = JSON.parse(text.slice(magic.length))
              if (!Array.isArray(answer) || answer.length !== 6 || answer[0] !== key) return
              const [, protocol, port, name, rooms, players] = answer
              if (
                ![protocol, port, rooms, players].every((n) => Number.isInteger(n) && n >= 0 && n <= 65535) ||
                !port ||
                typeof name !== 'string' ||
                !/^[a-zA-Z0-9 ._-]{1,42}$/.test(name)
              )
                return
              // Ignore any advertised address. Use only the local packet's source.
              const url = 'http://' + peer.address + ':' + port
              entries.set(url, { name, url, protocol, players, rooms })
            } catch {
              /* An unrelated datagram is never an invitation. */
            }
          })
          sock.send(query, destination, group, () => {})
        } catch {
          /* Keep working on other interfaces. */
        }
      }),
    )
    if (sockets.length) await new Promise((r) => setTimeout(r, options.duration ?? 1050))
  } finally {
    for (const socket of sockets) stop(socket)
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name) || a.url.localeCompare(b.url))
}
