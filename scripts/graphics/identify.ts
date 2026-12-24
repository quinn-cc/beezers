import * as THREE from 'three'
import type { Field } from '../../src/client/render/arena.js'
import type { Frame } from '../../src/shared/types.js'

// Exercise actual mesh materials in both graphics suites. Start and end on
// the authored print so the normal fixture still checks the mod artwork.
export async function verifyIdentify(field: Field, frame: Frame, draw: (capture?: string) => unknown) {
  const [viewer, target] = frame.pilots
  const flag = target.flag
  const before = viewer.flag
  const previous = frame.pickups
  const art = field.flagPrints.get(flag)
  const cloth = () => field.tanks.get(target.id)?.pennants[0]?.mesh.material.map
  const displayed = (code: string) => {
    let found = false
    field.scene.traverseVisible((o) => {
      if (o instanceof THREE.Mesh && o.material.map?.userData.flagCode === code) found = true
    })
    return found
  }
  if (!art || cloth() !== art) throw Error('Missing printed pennant')
  viewer.flag = 'identify'
  const spot = { id: 1, x: viewer.x + 1.4, y: 0, z: viewer.z - 6, cooldown: 0 }
  frame.pickups = [{ ...spot, flag: 'laser' }]
  await draw('identify-flags')
  if (cloth()?.userData.flagCode !== field.arena.catalog.flags[flag].code || !displayed('L'))
    throw Error('Identify did not mark both loose and carried flags')
  frame.pickups = []
  await draw()
  frame.pickups = [{ ...spot, id: 2 }]
  target.flag = 'stealth'
  await draw()
  if (displayed('L') || displayed('ST')) throw Error('A hidden flag revealed its power')
  viewer.flag = before
  target.flag = flag
  frame.pickups = previous
  await draw()
  if (cloth() !== art) throw Error('The original pennant was not restored after dropping Identify')
}
