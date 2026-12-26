import { plumeTexture } from './plume.js'
import { PlumeLighting, plumeSlots, sampleVoxels } from './prelight.js'
import * as THREE from 'three'
import { combustion } from './soot.js'
import { maxBursts as maximum, type Fireball } from './lamps.js'
import { ScreenPass } from './pass.js'

export const volume = `
  uniform highp sampler3D vapor,flow;
  uniform bool atlasReady,softFlash,ldr;
  ${sampleVoxels}
  uniform sampler2D opaqueDepth;
  uniform mat4 inverseLens,viewToWorld;
  uniform vec4 bursts[${maximum}];
  uniform vec4 phases[${maximum}];
  uniform int count,steps;
  uniform vec3 sun;
  const mat3 twist=mat3(.8,.48,-.36,-.6,.64,-.48,0.,.6,.8);
  // Approximate the shift of visible emission from dull red to white
  // with increasing heat. Values are linear scene radiance for HDR bloom.
  vec3 emission(float t){
    vec3 a=mix(vec3(.062,.002,.001),vec3(1.25,.064,.002),smoothstep(.14,.385,t));
    vec3 b=mix(a,vec3(3.77,.64,.014),smoothstep(.355,.585,t));
    vec3 c=mix(b,vec3(7.11,3.34,.18),smoothstep(.515,.763,t));
    return mix(c,vec3(15.6,13.2,7.25),smoothstep(.698,1.073,t));
  }

  // Relative blackbody band response at 650, 550 and 465 nm, normalized
  // to a daylight white point. Compress only the total energy for display.
  vec3 thermal(float heat){
    float t=clamp(heat,0.,1.22);
    float kelvin=735.+t*(1430.+t*1140.);
    vec3 bands=vec3(22135.,26160.,30942.);
    vec3 ratio=(exp(bands/5800.)-1.)/(exp(bands/kelvin)-1.);
    vec3 chroma=ratio/max(ratio.x,1.e-14);
    // Shape the hot core separately so fine orange filaments remain
    // visible next to near-white gas after the HDR rolloff.
    float core=smoothstep(.78,1.18,t);
    chroma=mix(chroma*vec3(1.,1.07,.86),vec3(1.,.94,.81),core*.76);
    return chroma*(.052+13.25*t*t*(.43+.58*t));
  }
  float hash(vec2 p){return fract(52.991*fract(.06711056*p.x+.00583715*p.y));}
  // A second path samples the same 3D simulation directly for smaller
  // projections and on hardware without floating-point render targets.
  // A procedural density field covers the gap while the atlas streams in.
  vec3 flowOffset(float k){
    return vec3(mod(k,4.),mod(floor(k/4.),4.),floor(k/16.))/vec3(4.,4.,3.);
  }
  // The pressure front sweeps dust outwards while a buoyant column
  // feeds a curling toroidal cap. Shape samples reuse the same eddies,
  // optical depth, orange-hot emission and occlusion as ordinary bursts.
  vec4 anvil(vec3 p,float cycle){
    float lift=smoothstep(.065,.60,cycle);
    float crown=mix(-.25,.48,lift)+.065*smoothstep(.61,1.,cycle);
    float r=length(p.xz);
    float y=p.y-crown;
    float curl=length(vec2(r-.47*lift,(y+.036)*1.23));
    float radius=mix(.64,.35,lift);
    float roll=1.-smoothstep(.50,1.1,curl/radius);
    float dome=1.-smoothstep(.54,1.07,length(vec2(r/(.58+.14*lift),y/(.59-.22*lift))));
    float head=max(roll,.90*dome);
    float waist=.16+.31*pow(clamp(abs(p.y+.14)*1.52,0.,1.),3.);
    float stem=(1.-smoothstep(.44,1.22,r/waist))*(1.-smoothstep(crown-.08,crown+.09,p.y));
    float dust=.49*(1.-smoothstep(.035,.175,abs(p.y+.80)))*(1.-smoothstep(.44,.98,r));
    float gas=max(head,max(dust,stem*.84));
    // A luminous throat fans into the underside of the cap. Leave the
    // outer roll cooler so that the rising folds remain legible.
    float throat=(1.-smoothstep(.10,.34+.13*lift,r))*
      smoothstep(-.86,-.65,p.y)*(1.-smoothstep(-.1,.18,y));
    float base=(1.-smoothstep(.12,.47,length(vec2(r,p.y+.63))));
    float heat=(.76+.19*roll)*head+.32*stem+.22*throat+.31*base;
    heat*=1.-.73*smoothstep(.27,.92,cycle);
    return vec4(gas,heat,2.02*gas+.32*stem,.36*heat);
  }
  vec4 mediumAt(vec3 p,float layer,float cycle){
    if(layer< -1.5)return anvil(p,cycle);
    if(layer>=0.)return voxel(p,layer);
    vec2 gas;
    if(atlasReady){
      float k=cycle*47.;
      vec3 st=clamp(.5+.5*p,vec3(.0078125),vec3(.9921875))/vec3(4.,4.,3.);
      gas=mix(textureLod(flow,st+flowOffset(floor(k)),0.).rg,
              textureLod(flow,st+flowOffset(min(47.,floor(k)+1.)),0.).rg,fract(k));
    }else{
      float n=textureLod(vapor,.093*p+vec3(.4,-.16*cycle,.23),0.).g;
      float r=length(p*vec3(1.,1.12-.4*cycle,1.))-.35*(n-.5);
      gas=vec2(.78*(1.-smoothstep(.25,.83,r)),(.73-.43*cycle)*(1.-smoothstep(.11,.89,r)));
    }
    return vec4(gas,2.6*gas.r,.25*gas.g);
  }
  // Integrate only the part of a ray between the near boundary and
  // the first opaque object. Front-to-back transmittance lets detached
  // pieces disappear into dense smoke and re-emerge on the other side.
  void integrate(float layer,vec4 burst,vec4 phaseData,vec3 eye,vec3 ray,float stop,inout vec4 light,inout float shade){
    float t=phaseData.x,seed=phaseData.y,cycle=phaseData.z,size=burst.w;
    vec3 relative=eye-burst.xyz;
    float along=-dot(relative,ray);
    float fade=(1.-smoothstep(1.34,3.35,t))*(softFlash?.72:1.);
    mat2 turn=mat2(cos(seed),sin(seed),-sin(seed),cos(seed));
    // A sun ray from the nearest solid object projects the moving cloud
    // onto the paving, walls, passing vehicles and detached pieces.
    vec3 surface=relative+stop*ray;
    float len=-dot(surface,sun);
    vec3 spot=(surface+sun*len)/size;
    if(layer>=0.&&len>0.&&len<85.&&dot(spot,spot)<.9){
       vec3 offset=sun*.263;
       spot.xz=turn*spot.xz;
       offset.xz=turn*offset.xz;
       float density=voxel(spot,layer).r;
       density+=.68*(voxel(spot+offset,layer).r+voxel(spot-offset,layer).r);
       shade*=1.-.45*fade*smoothstep(.14,.63,t)*smoothstep(.01,.97,density);
    }
    if(along< -1.11*size||along-1.11*size>stop||dot(relative,relative)-along*along>1.22*size*size)return;
    relative.xz=turn*relative.xz;
    ray.xz=turn*ray.xz;
    vec3 dir=sun;dir.xz=turn*dir.xz;
    vec3 inv=1./(ray+vec3(1.e-8));
    vec3 a=(-vec3(size)-relative)*inv,b=(vec3(size)-relative)*inv;
    vec3 lo=min(a,b),hi=max(a,b);
    float reach=sqrt(max(0.,1.214*size*size-dot(relative,relative)+along*along));
    float nearT=max(max(.22,along-reach),max(max(lo.x,lo.y),lo.z));
    float farT=min(min(stop,along+reach),min(min(hi.x,hi.y),hi.z));
    if(nearT>=farT)return;
    // Keep the same maximum world-space spacing for short columns. Eyes
    // inside a cloud and partially occluded edges need fewer samples.
    float distance=farT-nearT;
    float rate=smoothstep(.014,.133,size/max(1.,along));
    int passes=layer>=0.?steps:min(steps,int(16.+rate*32.));
    if(layer< -1.5)passes=min(steps,int(31.+rate*40.));
    float delta=max(distance,1.87*size)/float(passes);
    // A reduced gas viewport magnifies the interleaved pattern up close.
    // Keep the sample near the middle of its interval inside the fire.
    float eyeDistance=length(relative)/size;
    float spread=layer< -1.5?.12:mix(.22,1.,smoothstep(1.25,2.5,eyeDistance));
    float jitter=.5+spread*(hash(gl_FragCoord.xy)-.5);
    vec3 p=(relative+ray*(nearT+delta*jitter))/size;
    vec3 stepRay=ray*delta/size;
    bool rising=layer< -1.5;
    float cooling=rising?.095+.39*cycle+.105*t:.17+.625*cycle+.14*t;
    float flash=softFlash?0.:.53*exp(-10.*t);
    float flame=rising?1.-smoothstep(1.12,2.12,t):1.-smoothstep(.83,1.27,t);
    float lift=smoothstep(.23,1.78,t);
    // The cockpit can sit inside the luminous core. After the first flash
    // compress the hottest part of its color ramp so folds stay visible.
    float inside=(1.-smoothstep(.38,.97,eyeDistance))
                *smoothstep(.017,.096,t)*(1.-smoothstep(.31,.78,t));
    vec3 phase=vec3(seed,11.-6.*cycle,2.*seed-6.);
    // Keep all density and light samples on the same execution path.
    // Diverging on empty voxels produced tile seams on ANGLE/NVIDIA.
    for(int i=0;i<passes;i++){
      if(light.a>.994 || (float(i)+jitter)*delta>=distance)break;
      vec3 q=p;
      p+=stepRay;

      // Carry secondary curls with the simulated plume. Smaller eddies
      // evolve more quickly. Keep the fine motion coherent between frames.
      vec3 coord=q*(8.4+.91*cycle)+phase;
      vec4 broad=textureLod(vapor,coord/64.,0.)-.5;
      coord=twist*(coord*2.26+2.21*broad.rba)+vec3(cycle*3.,0.,-cycle*1.4);
      vec4 fine=textureLod(vapor,coord/64.,0.)-.5;
      vec4 grit=textureLod(vapor,(twist*(coord*2.17+fine.rba*1.46)+vec3(0.,-3.6*cycle,1.))/64.,0.)-.5;
      vec4 dust=textureLod(vapor,(twist*coord*5.81+grit.rba*2.44)/64.,0.)-.5;
      vec3 point=q+.144*broad.rba+.064*fine.rba+.044*grit.rba+.03*dust.rba;
      float billow=dust.g+.73*grit.g+.61*fine.g;
      point*=1.-.118*billow;
      if(rising){
        // Give the cap large evolving folds. Limit the high-frequency
        // displacement before sampling optical depth in the cool tail.
        vec4 roll=textureLod(vapor,(q*4.81+phase*.78+vec3(.0,-2.*cycle,.0))/64.,0.)-.5;
        point=q+.237*roll.rba+.128*broad.rba+.054*fine.rba+.022*grit.rba;
        point*=1.-.13*(.28*dust.g+.44*grit.g+.69*fine.g+.38*broad.g);
      }
      vec4 flowState=mediumAt(point,layer,cycle);

      float detail=.48*broad.g+.49*fine.g+.24*grit.g+.28*dust.g+.32*grit.r+.193*dust.b;
      if(rising)detail=.67*broad.g+.58*fine.g+.18*grit.g+.11*dust.g+.055*grit.r;
      float d=flowState.r;
      float density=smoothstep(.07,.49,d*(1.+detail*.84))*(.40+d*1.21);

      if(rising)density*=.62;
      float temp=1.6*flowState.g/(.48+.48*d)+1.09*detail+.23*fine.r+.25*grit.b
                 +flash-cooling-.218*q.y;
      if(rising){
        temp+=.31*detail-.19;
        // Let the hot lower column illuminate nearby drifting dust.
        float firelight=(1.-smoothstep(.08,.81,length(vec2(length(q.xz),q.y+.59))));
        temp+=.22*firelight*(1.-smoothstep(.92,1.59,t));
        // Keep a small white centre and a warm gradient out to the dust.
        float luminous=1.-smoothstep(.06,.36,length(vec2(length(point.xz),point.y+.6)));
        float peak=.80+.47*luminous+.25*detail+.26*max(q.y+.27,0.);
        temp=min(temp,peak+.18*exp(-6.*t));
      }
      float burning=smoothstep(.191,.387,temp)*flame;
      // Resolve the local, dust-perturbed tap at full sample rate. The
      // smooth optical depth and inward glow are shared across rays.
      vec2 nearSun=mediumAt(point+.09*dir+.018*dust.abr,layer,cycle).rg;
      #if THERMAL
      float veil=flowState.z+1.19*nearSun.r;
      #else
      float veil=flowState.z+2.86*nearSun.r;
      #endif
      float warm=flowState.w+max(0.,nearSun.y*1.72-cooling);
      if(rising){
        float optical=anvil(point+dir*.22,cycle).r;
        optical+=.62*anvil(point+dir*.48,cycle).r;
        veil=1.10*d+.88*nearSun.r+2.05*optical;
      }
      float solar=exp(-fade*veil);
      // Light the same displaced surface that supplied density. A
      // second normal from the unperturbed march coordinate also causes
      // block artifacts on some tiled GPU shader paths.
      float rim=smoothstep(-1.,1.,.64*detail+.59*(d-nearSun.r)+.36*dot(dir,point));
      vec3 soot=mix(vec3(.011,.011,.014),vec3(.058,.057,.061),rim*rim);
      float forward=pow(max(0.,dot(ray,dir)),3.);
      soot+=vec3(.374,.345,.309)*solar*(.22+rim+.54*forward);
      soot+=vec3(.012,.021,.035)*lift;
      soot+=vec3(.87,.194,.017)*flame*warm*.39;
      if(rising){
        float pockets=clamp(.42+detail*2.3+(flowState.g-.24),0.,1.);
        soot+=vec3(.78,.107,.006)*smoothstep(.09,.58,cycle)*(1.-smoothstep(.50,.76,cycle))
          *(.12+max(.0,1.-abs(q.y-.28)*2.72))*pockets*pockets;
      }
      float visibleHeat=temp-.46*inside*max(0.,temp-.21);
      #if THERMAL
      vec3 glow=mix(thermal(visibleHeat),emission(visibleHeat),.27);
      #else
      vec3 glow=emission(visibleHeat);
      #endif
      // White ignition rolls off in the first few frames. Keep smoke
      // legible to cameras looking out from inside the core.
      float pulse=softFlash?0.:exp(-t*21.);
      glow=mix(glow,vec3(27.,23.,16.),pulse);
      vec3 color=mix(soot,glow*(softFlash?.21:1.-.37*inside),burning);
      float opacity=1.-exp(-delta*density*fade*max(.42,2.79-1.13*lift-1.77*burning));
      float weight=opacity*(1.-light.a);
      light.rgb+=color*weight;
      light.a+=weight;
    }
  }

  void main(){
    vec4 v=inverseLens*vec4(texCoord*2.-1.,texture2D(opaqueDepth,texCoord).r*2.-1.,1.);
    vec3 eye=viewToWorld[3].xyz,ray=mat3(viewToWorld)*normalize(v.xyz);
    float stop=length(v.xyz)/v.w;
    vec4 sum=vec4(0.);
    float shade=1.;
    for(int i=0;i<count;i++){
      if(sum.a>.994)break;
      integrate(phases[i].w,bursts[i],phases[i],eye,ray,stop,sum,shade);
    }
    float shadow=(1.-shade)*(1.-sum.a);
    sum+=vec4(.022,.032,.049,1.)*shadow;
    if(ldr){
      // A chroma-preserving shoulder for small displays. Independent
      // channel saturation otherwise turns the whole column white.
      float hot=max(sum.r,max(sum.g,sum.b));
      sum.rgb*= (1.-exp(-hot*1.38))/max(hot,.00001);
    }
    gl_FragColor=sum;
  }
`

