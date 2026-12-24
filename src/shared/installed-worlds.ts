import generated from './maps/imported.json' with { type: 'json' }
import type { Rules } from './content.js'

// Built by the offline converter. A lobby, mod or remote catalog can only
// select a known digest. It cannot supply compressed data or texture paths.
export type WorldPreset = Pick<
  Rules,
  | 'mode'
  | 'jump'
  | 'ricochet'
  | 'flags'
  | 'world'
  | 'rogues'
  | 'goal'
  | 'minutes'
  | 'capacity'
  | 'maxPerTeam'
  | 'friendlyFire'
  | 'flagSettings'
>

export interface InstalledWorld {
  packed: string
  preset: WorldPreset
  preview: { sides: string; roofs: string }
}
export const installedWorlds: Readonly<Record<string, InstalledWorld>> = generated

export function installedWorld(key?: string): InstalledWorld | undefined {
  if (key && /^bzw-[a-f0-9]{64}$/.test(key) && Object.hasOwn(installedWorlds, key))
    return installedWorlds[key]
}
