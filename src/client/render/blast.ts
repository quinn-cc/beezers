import { debrisScale } from './debris.js'
import type { EffectPlan } from './gpu/profile.js'
import { smokeMap } from './gpu/soot.js'
import { Embers } from './gpu/embers.js'
import * as THREE from 'three'
import type { Layout } from '../../shared/content.js'
import { cast, clamp, lerpPos, TAU } from '../../shared/geometry.js'
import type { Position } from '../../shared/types.js'

interface Bloom extends Position {
  age: number
  life: number
  width: number
  vx: number
  vy: number
  vz: number
  angle: number
  strength: number
}
interface Fragment extends Position {
  velocity: THREE.Vector3
  spin: THREE.Vector3
  width: number
  age: number
  life: number
  color: THREE.Color
  bounces: number
}

// A bundle of rising, overlapping flames, all submitted in one draw. Coherent
// noise breaks up the boundary as each tongue rises and cools into the smoke.
export function flameSurface() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { swirl: { value: smokeMap() } },
    vertexShader: `
      varying vec2 vField;
      varying vec3 vState;
      void main(){
        vec4 center=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.);
        float size=instanceMatrix[0].x;
        float phase=instanceMatrix[1].y;
        float angle=instanceMatrix[2].z;
        // On Low the animated sheets are the fire itself. Limit how much
        // of the viewport each expensive noise shader can cover up close.
        float stretch=1.+.4*phase;
        float cap=2.4*max(0.,-center.z)/abs(projectionMatrix[1][1]);
        vec2 offset=position.xy*min(size,cap/stretch);
        offset.y*=stretch;
        center.xy+=offset;
        vField=uv*2.-1.;
        vState=vec3(phase,angle,instanceMatrix[0].y*smoothstep(.25,4.,-center.z));
        gl_Position=vState.z<.01 ? vec4(2.,2.,2.,1.) : projectionMatrix*center;
      }
    `,
    fragmentShader: `
      uniform sampler2D swirl;
      varying vec2 vField;
      varying vec3 vState;
      float hash(vec2 p){
        vec3 t=fract(p.xyx*vec3(.1271,.1397,.1132));
        t+=dot(t,t.zyx+27.13);
        return fract((t.x+t.y)*t.z);
      }
      float noise(vec2 p){
        vec2 b=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(b),hash(b+vec2(1.,0.)),f.x),
                   mix(hash(b+vec2(0.,1.)),hash(b+1.),f.x),f.y);
      }
      void main(){
        float t=vState.x;
        vec2 p=vField;
        if(dot(p,p)>1.||vState.z<.01)discard;
        vec2 v=p*vec2(4.4,3.5)+vec2(vState.y,-3.9*t);
        vec2 a=vec2(noise(v),noise(v+13.78))-.5;
        vec2 b=mat2(.8,.6,-.6,.8)*(v*2.21+2.18*a);
        float detail=noise(b*2.32+.71*noise(b));
        vec4 eddy=texture2D(swirl,p*.43+.5+a*.155);
        float d=length(p+.21*a);
        float billow=.43*a.y+.26*(noise(b)-.5)+.21*(detail-.5)+.41*(eddy.a-.42);
        float body=.8-d+billow;
        float heat=body+.36*a.x+.175*(detail-.5)-1.08*t-.18*p.y+.125;
        float alpha=smoothstep(-.106,.111,body)*(1.-smoothstep(.6,1.,t))*vState.z;
        if(alpha<.009)discard;
        float burn=smoothstep(-.037,.154,heat);
        vec3 soot=mix(vec3(.013,.009,.011),vec3(.116,.106,.105),eddy.r*eddy.r);
        vec3 color=mix(vec3(.35,.022,.001),vec3(1.,.118,.004),smoothstep(.068,.29,heat));
        color=mix(color,vec3(1.,.49,.055),smoothstep(.26,.46,heat));
        color=mix(color,vec3(1.,.87,.5),smoothstep(.44,.76,heat));
        gl_FragColor=vec4(mix(soot,color*(.73+.75*max(0.,heat)),burn),alpha);
        #include <colorspace_fragment>
      }
    `,
  })
}
const matrix = new THREE.Matrix4(),
  v = new THREE.Vector3(),
  end = new THREE.Vector3(),
  size = new THREE.Vector3()
const spin = new THREE.Euler(),
  rotation = new THREE.Quaternion(),
  tint = new THREE.Color()
