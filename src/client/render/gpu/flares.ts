import * as THREE from 'three'
import type { Tank } from '../tank.js'
import type { Position } from '../../../shared/types.js'

// A single instanced batch for all short flashes and jet plumes in a view.
// Build the flare in the plane normal to the eye ray. Projecting the true
// three-dimensional exhaust axis keeps the plume round when seen from below.
export const vertex = `
  varying vec2 offset, axis;
  varying vec4 light;
  varying vec3 params;
  void main(){
    vec3 center=(modelViewMatrix*vec4(instanceMatrix[0].xyz,1.)).xyz;
    vec3 dir=mat3(modelViewMatrix)*instanceMatrix[1].xyz;
    float radius=instanceMatrix[2].w;
    vec3 eye=normalize(-center);
    vec3 side=normalize(cross(vec3(0.,1.,0.),eye));
    vec3 top=cross(eye,side);
    axis=vec2(dot(side,dir),dot(top,dir))/radius;
    offset=position.xy*(vec2(2.6)+.5*abs(axis))+.5*axis;
    vec3 at=center+(side*offset.x+top*offset.y)*radius;
    float fade=smoothstep(.3,1.25,-center.z);
    light=vec4(instanceMatrix[2].xyz,instanceMatrix[3].x*fade);
    params=instanceMatrix[3].yzw;
    gl_Position=projectionMatrix*vec4(at,1.);
  }
`
export const fragment = `
  varying vec2 offset,axis;
  varying vec4 light;
  varying vec3 params;
  void main(){
    vec3 color;
    float strength;
    float r2=dot(offset,offset);
    if(params.x>2.5){
      float disk=exp(-68.*r2);
      float corona=.83*exp(-5.6*r2)+.12*exp(-1.36*r2);
      float streak=exp(-offset.x*offset.x*1.7-offset.y*offset.y*129.);
      color=light.rgb*(disk*9.5+corona+.25*streak);
      strength=light.a*(1.-smoothstep(1.,1.68,r2));
    }else if(params.x<.5){
      float age=params.z;
      float angle=atan(offset.y,offset.x+.00001)+params.y;
      float petals=pow(.5+.5*cos(6.*angle+.83*sin(3.*angle+age)),8.);
      float sparks=pow(.5+.5*cos(9.*angle+.6*sin(angle*4.)+.9*age),32.);
      float flare=exp(-6.*r2/(.37+2.7*petals+3.4*sparks));
      // Project the forward tongue of light onto the same quad.
      // Head-on, keep a compact center so the sight stays legible.
      float u=clamp(dot(offset,axis)/max(.001,dot(axis,axis)),0.,1.);
      vec2 side=offset-axis*u;
      float jet=exp(-dot(side,side)*(7.+11.*u))*(1.-smoothstep(.2,1.,u));
      float white=exp(-r2*31.)+.65*jet;
      float corona=exp(-r2*1.82)*(.29+.10*petals);
      color=light.rgb*(1.84*flare+corona+.76*jet)+vec3(3.9,2.92,1.32)*white;
      strength=light.a;
    }else if(params.x>1.5){
      // Soft air glow outside the hot metal. The opaque surface in
      // front of this ribbon still owns its original depth and finish.
      float u=clamp(dot(offset,axis)/max(.001,dot(axis,axis)),0.,1.);
      vec2 q=offset-axis*u;
      float d=dot(q,q);
      float falloff=.74*exp(-1.78*d)+.26*exp(-.72*d);
      color=light.rgb;
      strength=light.a*falloff*(1.-smoothstep(4.,6.42,d));
    }else{
      float d=max(.001,dot(axis,axis));
      float t=clamp(dot(offset,axis)/d,0.,1.);
      vec2 q=offset-axis*t;
      float r=length(q);
      float jitter=.09*sin(21.*t-params.y*29.+19.*r)*params.z;
      float u=r/(.72-.44*t+jitter);
      float jet=exp(-2.85*u*u)*(1.-smoothstep(.23,1.,t));
      float fringe=exp(-r*r*1.63)*(1.-.82*t);
      float core=exp(-6.2*u*u)*(1.-smoothstep(.02,.67,t));
      color=light.rgb*(jet*3.7+fringe*.98+exp(-1.42*r2)*.69)+vec3(1.16,2.17,3.54)*core;
      strength=light.a*(1.-smoothstep(1.65,2.58,r));
    }
    if(strength<.0001)discard;
    gl_FragColor=vec4(color,strength);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
const matrix = new THREE.Matrix4(),
  origin = new THREE.Vector3(),
  direction = origin.clone(),
  color = new THREE.Color()
type Flare = {
  at: Position
  tint: string
  age: number
  gain: number
  seed: number
  dx: number
  dy: number
  dz: number
}
export class Flares {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    512,
  )
  readonly lights: { at: THREE.Vector3; color: string; gain: number }[] = []
  lightCount = 0
  private pulses: Flare[] = []
  constructor() {
    this.mesh.name = 'Jet and muzzle light'
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    this.mesh.renderOrder = 6
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  }
  flash(at: Position, tint: string, gain: number, seed: number, heading?: THREE.Quaternion) {
    if (this.pulses.length >= 48) this.pulses.shift()
    direction.set(0, 0, 0)
    if (heading) direction.set(0, 0, -1).applyQuaternion(heading)
    this.pulses.push({ at, tint, gain, age: 0, seed, dx: direction.x, dy: direction.y, dz: direction.z })
  }
  begin(dt: number, reduced: boolean) {
    this.lightCount = 0
    this.mesh.count = 0
    let write = 0
    if (!reduced)
      for (const f of this.pulses) {
        const t = f.age / 0.078
        if (t >= 1) continue
        const { at, seed } = f
        const radius = (0.46 + 0.047 * Math.sin(seed * 117)) * Math.sqrt(f.gain) * (1 - 0.38 * t)
        const length = radius * 1.54 * (1 - 0.45 * t)
        color.set(f.tint)
        matrix.set(
          at.x,
          f.dx * length,
          color.r,
          f.gain * (1 - t) ** 1.7,
          at.y,
          f.dy * length,
          color.g,
          0,
          at.z,
          f.dz * length,
          color.b,
          (seed * 2.399963) % (Math.PI * 2),
          0,
          0,
          radius,
          t,
        )
        this.mesh.setMatrixAt(this.mesh.count++, matrix)
        this.pulses[write++] = f
        f.age += dt
      }
    this.pulses.length = write
  }
  exhaust(tank: Tank, t: number, reduced: boolean, vertical: number) {
    const { current, deployment } = tank.attachments
    if (!current?.hot || !tank.root.visible || deployment < 0.63) return
    const gain = THREE.MathUtils.smoothstep(deployment, 0.63, 0.99)
    const drive = Math.min(1, Math.max(0, vertical) / 12)
    for (const { def, pivot } of current.mounts) {
      if (!def.jets?.length) continue
      pivot.updateWorldMatrix(true, false)
      // One central light per carriage is enough to illuminate the road
      // without using one light slot for each outlet.
      if (this.lightCount < 36) {
        const jet = def.jets[Math.floor(def.jets.length / 2)]
        const source = (this.lights[this.lightCount] ??= {
          at: new THREE.Vector3(),
          color: jet.color,
          gain: 0,
        })
        source.at.set(...jet.at).applyMatrix4(pivot.matrixWorld)
        source.color = jet.color
        source.gain = gain * (reduced ? 1.4 : 3.22 + 1.9 * drive)
        this.lightCount++
      }
      for (const jet of def.jets) {
        const i = this.mesh.count
        if (i >= this.mesh.instanceMatrix.count) return
        const time = reduced ? 0 : t + i * 1.345
        const flux = reduced ? 0.53 : 0.96 + 0.079 * Math.sin(37 * time) + 0.045 * Math.sin(57 * time)
        origin.set(...jet.at).applyMatrix4(pivot.matrixWorld)
        direction
          .set(1, 0, 0)
          .transformDirection(pivot.matrixWorld)
          .multiplyScalar(jet.length * (reduced ? 0.85 : flux + 0.56 * drive))
        color.set(jet.color)
        matrix.set(
          origin.x,
          direction.x,
          color.r,
          flux * gain,
          origin.y,
          direction.y,
          color.g,
          1,
          origin.z,
          direction.z,
          color.b,
          time,
          0,
          0,
          jet.radius,
          reduced ? 0 : 1,
        )
        this.mesh.setMatrixAt(this.mesh.count++, matrix)
      }
    }
  }
  headlight(at: THREE.Vector3, energy: number, size: number) {
    if (this.mesh.count >= this.mesh.instanceMatrix.count) return
    matrix.set(at.x, 0, 1, energy, at.y, 0, 0.848, 3, at.z, 0, 0.621, 0, 0, 0, 0.68 * size, 0)
    this.mesh.setMatrixAt(this.mesh.count++, matrix)
  }
  afterglow(center: THREE.Vector3, half: THREE.Vector3, radius: number, heat: number) {
    const i = this.mesh.count
    if (i >= this.mesh.instanceMatrix.count) return
    origin.copy(center).sub(half)
    direction.copy(half).multiplyScalar(2)
    const strength = heat * heat
    matrix.set(
      origin.x,
      direction.x,
      1,
      strength * 0.365,
      origin.y,
      direction.y,
      0.049 + 0.16 * strength,
      2,
      origin.z,
      direction.z,
      0.006 + 0.008 * strength,
      0,
      0,
      0,
      radius,
      0,
    )
    this.mesh.setMatrixAt(this.mesh.count++, matrix)
    if (radius < 0.74 || this.lightCount >= 36 || heat < 0.3) return
    const source = (this.lights[this.lightCount++] ??= { at: new THREE.Vector3(), color: '', gain: 0 })
    source.at.copy(center)
    source.color = '#ff6825'
    source.gain = Math.min(6, radius * 3.1) * strength
  }
  end() {
    if (this.mesh.count) this.mesh.instanceMatrix.needsUpdate = true
  }
}
