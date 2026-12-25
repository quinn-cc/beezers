import { Visor, fractures } from './fractures.js'
import { refraction } from './phase.js'
import { CameraShutter, cameraMotion } from './camera-motion.js'
import { edgeResolve, microContrast } from './resolve.js'
import { cascadeLighting } from './cascades.js'
import type { Beams } from './beams.js'
import type { Bolts } from './bolts.js'
import type { Wreckage } from '../wreckage.js'
import { WaveOptics, optics, type Waves } from './waves.js'
import * as THREE from 'three'
import { Lighting, type LightingInputs } from './lighting.js'
import type { Layout } from '../../../shared/content.js'
import { Volumes, resolveFire } from './fire.js'
import { sunVector } from './environment.js'
import { panoramaShader, type Sky } from '../sky.js'
import { ScreenPass } from './pass.js'
import { exportRoughness } from './surfaces.js'
import type { RenderPlan } from './profile.js'
import type { Prefs } from '../../profile.js'

// The gas pass can occupy a subset of the render target. Clamp every
// reconstruction tap to the last rendered texel, including bloom.
const sampleFire = `
  uniform sampler2D fire;
  uniform vec2 fireRegion;
  vec4 readFire(vec2 uv,vec2 offset){
    vec2 texel=1./vec2(textureSize(fire,0));
    vec2 p=clamp(uv*fireRegion+offset*texel,.5*texel,fireRegion-.5*texel);
    return texture2D(fire,p);
  }
`
const shrink = `
  uniform sampler2D src;
  uniform float first;
  uniform bool burning;
  ${sampleFire}
  void main(){
    vec2 r=.67/vec2(textureSize(src,0)),uv=texCoord;
    vec3 c=(texture2D(src,uv+r).rgb+texture2D(src,uv-r).rgb+
      texture2D(src,uv+vec2(r.x,-r.y)).rgb+texture2D(src,uv+vec2(-r.x,r.y)).rgb)*.25;
    if(first>.5&&burning){
      vec4 cloud=readFire(uv,vec2(0.));
      c=.73*cloud.rgb+c*(1.-cloud.a);
    }
    float value=max(c.r,max(c.g,c.b));
    vec3 light=c*(smoothstep(.69,1.67,value)*.78+smoothstep(1.1,4.,value)*.22);
    gl_FragColor=vec4(min(vec3(9.),mix(c,light,first)),1.);
  }
`

