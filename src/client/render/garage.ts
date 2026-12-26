import { roomCatalog } from '../../shared/teams.js'
import { garageCamera } from './camera.js'
import { hardware, material } from './gpu/finishes.js'
import * as THREE from 'three'
import type { Catalog } from '../../shared/content.js'
import { clamp, randomSeed, TAU } from '../../shared/geometry.js'
import { Batch, daylight, groundShade, release, stone, transform } from './shapes.js'
import { Sky } from './sky.js'
import { ScreenPass } from './gpu/pass.js'
import { device, type RenderPlan } from './gpu/profile.js'
import { edgeResolve } from './gpu/resolve.js'
import { LightProbe } from './gpu/environment.js'
import { physicalTile, prepareSurfaces } from './gpu/surfaces.js'
import { Planting, cypress, pavement, Vines } from './landscape.js'
import { Flares } from './gpu/flares.js'
import { Tank } from './tank.js'

// A brass compass is set into the terrace. Its subdivisions are flush
// geometry, so the gilt edges catch the same moving shadow as the stone.
function deck() {
  const group = new THREE.Group()
  group.rotation.y = -2.31
  const floor = pavement('courtyard', 41, 23, 7.2, '#fbf7ed')
  floor.position.z = 3.46
  group.add(floor)
  const b = new Batch(),
    metal = new Batch(),
    trees = new Batch(),
    plants = new Planting(106)
  const rng = randomSeed(263)
  const ivy = new Vines()
  const brass = '#c5a468',
    light = '#f6da98',
    dark = '#505745'
  for (const [r, d, color] of [
    [4.05, 0.073, dark],
    [4.146, 0.042, brass],
    [4.22, 0.021, light],
    [4.61, 0.035, dark],
    [4.721, 0.067, brass],
    [4.797, 0.015, dark],
  ] as const) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(r, r + d, 160),
      material('bronze', { color, vertexColors: false }),
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.008
    ring.receiveShadow = true
    group.add(ring)
  }
  for (let i = 0; i < 96; i++) {
    const a = (i * TAU) / 96,
      primary = i % 12 === 0,
      half = i % 4 === 0
    const r = primary ? 4.415 : 4.27
    const x = Math.sin(a) * r,
      z = Math.cos(a) * r
    if (primary) {
      metal.add(stone(0), brass, transform([x, 0.009, z], [0.265, 0.014, 0.418], [0, a, 0]))
    } else
      metal.box(
        i % 2 ? dark : brass,
        [x, 0.009, z],
        [half ? 0.037 : 0.018, 0.006, half ? 0.19 : 0.075],
        [0, a, 0],
      )
  }
  // Earth is visible through the irregular band of planting beds.
  const bed = new THREE.RingGeometry(4.98, 7.37, 188, 6)
  const pos = bed.attributes.position
  const uv = bed.attributes.uv
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getY(i),
      a = Math.atan2(z, x)
    const inset = 1 + 0.014 * Math.sin(a * 23) + 0.007 * Math.cos(a * 41) + 0.005 * Math.sin(a * 62)
    pos.setXY(i, x * inset, z * inset)
    uv.setXY(i, x / 4, z / 4)
  }
  const grass = new THREE.Mesh(bed, physicalTile('meadow', { color: '#908653' }))
  grass.rotation.x = -Math.PI / 2
  grass.position.y = 0.005
  grass.receiveShadow = true
  group.add(grass)
  const tones = ['#999780', '#a9a087', '#c8b695', '#ada180']
  for (const side of [-1, 1]) {
    for (let i = 0; i < 10; i++) {
      const x = side * (0.697 + i * 1.394)
      const d = i > 3 ? 0.46 : 0.18
      b.box(tones[i % 4], [x, d / 2, -7.81], [1.38, d, 0.85])
      b.box('#dbcca4', [x, d + 0.045, -7.8], [1.39, 0.09, 0.945])
      if (i === 4 || i === 7) {
        b.box('#68685b', [x, 0.753, -7.8], [0.387, 0.599, 0.387])
        b.cylinder('#a88c59', [x, 1.062, -7.8], [0.462, 0.128, 0.462], 8)
        b.cylinder('#685640', [x, 1.336, -7.8], [0.339, 0.454, 0.339], 8, undefined, 1.21)
        b.cylinder('#473e34', [x, 1.618, -7.8], [0.534, 0.112, 0.534], 8, undefined, 0.34)
      }
    }
    const wall = new THREE.Matrix4()
    for (let k = 0; k < 4; k++) {
      ivy.trail(
        wall,
        (1.21 + k * 3.4) * side,
        k > 1 ? 0.533 : 0.261,
        -7.31,
        2.45 + Math.abs(Math.sin(k)),
        k > 1 ? 0.85 : 0.6,
      )
    }
    for (let i = 0; i < 36; i++) {
      const a = 0.14 + rng() * 1.94,
        r = 5.45 + rng() * 1.19
      const x = Math.sin(a) * r * side,
        z = -Math.cos(a) * r
      const h = 0.29 + rng() * 0.32
      plants.patch(x, 0, z, 0.44 + rng() * 0.85, 54, h)
      b.add(
        stone(),
        tones[i % 4],
        transform([x, 0.04, z], [rng() * 0.28 + 0.11, 0.2, rng() * 0.33 + 0.15], [0, rng(), 0]),
        0.24,
        true,
      )
    }
    for (let i = 0; i < 13; i++) {
      const x = side * (4.56 + rng() * 1.98)
      plants.patch(x, 0, 1.75 + rng() * 1.5, 0.65, 66, 0.32 + rng() * 0.36)
    }
    for (let i = 0; i < 4; i++) {
      cypress(
        trees,
        side * (6.2 + i * 1.39),
        -1.36,
        -8.91 - rng() * 2.1,
        4.14 + 1.84 * rng(),
        rng,
        '#426539',
        true,
      )
    }
  }
  for (let i = 0; i < 132; i++) {
    const a = rng() * TAU,
      r = 3.4 + rng() * 3
    b.add(
      stone(0),
      tones[i % 4],
      transform(
        [Math.sin(a) * r, 0.008, Math.cos(a) * r],
        [0.025 + rng() * 0.109, 0.03, 0.04 + rng() * 0.068],
        [0, i, 0],
      ),
    )
  }
  plants.add(group)
  ivy.add(group)
  group.add(hardware(b, 'sandstone'), hardware(metal, 'bronze'), hardware(trees, 'leaves'))
  const contact = groundShade(5.6, 6.3, 0.41)
  contact.position.y = 0.016
  group.add(contact)
  return group
}
export class Garage {
  readonly scene = new THREE.Scene()
  readonly camera = garageCamera()
  private tank?: Tank
  private preview = ''
  private base = ''
  private paint = ''
  private angle = 0
  private wanted = 0
  readonly hoverLights = Array.from({ length: 2 }, () => new THREE.PointLight(0xffffff, 0, 3.15, 2))
  private flares = new Flares()
  private zoom = 0
  private lookY = 1.36
  private enter = 0
  private drag?: { x: number; angle: number }
  private focus = false
  private light: THREE.DirectionalLight
  private sky?: Sky
  private probe?: LightProbe
  private frame?: THREE.WebGLRenderTarget
  private resolve = new ScreenPass(
    'Terrace',
    `
    uniform sampler2D picture;
    ${edgeResolve}
    void main(){
      // Keep the antialiased silhouette premultiplied over the CSS sky.
      vec4 texel=texture2D(picture,texCoord);
      if (smoothEdges && texel.a > .999) texel.rgb = antiAlias(texel.rgb, texCoord);
      gl_FragColor=vec4(texel.rgb/max(.0001,texel.a),texel.a);
      #include <colorspace_fragment>
      gl_FragColor.rgb *= texel.a;
    }
  `,
    { picture: { value: null }, smoothEdges: { value: false } },
  )
  constructor(
    private readonly catalog: Catalog,
    native = false,
  ) {
    this.catalog = roomCatalog(catalog, { teams: [], mode: 'solo' })
    if (!native) {
      this.sky = new Sky(catalog.maps[catalog.defaults.map])
      this.probe = new LightProbe(this.scene, this.sky.root, new THREE.Color('#b19b78'))
    }
    this.light = daylight(this.scene, 6.6, 0xfff4dc, true)
    this.light.position.set(4.9, 8.61, -6.6)
    this.light.shadow.normalBias = 0.009
    this.light.shadow.bias = -0.00021
    const kicker = new THREE.DirectionalLight(0x9ad9ff, 1.38)
    kicker.position.set(-2, 3, 6)
    this.scene.add(kicker, deck(), this.flares.mesh, ...this.hoverLights)
    this.camera.position.set(-7.57, 3.73, -7.41)
    this.camera.lookAt(0, 1.36, 0)
    this.scene.fog = new THREE.Fog(0xc2e4f7, 12.5, 34)
  }
  private low = false
  select(model: string, team: string, preview = '', low = this.low) {
    this.low = low
    this.base = model
    this.paint = team
    this.preview = preview
    if (this.focus) model = this.catalog.flags[preview]?.appearance?.model ?? model
    const cloth = low ? 'fixed' : 'wave'
    const sameTank = this.tank?.model.id === model && this.tank.team.id === team
    if (sameTank && this.tank?.cloth === cloth) return
    this.tank?.dispose()
    this.tank = new Tank(
      this.catalog.models[model],
      this.catalog.teams[team],
      this.catalog,
      true,
      true,
      cloth,
    )
    this.scene.add(this.tank.root)
    if (!sameTank) {
      this.angle = -0.25
      this.wanted = 0
      this.enter = 0.21
    }
  }
  resize(w: number, h: number) {
    const aspect = w / h
    const portrait = aspect <= 1
    const span = portrait ? Math.max(9.56 / aspect, 13.42) : Math.max(7.4, 11.82 / aspect)
    this.camera.fov = (2 * Math.atan(span / 20.6)) / DEGREE
    const cx = portrait ? 0.521 : aspect < 1.22 ? 0.695 : 0.69
    const cy = portrait ? (this.focus ? 0.276 : 0.35) : 0.511
    this.camera.aspect = aspect
    this.camera.setViewOffset(w, h, (0.5 - cx) * w, (0.5 - cy) * h, w, h)
    this.camera.updateProjectionMatrix()
  }
  pointer(action: 'start' | 'move' | 'end', x: number) {
    if (action === 'start') this.drag = { x, angle: this.wanted }
    else if (action === 'move' && this.drag) this.wanted = this.drag.angle + (x - this.drag.x) * 0.009
    else if (action === 'end') this.drag = undefined
  }
  setFocus(focus: boolean, w = innerWidth, h = innerHeight) {
    if (focus !== this.focus) {
      this.focus = focus
      if (this.base) this.select(this.base, this.paint, this.preview)
      this.wanted = 0
      this.resize(w, h)
    }
  }
  get mainLight() {
    return this.light
  }
  advance(t: number, dt: number, reduced: boolean) {
    if (!this.tank) return
    this.angle += (this.wanted - this.angle) * (1 - Math.exp(-dt * 13))
    this.enter = clamp(this.enter - dt, 0, 1)
    // Leave room on both sides of the turntable for overhanging fittings.
    const flag = this.focus ? this.catalog.flags[this.preview] : undefined
    const fit = flag?.appearance
    const mix = reduced ? 1 : 1 - Math.exp(-dt * 10)
    const zoom = this.focus ? (fit?.height ? 0.23 : fit ? -0.184 : -0.12) : 0
    this.zoom += (zoom - this.zoom) * mix
    const height = fit?.treads ? 2.07 : flag?.motion.bury ? 2.52 : fit?.height ? 3.06 : fit ? 4.48 : 3.73
    this.camera.position.y += (height - this.camera.position.y) * mix
    const aim = fit?.height ? 0.79 : flag?.motion.bury ? 0.89 : 1.36
    this.lookY += (aim - this.lookY) * mix
    this.camera.lookAt(0, this.lookY, 0)
    this.camera.zoom = 1 + this.zoom
    this.camera.updateProjectionMatrix()
    const lean = reduced ? 0 : Math.sin(t * 0.38) * 0.023
    this.tank.root.position.y = reduced ? 0 : 0.5 * this.enter * this.enter
    this.tank.animateGarage(this.angle + lean, t, this.focus ? this.preview : '', reduced)
    this.flares.begin(dt, reduced)
    this.flares.exhaust(this.tank, t, reduced, 0)
    this.flares.end()
    for (let i = 0; i < this.hoverLights.length; i++) {
      const light = this.hoverLights[i]
      if (i >= this.flares.lightCount) {
        light.intensity = 0
        continue
      }
      const { at, color, gain } = this.flares.lights[i]
      light.position.copy(at)
      light.intensity = gain
      light.color.set(color)
    }
    this.scene.updateMatrixWorld()
    this.camera.updateMatrixWorld()
  }
  render(renderer: THREE.WebGLRenderer, t: number, dt: number, reduced: boolean, plan?: RenderPlan) {
    if (!this.tank) return
    if (plan && this.low !== plan.low) this.select(this.base, this.paint, this.preview, plan.low)
    this.advance(t, dt, reduced)
    this.probe?.prepare(renderer)
    if (renderer.shadowMap.enabled) prepareSurfaces(renderer)
    const scale = plan?.sceneScale ?? 1
    const width = Math.max(1, Math.round(renderer.domElement.width * scale))
    const height = Math.max(1, Math.round(renderer.domElement.height * scale))
    const multi = !plan || plan.samples || plan.colorSamples
    const samples = multi && width * height < 3700000 ? device(renderer).colorSamples : 0
    const smooth = !!plan && (plan.fxaa || (!!multi && !samples))
    if (!samples && !smooth && scale === 1) {
      this.releaseFrame()
      renderer.render(this.scene, this.camera)
      return
    }
    if (this.frame && this.frame.samples !== samples) this.releaseFrame()
    this.frame ??= new THREE.WebGLRenderTarget(width, height, { samples, resolveDepthBuffer: false })
    this.frame.setSize(width, height)
    renderer.setRenderTarget(this.frame)
    renderer.render(this.scene, this.camera)
    this.resolve.material.uniforms.picture.value = this.frame.texture
    this.resolve.material.uniforms.smoothEdges.value = smooth
    this.resolve.draw(renderer, null)
  }
  releaseFrame() {
    if (!this.frame) return
    this.frame.dispose()
    this.frame = undefined
    this.resolve.material.uniforms.picture.value = null
  }
  invalidate() {
    this.sky?.invalidate()
    this.releaseFrame()
    this.probe?.dispose()
    release(this.scene, true)
  }
  dispose() {
    this.releaseFrame()
    this.resolve.dispose()
    this.probe?.dispose()
    this.sky?.dispose()
    if (this.sky) release(this.sky.root)
    release(this.scene)
  }
}
const DEGREE = Math.PI / 180