// Keep geometry and HUD resolution independent of gas overdraw. A broad
// cloud has far less fine screen-space detail than a small distant one.
// Only shrink the active viewport, never reallocate a target mid-blast.
export function volumeViewport(w: number, h: number, coverage: number, thermal = false) {
  // The work scales with covered pixels *and* overlapping plumes. Keep
  // small effects sharp, then trade screen resolution for a bounded number
  // of samples. Ultra retains a larger budget for its temperature detail.
  const load = Math.max(0.01, coverage - 0.2)
  const limit = thermal ? Math.max(192000, 300000 / load) : Math.max(108000, 168000 / load)
  const ratio = Math.min(1, Math.sqrt(limit / (w * h)))
  return { width: Math.max(1, Math.round(w * ratio)), height: Math.max(1, Math.round(h * ratio)) }
}

// One layout for both renderers. Each volume uses the same time slice,
// radiance bounds, frustum and projected-area sampling budget.
export class PlumeFrame {
  readonly events = Array.from({ length: maximum }, () => new THREE.Vector4())
  readonly phases = Array.from({ length: maximum }, () => new THREE.Vector4())
  readonly litPhases = Array.from({ length: plumeSlots }, () => new THREE.Vector4())
  private bounds = new THREE.Sphere()
  private frustum = new THREE.Frustum()
  private projection = new THREE.Matrix4()

