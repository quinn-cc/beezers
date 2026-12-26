import {
  areaLife,
  waveRadius,
  areaRadius,
  shotStyle,
  shotTint,
  cascadeProgress,
} from '../../../shared/shots.js'
import * as THREE from 'three'
import { type Arena, type Frame, type GameEvent, type Position } from '../../../shared/types.js'

import type { Beams } from './beams.js'
import type { Bolts } from './bolts.js'

const capacity = 6
export const refractingSegments = 4
interface Front extends Position {
  pressure?: boolean
  cascade?: boolean
  id?: number
  owner: string
  hue: THREE.Color
  width: number
  brightness: number
  radius: number
  age: number
  life: number
  initial: number
  maximum: number
  last: number
}

// A flash can arrive a frame before the interpolated projectile. Reconcile it
// once to its shot id. The visual shell ends with its gameplay lifetime.
export class Waves {
  private active: Front[] = []
  private now = 0
  constructor(private arena: Arena) {}
  event(e: GameEvent, skipPressure = false) {
    if (
      e.kind === 'blast' &&
      !skipPressure &&
      (!e.defeat || e.defeat === 'blast' || e.defeat === 'mushroom')
    ) {
      const cloud = e.defeat === 'mushroom'
      // This is a short optical pressure front. It never enters the
      // projectile list and has no effect on damage or the driver.
      this.active.push({
        x: e.x,
        y: cloud ? e.y : e.y + 1.44,
        z: e.z,
        pressure: true,
        cascade: cloud,
        owner: e.who,
        age: 0,
        radius: cloud ? 0 : 1.65,
        initial: cloud ? 0 : 1.65,
        maximum: cloud ? (e.value ?? 18) : 22,
        life: cloud ? 1.52 : 0.49,
        width: cloud ? 1.42 : 0.94,
        brightness: 1,
        hue: new THREE.Color('#ffd5a1'),
        last: -1,
      })
      return
    }
    if (e.kind !== 'wave') return
    if (e.shot !== undefined && this.active.some((w) => w.id === e.shot)) return
    const shot = this.arena.catalog.flags[e.info ?? '']?.shot
    const look = shotStyle(shot)
    this.active.push({
      id: e.shot,
      x: e.x,
      y: e.y,
      z: e.z,
      owner: e.who,
      age: 0,
      radius: shot?.startRadius ?? 0,
      initial: shot?.startRadius ?? 0,
      maximum: e.value ?? areaRadius(shot),
      life: areaLife(shot?.kind === 'wave' ? shot : undefined),
      width: look.width ?? 1,
      brightness: look.brightness ?? 1,
      last: -1,
      hue: new THREE.Color(e.team ? shotTint(this.arena.catalog, e.team, e.info ?? '') : '#7bddff'),
    })
  }
  update(f: Frame, dt: number) {
    this.now += dt
    for (const w of this.active) w.age += dt
    for (const s of f.shots) {
      if (s.kind !== 'wave') continue
      let w = this.active.find((a) => a.id === s.id)
      if (!w)
        w = this.active.find(
          (a) =>
            !a.pressure &&
            a.id === undefined &&
            a.owner === s.owner &&
            a.age < 0.23 &&
            Math.hypot(s.x - a.x, s.y - a.y, s.z - a.z) < 0.15,
        )
      if (!w) {
        const color = shotTint(this.arena.catalog, s.team, s.flag)
        const look = shotStyle(this.arena.catalog.flags[s.flag]?.shot)
        w = {
          x: s.x,
          y: s.y,
          z: s.z,
          owner: s.owner,
          hue: new THREE.Color(color),
          width: look.width ?? 1,
          brightness: look.brightness ?? 1,
          age: 0,
          radius: s.radius,
          initial: this.arena.catalog.flags[s.flag]?.shot.startRadius ?? 0,
          maximum: areaRadius(this.arena.catalog.flags[s.flag]?.shot),
          life: s.maxLife,
          last: -1,
        }
        this.active.push(w)
      }
      w.id = s.id
      w.x = s.x
      w.y = s.y
      w.z = s.z
      w.last = this.now
      w.life = s.maxLife
      w.age = s.maxLife - s.life
      w.radius = Math.max(w.radius, s.radius)
    }
    for (const w of this.active)
      if (w.last !== this.now) {
        const t = Math.min(1, w.age / w.life)
        w.radius = w.cascade
          ? cascadeProgress(w.age) * w.maximum
          : w.pressure
            ? w.initial + (w.maximum - w.initial) * (1 - (1 - t) ** 1.63)
            : Math.max(w.radius, waveRadius(w.initial, w.maximum, w.age, w.life))
      }
    this.active = this.active
      .filter(
        (w) =>
          (w.id === undefined || w.id >= 0 || w.last === this.now) &&
          w.age < w.life + (w.initial || w.pressure ? 0 : 0.12) - 1e-7,
      )
      .slice(-64)
  }
  visible(eye: THREE.Vector3, reduced = false) {
    const distance = (p: Front) => Math.abs(Math.hypot(eye.x - p.x, eye.y - p.y, eye.z - p.z) - p.radius)
    const sorted = this.active.filter(
      (p) => p.radius > 0.05 && (!p.pressure || !reduced) && distance(p) < (p.pressure ? 245 : 410),
    )
    if (sorted.length > capacity)
      sorted.sort((a, b) => Number(!!a.pressure) - Number(!!b.pressure) || distance(a) - distance(b))
    return sorted.slice(0, capacity)
  }
  get seconds() {
    return this.now
  }
}

