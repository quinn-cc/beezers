export const publicArena = 'https://beezers.io'

export interface LanEntry {
  name: string
  url: string
  players: number
  rooms: number
  protocol: number
}
export interface LanStatus {
  local: boolean
  sharing: boolean
  fixed: boolean
  addresses: string[]
  choices: string[]
  servers?: LanEntry[]
  note?: string
}
export type LanRequest = { kind: 'status' | 'scan' | 'stop' } | { kind: 'share'; address: string }
export const lanPath = '/api/lan'
export const localHost = (ip: string) =>
  ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(ip.replace(/^::ffff:/, ''))
// Limit automatic announcements to a private IPv4 interface.
export const privateIP = (ip: string) => {
  const parts = ip.split('.')
  if (parts.length !== 4 || parts.some((s) => !/^\d{1,3}$/.test(s) || +s > 255)) return false
  const [a, b] = parts.map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}
export function gameAddress(text: string) {
  const raw = text.trim()
  const invalid = () => {
    throw Error('Enter a Beezers server address or an invite link.')
  }
  if (!raw || raw.length > 1024 || /[\\\s@#]/.test(raw)) return invalid()
  const explicit = /^https?:\/\//i.test(raw)
  let url: URL
  try {
    url = new URL(explicit ? raw : 'http://' + raw)
  } catch {
    return invalid()
  }
  if (
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.port === '0'
  )
    return invalid()
  if (!explicit) {
    const lan =
      privateIP(url.hostname) ||
      localHost(url.hostname) ||
      !url.hostname.includes('.') ||
      url.hostname.endsWith('.local')
    if (!lan) url.protocol = 'https:'
    else if (!url.port && !/:(?:80)(?:$|[/?])/.test(raw)) url.port = '4173'
  }
  const code = url.searchParams.get('room')?.toUpperCase() ?? ''
  if (code && !/^[A-Z2-9]{6}$/.test(code)) return invalid()
  return { url: url.origin, code }
}
// A community listing can only hand off to a canonical HTTPS origin.
// Invitations are built locally so a remote host can't supply a redirect path.
export function communityOrigin(input: string) {
  try {
    const url = new URL(input)
    return (
      input === url.origin &&
      url.protocol === 'https:' &&
      url.hostname.length <= 180 &&
      /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/.test(url.hostname) &&
      !/(?:^|\.)(localhost|local|internal)$/.test(url.hostname)
    )
  } catch {
    return false
  }
}