const incandescent = new THREE.Color('#ffd580')
export class Blasts {
  readonly embers: Embers
  readonly flames = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), flameSurface(), 180)
  readonly fragments = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshStandardMaterial({ roughness: 0.57, metalness: 0.64, emissive: 0x130700 }),
    620,
  )
  private blooms: Bloom[] = []
  private debris: Fragment[] = []
  constructor(
    root: THREE.Group,
    private map: Layout,
  ) {
    this.embers = new Embers(map)
    for (const mesh of [this.flames, this.fragments]) {
      mesh.count = 0
      mesh.frustumCulled = false
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      root.add(mesh)
    }
    this.fragments.setColorAt(0, incandescent)
    this.fragments.instanceColor!.setUsage(THREE.DynamicDrawUsage)
    this.fragments.name = 'Blast fragments'
    this.flames.name = 'Fire sheets'
    this.flames.renderOrder = 1
    root.add(this.embers.mesh)
  }
  burst(
    p: Position & { velocity?: Position },
    color: string,
    { low, sparseParticles: reduced, volumes, softFlash }: EffectPlan,
    mushroom = false,
  ) {
    this.embers.burst(p, reduced, Math.random, mushroom)
    // The lighter renderer owns all fire sheets. Both paths keep physical
    // debris, ricocheting sparks, pressure waves and lighting.
    if (!volumes)
      for (let i = 0; i < (reduced ? 4 : mushroom ? 18 : 11); i++) {
        const a = i * 2.4,
          r = mushroom ? 1.5 + Math.random() * 4 : 0.35 + Math.random() * 2.16
        this.blooms.push({
          ...p,
          y: p.y + 0.63,
          age: i < 3 ? 0 : -Math.random() * 0.42,
          width: (mushroom ? 1.85 : 1) * (i < 3 ? 5.6 + Math.random() * 2 : 2.2 + Math.random() * 2.1),
          life: i < 3 ? 1.16 : 1.13 + Math.random() * 0.73,
          vx: Math.cos(a) * r,
          vy: mushroom ? 4 + Math.random() * 4 : 0.65 + Math.random() * 0.93,
          vz: Math.sin(a) * r,
          angle: Math.random() * 100,
          strength: softFlash ? 0.4 : 0.91,
        })
      }
    for (let i = 0; i < (reduced ? 6 : 56); i++) {
      const a = TAU * Math.random(),
        v = 5 + Math.random() * 13.4
      const velocity = new THREE.Vector3(v * Math.cos(a), 5 + Math.random() * 12, v * Math.sin(a))
      if (p.velocity) velocity.add(p.velocity)
      this.debris.push({
        ...p,
        y: p.y + 0.9,
        velocity,
        spin: new THREE.Vector3(Math.random() * 13, Math.random() * 19, Math.random() * 11),
        width: low ? 0.22 + Math.random() * 0.35 : 0.065 + Math.random() * 0.166,
        color: new THREE.Color([color, '#242327', '#69574b', '#414443'][i % 4]),
        age: 0,
        life: 1.55 + Math.random() * 0.91,
        bounces: 0,
      })
    }
    const extraFlames = this.blooms.length - this.flames.instanceMatrix.count
    const extraDebris = this.debris.length - this.fragments.instanceMatrix.count
    if (extraFlames > 0) this.blooms.splice(0, extraFlames)
    if (extraDebris > 0) this.debris.splice(0, extraDebris)
  }
  update(dt: number, eye?: Position, volumes = true) {
    this.embers.update(dt)
    const { flames, fragments } = this
    flames.visible = !volumes
    if (volumes) this.blooms.length = 0
    flames.count = fragments.count = 0
    this.blooms = this.blooms.filter((b) => {
      b.age += dt
      if (b.age < 0) return true
      if (b.age >= b.life) return false
      const strength = b.strength
      const t = b.age / b.life,
        rise = 1 - Math.exp(-b.age * 3.9)
      const width = b.width * (0.24 + 0.9 * rise) * (1 - 0.2 * t)
      matrix
        .makeScale(width, t, b.angle)
        .setPosition(b.x + b.vx * rise, b.y + b.vy * b.age, b.z + b.vz * rise)
      matrix.elements[1] = strength
      flames.setMatrixAt(flames.count++, matrix)
      return true
    })
    this.debris = this.debris.filter((b) => {
      b.age += dt
      if (b.age >= b.life) return false
      const t = b.age / b.life
      const speed = b.velocity
      speed.y -= dt * 21
      end.set(b.x, b.y, b.z).addScaledVector(speed, dt)
      const hit = cast(this.map, b, end, 0.05)
      if (hit) {
        if (++b.bounces > 2) return false
        Object.assign(b, lerpPos(b, end, hit.t))
        v.set(hit.nx, hit.ny, hit.nz)
        speed.reflect(v).multiplyScalar(0.42)
        b.x += v.x * 0.02
        b.y += v.y * 0.02
        b.z += v.z * 0.02
      } else {
        b.x = end.x
        b.y = end.y
        b.z = end.z
      }
      const w = b.width * clamp(4 * (1 - t), 0, 1) * debrisScale(eye, b, b.width * 1.34)
      if (!w) return true
      spin.set(b.spin.x * b.age, b.spin.y * b.age, b.spin.z * b.age)
      matrix.compose(v.set(b.x, b.y, b.z), rotation.setFromEuler(spin), size.set(w, 0.34 * w, 1.34 * w))
      fragments.setMatrixAt(fragments.count, matrix)
      fragments.setColorAt(fragments.count++, tint.copy(b.color).lerp(incandescent, Math.max(0, 1 - t * 4)))
      return true
    })
    if (flames.count) flames.instanceMatrix.needsUpdate = true
    if (fragments.count) {
      fragments.instanceMatrix.needsUpdate = true
      if (fragments.instanceColor) fragments.instanceColor.needsUpdate = true
    }
  }
}
