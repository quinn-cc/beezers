import * as THREE from 'three'

// Check generated geometry and actual draw counts, independent of the preset label.
export function effectCounts(scene: THREE.Scene) {
  const counts = {
    simulatedCloth: 0,
    fixedFlags: 0,
    flatTeamFlags: 0,
    fireSheets: 0,
    sparks: 0,
    fragments: 0,
    wrecks: 0,
  }
  scene.traverse((object) => {
    if (object.name.startsWith('Separated ')) counts.wrecks++
    if (!(object instanceof THREE.Mesh)) return
    const geometry = object.geometry
    if (geometry.userData.pennant || geometry.hasAttribute('crest')) counts.simulatedCloth++
    else if (object.name === 'Silk') {
      if (geometry.index?.count !== 12 || object.customDepthMaterial)
        throw Error('A fixed pennant should be four triangles with a standard depth pass')
      counts.fixedFlags++
    } else if (object.name === 'Woven district flags') counts.flatTeamFlags++
    if (object instanceof THREE.InstancedMesh && object.visible) {
      if (object.name === 'Blast fragments') counts.fragments += object.count
      if (object.name === 'Fire sheets') counts.fireSheets += object.count
      if (object.name === 'Cooling sparks') counts.sparks += object.count
    }
  })
  return counts
}
