// The phone carries the full game. Quick Play and lessons run on its own
// worker. Only public room discovery and multiplayer use the hosted arena.
export const publicArena = 'https://beezers.io'
let phone = false
export const phoneApp = () => phone
export const desktopApp = () => !!document.querySelector('meta[name="game-server"]')
export const supportsMods = () => phoneApp() || desktopApp()
export const downloadPage = publicArena + '/downloads/'
type MatchTransport = {
  shared: boolean
  arenaData(path: string, options?: RequestInit): Promise<Response>
  ArenaSocket: new () => WebSocket
}

let worker: MatchTransport | undefined
export const practiceSite = () => !!worker && !phone
export const singleTab = () => practiceSite() && worker?.shared === false
export function roomVisibility(listed: boolean) {
  if (!practiceSite()) return listed ? 'Public' : 'Private'
  return singleTab() ? 'This tab' : listed ? 'Shared tabs' : 'Code only'
}
export async function prepareTransport() {
  const mobile = document.querySelector<HTMLMetaElement>('meta[name="beezers-phone"]')
  const meta = mobile ?? document.querySelector<HTMLMetaElement>('meta[name="beezers-preview"]')
  phone = !!mobile
  if (!meta) return
  if (!/^\/link-[0-9a-f]{12}\.js$/.test(meta.content)) throw Error('Invalid practice module')
  worker = (await import(/* @vite-ignore */ meta.content)) as MatchTransport
}

export function arenaData(
  path:
    '/api/catalog' | '/api/rooms' | `/api/rooms/${string}` | '/health' | '/api/mods' | `/api/mods/${string}`,
  options?: RequestInit,
) {
  if (phone && (path.startsWith('/api/rooms') || path.startsWith('/api/mods')))
    return fetch(publicArena + path, { ...options, credentials: 'omit', redirect: 'error' })
  return worker ? worker.arenaData(path, options) : fetch(path, options)
}

export function arenaSocket(local: boolean) {
  if (worker && (!phone || local)) return new worker.ArenaSocket()
  if (phone) return new WebSocket('wss://beezers.io/arena')
  return new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/arena')
}
