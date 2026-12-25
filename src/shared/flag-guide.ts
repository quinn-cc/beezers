import type { Flag } from './content.js'

// The guide and the generated manual describe the limits of the loaded pack.
// A family is descriptive. Whether a driver can drop a flag depends on sticky.
export const flagGroups = {
  drive: 'Drive',
  shot: 'Shot',
  guard: 'Guard',
  signal: 'Signal',
  squall: 'Squall',
  sticky: 'Sticky',
} as const
export type FlagGroup = keyof typeof flagGroups
export const flagGroup = (f: Flag): FlagGroup => (f.sticky ? 'sticky' : f.family)
// Old packs predate action text and could even opt into target lock with seek alone.
export function flagUse(flag: Flag | undefined, active = false): string | undefined {
  const use = flag?.use
  if (!use) return flag?.shot.seek ? 'Lock target' : undefined
  if (active && use.kind === 'door') return use.activeDescription ?? 'Warp to portal'
  return (
    use.description ??
    { lock: 'Lock target', descend: 'Drop through platform', door: 'Fire portal' }[use.kind]
  )
}
export function activeGroups(flags: Flag[]) {
  const present = new Set(flags.map(flagGroup))
  return (Object.keys(flagGroups) as FlagGroup[]).filter((key) => present.has(key))
}
export function countLabel(n: number, noun: string) {
  return n + ' ' + noun + (n === 1 ? '' : 's')
}
export function flagLimits(f: Flag, count: (n: number, noun: 'hit' | 'use') => string = countLabel) {
  const limits: string[] = []
  if (f.duration) limits.push(f.duration + 's')
  if (f.chassis.shield) limits.push(count(f.chassis.shield, 'hit'))
  if (f.charges) limits.push(count(f.charges, 'use'))
  return limits.length ? limits : ['Held']
}
