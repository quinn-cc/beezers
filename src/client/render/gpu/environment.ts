import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { DEG } from '../../../shared/geometry.js'

export function sunVector({ style }: Layout) {
  const a = style.sunAzimuth * DEG,
    alt = style.sunElevation * DEG
  return new THREE.Vector3(Math.sin(a) * Math.cos(alt), Math.sin(alt), -Math.cos(a) * Math.cos(alt))
}

// Prefilter the painted horizon for indirect reflection at every roughness.
// The lower hemisphere reflects ground color. Direct sun is lit separately.
export class LightProbe {
  private target?: THREE.WebGLRenderTarget
  private sampled?: THREE.Texture
  private unavailable = false
  private capture?: ReturnType<LightProbe['stage']>
  constructor(
    private scene: THREE.Scene,
    private sky: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>,
    private ground: THREE.Color,
  ) {}
  private stage(renderer: THREE.WebGLRenderer) {
    const generator = new THREE.PMREMGenerator(renderer)
    const source = new THREE.Scene()
    source.add(new THREE.Mesh(this.sky.geometry, this.sky.material))
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(3000, 3000),
      new THREE.MeshBasicMaterial({ color: this.ground }),
    )
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -1
    ground.renderOrder = 1
    source.add(ground)
    return { source, generator, ground }
  }
  prepare(renderer: THREE.WebGLRenderer) {
    if (!renderer.shadowMap.enabled) {
      if (this.target) this.dispose()
      return
    }
    const u = this.sky.material.uniforms
    const env = u.sky.value as THREE.Texture
    if (this.unavailable || this.sampled === env) return
    if (!renderer.extensions.has('EXT_color_buffer_float')) {
      this.unavailable = true
      return
    }
    // The panorama can arrive after play starts. Use the procedural sky
    // immediately so all materials keep the same lighting program. Reuse
    // the same convolution shaders to update the probe once the sky loads.
    const stage = (this.capture ??= this.stage(renderer))
    u.probe.value = true
    try {
      const next = stage.generator.fromScene(stage.source, 0.01, 0.1, 1000, { size: 128 })
      this.target?.dispose()
      this.target = next
      this.sampled = env
      this.scene.environment = next.texture
      this.scene.environmentIntensity = 0.54
    } finally {
      u.probe.value = false
      if (u.skyReady.value) this.releaseCapture()
    }
  }
  private releaseCapture() {
    if (!this.capture) return
    const { ground, generator } = this.capture
    ground.material.dispose()
    ground.geometry.dispose()
    generator.dispose()
    this.capture = undefined
  }
  dispose() {
    this.releaseCapture()
    this.target?.dispose()
    this.target = this.sampled = undefined
    this.scene.environment = null
    this.unavailable = false
  }
}

// Snap the center of the directional shadow camera in its own light space.
// This avoids crawling shadow edges while the player moves and turns.
export class StableSun {
  private right = new THREE.Vector3()
  private up = new THREE.Vector3()
  private center = new THREE.Vector3()
  constructor(
    readonly light: THREE.DirectionalLight,
    readonly direction: THREE.Vector3,
  ) {
    this.right.crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize()
    this.up.crossVectors(direction, this.right)
  }
  update(camera: THREE.Camera, resolution: number) {
    const { light, direction, right, up, center } = this
    if (light.shadow.mapSize.x !== resolution) {
      light.shadow.dispose()
      light.shadow.map = null
      light.shadow.mapSize.setScalar(resolution)
    }
    const unit = (light.shadow.camera.right * 2) / resolution
    camera.getWorldDirection(center).multiplyScalar(24).add(camera.position)
    center.y *= 0.57
    const snap = (value: number) => Math.round(value / unit) * unit
    const x = snap(center.dot(right)),
      y = snap(center.dot(up)),
      z = center.dot(direction)
    center.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(direction, z)
    light.target.position.copy(center)
    light.position.copy(center).addScaledVector(direction, 194)
    light.shadow.normalBias = unit * 0.68
    light.shadow.radius = (1.35 * resolution) / 2048
  }
}
