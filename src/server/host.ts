import { Directory, directoryPath } from './directory.js'
import { LanHost, type LanOptions } from './lan.js'
import { lanPath, publicArena, publicListingIP } from '../shared/lan.js'
import { resolve4 } from 'node:dns/promises'
import { issuePath } from '../shared/issues.js'
import { Portal, phoneOrigin, type PortalOptions } from './community/portal.js'
import { releaseFiles } from './downloads.js'
import { createServer, type ServerResponse } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { WebSocketServer } from 'ws'
import { loadLobby } from './lobby.js'
import { loadCatalog } from './catalog.js'
import { Rooms } from './rooms.js'
import { CommandPack, type CommandOptions } from './commands/pack.js'
import { createRegistry } from './commands/console.js'
import { codePattern } from './protocol.js'
import { HZ, PROTOCOL } from '../shared/types.js'

const types: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.zip': 'application/zip',
}
function json(r: ServerResponse, value: unknown, code = 200) {
  r.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(
    JSON.stringify(value),
  )
}
function staticResponse(root: string, url: string, r: ServerResponse) {
  const name = resolve(root, '.' + (url === '/' ? '/index.html' : url))
  if (!name.startsWith(root + sep) || !Object.hasOwn(types, extname(name))) {
    r.writeHead(404).end()
    return
  }
  const f = statSync(name, { throwIfNoEntry: false })
  if (!f?.isFile()) {
    r.writeHead(404).end()
    return
  }
  r.writeHead(200, {
    'Content-Type': types[extname(name)],
    'Content-Length': f.size,
    'Cache-Control': url.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : url.startsWith('/sounds/')
        ? 'public, max-age=86400'
        : 'no-cache',
  })
  createReadStream(name)
    .on('error', () => r.destroy())
    .pipe(r)
}

