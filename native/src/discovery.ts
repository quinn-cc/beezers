import { z } from 'zod'
import { loadCatalog } from '../../src/server/catalog.js'
import { portalOptions } from '../../src/server/community/portal.js'
import { createHost } from '../../src/server/host.js'
import {
  flagSchema,
  modelSchema,
  teamSchema,
  paletteSchema,
  rulesSchema,
  configSchema,
  mapSchema,
  id,
  type Catalog,
} from '../../src/shared/content.js'
import { PROTOCOL } from '../../src/shared/types.js'

const catalogSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{16}$/),
  physics: configSchema.shape.physics,
  defaults: rulesSchema,
  models: z.record(id, modelSchema),
  flags: z.record(id, flagSchema),
  maps: z.record(id, mapSchema),
  teams: z.record(id, teamSchema),
  palettes: z.record(id, paletteSchema),
})

async function inspect(url: URL, timeout: number): Promise<Catalog> {
  const signal = AbortSignal.timeout(timeout)
  const read = async (path: string) => {
    const response = await fetch(new URL(path, url), { signal, redirect: 'error' })
    if (!response.ok) throw Error('Server refused ' + path + ' (HTTP ' + response.status + ').')
    return response.json()
  }
  const status = await read('/health')
  if (status?.protocol !== PROTOCOL)
    throw Error('This server uses a different game protocol. Update the client and server together.')
  const result = catalogSchema.safeParse(await read('/api/catalog'))
  if (!result.success) {
    const field = result.error.issues[0].path.join('.')
    throw Error(
      'This game server has incompatible content at ' + field + '. Update the client and server together.',
    )
  }
  const c = result.data
  if (c.revision !== status.revision || !Object.hasOwn(c.maps, c.defaults.map))
    throw Error('The game server changed its map catalog. Please reconnect.')
  return c
}

// Stable and Nightly can share a protocol but ship different content.
// Only an explicit connection should adopt another installation's catalog.
export async function discover(
  server: string | undefined,
  paths: { content: string; root: string; bundledWorker?: string },
  port = 4173,
) {
  const url = new URL(server ?? 'http://127.0.0.1:' + port)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
    throw Error('Choose an HTTP or HTTPS server')
  try {
    const catalog = await inspect(url, server ? 7500 : 2100)
    if (server !== undefined || catalog.revision === loadCatalog(paths.content).catalog.revision)
      return { url: url.origin, catalog, close: async () => {}, local: false, alternate: false }
  } catch (e) {
    if (server !== undefined) throw e
  }
  const community = portalOptions('127.0.0.1')
  if (community) community.bundledWorker = paths.bundledWorker
  const host = await createHost({ content: paths.content, root: paths.root, community })
  try {
    // Bind loopback only. If the familiar port is claimed, ask the OS for
    // a free port without terminating or modifying the existing application.
    const actual = await host.listen(port).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'EADDRINUSE') throw err
      return host.listen(0)
    })
    url.port = String(actual)
    const catalog = await inspect(url, 7500)
    if (actual !== port)
      console.warn(
        'Started a separate local match server at ' + url.origin + ' because port ' + port + ' is in use.',
      )
    return { url: url.origin, catalog, close: () => host.close(), local: true, alternate: actual !== port }
  } catch (e) {
    await host.close()
    throw e
  }
}
