import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { cast, lerpPos } from '../../../shared/geometry.js'
import type { Position, Shot } from '../../../shared/types.js'
import type { Embers } from './embers.js'
import { Batch, transform } from '../shapes.js'

// Ceramic white, sun-yellow lacquer, dark glass and brushed-metal rings.
// The mesh is a visual skin. All guidance and contacts stay in simulation.
export function dartMesh() {
  const art = new Batch()
  const band = (color: number, z: number, w: number, l: number, taper = 1) =>
    art.cylinder(color, [0, 0, z], [w, l, w], 24, [Math.PI / 2, 0, 0], taper)
  band(0xf2eee1, 0, 0.389, 1.36)
  band(0x202c36, 0.65, 0.405, 0.09)
  band(0xe5e0ce, 0.81, 0.39, 0.24, 0.75)
  band(0x253956, 1.02, 0.291, 0.18, 0.36)
  art.sphere(0x80c5cc, [0, 0, 1.104], [0.104, 0.104, 0.105])
  band(0xe37a29, 0.507, 0.402, 0.18)
  band(0xf2c64f, 0.371, 0.401, 0.042)
  band(0x334c5a, -0.49, 0.401, 0.14)
  band(0x647383, -0.765, 0.326, 0.203, 1.18)
  band(0x272d35, -0.89, 0.36, 0.09)
  band(0xf9a657, -0.944, 0.28, 0.03)
  const wing = new THREE.Shape()
  wing.moveTo(0.155, -0.15)
  wing.lineTo(0.48, -0.59)
  wing.lineTo(0.48, -0.8)
  wing.lineTo(0.15, -0.66)
  wing.closePath()
  const fin = new THREE.ExtrudeGeometry(wing, {
    depth: 0.038,
    bevelThickness: 0.008,
    bevelSize: 0.009,
    bevelSegments: 1,
  })
  fin.translate(0, 0, -0.019)
  fin.rotateX(Math.PI / 2)
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2 + Math.PI / 4
    art.add(fin, i % 2 ? 0xca5726 : 0x384952, transform([0, 0, 0], [1, 1, 1], [0, 0, angle]))
    art.box(
      0x60707b,
      [0.197 * Math.cos(angle), 0.197 * Math.sin(angle), -0.06],
      [0.021, 0.037, 0.67],
      [0, 0, angle],
    )
  }
  fin.dispose()
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.27, metalness: 0.31 })
  const mesh = new THREE.InstancedMesh(art.mesh(material).geometry, material, 440)
  mesh.name = 'Glazed dart'
  mesh.frustumCulled = false
  mesh.count = 0
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  return mesh
}

