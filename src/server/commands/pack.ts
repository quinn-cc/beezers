import { readFileSync, existsSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import { CommandAPI, ranks, validName, type CommandInfo } from '../../shared/commands.js'
import type { Client, Room } from '../rooms.js'
import type { RoomConsole } from './console.js'

export interface ServerContext {
  room: Room
  control: RoomConsole
  peer: Client
  team: boolean
  to?: string
}
export type ServerAPI = CommandAPI<ServerContext>
export interface Extension {
  name: string
  install: (api: ServerAPI, options: string) => void
}
export interface CommandOptions {
  ownerPassword?: string
  ownerName?: string
  configure?: (api: ServerAPI) => void
  extensions?: Extension[]
  /** Optional application identity, supplied by a trusted host integration. */
  identify?: (req: IncomingMessage) => { account?: string; hostname?: string; secure?: boolean }
  refresh?: () => Partial<HostPolicy>
  /** Injecting definitions supports a fully virtual content pack. */
  definitions?: CommandInfo[]
}
const safe = z
  .string()
  .trim()
  .min(1)
  .max(220)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
const spec = z.strictObject({
  name: z.string().regex(validName),
  aliases: z.array(z.string().regex(validName)).max(12).optional(),
  usage: safe.optional(),
  summary: safe,
  category: safe,
  scope: z.enum(['room', 'local']),
  level: z.enum(ranks),
  handler: safe,
  option: safe.optional(),
  sensitive: z.boolean().optional(),
  target: z.int().min(0).max(9).optional(),
})
export const commandsSchema = z.array(spec).max(400)
export const policySchema = z.strictObject({
  pages: z.record(z.string(), z.array(safe).max(50)).default({}),
  words: z.array(safe).max(256).default([]),
  master: z.array(safe).max(1000).default([]),
  groups: z.record(z.string().regex(/^[a-z0-9_.-]{1,32}$/i), z.enum(ranks)).default({}),
  users: z.record(z.string(), z.array(safe)).default({}),
})
export type HostPolicy = z.infer<typeof policySchema>

export class CommandPack {
  readonly start = performance.now()
  readonly definitions: CommandInfo[]
  readonly extensions = new Map<string, Extension>()
  readonly ownerPassword?: string
  readonly ownerName: string
  private readonly salt = randomBytes(32)
  constructor(
    readonly directory: string,
    readonly options: CommandOptions = {},
  ) {
    const source = join(directory, 'commands.json')
    const file = existsSync(source) ? source : join(process.cwd(), 'content', 'commands.json')
    this.definitions = commandsSchema.parse(options.definitions ?? JSON.parse(readFileSync(file, 'utf8')))
    this.ownerPassword =
      options.ownerPassword ?? process.env.BEEZERS_OWNER_KEY ?? process.env.SKYTREADS_OWNER_KEY
    this.ownerName =
      options.ownerName ?? process.env.BEEZERS_OWNER_NAME ?? process.env.SKYTREADS_OWNER_NAME ?? 'Local host'
    for (const plugin of options.extensions ?? []) {
      const key = plugin.name.toLowerCase()
      if (!key.trim() || this.extensions.has(key)) throw Error('Invalid or duplicate extension name.')
      this.extensions.set(key, plugin)
    }
    this.policy()
  }
  policy() {
    const path = join(this.directory, 'room-policy.json')
    const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
    const p = policySchema.parse({ ...data, ...this.options.refresh?.() })
    const groups = Object.fromEntries(
      Object.entries(p.groups).map(([name, rank]) => [name.toLowerCase(), rank]),
    )
    if (Object.keys(groups).length !== Object.keys(p.groups).length)
      throw Error('Group names must be unique regardless of case.')
    p.groups = { ...groups, everyone: 'player', admin: 'admin', owner: 'owner' }
    return p
  }
  // The browser receives a random HttpOnly session key from its own host.
  // Only a one-way room identifier is ever shown in a player listing.
  cookie(req: IncomingMessage, res: ServerResponse) {
    if (!sessionKey(req))
      res.setHeader(
        'Set-Cookie',
        'beezers-room=' + randomBytes(24).toString('hex') + '; Path=/; SameSite=Strict; HttpOnly',
      )
  }
  peer(req: IncomingMessage, guest = false) {
    const trusted = this.options.identify?.(req)
    const address = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
    const loopback = address === '::1' || address === '127.0.0.1'
    const key = (guest ? undefined : sessionKey(req)) ?? randomBytes(24).toString('hex')
    const account =
      (!guest && trusted?.account) ||
      createHash('sha256').update(this.salt).update(key).digest('hex').slice(0, 16)
    return {
      address,
      hostname: trusted?.hostname || (loopback ? 'localhost' : ''),
      secure: trusted?.secure ?? (loopback || ('encrypted' in req.socket && Boolean(req.socket.encrypted))),
      account,
    }
  }
}
function sessionKey(req: IncomingMessage) {
  const cookies = req.headers.cookie ?? ''
  // Let existing session cookies expire normally without changing room identity.
  return (
    /(?:^|;\s*)beezers-room=([a-f0-9]{48})(?=;|$)/.exec(cookies)?.[1] ??
    /(?:^|;\s*)sky-session=([a-f0-9]{48})(?=;|$)/.exec(cookies)?.[1]
  )
}
