import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { DEG } from '../../../shared/geometry.js'

export function sunVector({ style }: Layout) {
  const a = style.sunAzimuth * DEG,
    alt = style.sunElevation * DEG
  return new THREE.Vector3(Math.sin(a) * Math.cos(alt), Math.sin(alt), -Math.cos(a) * Math.cos(alt))
}

// Project the arena box onto the light's right, up and depth axes. At
// sunset most of a square diagonal-sized texture would be empty sky.
// Keep a guard band for trees, roof trim, pilots and the outer PCF taps.
export function sunBounds(map: Layout, direction: THREE.Vector3) {
  const [w, d] = map.size
  const horizon = Math.hypot(direction.x, direction.z)
  const across = (w * Math.abs(direction.z) + d * Math.abs(direction.x)) / (2 * horizon)
  const along = (w * Math.abs(direction.x) + d * Math.abs(direction.z)) / (2 * horizon)
  // Imported surfaces need the whole allowed floor + block height. They
  // have no procedural block list from which to infer a lower ceiling.
  let ceiling = map.surface ? 240 : 32
  for (const block of map.blocks) ceiling = Math.max(ceiling, block.floor + block.height)
  for (const base of map.basePlatforms ?? []) ceiling = Math.max(ceiling, base.floor)
  for (const pair of map.gates)
    for (const gate of pair) ceiling = Math.max(ceiling, (gate.floor ?? 0) + (gate.height ?? 0))
  const y = ceiling / 2
  const pad = 32
  const x = across + pad
  const vertical = along * direction.y + y * horizon + pad
  const depth = along * horizon + y * direction.y + pad
  return {
    center: new THREE.Vector3(0, y, 0),
    camera: new THREE.OrthographicCamera(-x, x, vertical, -vertical, 0.5, 2 * depth + 0.5),
    distance: depth + 0.5,
  }
}

// Use the same overlap for direct light and shafts on both backends.
// Light-space UVs also work for offset portal and reflection cameras.
export const shadowBlend = `
  float remoteShadowWeight(vec3 p) {
    if(p.z<=0.||p.z>=1.)return 1.;
    return smoothstep(.37,.49,max(abs(p.x-.5),abs(p.y-.5)));
  }
  float shadowCoverage(vec3 p) {
    vec3 d=abs(p-.5);
    return 1.-smoothstep(.48,.498,max(max(d.x,d.y),d.z));
  }
`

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
    private centerDepth = 0,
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
    const { right: width, top, near, far } = light.shadow.camera
    const dx = (2 * width) / resolution
    const dy = (2 * top) / resolution
    camera.getWorldDirection(center).multiplyScalar(24).add(camera.position)
    center.y *= 0.57
    const x = Math.round(center.dot(right) / dx) * dx
    const y = Math.round(center.dot(up) / dy) * dy
    // Follow the eye in X/Y only. The complete sunward ray must remain
    // inside the depth interval even when a tall caster is far off screen.
    center.copy(right).multiplyScalar(x).addScaledVector(up, y).addScaledVector(direction, this.centerDepth)
    light.target.position.copy(center)
    light.position.copy(center).addScaledVector(direction, (far + near) / 2)
    light.shadow.normalBias = Math.min(dx, dy) * 0.58
    light.shadow.radius = Math.max(0.85, (0.85 * resolution) / 2048)
  }
}
