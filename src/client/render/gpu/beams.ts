import { launchDistance } from '../../../shared/vision.js'
import * as THREE from 'three'
import { shotStyle, shotTint } from '../../../shared/shots.js'
import type { Catalog, ShotMod } from '../../../shared/content.js'
import type { GameEvent, Position } from '../../../shared/types.js'

export interface Beam {
  from: Position
  to: Position
  owner: string
  shot?: number
  near: number
  team: string
  flag: string
  cloaked?: boolean
  color: string
  width: number
  core: NonNullable<ShotMod['visual']>['core']
  refraction: number
  brightness: number
  age: number
  life: number
}

// Draw the back faces of a tight box around each server segment. Solve for
// the closest point on the segment to this pixel's view ray in the fragment
// shader. Even seen end-on it has a circular core and a soft edge. Depth
// belongs to the filament, not the back face of the bounding box.
export const vertex = `
  varying vec3 start,delta,viewPoint,hue;
  varying vec4 style;
  void main(){
    start=(modelViewMatrix*vec4(instanceMatrix[0].xyz,1.)).xyz;
    delta=mat3(modelViewMatrix)*instanceMatrix[1].xyz;
    hue=instanceMatrix[2].xyz;
    style=instanceMatrix[3];
    vec3 axis=normalize(delta);
    vec3 across=normalize(cross(axis,abs(axis.y)<.96?vec3(0.,1.,0.):vec3(1.,0.,0.)));
    vec3 lift=cross(axis,across);
    float reach=style.x*8.;
    viewPoint=start+delta*(.5+.5*position.z)+
        reach*(across*position.x+lift*position.y+axis*position.z);
    gl_Position=projectionMatrix*vec4(viewPoint,1.);
  }
`
export const fragment = `
  uniform mat4 projectionMatrix;
  varying vec3 start,delta,viewPoint,hue;
  varying vec4 style;
  float soft(float x){ return exp2(-1.4427*x*x); }
  void main(){
    vec3 ray=normalize(viewPoint);
    vec3 side=cross(delta,ray);
    float t=clamp(-dot(side,cross(start,ray))/max(1e-8,dot(side,side)),0.,1.);
    vec3 p=start+t*delta;
    float r=length(cross(ray,p))/style.x;
    float pixel=clamp(.55*fwidth(r),.035,1.9);
    if(dot(p,ray)<.19 || r>7.95)discard;
    vec4 z=projectionMatrix*vec4(p,1.);
    gl_FragDepth=PROJECTED_DEPTH(z);
    float age=style.y;
    float fade=(1.-smoothstep(.88,1.,age))*smoothstep(.25,2.2,-p.z);
    float pulse=1.-.19*age;
    r/=pulse;
    vec3 light;
    float opacity;
    float halo=soft(r/3.3);
    if(style.z>2.5){
      // A diffused white filament inside overlapping cyan scattering
      // lobes. Low-contrast ripples run back toward the emitter.
      float phase=length(delta)*t*2.16+age*13.;
      float breathe=.5+.5*sin(phase+.42*sin(.47*phase));
      float spread=sqrt(.42+pixel*pixel);
      float filament=soft(r/spread)*(.65/spread);
      float body=soft(r/(1.32+.14*breathe+pixel));
      float mist=soft(r/(3.4+.34*breathe));
      float ribbon=soft((r-1.48-.16*breathe)/(.51+pixel));
      vec3 pearly=vec3(1.,1.012,1.03);
      light=pearly*(2.75+.27*breathe)*filament+
            hue*(1.16*body+.34*mist+.26*ribbon)+.19*body;
      opacity=1.-exp(-3.65*filament-1.45*body-.48*mist-.19*ribbon);
      fade*=1.-.46*smoothstep(.34,1.,age);
    }else if(style.z>1.5){
      // A clipped sliver of hot metal, with a rapidly vanishing afterimage.
      // Its brightness falls off along the stroke. Damage is already resolved.
      float d=length(delta);
      float along=t*d;
      float tip=d*(.61+.39*smoothstep(0.,.56,age));
      float back=tip-along;
      float needle=soft((back-.25)/.64)*smoothstep(-.28,.11,back);
      float core=soft(r/(.51+pixel));
      float sheath=soft(r/(1.14+pixel));
      float smoke=soft(r/(2.2+pixel));
      float tail=exp(-max(0.,back)*.136)*smoothstep(-.1,.4,back);
      float hot=max(needle,tail*.39);
      light=hue*(1.1*sheath+.4*smoke)+vec3(3.2,2.74,1.68)*core;
      opacity=max(.23*smoke,sheath)*hot+.085*core*(1.-age);
      fade*=1.-smoothstep(.12,1.,age);
    }else if(style.z>.5){
      // Twin caustic edges and a dark center. The pulses flow back to
      // the firing end, remaining visible against bright stone and sky.
      float wave=.5+.5*cos(length(delta)*t*2.7+age*16.);
      float inner=1.-smoothstep(.51-pixel,.64+pixel,r);
      float edge=soft((r-.92)/(.255+pixel));
      float fringe=soft((r-1.48-.21*wave)/(.088+pixel));
      float band=(1.-smoothstep(1.,1.5+pixel,r));
      light=vec3(.002,.009,.014)+hue*(edge*(1.35+.73*wave)+.51*fringe+.27*halo)*(1.-inner)
          +(vec3(.2)+.41*hue)*edge*wave;
      opacity=max(band,max(.65*fringe,.36*halo));
    }else{
      float edge=soft(r/(.74+pixel));
      float core=1.-smoothstep(.18-pixel,.35+pixel,r);
      light=hue*(1.59*edge+.41*halo+.22*soft(r/1.55))+vec3(3.95,3.86,3.76)*core;
      opacity=max(core,max(1.-smoothstep(.81,1.61+pixel,r),.49*halo));
    }
    if(opacity*fade<.002)discard;
    gl_FragColor=vec4(light*style.w,opacity*fade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <premultiplied_alpha_fragment>
  }
`

