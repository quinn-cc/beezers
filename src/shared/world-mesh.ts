import { inflateSync, strFromU8, strToU8 } from 'fflate'
import { apocalypse, expandApocalypse, type ApocalypseWorld, type PackedApocalypse } from './apocalypse.js'
import { installedWorld } from './installed-worlds.js'

const loaded = new Map<string, ApocalypseWorld>()

/** Draw, bot planning, physical contact and radar use the same indexed mesh. */
export function worldMesh(surface: string) {
  if (surface === 'apocalypse') return apocalypse()
  const cached = loaded.get(surface)
  if (cached) return cached
  const entry = installedWorld(surface)
  if (!entry) throw Error('This build does not include world surface ' + surface)
  const bytes = strToU8(atob(entry.packed), true)
  const mesh = expandApocalypse(JSON.parse(strFromU8(inflateSync(bytes))) as PackedApocalypse)
  loaded.set(surface, mesh)
  return mesh
}
