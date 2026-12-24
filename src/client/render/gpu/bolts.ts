import { randomSeed, TAU } from '../../../shared/geometry.js'
import { shotStyle } from '../../../shared/shots.js'
import * as THREE from 'three'
import type { Shot, Position } from '../../../shared/types.js'
import { dartMesh, EntryFlashes } from './flight-art.js'
import type { Layout, ShotMod } from '../../../shared/content.js'

// Project the head and tail at their own depths. Measure distance in a plane
// through the head so the core stays circular even when aimed at the viewer.
export const vertex = `
  varying vec2 p;
  varying vec3 tint;
  varying float brightness,customTint,facets;
  varying vec4 shape;
  void main(){
    vec3 dir=instanceMatrix[0].xyz;
    float radius=instanceMatrix[1].x;
    float variant=instanceMatrix[1].y;
    float lengthM=instanceMatrix[1].z;
    tint=instanceMatrix[2].xyz;
    brightness=instanceMatrix[2].w;
    customTint=instanceMatrix[0].w;
    facets=instanceMatrix[3].w;
    vec3 tip=instanceMatrix[3].xyz;
    if(facets<0.){
      tip-=dir*.94;
      radius*=.51;
    }
    vec3 head=(modelViewMatrix*vec4(tip,1.)).xyz;
    vec3 segment=-mat3(modelViewMatrix)*dir*lengthM;
    segment*=clamp((-head.z-.36)/max(.001,segment.z),0.,1.);
    vec3 tail=head+segment;
    vec2 delta=tail.xy*(-head.z/max(.01,-tail.z))-head.xy;
    float extent=length(delta);
    vec2 tangent=extent>.0001?delta/extent:vec2(1.,0.);
    float axis=extent/radius;
    float pad=facets>0.?4.35:variant>.5?5.45:4.1;
    p=vec2(position.x*(2.*pad+axis)+axis*.5,position.y*2.*pad);
    vec2 offset=(p.x*tangent+p.y*vec2(-tangent.y,tangent.x))*radius;
    vec4 outPos=projectionMatrix*vec4(head+vec3(offset,0.),1.);
    // Avoid rendering the full screen on the instant the shot is born.
    if(head.z>-.22)outPos=vec4(2.,2.,2.,1.);
    gl_Position=outPos;
    shape=vec4(axis,variant,instanceMatrix[1].w,smoothstep(.35,3.85,-head.z));
  }
`
export const fragment = `
  varying vec2 p;
  varying vec3 tint;
  varying float brightness,customTint,facets;
  varying vec4 shape;
  float soft(float r){return exp2(-1.442695*r*r);}
  void main(){
    float axis=shape.x,style=shape.y,time=shape.z;
    float span=max(.001,axis);
    float t=clamp(p.x/span,0.,1.);
    float edge=smoothstep(.08,1.6,axis);
    float line=length(p-vec2(span*t,0.));
    float d=length(p);
    float aa=min(1.45,max(.014,fwidth(d))*.5);
    // Preserve the paint's ratios in linear light. Bring dark swatches
    // into the emissive range without replacing their hue.
    float peak=max(tint.r,max(tint.g,tint.b));
    vec3 pigment=mix(vec3(.18,.20,.23),tint/max(peak,.0001),smoothstep(.0,.019,peak));
    vec3 glow=mix(tint,vec3(1.),.055);
    vec3 hot=vec3(1.,.997,.949);
    float head=1.-smoothstep(.39-aa,.693+aa,d);
    float trail=soft(line/(.64-.36*t))*(1.-t*t)*edge;
    float halo=soft(d/1.43)+.64*soft(line/(1.26-.56*t))*(1.-t)*edge;
    float core=1.9*soft(d/.52)+head*1.13+trail*.59;
    float light=1.21*soft(d/.95)+.35*halo+1.15*trail;
    float density=1.85*head+2.1*trail+.93*halo;
    vec3 accent=vec3(0.);
    if(style>2.5){
      // A transparent center and a ring of trailing echoes remain distinct
      // both in the ordinary palette and through the negative lens.
      float angle=atan(p.y,p.x+.00001);
      float contour=d+.096*sin(4.*angle+4.7*time)+.044*cos(7.*angle-2.6*time);
      float rim=soft((contour-.8)/(.108+aa));
      float outer=soft((d-1.34-.145*sin(3.*angle-5.*time))/(.091+aa));
      // Two untwisting strands and a displaced echo trail the hollow
      // leading edge. A shot keeps the same silhouette after a zone exit.
      float drift=sin(8.2*t-7.*time)*t*.68;
      float width=.62*(1.-.72*t)+.16*sin(14.*t-5.*time);
      float wake=length(vec2(p.x-span*t,p.y-drift));
      float rail=soft((wake-width)/(.115+aa))*(1.-t*t)*edge;
      float gauze=soft(wake/(.92-.47*t))*(1.-t)*edge;
      float ghost=soft((length(p-vec2(axis*.38,.25*sin(4.*time)))-.54)/(.103+aa))*edge;
      float spectral=outer*.77+rail*.83+ghost*.61;
      glow=mix(vec3(.08,.76,1.38),tint,.16);
      hot=vec3(.66,1.,1.);
      core=1.38*rim+.19*ghost;
      light=1.08*rim+spectral*1.48+.25*halo+.35*gauze;
      density=1.35*rim+.74*spectral+.11*halo+.13*gauze;
      head=0.;
      accent=vec3(.24,.89,1.)*rim;
    }else if(style>.5&&style<1.5){
      // Animated tongues of fire surround a bright amber thruster.
      float pulse=.84+.16*sin(time*23.);
      float phase=time*14.-p.x*1.66;
      float waviness=.26*t*sin(phase)+.13*t*sin(phase*1.83);
      float spine=length(vec2(p.x-t*span,p.y-waviness));
      float flame=soft(spine/(.53-.33*t))*(1.-t*t)*edge;
      float angle=atan(p.y,p.x+.00001);
      float ribs=pow(abs(cos(3.*angle+sin(time*5.)+.45*d)),9.);
      float flare=ribs*soft(d/(.98+pulse*.63))*smoothstep(.23,.83,d);
      float lick=soft((abs(p.y-waviness)-.35-.48*sin(t*3.14))/.14)*sin(t*3.14159)*edge;
      glow=mix(vec3(1.,.162,.021),tint,customTint);
      hot=vec3(1.,.83,.47);
      core+=.33*flare+.44*flame;
      light=2.15*soft(d/.9)+pulse*(.79*halo+2.3*flame+1.94*flare+1.13*lick);
      density+=.61*halo+1.21*flare+.74*lick;
      accent=tint*.26*soft((d-1.47)/.34);
      if(facets<0.){
        float plume=smoothstep(-.82,.43,p.x);
        density*=.43+.57*plume;
        accent*=plume;
        light*=.56+.44*plume;
      }
    }else if(style>1.5){
      // A small white-hot plasma center rolls off into the firing tank's
      // paint. Leave only a few wisps at the cooling end of the trail.
      float theta=atan(p.y,p.x+.00001);
      float ripple=sin(5.*theta-7.*time+.94*d)+.41*sin(9.*theta+11.*time);
      float r=d*(1.+.023*ripple);
      float envelope=soft(r/1.53);
      float corona=soft((r-.79)/(.216+aa));
      float phase=9.*t+time*9.;
      float sweep=p.y-t*(.125*sin(phase)+.074*sin(.54*phase+1.7));
      float flow=length(vec2(p.x-t*span,sweep));
      float fade=edge*(1.-smoothstep(.04,1.,t));
      float jet=soft(flow/(.249-.145*t+aa))*fade;
      float veil=soft(flow/(.71-.35*t+aa))*fade;
      float strand=soft((abs(sweep)-(.39-.225*t+.085*cos(phase+p.y)))/(.058+.047*t+aa));
      strand*=edge*smoothstep(.0,.22,t)*(1.-smoothstep(.25,.97,t))*(.58+.42*sin(phase*.58+3.*p.y));
      hot=vec3(1.);
      glow=mix(pigment,hot,.046);
      head=1.-smoothstep(.31-aa,.735+aa,r);
      core=11.75*soft(r/.392)+2.92*head+.041*corona+.74*jet+.15*strand;
      light=(.95*envelope+1.12*corona+1.17*veil+1.08*strand)*(1.-.93*head);
      density=2.24*head+.37*envelope+.68*corona+.87*jet+.51*veil+.57*strand;
    }
    if(facets>0.){
      // Short, tapering points with intermittent glints. The asymmetric
      // lengths break up the outline without flashing the whole shot.
      float theta=atan(p.y,p.x+.00001);
      float phi=theta+time*.67;
      float flutes=cos(facets*phi+.11*sin(2.*d-4.*time));
      float tooth=pow(max(0.,flutes),5.45);
      float glint=.5+.5*cos(phi*4.-time*4.7);
      float reach=.84+tooth*(.49+.46*glint+.13*sin(3.*phi+1.4*time));
      float taper=1.-smoothstep(.64,1.99,d);
      float root=smoothstep(.44,.74,d);
      float point=root*tooth*(1.-smoothstep(reach-.4-aa,reach+.22+aa,d));
      float lineLight=pow(max(0.,flutes),24.)*root*taper;
      float tip=soft((d-reach)/(.127+aa))*tooth;
      accent+=glow*(1.47*point+.48*lineLight+.33*tip);
      core+=.14*point+(.89+1.14*glint)*lineLight+.23*tip;
      density+=.68*point+.62*lineLight+.18*tip;
    }
    float alpha=(1.-exp(-density*1.55))*shape.w;
    vec3 c=hot*core+glow*light+accent;
    // A luminous filament must never leave a dark fringe over bright sky.
    float energy=max(c.x,max(c.y,c.z));
    float rim=smoothstep(.04,.92,energy);
    alpha*=rim;
    if(alpha<.002)discard;
    c*=1.28/max(.72,min(energy,1.28));
    if(style<1.5||style>2.5)c=mix(c,hot*4.14,head*.94);
    gl_FragColor=vec4(c*brightness,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <premultiplied_alpha_fragment>
  }
`
interface Plume extends Position {
  stamp: number
  seen: number
}
const mat = new THREE.Matrix4(),
  hue = new THREE.Color()
