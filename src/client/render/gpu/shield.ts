import * as T from 'three'
import { extents } from '../../../shared/motion.js'
import type { Arena, Frame, GameEvent } from '../../../shared/types.js'

// A single translucent surface per impacted tank. Both renderers consume
// the same instance data and evaluate the wave on the actual shield shell.
export const vertexShader = `
  #include <fog_pars_vertex>
  varying vec3 shell, facing, sight, pole;
  varying vec4 clip;
  varying vec3 pulse;
  void main(){
    vec4 center=instanceMatrix[0], extent=instanceMatrix[1];
    vec4 impact=instanceMatrix[2];
    float c=cos(extent.w),s=sin(extent.w);
    mat2 yaw=mat2(c,s,-s,c);
    vec3 offset=position*extent.xyz;
    offset.xz=yaw*offset.xz;
    facing=position/extent.xyz;
    facing.xz=yaw*facing.xz;
    vec3 at=center.xyz+offset;
    sight=cameraPosition-at;
    vec3 eye=cameraPosition-center.xyz;
    eye.xz=vec2(c*eye.x+s*eye.z,c*eye.z-s*eye.x);
    pulse=vec3(center.w,impact.w,1.-step(1.,length(eye/extent.xyz)));
    pole=impact.xyz;
    shell=position;
    shell.xz=yaw*shell.xz;
    vec4 mvPosition=modelViewMatrix*vec4(at,1.);
    clip=projectionMatrix*mvPosition;
    gl_Position=clip;
    #include <fog_vertex>
  }
`
export const fragmentShader = `
  #include <fog_pars_fragment>
  varying vec3 shell, facing, sight, pole;
  varying vec4 clip;
  varying vec3 pulse;
  float cells(vec2 p){
    vec2 size=vec2(1.,1.73205);
    vec2 a=mod(p,size)-.5*size,b=mod(p+.5*size,size)-.5*size;
    vec2 q=abs(dot(a,a)<dot(b,b)?a:b);
    return .5-max(q.x,dot(q,vec2(.5,.866025)));
  }
  void main(){
    float age=pulse.x, gain=pulse.y;
    float viewCos=dot(normalize(facing),normalize(sight));
    vec3 n=normalize(shell);
    float edge=pow(max(0.,1.-abs(viewCos)),2.);
    vec2 screen=clip.xy/clip.w;
    float reach=length(n-pole);
    // Parameterize the cells in two bands to keep the pole stable at
    // every viewing angle. Thin glow falls away behind the impact rim.
    float cell=cells(vec2(atan(n.x,n.z)*4.77465,n.y*5.8));
    float aa=clamp(fwidth(cell),.008,.11);
    float net=(1.-smoothstep(.012,.025+aa,cell))*(1.-smoothstep(.78,.99,abs(n.y)));
    float wave=reach-.10-(2.3*age*(1.61-.61*age));
    float ripple=exp2(-230.*wave*wave);
    float echo=exp2(-430.*(wave+.22)*(wave+.22));
    float aura=exp2(-8.*wave*wave);
    float strike=exp2(-4.2*reach*reach-6.*age);
    float fall=1.-smoothstep(.23,1.,age);
    float light=1.22*ripple+.40*echo+.51*net*(.24+aura)+strike;
    vec3 ice=vec3(.31,1.18,2.12);
    vec3 blue=vec3(.016,.22,1.1);
    vec3 paint=blue*(.56+edge+.46*aura)+ice*(.39*edge+light);
    float alpha=fall*min(.97,.12+.64*edge+.2*aura+.62*light);
    if(pulse.z>.5){
      // The concave face is seen from the cockpit. Concentrate the flash
      // near the periphery even when the projectile came from behind.
      float border=pow(max(abs(screen.x),abs(screen.y)),2.);
      float clearSight=smoothstep(.16,.86,length(screen));
      float sheen=exp2(-92.*pow(abs(length(screen)-1.26+.65*age),2.));
      alpha=fall*clearSight*(.07+.31*border+.14*net+.24*ripple+.24*sheen);
      paint=blue*(.64+.44*border)+ice*(.42*light+.26*sheen);
    }
    if((pulse.z>.5 ? viewCos>0. : viewCos<0.) || alpha<.003)discard;
    gl_FragColor=vec4(paint,alpha*gain);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const capacity = 48
const duration = 0.64

export class ShieldFlashes {
  readonly mesh: T.InstancedMesh<T.SphereGeometry, T.ShaderMaterial>
  private pulses = new Map<string, { time: number; hit: GameEvent; placement?: number; soft: boolean }>()
  constructor(private arena: Arena) {
    const material = new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      fog: true,
      vertexShader,
      fragmentShader,
      uniforms: T.UniformsUtils.clone(T.UniformsLib.fog),
    })
    material.forceSinglePass = true
    this.mesh = new T.InstancedMesh(new T.SphereGeometry(1, 36, 22), material, capacity)
    this.mesh.name = 'Shield deflections'
    this.mesh.count = 0
    this.mesh.renderOrder = 6
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  }
  add(hit: GameEvent, soft: boolean) {
    this.pulses.delete(hit.who)
    if (this.pulses.size >= capacity) this.pulses.delete(this.pulses.keys().next().value!)
    this.pulses.set(hit.who, { time: 0, hit, soft })
  }
  update(f: Frame, dt: number) {
    this.mesh.count = 0
    const data = this.mesh.instanceMatrix.array
    for (const [id, pulse] of this.pulses) {
      const p = f.pilots.find((t) => t.id === id)
      pulse.time += dt
      if (
        !p?.hp ||
        f.stage !== 'play' ||
        pulse.time >= duration ||
        (pulse.placement !== undefined && pulse.placement !== p.placement)
      ) {
        this.pulses.delete(id)
        continue
      }
      pulse.placement = p.placement
      const size = extents(this.arena.catalog.flags[p.flag]?.motion)
      const age = pulse.time / duration
      const r = pulse.soft ? 1 : 1 + 0.09 * Math.sin(Math.min(1, age * 1.5) * Math.PI)
      const d = pulse.hit.direction
      const i = this.mesh.count++ * 16
      data[i] = p.x
      data[i + 1] = p.y + size.h * 0.54 - p.buried
      data[i + 2] = p.z
      data[i + 3] = age
      data[i + 4] = (size.r + 1.08 * size.scale) * r
      data[i + 5] = size.h * 1.19 * r
      data[i + 6] = (size.length + 1.1 * size.scale) * r
      data[i + 7] = p.yaw
      data[i + 8] = d?.x ?? Math.sin(p.yaw)
      data[i + 9] = d?.y ?? 0
      data[i + 10] = d?.z ?? -Math.cos(p.yaw)
      data[i + 11] = pulse.soft ? 0.49 : 1
    }
    if (this.mesh.count) this.mesh.instanceMatrix.needsUpdate = true
  }
}