  constructor(private sun: THREE.Vector3) {}
  layout(
    camera: THREE.PerspectiveCamera,
    events: Fireball[],
    ultra: boolean,
    frame: { width: number; height: number },
    compact = false,
    prelight = true,
  ) {
    const eye = camera.position
    const d = (p: Fireball) => (p.x - eye.x) ** 2 + (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    const projection = camera.projectionMatrix.elements
    const area = Math.PI * 0.25 * projection[0] * projection[5]
    let used = 0,
      lit = 0,
      coverage = 0
    for (const p of events.slice().sort((a, b) => d(a) - d(b))) {
      const t = p.age
      const expansion = 1 - Math.exp(-t * 8.72)
      const size = p.mushroom
        ? (2.06 + 10.65 * (1 - Math.exp(-5 * t)) + 0.83 * t) * (p.scale ?? 1)
        : 1.68 + 6.23 * expansion + 0.62 * t
      const center = this.bounds.center.set(
        p.x + 0.42 * t * t,
        p.y + (p.mushroom ? 0.83 * size : 1.04 + 1.22 * expansion + 2.91 * t),
        p.z + 0.22 * t * t,
      )
      this.bounds.radius = size * 1.11
      const { x, y, z } = center
      if (!this.frustum.intersectsSphere(this.bounds)) {
        if (!prelight || !p.volume) continue
        // Retain nearby off-screen plumes when they can shadow the view.
        center.addScaledVector(this.sun, -Math.min(85, center.y / Math.max(0.1, this.sun.y)))
        if (!this.frustum.intersectsSphere(this.bounds)) continue
      } else {
        // Use the tangent to the bounding sphere. The usual r² / d²
        // estimate understates the load at the edge and inside a blast.
        const r2 = this.bounds.radius ** 2
        const tangent2 = center.distanceToSquared(eye) - r2
        coverage += tangent2 <= 0 ? 1 : Math.min(1, (area * r2) / tangent2)
      }
      this.events[used].set(x, y, z, size)
      const cache = !p.mushroom && prelight && p.volume > 0 && lit < plumeSlots
      const phase = this.phases[used].set(
        t,
        p.seed,
        Math.min(1, Math.log1p(1.9 * t) / Math.log1p(1.9 * 3.36)),
        p.mushroom ? -2 : cache ? lit : -1,
      )
      if (cache) this.litPhases[lit++].copy(phase)
      if (++used >= maximum) break
    }

    const scale = Math.min(
      compact ? 0.56 : ultra ? 1 : 0.71,
      Math.sqrt((compact ? 490000 : ultra ? 2540000 : 1280000) / (frame.width * frame.height)),
    )
    const w = Math.max(1, Math.round(frame.width * scale)),
      h = Math.max(1, Math.round(frame.height * scale))

    const pressure = THREE.MathUtils.smoothstep(coverage, 0.2, 1.2)
    const steps = compact ? 24 : Math.round(ultra ? 84 - 32 * pressure : 48 - 16 * pressure)
    return { used, lit, steps, w, h, ...volumeViewport(w, h, coverage, ultra) }
  }
}

export class Volumes extends PlumeFrame {
  readonly region = new THREE.Vector2(1, 1)
  private noise?: THREE.Data3DTexture
  private output?: THREE.WebGLRenderTarget
  private pass: ScreenPass
  private lighting: PlumeLighting
  constructor(sun: THREE.Vector3) {
    super(sun)
    this.lighting = new PlumeLighting(sun, this.litPhases)
    this.pass = new ScreenPass('Fire and smoke', volume, {
      vapor: { value: null },
      flow: { value: null },
      atlasReady: { value: false },
      softFlash: { value: false },
      ldr: { value: false },
      illuminated: { value: null },
      bursts: { value: this.events },
      phases: { value: this.phases },
      count: { value: 0 },
      opaqueDepth: { value: null },
      inverseLens: { value: null },
      viewToWorld: { value: null },
      sun: { value: sun },
      steps: { value: 28 },
    })
  }
  draw(
    renderer: THREE.WebGLRenderer,
    frame: THREE.WebGLRenderTarget,
    camera: THREE.PerspectiveCamera,
    events: Fireball[],
    ultra: boolean,
    reduced = false,
    dense = true,
  ) {
    const atlas = plumeTexture()
    const hdr = frame.texture.type === THREE.HalfFloatType
    const { used, lit, w, h, width, height, steps } = this.layout(
      camera,
      events,
      ultra,
      frame,
      !hdr || reduced,
      !!atlas && dense,
    )
    const u = this.pass.material.uniforms
    if (renderer.domElement.dataset.plumes !== String(used)) renderer.domElement.dataset.plumes = String(used)
    if (!used && events.length) return null
    u.vapor.value = this.noise ??= combustion()
    u.flow.value = atlas ?? this.noise
    u.atlasReady.value = !!atlas
    u.softFlash.value = reduced
    u.ldr.value = !hdr
    u.count.value = used
    // Keep texture reads on uniform paths in each compiled program.
    // A dynamic branch inside the voxel loop introduced rectangular
    // artifacts on ANGLE when fragments crossed the plume boundary.
    const thermal = Number(ultra)
    if (this.pass.material.defines.THERMAL !== thermal) {
      this.pass.material.defines.THERMAL = thermal
      this.pass.material.needsUpdate = true
    }
    u.illuminated.value =
      lit || (!events.length && dense && hdr && atlas) ? this.lighting.draw(renderer, lit, thermal) : null
    u.steps.value = steps
    const mode = u.steps.value + ' steps' + (ultra ? ' · thermal' : '')
    if (renderer.domElement.dataset.fireMarch !== mode) renderer.domElement.dataset.fireMarch = mode
    u.opaqueDepth.value = frame.depthTexture
    u.inverseLens.value = camera.projectionMatrixInverse
    u.viewToWorld.value = camera.matrixWorld
    if (this.output && this.output.texture.type !== frame.texture.type) this.clear()
    this.output ??= new THREE.WebGLRenderTarget(w, h, { type: frame.texture.type, depthBuffer: false })
    this.output.setSize(w, h)
    this.output.viewport.set(0, 0, width, height)
    this.region.set(width / w, height / h)
    this.pass.draw(renderer, this.output)
    return this.output.texture
  }
  clear() {
    this.lighting.clear()
    this.output?.dispose()
    this.output = undefined
  }
  dispose() {
    this.noise?.dispose()
    plumeTexture()?.dispose()
    this.clear()
    this.pass.dispose()
    this.lighting.dispose()
  }
}

export const resolveFire = `
  // The integral uses interleaved samples. Resolve the high-contrast
  // temperature boundaries with a small rotated tent. Test alpha against
  // the central sample so a nearby piece keeps its silhouette.
  vec4 resolveFire(vec2 uv){
    vec4 center=readFire(uv,vec2(0.));
    if(center.a<.004)return center;
    vec2 r=vec2(.782,.406);
    vec4 sum=center*1.27;
    float norm=1.27;
    for(int j=0;j<4;j++){
      vec4 tap=readFire(uv,r);
      float a=tap.a-center.a;
      float w=1./(1.+18.*a*a);
      sum+=tap*w;
      norm+=w;
      r=vec2(-r.y,r.x);
    }
    return sum/norm;
  }
`
