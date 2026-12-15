import { Rooms } from 'sky:rooms'
import { modsRequireApp } from 'sky:mods'
import { catalog, limits, commands, policy, version, slots, mods } from 'sky:content'
import { randomBytes } from './port.js'

const library = {
  start: performance.now(),
  options: {},
  extensions: new Map(),
  ownerName: 'Beezers',
  definitions: commands,
  policy: () => structuredClone(policy),
}
// Modded worlds can be previewed here. The worker contains no pack
// payloads and can only start base-game rooms.
const servers = new Map(
  slots
    .filter((s) => !s.mods.length)
    .map(({ code, title, rules, mods }) => [code, { code, title, rules, mods, catalog }]),
)
const rooms = new Rooms(catalog, limits, library, undefined, { servers, mods: new Map() })
const publicData = {
  ...catalog,
  maps: Object.fromEntries(
    Object.entries(catalog.maps).map(([id, map]) => [
      id,
      { ...map, pickups: map.pickups.map(({ at, cooldown, floor }) => ({ at, cooldown, floor })) },
    ]),
  ),
}

class Peer {
  readyState = 1
  bufferedAmount = 0
  listeners = {}
  constructor(port, release) {
    this.port = port
    this.release = release
    port.onmessageerror = () => this.close()
  }
  receive(packet) {
    if (packet == null) return this.close()
    if (packet.painted === true) {
      this.startView?.()
      this.startView = undefined
      return
    }
    if (packet.pong !== undefined) {
      this.listeners.pong?.(packet.pong)
      return
    }
    if (typeof packet !== 'string' || packet.length > 4096) {
      this.close()
      return
    }
    this.listeners.message?.(packet, false)
  }
  on(name, listener) {
    this.listeners[name] = listener
  }
  send(payload) {
    this.port.postMessage(payload)
  }
  ping(payload) {
    this.port.postMessage({ ping: payload })
  }
  terminate() {
    this.close()
  }
  close(_code, reason) {
    if (this.readyState === 3) return
    this.readyState = 3
    this.release()
    this.port.postMessage({ closed: true, reason })
    this.port.close()
    this.listeners.close?.()
  }
}
let serial = 0
function attach(parent) {
  // Use the original worker channel for joins, controls and heartbeats.
  // Replies use the transferred port only in the worker-to-page direction.
  // A separate table per parent prevents another tab addressing this seat.
  const sockets = new Map()
  parent.onmessage = ({ data, ports }) => {
    const port = ports[0]
    if (!port) return sockets.get(data?.id)?.receive(data.packet)
    if (data?.path === '/arena') {
      const id = data.id
      if (!Number.isSafeInteger(id) || sockets.has(id)) return port.close()
      const slot = ++serial
      // IDs are scoped to a single session and expose no network information.
      const peer = new Peer(port, () => sockets.delete(id))
      sockets.set(id, peer)
      rooms.connect(peer, {
        address: '192.0.2.' + ((slot % 253) + 1),
        hostname: 'seat-' + slot + '.invalid',
        secure: false,
        account: randomBytes(8).toString(),
      })
      peer.receive(data.first)
      if (data.waitForView) {
        // Confined to solo games. Other players never wait on a renderer.
        const client = [...rooms.clients].find((c) => c.socket === peer)
        peer.startView = client?.room?.waitForFirstPaint(client)
      }
      return
    }
    if (typeof data !== 'string') return port.close()
    let value,
      status = 200
    if (data === '/api/catalog') value = publicData
    else if (data === '/health')
      value = {
        status: 'up',
        downloads: true,
        revision: catalog.revision,
        protocol: version,
        hz: 60,
        rooms: rooms.rooms.size,
        clients: rooms.clients.size,
      }
    else if (data === '/api/mods') value = mods
    else if (data.startsWith('/api/mods/')) {
      status = 403
      value = { message: modsRequireApp }
    } else if (data === '/api/rooms')
      value = slots.map((slot) => (slot.mods.length ? slot : rooms.lookup(slot.code)))
    else if (data.startsWith('/api/rooms/')) {
      const code = data.slice(11).toUpperCase()
      value = slots.find((slot) => slot.mods.length && slot.code === code) ?? rooms.lookup(code)
    }
    if (!value) {
      value = { message: 'Room not found' }
      status = 404
    }
    port.postMessage({ status, value })
    port.close()
  }
}
if ('onconnect' in self) self.onconnect = (event) => attach(event.ports[0])
else attach(self)
