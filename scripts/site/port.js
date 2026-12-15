// Adapter for the room code used by the hosted browser edition.
// There is no filesystem, host operator secret or network address list here.
import { deflateSync, strToU8 } from 'fflate'
export const WebSocket = { OPEN: 1 }
export function randomInt(n) {
  return Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296) * n)
}
export function randomBytes(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(n))
  return Object.assign(bytes, {
    toString: () => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
  })
}
export function deflateRawSync(text) {
  return deflateSync(strToU8(text), { level: 1 })
}
function unsigned(s) {
  return s.split('.').reduce((sum, n) => (sum * 256 + Number(n)) >>> 0, 0)
}
export function isIP(s) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split('.').every((v) => +v <= 255) ? 4 : 0
}
export class BlockList {
  addAddress(ip) {
    this.addSubnet(ip, 32)
  }
  addSubnet(ip, bits) {
    this.mask = bits ? -1 << (32 - bits) : 0
    this.value = unsigned(ip) & this.mask
  }
  check(ip) {
    return (unsigned(ip) & this.mask) === this.value
  }
}
// These server-only operations are intentionally absent in hosted rooms.
function unavailable() {
  throw Error('Requires a dedicated game host.')
}
export {
  unavailable as createHash,
  unavailable as timingSafeEqual,
  unavailable as readFileSync,
  unavailable as readdirSync,
  unavailable as join,
}