export const film = `
  varying vec3 filmTint;
  varying vec2 plane;
  varying float t;
  void main(){
    float d=length(plane), angle=atan(plane.y,plane.x+.00001);
    float aa=clamp(fwidth(d),.002,.09);
    float wrinkle=.012*sin(7.*angle+t*7.)+.022*sin(4.*angle-9.*t);
    float radius=.095+.65*(1.-pow(1.-t,2.));
    float circle=d-radius+wrinkle;
    float width=.034+.036*t+aa;
    float line=exp(-.83*circle*circle/(width*width));
    float haze=exp(-circle*circle/(.028+.021*t));
    float wake=exp(-pow(abs(circle+.102)/(.039+aa),2.));
    float shimmer=.76+.13*sin(7.*angle+4.*t)+.11*sin(3.*angle-11.*t+d*18.);
    float flicker=.5+.5*sin(angle*3.+d*9.-t*7.);
    vec3 glass=mix(vec3(.44,.49,1.),vec3(.36,.88,1.),flicker);
    if(filmTint.r>=0.){
      float peak=max(filmTint.r,max(filmTint.g,filmTint.b));
      glass=mix(filmTint/max(peak,.015),vec3(1.),.05+.18*flicker);
    }
    vec3 radiance=(.73*line+.284*haze+.18*wake)*glass*shimmer;
    radiance+=vec3(1.,.91,.77)*(.344*line+.46*exp(-d*d*9.)*(1.-t));
    float opacity=(1.-smoothstep(.03,1.,t))*(1.-smoothstep(.69,.99,d));
    gl_FragColor=vec4(radiance,opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
interface Sample extends Position {
  life: number
  seen: number
  gate: number
  bounces?: number
}
interface Flash {
  at: THREE.Vector3
  rotation: THREE.Quaternion
  age: number
  scale: number
  soft: boolean
  tint?: string
}
const forward = new THREE.Vector3(0, 0, 1)
const pose = new THREE.Matrix4(),
  size = new THREE.Vector3()
export class EntryFlashes {
  private history = new Map<number, Sample>()
  private contacts: Flash[] = []
  private color = new THREE.Color()
  private now = 0
  private ages = new THREE.InstancedBufferAttribute(new Float32Array(64), 1).setUsage(THREE.DynamicDrawUsage)
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).setAttribute('age', this.ages),
    new THREE.ShaderMaterial({
      vertexShader: `
      attribute float age;
      varying vec3 filmTint;
      varying vec2 plane;
      varying float t;
      void main(){
        plane=position.xy*2.;
        filmTint=instanceColor;
        t=age;
        vec4 eye=modelViewMatrix*instanceMatrix*vec4(position,1.);
        // Door frames and the decorative masonry project beyond the
        // collision face. Bias depth along the ray, leaving XY anchored.
        eye.xyz*=max(.68,1.-.52/max(.001,length(eye.xyz)));
        gl_Position=projectionMatrix*eye;
      }
      `,
      fragmentShader: film,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    }),
    64,
  )
  constructor(private sparks?: Embers) {
    this.mesh.count = 0
    this.mesh.setColorAt(0, this.color)
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage)
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.mesh.renderOrder = 4
    this.mesh.name = 'Prismatic crossings'
  }
  begin(dt: number) {
    this.now += dt
    for (const [id, sample] of this.history) if (this.now - sample.seen > 0.21) this.history.delete(id)
    this.contacts = this.contacts.filter((f) => (f.age += dt) < 0.41)
  }
  track(map: Layout, q: Shot, direction: THREE.Vector3, reduced: boolean, tint?: string) {
    const old = this.history.get(q.id)
    const travel = Math.min(7, Math.max(0, q.maxLife - q.life) * q.speed)
    const start = old ?? {
      x: q.x - direction.x * travel,
      y: q.y - direction.y * travel,
      z: q.z - direction.z * travel,
    }
    this.history.set(q.id, {
      x: q.x,
      y: q.y,
      z: q.z,
      life: q.life,
      seen: this.now,
      gate: q.gateCd,
      bounces: q.bounces,
    })
    // A gate or bounce isn't a straight segment. Ignore it rather than
    // drawing a shimmer on unrelated walls across the map.
    if (
      old &&
      (q.life > old.life + 0.001 ||
        q.gateCd > old.gate ||
        q.bounces !== old.bounces ||
        Math.hypot(q.x - old.x, q.y - old.y, q.z - old.z) >
          Math.max(3, (this.now - old.seen + 0.035) * q.speed * 1.55))
    )
      return
    const entry = cast(map, start, q, 0, 'shot')
    if (!entry?.block) return
    // Starting inside a solid gives no entry normal. Trace back from the
    // outside sample to locate the actual exit face, including sloped tops.
    const exiting = !(entry.nx || entry.ny || entry.nz)
    const hit = exiting ? cast(map, q, start, 0, 'shot') : entry
    if (!hit?.block || !(hit.nx || hit.ny || hit.nz)) return
    const point = lerpPos(start, q, exiting ? 1 - hit.t : hit.t)
    const normal = new THREE.Vector3(hit.nx, hit.ny, hit.nz)
    const at = new THREE.Vector3(point.x, point.y, point.z).addScaledVector(normal, 0.036)
    const rotation = new THREE.Quaternion().setFromUnitVectors(forward, normal)
    if (!reduced && !q.zoned) this.sparks?.chips(at, rotation, Math.random, tint)
    if (this.contacts.length === 64) this.contacts.shift()
    this.contacts.push({ at, rotation, age: 0, scale: q.radius * 6.8, soft: reduced, tint })
  }
  end() {
    this.mesh.count = this.contacts.length
    if (!this.mesh.count) return
    this.contacts.forEach(({ at, rotation, age, scale, soft, tint }, i) => {
      this.mesh.setColorAt(i, tint ? this.color.set(tint) : this.color.setRGB(-1, 0, 0))
      this.mesh.setMatrixAt(i, pose.compose(at, rotation, size.setScalar(scale * (soft ? 0.58 : 1))))
      this.ages.setX(i, soft ? 0.47 + (0.53 * age) / 0.41 : age / 0.41)
    })
    this.ages.needsUpdate = this.mesh.instanceColor!.needsUpdate = this.mesh.instanceMatrix.needsUpdate = true
  }
}