const capacity = 1024
const data = new THREE.Matrix4(),
  hue = new THREE.Color()
export class Beams {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: '#define PROJECTED_DEPTH(p) ((p).z/(p).w*.5+.5)\n' + fragment,
      side: THREE.BackSide,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    }),
    capacity,
  )
  readonly segments: Beam[] = []
  // Keep the full segment list for radar. Optical effects index only the
  // rays that made it into the visible instance buffer.
  readonly drawn: Beam[] = []
  constructor() {
    this.mesh.name = 'Beam rays'
    this.mesh.count = 0
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 5
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  }
  add(e: GameEvent, catalog: Catalog) {
    if (e.segments) {
      const { segments: v, ...first } = e
      this.add(first, catalog)
      for (let i = 0; i + 5 < v.length; i += 6) {
        this.add(
          { ...first, x: v[i], y: v[i + 1], z: v[i + 2], end: { x: v[i + 3], y: v[i + 4], z: v[i + 5] } },
          catalog,
        )
      }
      return
    }
    if (!e.end || !e.team || Math.hypot(e.x - e.end.x, e.y - e.end.y, e.z - e.end.z) < 0.001) return
    const flag = e.info ?? ''
    const shot = catalog.flags[flag]?.shot
    const style = shotStyle(shot)
    if (this.segments.length >= capacity) this.segments.shift()
    // Contiguous segments share an ID. Only trim the original segment.
    const first = e.shot === undefined || this.segments.at(-1)?.shot !== e.shot
    this.segments.push({
      from: e,
      to: e.end,
      owner: e.who,
      shot: e.shot,
      near: first ? launchDistance(catalog, flag) : 0,
      team: e.team,
      flag,
      cloaked: shot?.cloaked,
      color: shotTint(catalog, e.team, flag),
      core: style.core ?? 'hot',
      refraction: style.refraction ?? 0,
      width: 0.111 * (style.width ?? 1),
      brightness: style.brightness ?? 1,
      age: 0,
      life: style.seconds ?? 0.25,
    })
  }
  update(dt: number, reduced: boolean, viewer?: string, eye?: Position, reveal = false) {
    let count = 0,
      active = 0
    for (const s of this.segments) {
      if (s.age >= s.life - 1e-7) continue
      this.segments[active++] = s
      if (s.cloaked && s.owner !== viewer && !reveal) {
        s.age += dt
        continue
      }
      this.drawn[count] = s
      const a = s.from,
        b = s.to
      // Forward motion can carry the eye through the near end while a ray
      // persists. Trim along its original axis, never re-aim it or move the
      // contact point. The radar still reads the untrimmed endpoints.
      const dx = b.x - a.x,
        dy = b.y - a.y,
        dz = b.z - a.z
      let clip = 0
      if (s.owner === viewer && eye && s.near) {
        const length = Math.hypot(dx, dy, dz)
        const distance = ((a.x - eye.x) * dx + (a.y - eye.y) * dy + (a.z - eye.z) * dz) / length
        clip = Math.min(0.999, Math.max(0, (s.near - distance) / length))
      }
      hue.set(s.color)
      data.set(
        a.x + dx * clip,
        dx * (1 - clip),
        hue.r,
        s.width,
        a.y + dy * clip,
        dy * (1 - clip),
        hue.g,
        s.age / s.life,
        a.z + dz * clip,
        dz * (1 - clip),
        hue.b,
        s.core === 'soft' ? 3 : s.core === 'tracer' ? 2 : s.core === 'hollow' ? 1 : 0,
        0,
        0,
        0,
        s.brightness * (reduced ? 0.62 : 1),
      )
      this.mesh.setMatrixAt(count++, data)
      s.age += dt
    }
    this.segments.length = active
    this.drawn.length = this.mesh.count = count
    if (count) this.mesh.instanceMatrix.needsUpdate = true
  }
}