const distortion = `
  uniform sampler2D picture,sceneDepth;
  uniform vec2 range;
  float viewDistance(vec2 uv){
    float z=texture2D(sceneDepth,uv).x;
    return range.x/(1.-z*(1.-range.x/range.y));
  }
  ${panoramaShader}
  ${optics}
  ${edgeResolve}
  ${refraction}
  ${fractures}
`
const basicDisplay = `
  ${distortion}
  ${sampleFire}
  ${resolveFire}
  uniform bool burning;
  void main(){
    vec2 uv=texCoord;
    vec2 cracks=brokenGlass(uv);
    vec3 transmission;
    vec3 radiance=shell(uv,transmission);
    vec3 fringe=vec3(0.);
    if(phaseLens.x+phaseLens.w>0.)fringe=phaseUV(uv);
    vec3 c=texture2D(picture,uv).rgb;
    if(smoothEdges)c=antiAlias(c,uv);
    if(burning){
      vec4 cloud=resolveFire(uv);
      c=c*(1.-cloud.a)+cloud.rgb;
    }
    if(phaseLens.x+phaseLens.w>0.)c=phaseLight(c,uv,fringe);
    gl_FragColor=vec4(silverEdge(c*transmission+radiance,cracks),1.);
    #include <colorspace_fragment>
    if(phaseLens.x+phaseLens.w>0.)gl_FragColor.rgb=phaseDisplay(gl_FragColor.rgb,texCoord,fringe);
  }
`
const display = `
  ${distortion}
  uniform sampler2D glowA,glowB,glowC,lighting;
  ${sampleFire}
  uniform float bloom,exposure,blackPoint;
  uniform bool burning;
  // Reconstruct the low-resolution lighting without leaking dark contact
  // shadows or bright sun across foreground silhouettes.
  vec4 resolveLight(vec2 uv){
    vec2 size=vec2(textureSize(lighting,0));
    float z=viewDistance(uv);
    float r=texture2D(picture,uv).a;
    float sharp=mix(2.38,1.26,smoothstep(.22,.76,r));
    vec2 px=uv*size-.5;
    vec2 nearest=floor(px+.5);
    vec4 sum=vec4(0.);
    float weight=0.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 node=nearest+vec2(x,y);
      vec2 coord=(node+.5)/size;
      vec2 delta=node-px;
      float dz=abs(viewDistance(coord)-z)/(.026+.021*z);
      float dr=abs(texture2D(picture,coord).a-r);
      float w=exp(-sharp*dot(delta,delta))/(1.+dz*dz*4.+dr*dr*14.);
      sum+=texture2D(lighting,coord)*w;
      weight+=w;
    }
    return mix(vec4(0.,0.,0.,1.),sum/max(1.e-6,weight),smoothstep(.002,.27,weight));
  }
  ${resolveFire}
  ${cameraMotion}
  ${microContrast}
  vec3 tent(sampler2D tex,vec2 uv){
    vec2 p=1./vec2(textureSize(tex,0));
    return (2.*texture2D(tex,uv).rgb+
      texture2D(tex,uv+p).rgb+texture2D(tex,uv-p).rgb+
      texture2D(tex,uv+vec2(-p.x,p.y)).rgb+texture2D(tex,uv+vec2(p.x,-p.y)).rgb)/6.;
  }
  // Leave midtones saturated and keep a continuous shoulder above paper white.
  vec3 film(vec3 rgb){
    rgb=max(vec3(0.),(rgb-vec3(blackPoint))*1.055);
    float top=max(rgb.r,max(rgb.g,rgb.b));
    float wide=max(0.,top-.53);
    float compressed=.53+.47*wide/(.47+wide);
    float gain=top>.53 ? compressed/top : 1.;
    vec3 mapped=rgb*gain;
    float neutral=smoothstep(.08,.6,min(mapped.r,min(mapped.g,mapped.b)));
    mapped=mix(mapped,vec3(compressed),(.055+.34*neutral)*wide/(wide+2.4));
    return max(vec3(0.),mix(vec3(luma(mapped)),mapped,1.045));
  }
  void main(){
    vec2 uv=texCoord;
    vec2 cracks=brokenGlass(uv);
    vec3 transmission;
    vec3 radiance=shell(uv,transmission);
    vec3 fringe=vec3(0.);
    if(phaseLens.x+phaseLens.w>0.)fringe=phaseUV(uv);
    vec3 rgb=texture2D(picture,uv).rgb;
    if(smoothEdges)rgb=antiAlias(rgb,uv);
    if(clarity>.0)rgb=sharpen(rgb,uv,clarity*(smoothEdges?.54:1.));
    if(shutter>0.)rgb=exposeMotion(rgb,uv);
    vec4 influence=resolveLight(uv);
    rgb=rgb*influence.a+influence.rgb;
    if(burning){
       vec4 cloud=resolveFire(uv);
       rgb=cloud.rgb+rgb*(1.-cloud.a);
    }
    if(bloom>0.)rgb+=bloom*(tent(glowA,uv)*.48+tent(glowB,uv)*.35+tent(glowC,uv)*.17);
    rgb=rgb*transmission+radiance;
    if(phaseLens.x+phaseLens.w>0.)rgb=phaseLight(rgb,uv,fringe);
    vec2 fromCenter=uv*2.-1.;
    float falloff=1.-.095*smoothstep(.32,1.83,dot(fromCenter,fromCenter));
    gl_FragColor=vec4(silverEdge(film(rgb*exposure*falloff),cracks),1.);
    #include <colorspace_fragment>
    if(phaseLens.x+phaseLens.w>0.)gl_FragColor.rgb=phaseDisplay(gl_FragColor.rgb,texCoord,fringe);
  }
`

