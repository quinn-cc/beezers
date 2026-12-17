import { exampleZip } from '../mod-files.js'
import { applyMods } from '../../src/shared/mods.js'
import { compileSubmission } from '../../src/server/community/mod-package.js'
import { initialMotion } from '../../src/shared/motion.js'
import { pos, type Frame } from '../../src/shared/types.js'
import type { Catalog, Layout } from '../../src/shared/content.js'

export const printedFlag = 'aurora-prism'
// Exercise the same ZIP, image normalization and script as the mod guide.
export function printPack(catalog: Catalog) {
  return compileSubmission(exampleZip(), true, 'Example author', catalog)
}

export function printedCatalog(catalog: Catalog) {
  return applyMods(catalog, [printPack(catalog).pack])
}

export function flagPrintView(frame: Frame, map: Layout) {
  const [, base] = map.bases[0]
  const [pilot, target] = frame.pilots
  frame.stage = 'play'
  frame.pickups = []
  Object.assign(pilot, initialMotion(pos(0, base - 14), 0), { pitch: 0.035 })
  Object.assign(target, initialMotion(pos(-0.15, base - 22.8), 1.25), { flag: printedFlag })
  for (const [i, other] of frame.pilots.slice(2).entries()) {
    Object.assign(other, initialMotion(pos(20 + 11 * i, base - 5), 0))
  }
}
