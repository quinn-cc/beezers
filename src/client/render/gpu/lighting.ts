import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import type { Headlights } from './headlights.js'
import type { Tank } from '../tank.js'
import type { Fireball } from './lamps.js'
import { SceneIndex } from './bvh.js'
import { sunVector } from './environment.js'
import { illumination } from './light-shader.js'
import { ScreenPass } from './pass.js'
import type { RenderPlan } from './profile.js'
import { cloudCover } from './clouds.js'
import { SolarDepth } from './solar.js'

export interface LightingInputs {
  world: THREE.Group
  tanks: Map<string, Tank>
  reflectionOnly?: Tank
  headlights?: Headlights
  bursts: Fireball[]
  wind: number
}

export class Lighting {
  private clouds?: THREE.DataTexture
  private depth: SolarDepth
  private index?: SceneIndex
  private target?: THREE.WebGLRenderTarget
  private pass?: ScreenPass
  private world?: THREE.Group
  constructor(private map: Layout) {
    this.depth = new SolarDepth(map)
  }
  private allocate(world: THREE.Group, trace: boolean, headlights?: Headlights) {
    if (this.pass && trace === !!this.index && this.world === world) return this.pass
    this.world = world
    this.pass?.dispose()
    this.index?.dispose()
    this.index = trace ? new SceneIndex(world) : undefined
    this.pass = new ScreenPass(
      'Indirect and participating media',
      illumination,
      {
        cover: { value: null },
        coverRegion: { value: new THREE.Vector2() },
        hasCover: { value: false },
        wind: { value: 0 },
        clouds: { value: (this.clouds ??= cloudCover()) },
        picture: { value: null },
        sceneDepth: { value: null },
        solar: { value: null },
        worldFromView: { value: null },
        inverseLens: { value: null },
        sunSpace: { value: this.depth.matrix },
        clipFromWorld: { value: new THREE.Matrix4() },
        sunDirection: { value: sunVector(this.map) },
        sunTint: { value: new THREE.Color(this.map.style.sun) },
        floorTint: { value: new THREE.Color(this.map.style.lane).multiplyScalar(0.49) },
        shafts: { value: true },
        ambient: { value: true },
        tracing: { value: false },
        density: { value: this.map.style.atmosphere },
        sampleSteps: { value: 20 },
        contactSteps: { value: 12 },
        specularRays: { value: 1 },
        diffuseRays: { value: 1 },
        rayReach: { value: 92 },
        diffuseReach: { value: 47 },
        pixel: { value: new THREE.Vector2() },
        ...this.index?.uniforms,
        ...headlights?.uniforms,
      },
      { TRACE: trace ? 1 : 0, SHALLOWS: this.map.wetlands?.length ? 1 : 0, HEADS: headlights ? 1 : 0 },
    )
    return this.pass
  }
  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    frame: THREE.WebGLRenderTarget,
    plan: RenderPlan,
    { world, tanks, reflectionOnly, wind, headlights }: LightingInputs,
    cover: THREE.Texture | null,
    region: THREE.Vector2,
  ) {
    const pass = this.allocate(world, plan.tracing, headlights)
    const scale = Math.min(
      plan.ultra ? 0.71 : plan.high ? 0.545 : 0.4,
      Math.sqrt((plan.ultra ? 1040000 : plan.high ? 740000 : 317000) / (frame.width * frame.height)),
    )
    const w = Math.max(1, Math.round(frame.width * scale)),
      h = Math.max(1, Math.round(frame.height * scale))
    this.target ??= new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false })
    this.target.setSize(w, h)
    const u = pass.material.uniforms
    u.cover.value = cover
    u.hasCover.value = !!cover
    u.coverRegion.value = region
    u.wind.value = wind
    u.picture.value = frame.texture
    u.sceneDepth.value = frame.depthTexture
    u.solar.value = this.depth.get(renderer, world)
    u.worldFromView.value = camera.matrixWorld
    u.inverseLens.value = camera.projectionMatrixInverse
    u.clipFromWorld.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    u.pixel.value.set(1 / frame.width, 1 / frame.height)
    u.shafts.value = plan.shafts && !this.map.style.night
    u.ambient.value = plan.ambient
    u.tracing.value = plan.tracing
    u.sampleSteps.value = plan.ultra ? 48 : plan.high ? 28 : 14
    u.contactSteps.value = plan.ultra ? 20 : plan.high ? 14 : 10
    u.specularRays.value = plan.specularRays
    u.diffuseRays.value = plan.diffuseRays
    u.rayReach.value = plan.rayReach
    u.diffuseReach.value = plan.diffuseReach
    const count = this.index?.update(tanks, camera.position, reflectionOnly) ?? 0
    const data = renderer.domElement.dataset
    const budget = plan.tracing
      ? plan.specularRays +
        ' specular + ' +
        (plan.ambient ? plan.diffuseRays : 0) +
        ' diffuse · ' +
        w +
        '×' +
        h
      : 'off'
    if (data.rayBudget !== budget) data.rayBudget = budget
    const stats = String(count)
    if (data.rayTriangles !== stats) data.rayTriangles = stats
    pass.draw(renderer, this.target)
    return this.target.texture
  }
  dispose() {
    this.target?.dispose()
    this.target = undefined
    this.depth.dispose()
    this.clouds?.dispose()
    this.clouds = undefined
    this.index?.dispose()
    this.index = undefined
    this.pass?.dispose()
    this.pass = undefined
    this.world = undefined
  }
}
