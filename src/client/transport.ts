// Keep the hosted game and the standalone practice build on the same client.
// Only the small, content-addressed module named by the practice entry page
// can replace match discovery and the arena socket. Authentication, artwork
// and audio always use their own HTTP paths.
type MatchTransport = {
  shared: boolean
  arenaData(path: string, options?: RequestInit): Promise<Response>
  ArenaSocket: new () => WebSocket
}

let worker: MatchTransport | undefined
export const practiceSite = () => !!worker
export const singleTab = () => worker?.shared === false
export function roomVisibility(listed: boolean) {
  if (!worker) return listed ? 'Public' : 'Private'
  return singleTab() ? 'This tab' : listed ? 'Shared tabs' : 'Code only'
}
export async function prepareTransport() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="beezers-preview"]')
  if (!meta) return
  if (!/^\/link-[0-9a-f]{12}\.js$/.test(meta.content)) throw Error('Invalid practice module')
  worker = (await import(/* @vite-ignore */ meta.content)) as MatchTransport
}

export function arenaData(
  path: '/api/catalog' | '/api/rooms' | `/api/rooms/${string}` | '/health',
  options?: RequestInit,
) {
  return worker ? worker.arenaData(path, options) : fetch(path, options)
}

export function arenaSocket() {
  if (worker) return new worker.ArenaSocket()
  return new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/arena')
}
