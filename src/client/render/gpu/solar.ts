import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { sunVector } from './environment.js'

// A fixed light-space depth atlas makes shafts independent of screen edges.
// The main dynamic shadow covers vehicles and detailed, close geometry.
export class SolarDepth {
  private target?: THREE.WebGLRenderTarget
  private world?: THREE.Group
  readonly matrix = new THREE.Matrix4()
  constructor(private map: Layout) {}
  get(renderer: THREE.WebGLRenderer, world: THREE.Group) {
    if (!this.target || this.world !== world) {
      this.dispose()
      this.world = world
      const radius = Math.hypot(...this.map.size) * 0.5 + 4
      const direction = sunVector(this.map)
      const size = Math.min(2048, renderer.capabilities.maxTextureSize)
      const atlas = new THREE.WebGLRenderTarget(size, size, {
        format: THREE.RedFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthTexture: new THREE.DepthTexture(size, size, THREE.UnsignedIntType),
      })
      this.target = atlas
      const cam = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.1, 2 * radius + 260)
      cam.position.copy(direction).multiplyScalar(radius + 130)
      cam.lookAt(0, 0, 0)
      cam.updateMatrixWorld()
      this.matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
      const opaque = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide })
      const casters = new THREE.Scene()
      world.updateWorldMatrix(true, true)
      world.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.userData.trace) return
        const mesh = new THREE.Mesh(obj.geometry, opaque)
        mesh.matrix.copy(obj.matrixWorld)
        mesh.matrixAutoUpdate = false
        casters.add(mesh)
      })
      const previous = renderer.getRenderTarget()
      renderer.setRenderTarget(atlas)
      renderer.render(casters, cam)
      renderer.setRenderTarget(previous)
      opaque.dispose()
    }
    return this.target.depthTexture!
  }
  dispose() {
    this.world = undefined
    this.target?.dispose()
    this.target = undefined
  }
}