const forward = new THREE.Vector3(0, 0, 1)
const axis = new THREE.Vector3(),
  point = new THREE.Vector3(),
  scale = new THREE.Vector3()
const rotation = new THREE.Quaternion()
const radial = new THREE.Vector3(),
  velocity = new THREE.Vector3()
import type { Embers } from './embers.js'
export class Bolts {
  readonly darts = dartMesh()
  readonly crossings: EntryFlashes
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    }),
    440,
  )
  private plumes = new Map<number, Plume>()
  private clock = 0
  private emissions = new Map<number, { step: number; seen: number; gate: number; bounces: number }>()
  private dt = 0
  private eye?: Position
  readonly refraction = new Float32Array(this.mesh.instanceMatrix.count)
  constructor(private sparks?: Embers) {
    this.crossings = new EntryFlashes(sparks)
    this.mesh.name = 'Shot light'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.count = 0
  }
  begin(dt: number, eye?: Position) {
    this.dt = dt
    this.eye = eye
    this.clock += dt
    for (const [id, e] of this.emissions) if (this.clock - e.seen > 0.16) this.emissions.delete(id)
    this.darts.count = 0
    this.crossings.begin(dt)
    this.mesh.count = 0
    for (const [id, p] of this.plumes) if (this.clock - p.seen > 0.16) this.plumes.delete(id)
  }
  // Emit on the projectile's simulation timeline. This keeps the gaps,
  // ages and random directions stable across display refresh rates.
  private shed(q: Shot, age: number, radius: number, rate: number) {
    if (!this.sparks || !rate) return
    const eye = this.eye
    if (eye && (q.x - eye.x) ** 2 + (q.y - eye.y) ** 2 + (q.z - eye.z) ** 2 > 135 ** 2) return
    const current = Math.floor(age * rate + 1e-6)
    const prev = this.emissions.get(q.id)
    let last = prev?.step ?? Math.max(0, Math.floor((age - this.dt) * rate + 1e-6))
    // Never fill in a trail across a portal, a bounce, or a stall.
    if (prev) {
      if (q.gateCd > prev.gate || q.bounces !== prev.bounces || current < last) last = current
      prev.seen = this.clock
      prev.gate = q.gateCd
      prev.step = current
      prev.bounces = q.bounces
    } else this.emissions.set(q.id, { step: current, seen: this.clock, gate: q.gateCd, bounces: q.bounces })
    if (current <= last || !this.dt) return
    rotation.setFromUnitVectors(forward, axis)
    for (let k = Math.max(last + 1, current - 7); k <= current; k++) {
      const lag = Math.max(0, age - k / rate)
      if (lag > this.dt + 0.021) continue
      const rand = randomSeed(Math.imul(q.id, 0x9e3779b9) ^ Math.imul(k, 0x85ebca6b))
      const a = rand() * TAU
      point.set(q.x, q.y, q.z).addScaledVector(axis, -lag * q.speed)
      radial.set(Math.cos(a), Math.sin(a), 0).applyQuaternion(rotation)
      velocity
        .copy(axis)
        .multiplyScalar(q.speed * (0.64 + 0.29 * rand()))
        .addScaledVector(radial, 7 + rand() * 14)
      radial.multiplyScalar(radius * (0.6 + 0.31 * rand()))
      this.sparks.fleck(point, radial, velocity, hue, this.dt - lag, rand)
    }
  }
  add(
    q: Shot,
    shot: ShotMod | undefined,
    color: string,
    reduced: boolean,
    smoke: (p: Position) => void,
    map?: Layout,
  ) {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return
    const look = shotStyle(shot)
    const mode = q.zoned ? 3 : look.body === 'flare' ? 1 : look.body === 'filament' ? 2 : 0
    const x = Math.sin(q.yaw) * Math.cos(q.pitch),
      y = Math.sin(q.pitch),
      z = -Math.cos(q.yaw) * Math.cos(q.pitch)
    const age = Math.max(0, q.maxLife - q.life)
    const tail = Math.min(look.trail ?? (q.zoned ? 3.8 : 1.97), q.speed * age)
    const radius =
      q.radius * (look.width ?? 1) * (mode === 3 ? 1.26 : mode === 1 ? 1.17 : mode === 2 ? 1.12 : 1.03)
    axis.set(x, y, z)
    const shell = look.shell === 'missile'
    if (shell) {
      const fit = q.radius * 2 * (look.width ?? 1)
      rotation.setFromUnitVectors(forward, axis)
      this.darts.setMatrixAt(
        this.darts.count++,
        mat.compose(point.set(q.x, q.y, q.z), rotation, scale.setScalar(fit)),
      )
    }
    if (map && (q.zoned || (look.entryShimmer && shot?.through)))
      this.crossings.track(map, q, axis, reduced, look.tint && !q.zoned ? color : undefined)
    hue.set(color)
    this.refraction[this.mesh.count] = reduced || q.zoned ? 0 : (look.refraction ?? 0)
    if (look.sparks && !reduced && !q.zoned) this.shed(q, age, radius, look.sparks)
    mat.set(
      x,
      radius,
      hue.r,
      q.x,
      y,
      mode,
      hue.g,
      q.y,
      z,
      tail,
      hue.b,
      q.z,
      look.tint ? 1 : 0,
      (reduced ? 0 : this.clock) + q.id * 0.739,
      look.brightness ?? 1,
      shell ? -1 : q.zoned ? 0 : (look.facets ?? 0),
    )
    this.mesh.setMatrixAt(this.mesh.count++, mat)
    if (!look.smoke || reduced) return
    const trailing = shell ? Math.min(tail, 1.16 * (look.width ?? 1)) : tail * 0.68
    const source = { x: q.x - x * trailing, y: q.y - y * trailing, z: q.z - z * trailing }
    const old = this.plumes.get(q.id)
    if (old) {
      const step = 0.025,
        elapsed = this.clock - old.stamp
      const length = Math.hypot(source.x - old.x, source.y - old.y, source.z - old.z)
      if (length > 16) {
        Object.assign(old, source, { stamp: this.clock })
      } else if (shell ? length >= 0.59 : elapsed >= step) {
        const count = shell
          ? Math.min(18, Math.floor(length / 0.59))
          : Math.min(4, Math.floor(elapsed / step))
        for (let i = 0; i < count; i++) {
          const u = shell ? ((i + 1) * 0.59) / length : (i + 1) / count
          smoke({
            x: old.x + (source.x - old.x) * u,
            y: old.y + (source.y - old.y) * u,
            z: old.z + (source.z - old.z) * u,
          })
        }
        if (shell) {
          const t = (count * 0.59) / length
          old.x += (source.x - old.x) * t
          old.y += (source.y - old.y) * t
          old.z += (source.z - old.z) * t
          old.stamp = this.clock
        } else Object.assign(old, source, { stamp: this.clock - (elapsed % step) })
      }
      old.seen = this.clock
    } else this.plumes.set(q.id, { ...source, stamp: this.clock, seen: this.clock })
  }
  end() {
    this.crossings.end()
    if (this.darts.count) this.darts.instanceMatrix.needsUpdate = true
    if (this.mesh.count) this.mesh.instanceMatrix.needsUpdate = true
  }
}
