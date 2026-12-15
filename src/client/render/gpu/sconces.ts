import * as THREE from 'three'
import { LightGrid, type Fixture } from './light-grid.js'
import type { Layout } from '../../../shared/content.js'

export const sconceMount = { x: 0.627, y: 0.104, z: 0.113 }

// Store every emitter at its physical mount. Every WebGL2 device can read
// an RGBA32F data texture with texelFetch, even when it cannot render HDR.
// Light selection varies with the lit surface and never with camera distance.
export class Sconces {
  private grid?: LightGrid
  private pairs: Fixture[] = []
  get sources(): readonly Fixture[] {
    return this.pairs
  }
  get count() {
    return this.pairs.length * 2
  }
  get population() {
    return this.grid?.maximum ?? 0
  }
  dispose() {
    this.grid?.dispose()
    this.grid = undefined
  }
  register(pose: THREE.Matrix4, normal: THREE.Vector3) {
    const { x, y, z } = sconceMount
    const bulbs = [-x, x].map((u) => new THREE.Vector3(u, y, z).applyMatrix4(pose))
    this.pair(bulbs, normal)
  }
  pair(bulbs: THREE.Vector3[], normal: THREE.Vector3, power?: number) {
    const center = bulbs[0].clone().lerp(bulbs[1], 0.5)
    const span = bulbs[0].distanceTo(bulbs[1])
    this.dispose()
    this.pairs.push({ bulbs, center, normal, power: power ?? 1.27 * span * span })
  }
  update(map: Layout, enabled: boolean) {
    if (enabled && this.pairs.length) {
      this.grid ??= new LightGrid(this.pairs, map.size)
      this.grid.bind()
    } else LightGrid.unbind()
  }
}

// Keep the edge of the amber glass darker beneath the vent cap and base.
// The inner mantle emits into the same HDR and bloom passes as the world.
export function lantern(material: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial) {
  material.emissive.setRGB(6.4, 2.55, 0.44)
  if (material instanceof THREE.MeshStandardMaterial) material.metalness = 0.012
  const previous = material.onBeforeCompile
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.vertexShader =
      'varying float heightInGlass;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nheightInGlass=(position.y-' + sconceMount.y + ')/.089;',
      )
    shader.fragmentShader =
      'varying float heightInGlass;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `
      #include <emissivemap_fragment>
      float edge=abs(heightInGlass);
      float heat=1.-smoothstep(.02,1.1,edge);
      totalEmissiveRadiance*=mix(vec3(.32,.15,.075),vec3(1.26,1.37,1.68),heat);
    `,
      )
  }
}