export class Pipeline {
  private frame?: THREE.WebGLRenderTarget
  private half: THREE.WebGLRenderTarget[] = []
  private down = new ScreenPass('Bright pass', shrink, {
    src: { value: null },
    first: { value: 1 },
    burning: { value: false },
    fire: { value: null },
    fireRegion: { value: new THREE.Vector2(1, 1) },
  })
  private optics = new WaveOptics()
  readonly visor = new Visor()
  private phaseLens = { value: new THREE.Vector4(0, 0, 1, 0) }
  private simple?: THREE.WebGLRenderTarget
  private resolve = new ScreenPass(
    'Scene resolve',
    `
    uniform sampler2D picture;
    ${edgeResolve}
    void main(){
      vec3 texel=texture2D(picture,texCoord).rgb;
      gl_FragColor=vec4(smoothEdges?antiAlias(texel,texCoord):texel,1.);
      #include <colorspace_fragment>
    }`,
    { picture: { value: null }, smoothEdges: { value: false } },
  )
  private fallback = new ScreenPass('Heat refraction', basicDisplay, {
    ...this.optics.uniforms,
    phaseLens: this.phaseLens,
    visor: { value: this.visor.state },
    burning: { value: false },
    fire: { value: null },
    fireRegion: { value: new THREE.Vector2(1, 1) },
    smoothEdges: { value: false },
    picture: { value: null },
    sceneDepth: { value: null },
    range: { value: new THREE.Vector2() },
  })
  readonly shutter = new CameraShutter()
  private final = new ScreenPass('Highlight rolloff', display, {
    ...this.optics.uniforms,
    phaseLens: this.phaseLens,
    visor: { value: this.visor.state },
    ...this.shutter.uniforms,
    burning: { value: false },
    fire: { value: null },
    fireRegion: { value: new THREE.Vector2(1, 1) },
    sceneDepth: { value: null },
    lighting: { value: null },
    range: { value: new THREE.Vector2() },
    picture: { value: null },
    glowA: { value: null },
    glowB: { value: null },
    glowC: { value: null },
    bloom: { value: 0 },
    exposure: { value: 1 },
    blackPoint: { value: 0.012 },
    clarity: { value: 0 },
    smoothEdges: { value: false },
  })
  private size = new THREE.Vector2()
  private indirect: Lighting
  private clouds: Volumes
  private warm = false
  private thermal = false
  private prepared?: string
  constructor(map: Layout, sky: Sky) {
    for (const pass of [this.final, this.fallback]) {
      const u = pass.material.uniforms
      sky.inject(u)
      u.waveSun = sky.root.material.uniforms.sun
      u.waveAxis = sky.root.material.uniforms.lightDirection
    }
    // Preserve the very low radiance of moonlit stone. Unlit geometry stays black.
    if (map.style.night) this.final.material.uniforms.blackPoint.value = 0.0002
    this.indirect = new Lighting(map)
    this.clouds = new Volumes(sunVector(map))
  }
  private fit(renderer: THREE.WebGLRenderer, plan: RenderPlan) {
    const { x: w, y: h } = renderer.getDrawingBufferSize(this.size)
    const samples = plan.samples
    if (this.frame?.width === w && this.frame.height === h && this.frame.samples === samples)
      return this.frame
    this.clear()
    const depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType)
    this.frame = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthTexture, samples })
    this.frame.texture.name = 'Linear scene and roughness'
    for (let i = 1; i <= 5; i++)
      this.half.push(
        new THREE.WebGLRenderTarget(Math.max(1, w >> i), Math.max(1, h >> i), {
          type: THREE.HalfFloatType,
          depthBuffer: false,
        }),
      )
    return this.frame
  }
  private renderScene(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    plan: RenderPlan,
    inputs: LightingInputs,
    wreckage: Wreckage,
  ) {
    // The probe adds USE_ENVMAP to surface shaders. If its availability
    // changes, prime the carried flag and debris for the new lighting too.
    const mode =
      (plan.hdr ? 'hdr' : plan.low ? 'low' : 'standard') +
      (plan.lights ? '-lit' : '') +
      (scene.environment ? '-probe' : '')
    if (this.prepared === mode) return renderer.render(scene, camera)
    const remove = wreckage.prepare(scene, !plan.low)
    let cloth: THREE.Mesh | undefined
    try {
      // compile() links the program, but Three defers uniform discovery to
      // the first draw. Running a zero-length draw here avoids a synchronous
      // GPU readback when the first carried flag appears (also in a window).
      for (const tank of inputs.tanks.values()) {
        const flag = tank.pennants[0]?.mesh
        if (!flag) continue
        if (!plan.low) cascadeLighting(flag.material)
        const proxy = new THREE.PlaneGeometry(1, 1)
        proxy.setDrawRange(0, 0)
        cloth = new THREE.Mesh(proxy, flag.material)
        cloth.frustumCulled = false
        cloth.receiveShadow = true
        cloth.castShadow = !plan.low
        scene.add(cloth)
        break
      }
      // Three selects shadow variants before collecting the lights on the
      // first render. Compile against the actual scene first so shadow and
      // color both use the in-match light count, including for skinned parts.
      if (!plan.low) renderer.compile(cloth ?? new THREE.Group(), camera, scene)
      renderer.render(scene, camera)
      this.prepared = mode
    } finally {
      cloth?.removeFromParent()
      cloth?.geometry.dispose()
      remove()
    }
  }
  draw(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    plan: RenderPlan,
    prefs: Prefs,
    inputs: LightingInputs,
    waves: Waves,
    beams: Beams,
    bolts: Bolts,
    wreckage: Wreckage,
    phase: THREE.Vector4,
  ) {
    this.phaseLens.value.copy(phase)
    const data = renderer.domElement.dataset
    const burning = plan.volumes && inputs.bursts.length > 0
    if (!burning && data.plumes !== '0') data.plumes = '0'
    if (!plan.volumes && data.fireMarch !== 'off') data.fireMarch = 'off'
    if (data.antialias !== plan.aaLabel) data.antialias = plan.aaLabel
    const active = this.optics.bind(waves, camera, prefs.reduced, beams, bolts)
    if (!plan.hdr) {
      if (this.frame) {
        this.clear()
        this.indirect.dispose()
        this.clouds.clear()
        this.warm = false
      }
      if (renderer.domElement.dataset.rayBudget !== 'off') renderer.domElement.dataset.rayBudget = 'off'
      if (renderer.domElement.dataset.rayTriangles !== '0') renderer.domElement.dataset.rayTriangles = '0'
      const size = renderer.getDrawingBufferSize(this.size)
      const w = Math.max(1, Math.round(size.x * plan.sceneScale)),
        h = Math.max(1, Math.round(size.y * plan.sceneScale))
      const dimensions = w + 'x' + h
      if (data.sceneSize !== dimensions) data.sceneSize = dimensions
      const samples = plan.colorSamples
      if (this.simple && this.simple.samples !== samples) {
        this.simple.dispose()
        this.simple = undefined
      }
      const effects =
        burning || active || this.visor.state.x || this.phaseLens.value.x || this.phaseLens.value.w
      if (!effects && !samples && !plan.fxaa && plan.sceneScale === 1) {
        this.renderScene(renderer, camera, scene, plan, inputs, wreckage)
        return
      }
      this.simple ??= new THREE.WebGLRenderTarget(w, h, {
        samples,
        depthTexture: new THREE.DepthTexture(w, h),
      })
      this.simple.setSize(w, h)
      renderer.setRenderTarget(this.simple)
      this.renderScene(renderer, camera, scene, plan, inputs, wreckage)
      if (!effects) {
        const resolve = this.resolve.material.uniforms
        resolve.picture.value = this.simple.texture
        resolve.smoothEdges.value = plan.fxaa
        this.resolve.draw(renderer, null)
        return
      }
      const bindings = this.fallback.material.uniforms
      renderer.setRenderTarget(null)
      const plume = burning
        ? this.clouds.draw(renderer, this.simple, camera, inputs.bursts, false, prefs.reduced, false)
        : null
      bindings.fire.value = plume
      bindings.burning.value = !!plume
      bindings.fireRegion.value = this.clouds.region
      bindings.picture.value = this.simple.texture
      bindings.smoothEdges.value = plan.fxaa
      bindings.sceneDepth.value = this.simple.depthTexture
      bindings.range.value.set(camera.near, camera.far)
      this.fallback.draw(renderer, null)
      return
    }
    if (data.sceneSize) delete data.sceneSize
    if (this.simple) {
      this.simple.dispose()
      this.simple = undefined
    }
    const frame = this.fit(renderer, plan)
    renderer.setRenderTarget(frame)
    exportRoughness.value = true
    try {
      this.renderScene(renderer, camera, scene, plan, inputs, wreckage)
    } finally {
      exportRoughness.value = false
      renderer.setRenderTarget(null)
    }
    if (!plan.volumes && this.warm) {
      this.clouds.clear()
      this.warm = false
    }
    if (plan.volumes && (!this.warm || plan.ultra !== this.thermal)) {
      this.thermal = plan.ultra
      // Compile and allocate the volume path during entry instead of the
      // first knockout. Cold entry also prepares the voxel-lighting program.
      this.clouds.draw(renderer, frame, camera, [], plan.ultra, prefs.reduced, plan.prelight)
      this.warm = true
    }
    const fire = burning
      ? this.clouds.draw(renderer, frame, camera, inputs.bursts, plan.ultra, prefs.reduced, plan.prelight)
      : null
    for (const pass of [this.down, this.final]) {
      pass.material.uniforms.burning.value = !!fire
      pass.material.uniforms.fire.value = fire
      pass.material.uniforms.fireRegion.value = this.clouds.region
    }
    if (plan.bloom) {
      let src = frame.texture
      for (const [index, target] of this.half.entries()) {
        this.down.material.uniforms.src.value = src
        this.down.material.uniforms.first.value = index === 0 ? 1 : 0
        this.down.draw(renderer, target)
        src = target.texture
      }
    }
    const u = this.final.material.uniforms
    u.picture.value = frame.texture
    u.range.value.set(camera.near, camera.far)
    u.sceneDepth.value = frame.depthTexture
    u.lighting.value = this.indirect.draw(renderer, camera, frame, plan, inputs, fire, this.clouds.region)
    u.glowA.value = this.half[1].texture
    u.glowB.value = this.half[2].texture
    u.glowC.value = this.half[4].texture
    u.bloom.value = plan.bloom ? (prefs.reduced ? 0.061 : 0.13) : 0
    u.exposure.value = prefs.exposure
    u.smoothEdges.value = plan.fxaa
    u.clarity.value = prefs.clarity
    this.final.draw(renderer, null)
  }
  private clear() {
    this.frame?.dispose()
    this.frame = undefined
    for (const rt of this.half) rt.dispose()
    this.half = []
  }
  dispose() {
    this.clear()
    this.indirect.dispose()
    this.clouds.dispose()
    this.simple?.dispose()
    this.resolve.dispose()
    this.fallback.dispose()
    this.down.dispose()
    this.final.dispose()
  }
}
