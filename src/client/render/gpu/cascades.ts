import * as THREE from 'three'
import type { Headlights } from './headlights.js'
import { lampHeader, lampFunctions, headLighting } from './lamplight.js'
import { fixtureUniforms, gridHeader, gridLights } from './light-grid.js'
import type { RenderPlan } from './profile.js'
import type { Layout } from '../../../shared/content.js'
import { StableSun, shadowBlend, sunBounds, sunVector } from './environment.js'
import { daylight } from '../shapes.js'

// The two shadow cameras see the same sun. Weight their direct irradiance
// before the BRDF, so the overlap never brightens the scene or doubles the
// penumbra. A fixed far camera includes the entire play area and all pilots.
const handoff = `
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS == 2
    #if UNROLLED_LOOP_INDEX == 0
       directLight.color *= 1.-remoteShadowWeight(vDirectionalShadowCoord[0].xyz);
    #else
       directLight.color *= remoteShadowWeight(vDirectionalShadowCoord[0].xyz);
    #endif
    directLight.visible=directLight.visible&&any(greaterThan(directLight.color,vec3(0.)));
  #endif
`
const directional = /getDirectionalLightInfo\s*\(\s*directionalLight,\s*directLight\s*\);/
const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(directional, '$&\n' + handoff)
if (lighting === THREE.ShaderChunk.lights_fragment_begin) throw new Error('Directional shadow hook missing')
// Keep the five hardware PCF taps fixed in light space. Three rotates
// them per screen pixel, which makes a moving shadow edge sparkle.
const shadows = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /interleavedGradientNoise\(\s*gl_FragCoord\.xy\s*\)\s*\*\s*PI2/,
  '0.977',
)
if (shadows === THREE.ShaderChunk.shadowmap_pars_fragment) throw new Error('Shadow filter hook missing')
const nightLights =
  `
 vec3 headPoint=cameraPosition-vViewPosition*mat3(viewMatrix);
 float outside=outdoorLight(headPoint);
` +
  lighting.replace(directional, '$&\n directLight.color*=outside;') +
  '\n' +
  gridLights +
  headLighting
const shadowFog = THREE.ShaderChunk.fog_fragment.replace('fogColor, fogFactor', 'fogColor, outside*fogFactor')
const configured = new WeakSet<THREE.Material>()
export function cascadeLighting(mat: THREE.Material, lamps?: Headlights) {
  if (configured.has(mat)) return
  configured.add(mat)
  if (!(
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshLambertMaterial ||
    mat instanceof THREE.MeshPhongMaterial
  ))
    return
  // Keep the existing per-surface extensions and their cache identities.
  const previous = mat.onBeforeCompile
  const key = mat.customProgramCacheKey() + (lamps ? '/cascades/lamps' : '/cascades')
  mat.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    Object.assign(shader.uniforms, fixtureUniforms)
    shader.fragmentShader =
      gridHeader +
      '\n' +
      shader.fragmentShader
        .replace('#include <shadowmap_pars_fragment>', shadows + shadowBlend)
        .replace('#include <lights_fragment_begin>', lamps ? nightLights : lighting + '\n' + gridLights)
    if (lamps) {
      Object.assign(shader.uniforms, lamps.uniforms)
      shader.fragmentShader =
        lampHeader +
        lampFunctions +
        shader.fragmentShader.replace('#include <fog_fragment>', shadowFog).replace(
          '#include <lights_fragment_end>',
          `
          #include <lights_fragment_end>
          reflectedLight.indirectDiffuse*=outside;
          reflectedLight.indirectSpecular*=outside;
        `,
        )
    }
  }
  mat.customProgramCacheKey = () => key
}
export class Cascades {
  private setup = (node: THREE.Object3D) => {
    if (!(node instanceof THREE.Mesh)) return
    if (Array.isArray(node.material)) for (const m of node.material) cascadeLighting(m, this.lamps)
    else cascadeLighting(node.material, this.lamps)
  }
  readonly close: StableSun
  readonly far: THREE.DirectionalLight
  constructor(
    private scene: THREE.Scene,
    map: Layout,
    private lamps?: Headlights,
  ) {
    const { style } = map
    const direction = sunVector(map)
    const { camera, center, distance } = sunBounds(map, direction)
    // Only the XY footprint changes between cascades. Give the local
    // map 192 m on either side and enough vertical reach for elevated
    // platforms without spending the same resolution on empty sky.
    const reach = 192
    const sun = daylight(scene, reach, style.sun, true)
    const local = sun.shadow.camera
    local.top = Math.min(reach, reach * direction.y + 52)
    local.bottom = -local.top
    local.far = camera.far
    local.updateProjectionMatrix()
    sun.shadow.bias = -0.014 / (local.far - local.near)
    sun.intensity = style.sunIntensity
    if (style.night || style.dusk)
      for (const light of scene.children)
        if (light instanceof THREE.HemisphereLight) {
          light.color.set(style.night ? '#8bafff' : '#b4d0ff')
          light.groundColor.set(style.night ? '#655579' : '#bc9081')
          light.intensity = style.night ? 0.37 : 1.08
        }
    this.close = new StableSun(sun, direction, center.dot(direction))
    const far = (this.far = new THREE.DirectionalLight(style.sun, style.sunIntensity))
    far.target.position.copy(center)
    far.position.copy(center).addScaledVector(direction, distance)
    far.castShadow = true
    far.shadow.camera.copy(camera)
    far.shadow.bias = -0.038 / (camera.far - camera.near)
    far.shadow.radius = 0.85
  }
  update(camera: THREE.PerspectiveCamera, plan: RenderPlan) {
    this.close.update(camera, plan.shadowSize)
    const { far, scene } = this
    if (plan.low) {
      if (this.lamps) scene.traverse(this.setup)
      if (far.parent) {
        far.removeFromParent()
        far.target.removeFromParent()
        far.shadow.dispose()
        far.shadow.map = null
        this.close.light.shadow.dispose()
        this.close.light.shadow.map = null
      }
      return
    }
    if (!far.parent) scene.add(far, far.target)
    const size = Math.min(plan.shadowSize, plan.ultra ? 4096 : plan.high ? 3072 : 2048)
    if (far.shadow.mapSize.x !== size) {
      far.shadow.dispose()
      far.shadow.map = null
      far.shadow.mapSize.setScalar(size)
    }
    far.shadow.normalBias = (0.9 * Math.min(far.shadow.camera.right, far.shadow.camera.top)) / size
    // The cockpit hull and carried cloth may become visible in a planar
    // mirror a few lines later. They need the same program as the main pass.
    scene.traverse(this.setup)
  }
}
