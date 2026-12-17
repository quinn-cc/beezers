import { once } from 'node:events'
import { WebSocket } from 'ws'
import { createHost } from '../src/server/host.js'
import { decode } from '../src/shared/wire.js'
import { catalog } from './fixture.js'
import {
  neutral,
  PROTOCOL,
  type ClientPacket,
  type JoinRequest,
  type ServerPacket,
} from '../src/shared/types.js'

export const pilot = {
  op: 'join',
  version: PROTOCOL,
  revision: catalog.revision,
  action: 'public',
  name: 'Finch',
  team: 'kites',
  model: 'comet',
} as const
export async function setup(options?: Parameters<typeof createHost>[0], { trackFrames = true } = {}) {
  const host = await createHost(options)
  const port = await host.listen(0)
  const base = 'http://127.0.0.1:' + port
  async function join(data: JoinRequest, cookie = '', origin?: string) {
    const socket = new WebSocket('ws://127.0.0.1:' + port + '/arena', { headers: { cookie }, origin })
    const messages: ServerPacket[] = []
    const send = (packet: ClientPacket) => socket.send(JSON.stringify(packet))
    socket.on('message', (raw, binary) => {
      // Admission tests keep hundreds of sockets open. Drain their snapshots
      // without decoding and retaining a copy of the simulation for every peer.
      if (binary && !trackFrames) return
      messages.push(decode(binary ? (raw as Buffer) : raw.toString()))
    })
    await once(socket, 'open')
    send(data)
    async function next<T extends ServerPacket['op']>(
      op: T,
      condition: (p: Extract<ServerPacket, { op: T }>) => boolean = () => true,
    ) {
      const limit = Date.now() + 4000
      do {
        const i = messages.findIndex((m) => m.op === op && condition(m as Extract<ServerPacket, { op: T }>))
        if (i >= 0) return messages.splice(i, 1)[0] as Extract<ServerPacket, { op: T }>
        await new Promise((resolve) => setTimeout(resolve, 8))
      } while (Date.now() < limit)
      throw new Error('No ' + op + ' packet. Last reply ' + JSON.stringify(messages.slice(-1)))
    }
    async function spawn(id: string, seq = 1) {
      send({ op: 'input', ...neutral(), identify: true, seq })
      const packet = await next('frame', ({ frame }) => frame.pilots.some((p) => p.id === id && p.hp > 0))
      return packet.frame.pilots.find((p) => p.id === id)!
    }
    return { send, next, socket, messages, spawn }
  }
  return { host, base, join }
}
