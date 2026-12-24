import type { Block } from './content.js'
import type { Motion, Position } from './types.js'

export const defaultMaxSlope = 30
// Tiny deviations in exported walls must never turn them into floors.
export const meshFloorNormal = 0.1

// A unit face normal points straight up on flat ground. Comparing its
// vertical component makes the limit independent of the direction of travel.
export function minDriveNormal(degrees = defaultMaxSlope) {
  // Keep exact boundary angles (notably the 45° pyramids) inclusive.
  return Math.cos((degrees * Math.PI) / 180) - 1e-10
}

export function rampUp(b: Block) {
  const grade = b.height / b.size[1]
  return 1 / Math.sqrt(1 + grade * grade)
}

export interface Slope {
  nx: number
  ny: number
  nz: number
}

export function rampNormal(b: Block, yaw: number): Slope {
  const ny = rampUp(b)
  const side = (ny * b.height) / b.size[1]
  return { nx: -Math.sin(yaw) * side, ny, nz: Math.cos(yaw) * side }
}

// Approaching from the flat, stop the leading tread. A tank that just
// slid onto the flat may already straddle this contour. Only cancel new
// penetration, so it can drive away without being thrown a hull length.
export function treadDepth(p: Position, from: Position, hit: { nx: number; nz: number; depth: number }) {
  return Math.min(hit.depth, (from.x - p.x) * hit.nx + (from.z - p.z) * hit.nz)
}

// The wheels sample an incline at their center. At the foot of an
// impassable incline stop at the current contour, preserving motion along
// it. Resolving it as a vertical wall would kick the chassis back a length.
export function stopAscent(p: Motion, from: Position, slope: Slope, rise: number) {
  const { nx, ny, nz } = slope
  const normalSq = nx * nx + nz * nz
  const advance = (from.x - p.x) * nx + (from.z - p.z) * nz
  const depth = rise * ny
  if (depth > advance + 1e-7) {
    // A discontinuous side or a seam higher than this approach.
    p.x = from.x
    p.z = from.z
    p.vx = p.vz = 0
  } else {
    const correction = depth / normalSq
    p.x += nx * correction
    p.z += nz * correction
    const closing = Math.min(0, p.vx * nx + p.vz * nz) / normalSq
    p.vx -= closing * nx
    p.vz -= closing * nz
  }
  p.y = from.y
}