export class WaveOptics {
  readonly uniforms = {
    frontCount: { value: 0 },
    tubeCount: { value: 0 },
    tubeStart: { value: Array.from({ length: refractingSegments }, () => new THREE.Vector4()) },
    tubeAxis: { value: Array.from({ length: refractingSegments }, () => new THREE.Vector4()) },
    fronts: { value: Array.from({ length: capacity }, () => new THREE.Vector4()) },
    widths: { value: new Float32Array(capacity) },
    tints: { value: Array.from({ length: capacity }, () => new THREE.Vector4()) },
    cameraWorld: { value: new THREE.Matrix4() },
    inverseLens: { value: new THREE.Matrix4() },
    ripples: { value: 0 },
    waveMotion: { value: 1 },
  }
  // Read the clipped, rendered segments so the bend ends exactly at each
  // hit. Radar and contact calculations keep their original endpoints.
  private bindTubes(beams: Beams, camera: THREE.PerspectiveCamera) {
    const u = this.uniforms
    const data = beams.mesh.instanceMatrix.array
    const view = camera.matrixWorldInverse
    for (let i = 0; i < beams.mesh.count && u.tubeCount.value < refractingSegments; i++) {
      const segment = beams.segments[i]
      if (!segment.refraction) continue
      const offset = i * 16
      const age = data[offset + 13]
      const power = segment.refraction * (1 - THREE.MathUtils.smoothstep(age, 0.44, 1))
      if (power < 0.001) continue
      const a = u.tubeStart.value[u.tubeCount.value],
        b = u.tubeAxis.value[u.tubeCount.value]
      a.fromArray(data, offset).setW(1).applyMatrix4(view)
      b.fromArray(data, offset + 4)
        .setW(0)
        .applyMatrix4(view)
      if (Math.min(a.z, a.z + b.z) > -0.1) continue
      a.w = segment.width
      b.w = power
      u.tubeCount.value++
    }
  }
  private readonly center = new THREE.Vector4()
  // Reuse the spare beam slots for the largest visible heat halos.
  // Negative width encodes a point lens in the shared GPU frame data.
  private bindBolts(bolts: Bolts, camera: THREE.PerspectiveCamera) {
    const u = this.uniforms,
      first = u.tubeCount.value
    if (first === refractingSegments) return
    const data = bolts.mesh.instanceMatrix.array
    const proj = camera.projectionMatrix.elements
    for (let i = 0; i < bolts.mesh.count; i++) {
      const power = bolts.refraction[i]
      if (!power) continue
      const offset = i * 16
      const p = this.center
        .fromArray(data, offset + 12)
        .setW(1)
        .applyMatrix4(camera.matrixWorldInverse)
      const depth = -p.z,
        radius = data[offset + 4]
      if (depth <= 0.35 || radius / depth < 0.0035) continue
      const margin = radius * 3.35
      if ((Math.abs(p.x) - margin) * proj[0] > depth || (Math.abs(p.y) - margin) * proj[5] > depth) continue
      let slot = u.tubeCount.value
      if (slot < refractingSegments) u.tubeCount.value++
      else {
        let smallest = radius / depth
        for (let j = first; j < refractingSegments; j++) {
          const c = u.tubeStart.value[j]
          if (c.w / c.z < smallest) {
            smallest = c.w / c.z
            slot = j
          }
        }
        if (slot === refractingSegments) continue
      }
      u.tubeStart.value[slot].copy(p).setW(-radius)
      u.tubeAxis.value[slot].set(
        0,
        0,
        0,
        power *
          THREE.MathUtils.smoothstep(depth, 0.35, 3.85) *
          THREE.MathUtils.smoothstep(radius / depth, 0.0035, 0.024),
      )
    }
  }
  bind(waves: Waves, camera: THREE.PerspectiveCamera, reduced: boolean, beams?: Beams, bolts?: Bolts) {
    const u = this.uniforms
    const fronts = waves.visible(camera.position, reduced)
    u.frontCount.value = fronts.length
    u.tubeCount.value = 0
    if (!reduced && beams?.mesh.count) this.bindTubes(beams, camera)
    if (!reduced && bolts?.mesh.count) this.bindBolts(bolts, camera)
    if (!fronts.length && !u.tubeCount.value) return false
    u.cameraWorld.value = camera.matrixWorld
    u.inverseLens.value = camera.projectionMatrixInverse
    u.ripples.value = reduced ? 0 : waves.seconds
    u.waveMotion.value = reduced ? 0 : 1
    fronts.forEach((w, i) => {
      u.fronts.value[i].set(w.x, w.y, w.z, w.radius)
      const power = w.cascade
        ? (1 - w.age / w.life) ** 1.26
        : w.pressure
          ? (1 - w.age / w.life) ** 1.12
          : w.initial
            ? 1 - THREE.MathUtils.smoothstep(w.age / w.life, 0.88, 1)
            : 1 - THREE.MathUtils.smoothstep(w.age, w.life, w.life + 0.12)
      u.widths.value[i] = w.pressure ? -w.width : w.width
      u.tints.value[i].set(w.hue.r, w.hue.g, w.hue.b, power * w.brightness)
    })
    return true
  }
}