export async function createHost(
  options: {
    development?: boolean
    root?: string
    content?: string
    releases?: string
    community?: PortalOptions
    lan?: LanOptions
    commands?: CommandOptions
  } = {},
) {
  const { catalog, limits } = loadCatalog(options.content)
  const commands = new CommandPack(
    options.content ?? process.env.CONTENT_DIR ?? resolve('content'),
    options.commands,
  )
  const available = createRegistry(commands).describe()
  const lobby = loadLobby(catalog, limits.rooms, options.content)
  const community = options.community
    ? new Portal(options.community, { catalog, mods: lobby.mods })
    : undefined
  // Display only public DNS addresses for the official deployment. Custom
  // hosts publish their own aliases in lobby.json. Never expose a bind address.
  let refreshAddress: ReturnType<typeof setInterval> | undefined
  if (options.community?.origin === publicArena) {
    const automatic = [...lobby.servers.values()].filter((slot) => !slot.publicIPs)
    const refresh = async () => {
      try {
        const ips = (await resolve4(new URL(publicArena).hostname)).filter(publicListingIP).slice(0, 8)
        for (const slot of automatic) slot.publicIPs = ips
      } catch {
        for (const slot of automatic) slot.publicIPs = undefined
      }
    }
    void refresh()
    refreshAddress = setInterval(refresh, 300000)
    refreshAddress.unref()
  }
  const directory = new Directory(catalog, lobby.community)
  const rooms = new Rooms(catalog, limits, commands, community, lobby)
  // A site's allowed effect pool (even a pool of one) is host-only.
  const publicCatalog = {
    ...catalog,
    maps: Object.fromEntries(
      Object.entries(catalog.maps).map(([id, map]) => [
        id,
        { ...map, pickups: map.pickups.map(({ at, cooldown, floor }) => ({ at, cooldown, floor })) },
      ]),
    ),
  }
  const downloads = releaseFiles(options.releases)
  const root = resolve(options.root ?? 'dist/web')
  // Creation packets can include settings for every flag and six approved mods.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false })
  const server = createServer()
  const lan = new LanHost(
    server,
    () => {
      const list = rooms.list()
      return { rooms: list.length, players: list.reduce((sum, r) => sum + r.humans, 0) }
    },
    {
      ...options.lan,
      disableSharing: options.lan?.disableSharing || !!options.community?.origin || options.development,
    },
  )
  const vite = options.development
    ? await (
        await import('vite')
      ).createServer({
        server: { middlewareMode: true, hmr: { server, path: '/__vite' } },
        appType: 'spa',
      })
    : undefined
  server.on('request', (req, res) => {
    const path = (req.url ?? '').split('?')[0]
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    if (path === directoryPath) {
      void directory.handle(req, res)
      return
    }
    if (path === lanPath) {
      if (options.community?.origin) return json(res, { error: 'Use a local server to manage the LAN.' }, 403)
      void lan.handle(req, res).catch(() => {
        if (!res.headersSent) json(res, { error: 'The LAN service is unavailable.' }, 503)
        else res.destroy()
      })
      return
    }
    if (path === issuePath || path.startsWith('/api/account/') || path.startsWith('/api/community/')) {
      if (community) return community.handle(req, res, path)
      if (path === '/api/account/session')
        return json(res, { enabled: false, secure: false, delivery: 'off', player: null })
      return json(res, { error: 'Accounts are unavailable on this server.' }, 404)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end()
      return
    }
    const page = (
      {
        '/updates': 'updates',
        '/about': 'about',
        '/privacy': 'privacy',
        '/support': 'support',
        '/forums': 'forum',
        '/feedback': 'feedback',
        '/bugs': 'feedback/bug',
        '/suggest': 'feedback/feature',
        '/forum': 'forum',
        '/groups': 'groups',
        '/admins': 'admins',
        '/issues': 'issues',
        '/mods': 'mods',
        '/mod-bank': 'mods',
        '/register': 'register',
      } as Record<string, string>
    )[path.replace(/\/$/, '')]
    if (typeof page === 'string') return res.writeHead(302, { Location: '/community/#' + page }).end()
    if (path === '/community') return res.writeHead(302, { Location: '/community/' }).end()
    if (path === '/download' || path === '/downloads')
      return res.writeHead(302, { Location: '/downloads/' }).end()
    if (path.startsWith('/downloads/') && downloads.serve(path.slice(11), req, res)) return
    if (
      path === '/api/rooms' ||
      path.startsWith('/api/rooms/') ||
      path === '/api/mods' ||
      path.startsWith('/api/mod-notes/') ||
      path.startsWith('/api/mods/')
    ) {
      res.setHeader('Vary', 'Origin')
      const origin = phoneOrigin(req)
      if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
      // Only public indexes and published notes are readable across origins.
      // Room codes, pack contents, accounts and sockets remain origin-gated.
      else if (
        req.headers.host === 'beezers.io' &&
        req.method === 'GET' &&
        (path === '/api/rooms' || path === '/api/mods' || path.startsWith('/api/mod-notes/'))
      )
        res.setHeader('Access-Control-Allow-Origin', '*')
    }
    if (path === '/health')
      return json(res, {
        status: 'up',
        downloads: downloads.available(),
        community: !!community,
        protocol: PROTOCOL,
        revision: catalog.revision,
        hz: HZ,
        rooms: rooms.rooms.size,
        clients: rooms.clients.size,
      })
    if (path === '/api/commands') return json(res, available)
    if (path === '/api/catalog') {
      commands.cookie(req, res)
      return json(res, publicCatalog)
    }
    if (path === '/api/mods')
      return json(
        res,
        [...lobby.mods.values()].map((v) => v.info),
      )
    if (/^\/api\/mod-notes\/[a-f0-9]{64}$/.test(path)) {
      const pack = lobby.mods.get(path.slice('/api/mod-notes/'.length))?.pack
      if (!pack?.readme && !pack?.license) return json(res, { message: 'Mod notes not found.' }, 404)
      return json(res, { readme: pack.readme, license: pack.license })
    }
    const artwork = /^\/api\/mod-art\/([a-f0-9]{64})(?:\/([1-3]))?$/.exec(path)
    if (artwork) {
      const pack = lobby.mods.get(artwork[1])?.pack
      const cover = artwork[2] ? pack?.screenshots?.[Number(artwork[2]) - 1] : pack?.cover
      if (!cover) return json(res, { message: 'Mod artwork not found.' }, 404)
      const body = Buffer.from(cover, 'base64')
      return res
        .writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': body.length,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cache-Control': 'no-store',
        })
        .end(body)
    }
    if (path.startsWith('/api/mods/')) {
      // Only approved, hash-addressed JSON is available to the game. Keep
      // direct navigation, embeds and cross-origin page requests out.
      res.setHeader('Vary', 'Origin, X-Beezers-Client, Sec-Fetch-Site, Sec-Fetch-Dest')
      const desktop =
        req.headers['x-beezers-client'] === 'desktop' &&
        !req.headers.origin &&
        !req.headers['sec-fetch-site'] &&
        !req.headers['sec-fetch-dest']
      const origin = req.headers.origin
      const browser =
        req.headers['x-beezers-client'] === 'browser' &&
        (!origin || origin === 'https://' + req.headers.host || origin === 'http://' + req.headers.host) &&
        (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin') &&
        (!req.headers['sec-fetch-dest'] || req.headers['sec-fetch-dest'] === 'empty')
      if (!desktop && !browser && !phoneOrigin(req))
        return json(res, { message: 'Download mods through the in-game Mod Bank.' }, 403)
      const mod = lobby.mods.get(path.slice(10))
      if (!mod) return json(res, { message: 'Mod not found.' }, 404)
      res
        .writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': mod.info.bytes,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        })
        .end(mod.payload)
      return
    }
    if (path === '/api/rooms')
      return json(res, phoneOrigin(req) ? rooms.list() : [...rooms.list(), ...directory.list()])
    if (path.startsWith('/api/rooms/')) {
      const code = path.slice(11).toUpperCase()
      const room = codePattern.test(code) ? rooms.lookup(code) : null
      return room ? json(res, room) : json(res, { message: 'Room not found' }, 404)
    }
    if (vite) {
      if (path === '/downloads/') return staticResponse(resolve('public'), '/downloads/index.html', res)
      if (path === '/community/') req.url = '/community.html'
      vite.middlewares(req, res)
      return
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self' https://beezers.io ws: wss: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://beezers.io/api/mod-art/; font-src 'self' data:; media-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    )
    staticResponse(
      root,
      path === '/downloads/' ? '/downloads/index.html' : path === '/community/' ? '/community.html' : path,
      res,
    )
  })
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/arena') {
      if (!vite || !req.url?.startsWith('/__vite')) socket.destroy()
      return
    }
    const origin = req.headers.origin
    const phone = !!phoneOrigin(req)
    if (
      origin &&
      !phone &&
      origin !== 'http://' + req.headers.host &&
      origin !== 'https://' + req.headers.host
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    if (rooms.clients.size >= limits.clients) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) =>
      rooms.connect(ws, commands.peer(req, phone), phone ? undefined : community?.identify(req)),
    )
  })
  return {
    rooms,
    community,
    server,
    listen(port = 4173, host = '127.0.0.1') {
      return new Promise<number>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          server.removeListener('error', reject)
          const address = server.address()
          const bound = typeof address === 'object' && address ? address.port : port
          void lan.listen(host, bound).then(() => resolve(bound), reject)
        })
      })
    },
    async close() {
      clearInterval(refreshAddress)
      await lan.close()
      rooms.close()
      wss.close()
      await vite?.close()
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
      await community?.close()
    },
  }
}
