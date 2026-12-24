import * as THREE from 'three'
import type { Position } from '../../../shared/types.js'
import type { Layout } from '../../../shared/content.js'
import { cast, type Intersection, TAU } from '../../../shared/geometry.js'

// Each ember carries an initial position and velocity, a delay, drag,
// its hot radius and its lifetime. Evaluate the two ends of a short
// exposure in view space, including a round point for head-on travel.
export const vertex = `
  uniform float seconds;
  varying vec2 p;
  varying vec4 state;
  varying vec3 ionTint;
  vec3 fly(vec3 v,float t,float drag){
    float travel=(1.-exp(-drag*t))/drag;
    return v*travel-vec3(0.,(t-travel)*18./drag,0.);
  }
  void main(){
    float t=seconds-instanceMatrix[0].w;
    float life=instanceMatrix[1].w;
    vec4 look=instanceMatrix[2];
    vec3 origin=instanceMatrix[0].xyz;
    vec3 v=instanceMatrix[1].xyz;
    float age=t+instanceMatrix[3].x;
    ionTint=instanceMatrix[3].yzw;
    if(t<0.||age>life){gl_Position=vec4(2.,2.,2.,1.);return;}
    vec3 a=fly(v,t,look.x);
    vec3 b=fly(v,max(0.,t-look.y),look.x);
    vec3 center=(modelViewMatrix*vec4(origin+a,1.)).xyz;
    vec2 tail=(mat3(modelViewMatrix)*(b-a)).xy;
    float segment=length(tail);
    vec2 axis=segment>.0001?tail/segment:vec2(1.,0.);
    float radius=max(look.z,-center.z*.000192);
    p=vec2(mix(-4.*radius,segment+radius*4.,uv.x),position.y*radius*8.);
    center.xy+=axis*p.x+vec2(-axis.y,axis.x)*p.y;
    state=vec4(segment/radius,age/life,look.w,smoothstep(.45,2.8,-center.z)*look.z/radius);
    p/=radius;
    gl_Position=projectionMatrix*vec4(center,1.);
  }
`
export const fragment = `
  varying vec2 p;
  varying vec4 state;
  varying vec3 ionTint;
  void main(){
    float u=clamp(p.x/max(.1,state.x),0.,1.);
    float t=state.y;
    float dist=length(vec2(p.x-clamp(p.x,0.,state.x),p.y));
    float aa=max(1.,fwidth(p.y)*.69);
    float spread=dist*dist;
    float core=exp(-spread*1.88/(aa*aa))/aa;
    float halo=exp(-spread*.225);
    float amount=(1.-smoothstep(.22,1.,t))*(1.-smoothstep(.0,1.,u)*.88);
    float energy=amount*state.z*state.w;
    vec3 bright=mix(vec3(1.,.42,.08),vec3(1.,.088,.007),min(1.,.55*u+.9*t));
    vec3 light=bright*(core*10.8+halo*.77);
    light+=vec3(1.,.93,.71)*core*max(0.,1.7-5.2*u-2.75*t);
    if(ionTint.x>=0.){
      vec3 paint=ionTint/max(.01,max(ionTint.x,max(ionTint.y,ionTint.z)));
      vec3 tip=mix(vec3(1.),paint,smoothstep(.0,.82,.67*u+.83*t));
      light=tip*core*5.1+paint*(core*1.82+halo*.96);
    }
    gl_FragColor=vec4(light*energy,1.);
    #include <colorspace_fragment>
  }
`
const capacity = 2688
const gravity = 18
const increment = 1 / 22
// Match the analytic vertex trajectory between impacts. A 45 ms chord
// bounds the gravitational error to 5 mm, regardless of frame rate.
export function sparkPoint(out: THREE.Vector3, p: Position, v: THREE.Vector3, t: number, k: number) {
  const travel = -Math.expm1(-k * t) / k
  return out.set(p.x + v.x * travel, p.y + v.y * travel - ((t - travel) * gravity) / k, p.z + v.z * travel)
}
const endpoint = new THREE.Vector3()
const start = new THREE.Vector3()
const normal = new THREE.Vector3()
export class SparkArc {
  readonly p = new THREE.Vector3()
  readonly v = new THREE.Vector3()
  readonly tint = new THREE.Color()
  start = 0
  drag = 1
  radius = 0.025
  streak = 0.018
  power = 1
  elapsed = 0
  life = 1
  contacts = 0
  private check = 0
  private hit: Intersection | null = null
  reset(p: Position, v: Position, at: number, life: number, drag: number) {
    this.p.set(p.x, p.y, p.z)
    this.v.set(v.x, v.y, v.z)
    this.start = this.check = at
    this.drag = drag
    this.elapsed = this.contacts = 0
    this.life = life
    this.hit = null
    this.tint.setRGB(-1, 0, 0)
    return this
  }
  // Predict one short chord ahead and only rewrite the instance when a
  // collision actually happens. A bounce starts a new ballistic arc.
  advance(map: Layout, now: number) {
    const end = this.start + this.life - this.elapsed
    if (now >= end) return false
    while (this.check <= now) {
      const t = this.check - this.start
      if (this.hit) {
        const h = this.hit
        normal.set(h.nx, h.ny, h.nz)
        if (++this.contacts > 3 || normal.lengthSq() < 0.5) return false
        sparkPoint(this.p, this.p, this.v, t, this.drag).addScaledVector(normal, 0.012)
        const decay = Math.exp(-this.drag * t)
        this.v.multiplyScalar(decay)
        this.v.y -= (gravity * (1 - decay)) / this.drag
        const closing = this.v.dot(normal)
        if (closing >= 0) return false
        // Rough contact retains tangential speed while dissipating heat.
        this.v.multiplyScalar(0.73).addScaledVector(normal, -1.14 * closing)
        if (this.v.lengthSq() < 3.1) return false
        this.start = this.check
        this.elapsed += t
        this.power *= 0.77
        this.hit = null
      }
      sparkPoint(start, this.p, this.v, this.check - this.start, this.drag)
      const span = Math.min(increment, end - this.check)
      if (span <= 0) return false
      sparkPoint(endpoint, this.p, this.v, this.check - this.start + span, this.drag)
      this.hit = cast(map, start, endpoint, 0.016)
      this.check += span * (this.hit?.t ?? 1)
    }
    return true
  }
}
const matrix = new THREE.Matrix4()
export class Embers {
  private clock = { value: 0 }
  private arcs: SparkArc[] = []
  private free: SparkArc[] = []
  private dirty = false
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(),
    new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { seconds: this.clock },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    capacity,
  )
  constructor(private map: Layout) {
    this.mesh.count = 0
    this.mesh.name = 'Cooling sparks'
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  }
  private write(i: number, b: SparkArc) {
    matrix.set(
      b.p.x,
      b.v.x,
      b.drag,
      b.elapsed,
      b.p.y,
      b.v.y,
      b.streak,
      b.tint.r,
      b.p.z,
      b.v.z,
      b.radius,
      b.tint.g,
      b.start,
      b.life,
      b.power,
      b.tint.b,
    )
    this.mesh.setMatrixAt(i, matrix)
    this.dirty = true
  }
  private reserve(n: number) {
    const overflow = this.arcs.length + n - capacity
    if (overflow > 0) {
      this.free.push(...this.arcs.splice(0, overflow))
      this.arcs.forEach((b, i) => this.write(i, b))
    }
  }
  // A short-lived, paint-tinted spark detached from a moving shot.
  // Keep space for impact chips and full explosions even in a busy room.
  fleck(
    center: THREE.Vector3,
    radial: THREE.Vector3,
    velocity: THREE.Vector3,
    tint: THREE.Color,
    offset: number,
    rand: () => number,
  ) {
    if (this.arcs.length >= capacity - 640) return
    endpoint.copy(center).add(radial)
    // Do not let a shot inside a wall spray particles through the other side.
    if (cast(this.map, center, endpoint, 0.012)) return
    const b = (this.free.pop() ?? new SparkArc()).reset(
      endpoint,
      velocity,
      this.clock.value + offset,
      0.096 + rand() * 0.067,
      3.4 + rand() * 2.8,
    )
    b.tint.copy(tint)
    b.radius = 0.009 + rand() * 0.0125
    b.streak = 0.0021 + rand() * 0.0058
    b.power = 0.91 + rand() * 0.72
    this.write(this.arcs.length, b)
    this.arcs.push(b)
    this.mesh.count = this.arcs.length
  }
  // Tiny chips ejected into the air on the exposed side of the surface.
  // Reuse the burst pool, including its drag, gravity and collision tests.
  chips(at: THREE.Vector3, rotation: THREE.Quaternion, rand = Math.random, tint?: string) {
    this.reserve(5)
    for (let j = 0; j < 5; j++) {
      const a = (TAU * (j + rand() * 0.76)) / 5,
        speed = 3.7 + rand() * 6.4
      endpoint.set(Math.sin(a) * speed, Math.cos(a) * speed, 2.9 + rand() * 5.75).applyQuaternion(rotation)
      const b = (this.free.pop() ?? new SparkArc()).reset(
        at,
        endpoint,
        this.clock.value + rand() * 0.025,
        0.21 + rand() * 0.26,
        1.76 + rand(),
      )
      if (tint) b.tint.set(tint)
      b.radius = 0.015 + rand() * 0.013
      b.streak = 0.017 + rand() * 0.019
      b.power = 0.65 + rand() * 0.51
      this.write(this.arcs.length, b)
      this.arcs.push(b)
    }
    this.mesh.count = this.arcs.length
  }
  burst(at: Position & { velocity?: Position }, reduced: boolean, rand = Math.random, mushroom = false) {
    // The expanding column throws off successive fans of longer, hotter
    // trails. Keep them in the normal pool so a cascade has a fixed budget.
    const rising = mushroom && !reduced
    const n = reduced ? 14 : rising ? 438 : 216
    this.reserve(n)
    const center = { x: at.x, y: at.y + 1.31, z: at.z }
    let angle = 0,
      v = 0,
      lift = 0
    for (let j = 0; j < n; j++) {
      if (j % 6 === 0) {
        angle = rand() * TAU
        v = rising ? 29 + rand() * 39 : 18 + rand() * 31
        lift = j % 18 === 0 ? -6 + rand() * 9 : rand() * (rising ? 35 : 24) + 3
      }
      const a = angle + (rand() - 0.5) * 0.29,
        s = Math.sin(a),
        c = Math.cos(a)
      const speed = v * (0.71 + rand() * 0.5)
      const born = this.clock.value + rand() ** 2 * (rising ? 0.52 : 0.193)
      const life = (rising ? 1.02 : 0.68) + rand() * 1.25
      const radial = 0.41 + rand() * 1.19
      const height = 0.55 + rand() * 1.34 + (rising ? 13 * (born - this.clock.value) : 0)
      endpoint.set(at.x + s * radial, at.y + height, at.z + c * radial)
      const hit = cast(this.map, center, endpoint, 0.024)
      if (hit) endpoint.lerp(center, 1 - hit.t * 0.9)
      const b = (this.free.pop() ?? new SparkArc()).reset(
        endpoint,
        { x: speed * s, y: lift + (rand() - 0.5) * 6.1, z: speed * c },
        born,
        life,
        rising ? 0.96 + rand() * 1.12 : 0.78 + rand() * 1.4,
      )
      if (at.velocity) b.v.add(at.velocity)
      b.radius = rising ? 0.022 + rand() * 0.039 : 0.014 + rand() * 0.033
      b.streak = rising ? 0.033 + rand() * 0.041 : 0.015 + rand() * 0.03
      b.power = (reduced ? 0.23 : rising ? 1.72 : 1) * (0.71 + rand() * 0.79)
      this.write(this.arcs.length, b)
      this.arcs.push(b)
    }
    this.mesh.count = this.arcs.length
  }
  update(dt: number) {
    this.clock.value += dt
    const now = this.clock.value
    let live = 0
    for (let i = 0; i < this.arcs.length; i++) {
      const b = this.arcs[i],
        hits = b.contacts
      if (!b.advance(this.map, now)) {
        this.free.push(b)
        continue
      }
      if (i !== live || hits !== b.contacts) this.write(live, b)
      this.arcs[live++] = b
    }
    this.arcs.length = this.mesh.count = live
    if (this.dirty) {
      const m = this.mesh.instanceMatrix
      m.clearUpdateRanges()
      if (live) m.addUpdateRange(0, live * 16)
      m.needsUpdate = true
      this.dirty = false
    }
    if (!live) this.clock.value = 0
  }
}