// Intersect a view ray with both sides of the actual expanding sphere.
// Depth limits the column of hot air, including for eyes inside the wave.
// The final UV shifts scene, illumination, fire and bloom together. UI is
// drawn in a separate layer after this pass.
export const optics = `
  uniform mat4 cameraWorld,inverseLens;
  uniform vec3 waveSun, waveAxis;
  uniform int frontCount;
  uniform int tubeCount;
  uniform vec4 tubeStart[${refractingSegments}],tubeAxis[${refractingSegments}];
  uniform vec4 fronts[${capacity}],tints[${capacity}];
  uniform float ripples,waveMotion,widths[${capacity}];
  float hashFog(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1371,.1031,.1263));
    a+=dot(a,a.yzx+23.1);
    return fract((a.x+a.y)*a.z);
  }
  float fieldFog(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hashFog(i),hashFog(i+vec2(1.,0.)),f.x),
               mix(hashFog(i+vec2(0.,1.)),hashFog(i+vec2(1.)),f.x),f.y);
  }
  float band(float d,float w){return exp2(-abs(d)/max(.0001,w));}
  // The same panorama as the arena, sampled with a small roughness.
  // Explicit mip selection keeps a moving curved horizon from aliasing.
  vec3 waveReflection(vec3 ray,vec3 n,float broad,float fine,float footprint){
    vec3 normal=normalize(n+vec3(broad-.5,fine-.5,.5-broad)*.036);
    vec3 r=reflect(ray,normal);
    float lod=clamp(log2(max(1.,footprint*1450.)),2.25,6.);
    vec3 scene=landscapeColor(r,lod);
    scene=mix(skyMist*.13,scene,smoothstep(-.19,.025,r.y));
    float alignment=clamp(dot(r,waveAxis),0.,1.);
    float highlight=.42*pow(alignment,78.)+4.7*pow(alignment,1070.);
    return scene+waveSun*highlight*(nightSky?.14:(duskSky?.53:1.));
  }
  vec3 shell(inout vec2 uv,out vec3 transmission){
    transmission=vec3(1.);
    if(frontCount==0 && tubeCount==0)return vec3(0.);
    vec2 resolution=vec2(textureSize(sceneDepth,0));
    vec3 v=normalize((inverseLens*vec4(uv*2.-1.,1.,1.)).xyz);
    vec3 ray=mat3(cameraWorld)*v;
    float surface=viewDistance(uv)/max(.01,-v.z);
    vec2 distortion=vec2(0.);
    // Weak cylindrical lens in the air *around* a filament. Work in view
    // space even end-on, masking the frontmost surface against the ray.
    for(int i=0;i<${refractingSegments};i++){
      if(i>=tubeCount)break;
      if(tubeStart[i].w<0.){
        // Distort a narrow annulus of air, leaving the hot core sharp.
        vec3 center=tubeStart[i].xyz;
        float z=dot(v,center);
        if(z<.22||z>=surface)continue;
        float width=-tubeStart[i].w;
        vec3 offset=v*z-center;
        float d2=dot(offset,offset)/(width*width);
        if(d2>=11.2||d2<=.49)continue;
        float r=sqrt(d2);
        vec2 n=offset.xy/(r*width);
        float air=smoothstep(.7,1.22,r)*(1.-smoothstep(1.5,3.34,r))*smoothstep(0.,.23,surface-z);
        float wave=sin(r*5.4-12.*ripples+4.*n.y+2.7*n.x);
        float shimmer=fieldFog(offset.xy*(4.2/width)-vec2(.7,3.8)*ripples)-.5;
        vec2 bend=n*(.00228+.00148*wave+.0028*shimmer)+vec2(-n.y,n.x)*(.00156*shimmer);
        distortion+=bend*air*tubeAxis[i].w*vec2(resolution.y/resolution.x,1.);
        continue;
      }
      vec3 start=tubeStart[i].xyz,axis=tubeAxis[i].xyz,side=cross(axis,v);
      float t=clamp(-dot(side,cross(start,v))/max(1e-8,dot(side,side)),0.,1.);
      vec3 p=start+axis*t;
      float z=dot(v,p);
      if(z<.19||z>=surface)continue;
      float width=tubeStart[i].w;
      vec3 shift=v*z-p;
      float radius=length(shift)/width;
      if(radius>7.6)continue;
      float bandMask=smoothstep(.6,1.7,radius)*(1.-smoothstep(2.2,7.6,radius));
      float farFade=1.-smoothstep(110.,370.,z/width);
      float air=smoothstep(0.,.24,surface-z)*smoothstep(.25,1.,z)*farFade;
      vec2 normal=shift.xy/(max(radius,.1)*width);
      float flow=sin(t*length(axis)*1.8+ripples*25.+radius*1.41);
      vec2 bend=normal*(.00245+.00063*flow)+.00036*flow*vec2(-normal.y,normal.x);
      distortion+=tubeAxis[i].w*bandMask*air*bend*vec2(resolution.y/resolution.x,1.);
    }
    vec3 light=vec3(0.);
    for(int i=0;i<${capacity};i++){
      if(i>=frontCount)break;
      vec3 delta=fronts[i].xyz-cameraWorld[3].xyz;
      float r=fronts[i].w,along=dot(delta,ray);
      vec3 transverse=delta-along*ray;
      float lateral=length(transverse);
      float h=r-lateral;
      if(h<-.13*r)continue;
      float reach=sqrt(max(0.,h*(r+lateral)));
      float enter=along-reach,leave=along+reach;
      if(leave<=0.||enter>=surface+.1)continue;
      bool inside=dot(delta,delta)<r*r;
      float hit=inside?leave:enter;
      float edge=max(.0025*r,.73*max(.5,hit)/resolution.y);
      float mask=smoothstep(-edge,edge,h);
      float strength=tints[i].a*smoothstep(0.,.4,r);
      float skin=smoothstep(-.05,.24,surface-hit);
      float heatLength=max(0.,min(leave,surface)-max(0.,enter));
      float volume=mask*smoothstep(0.,min(6.,.81*r),heatLength);
      float contact=1.-smoothstep(0.,.17*r,abs(hit-surface));
      // Sample different bands of rising air over an irregular surface.
      vec3 n=(hit*ray-delta)/r;
      // Detonation pressure is a brief clear compression rim. Its paired
      // inward/outward bending differs from the coloured weapon sphere.
      if(widths[i]<0.){
        float px=max(edge,.009*r);
        float crest=band(h,px), trough=band(h-.057*r,px*2.6);
        float rim=crest-.63*trough;
        float ripple=sin(39.*n.y+13.*n.x+21.*ripples);
        vec2 normalView=(transpose(mat3(cameraWorld))*transverse).xy/r;
        float scale=strength*skin*(.94+.06*ripple);
        if(widths[i]<-1.2){
          // Refract the scene behind the heated air as well as the rim.
          // Ray length clips the turbulence to the first opaque surface,
          // even when the camera is already inside the volume.
          vec2 airflow=v.xy*vec2(23.,54.)+vec2(n.x+.42*n.z,n.y)*2.1;
          airflow.y-=ripples*6.3;
          vec2 curl=vec2(fieldFog(airflow),fieldFog(airflow*.84+4.6))-.5;
          vec2 fines=vec2(fieldFog(airflow*2.14+curl),fieldFog(airflow*2.49-8.7))-.5;
          vec2 haze=curl*vec2(.014,.036)+fines*vec2(.005,.012);
          distortion+=haze*vec2(resolution.y/resolution.x,1.)*strength*waveMotion*volume;
          scale*=.25+.84*smoothstep(.70,.92,strength);
        }
        distortion+=normalView*vec2(resolution.y/resolution.x,1.)*scale*waveMotion*
          (.027*rim+.0047*contact*mask);
        light+=scale*tints[i].rgb*(.57*crest+.14*trough+.24*contact*mask);
        transmission*=1.-.086*strength*trough*skin;
        continue;
      }
      vec2 coord=vec2(n.x+.71*n.z,n.y-.36*n.z);
      float time=ripples+float(i)*1.8;
      float broad=fieldFog(coord*6.-vec2(.52,1.91)*time);
      float fine=fieldFog(coord*18.+broad*2.3-vec2(1.2,3.4)*time);
      float film=.5+.5*sin(18.*broad+fine*7.+7.*n.y+time*3.);
      float grazing=pow(1.-clamp(reach/r,0.,1.),2.3);
      float outer=band(h,edge+.003*r*widths[i]);
      float pearl=band(h-.039*r-.008*r*fine,edge+.0015*r)*mask;
      // The exponential halo still carries visible light at the ray cutoff.
      // Taper it to zero before that edge, especially on night maps.
      float halo=band(h,.043*r*widths[i])*smoothstep(-.13*r,-.035*r,h);
      float glint=pow(film,7.)*mask;
      float shimmer=(.28+.72*broad)*(.73+.37*fine);
      vec3 tint=tints[i].rgb;
      // Normalize brightness, keeping the paint's linear RGB ratios.
      // Remove some complementary light as it passes through the shell.
      vec3 pigment=tint/max(.04,max(tint.r,max(tint.g,tint.b)));
      float density=volume*(.16+.08*broad)+skin*mask*(.14+.095*film+.34*grazing);
      transmission*=mix(vec3(1.),pigment*.85,clamp(strength*density,0.,.78));
      // Replace a small part of the transmitted light, increasing towards
      // grazing incidence. Fade through a crossing instead of popping the
      // horizon onto the viewer's face as the wave overtakes the camera.
      float fresnel=.14+.52*grazing;
      float reflection=clamp(strength,0.,1.)*mask*skin*fresnel*
        smoothstep(.15,1.65,hit)*(inside?.21:1.);
      if(reflection>.001){
        vec3 environment=waveReflection(ray,n,broad,fine,hit/(r*resolution.y));
        light+=mix(vec3(1.),transmission,.25)*reflection*environment;
        transmission*=1.-reflection;
      }
      vec3 ridge=mix(pigment,vec3(1.),.18);
      vec3 glow=ridge*(1.22*outer+.24*pearl+.44*mask*contact)
        +pigment*(.69*halo+.58*grazing*mask+mask*(.081+.08*film+.18*glint+.36*grazing));
      light+=strength*((.63+.37*waveMotion)*skin*shimmer*glow+
        pigment*volume*(.052+.038*broad));
      // Turbulent, vertically advected refraction with broad ripples and
      // smaller hot eddies. Keep UV amplitude independent of display size.
      if(waveMotion>.5){
        vec2 p=v.xy*vec2(23.,53.)+coord*3.;
        p.y-=time*5.1;
        p.x+=.64*broad+.13*sin(time*4.4+p.y*.67);
        vec2 gust=vec2(fieldFog(p),fieldFog(p*.81+11.))-.5;
        vec2 detail=vec2(fieldFog(2.31*p+gust),fieldFog(2.71*p-7.2))-.5;
        vec2 projected=(transpose(mat3(cameraWorld))*transverse).xy/r;
        float bend=mask*(.0036+.019*grazing+.005*film)*skin;
        vec2 wobble=(gust*vec2(.006,.013)+detail*vec2(.002,.005))*(.58*volume+mask*skin*(.68+grazing));
        distortion+=strength*(wobble+projected*bend)*vec2(resolution.y/resolution.x,1.);
      }
    }
    vec2 samplePoint=clamp(uv+clamp(distortion,vec2(-.028),vec2(.028)),.5/resolution,1.-.5/resolution);
    // Hide a thin foreground silhouette leaking from outside the affected ray.
    float nearer=viewDistance(samplePoint)/max(.01,-v.z);
    float guard=smoothstep(.09,.45,nearer/max(surface,.01));
    uv=mix(uv,samplePoint,guard);
    return light;
  }
`
