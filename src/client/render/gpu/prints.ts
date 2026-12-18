import * as THREE from 'three'
import { fleetModels } from '../../../shared/garage.js'
import { clamp, dist, mix, rampContact, support, wrap } from '../../../shared/geometry.js'
import { bedAt } from '../../../shared/wetlands.js'
import { RingUpload } from './ring-upload.js'
import { extents } from '../../../shared/motion.js'
import { visible } from '../../../shared/vision.js'
import type { Arena, Pilot, Position } from '../../../shared/types.js'
import type { Layout } from '../../../shared/content.js'
import { contactShoes, type Shoe } from '../gear.js'

// One draw for the entire field. Columns of each instance contain the
// four world corners of the strip, followed by time, index, ground and
// number of pads. Adjacent strips can curve without tearing at the edges.
const capacity = 4096
export const vertex = `
  uniform float seconds,written;
  varying vec2 pattern,location;
  varying float amount,hard;
  void main(){
    vec2 unit=position.xy+.5;
    vec3 at=mix(mix(instanceMatrix[0].xyz,instanceMatrix[1].xyz,unit.x),
                mix(instanceMatrix[2].xyz,instanceMatrix[3].xyz,unit.x),unit.y);
    vec4 mv=modelViewMatrix*vec4(at,1.);
    gl_Position=projectionMatrix*mv;
    float age=seconds-instanceMatrix[0].w;
    float fullness=(written-instanceMatrix[1].w)/${capacity}.;
    amount=(1.-smoothstep(3.3,9.,age))*(1.-smoothstep(.74,1.,fullness))*
      (1.-smoothstep(31.,64.,-mv.z));
    if(amount<=0.)gl_Position=vec4(2.,2.,2.,1.);
    hard=instanceMatrix[2].w;
    pattern=vec2(1.24*position.x,unit.y*instanceMatrix[3].w);
    location=at.xz;
  }
`
export const fragment = `
  uniform vec3 soil;
  varying vec2 pattern,location;
  varying float amount,hard;
  float hash(vec2 p){
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float value(vec2 p){
    vec2 a=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(a),hash(a+vec2(1.,0.)),f.x),
      mix(hash(a+vec2(0.,1.)),hash(a+1.),f.x),f.y);
  }
  void main(){
    float grain=.56*value(location*12.7)+.28*value(location*33.)+.16*value(location*94.)-.5;
    float x=abs(pattern.x+grain*.068);
    float y=pattern.y+.24*x+grain*.12;
    float edge=max(.015,.53*fwidth(pattern.x));
    float aa=clamp(.5*fwidth(pattern.y),.035,.375);
    float tooth=1.-smoothstep(.28-aa,.28+aa,abs(fract(y)-.5));
    float bar=1.-smoothstep(.061-aa,.061+aa,abs(fract(y+.41)-.5));
    float pad=1.-smoothstep(.168-edge,.168+edge,abs(x-.184));
    float rail=1.-smoothstep(.052-edge,.052+edge,abs(x-.433));
    float rim=1.-smoothstep(.475+grain*.13,.61,x);
    float stamp=min(1.,tooth*(pad+.55*rail)+bar*.75);
    // At oblique angles the individual marks fall below the pixel size.
    stamp=mix(stamp,.49,smoothstep(.34,1.48,fwidth(pattern.y)));
    float crushed=rim*clamp(.138+.344*stamp+.42*grain,.012,.68);
    float pavement=max(hard,0.),clay=-min(0.,hard);
    float wet=clay*(stamp*.21+rim*.19);
    float alpha=amount*min(.91,crushed+wet)*mix(1.,.53,pavement);
    if(alpha<.003)discard;
    gl_FragColor=vec4(mix(mix(soil,vec3(.049,.041,.037),pavement),vec3(.016,.007,.003),clay),alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

interface Contact extends Position {
  yaw: number
}
interface Anchor extends Contact {
  model: string
  scale: number
  width: number
}
type Dust = (at: Position, boost: boolean, paved: boolean) => void

function paved(map: Layout, p: Position) {
  if (p.y > 0.01) return true
  const [x, z] = map.relay
  if (Math.hypot(p.x - x, p.z - z) < 16) return true
  for (const [a, b] of map.bases) {
    const dx = a - x,
      dz = b - z
    if (Math.hypot(a - p.x, b - p.z) < 15) return true
    const t = clamp(((p.x - x) * dx + (p.z - z) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    if ((p.x - x - t * dx) ** 2 + (p.z - z - t * dz) ** 2 < 8 ** 2) return true
  }
  return false
}

export class TrackPrints {
  private shoes = new Map<string, Shoe[]>()
  private last = new Map<string, Anchor>()
  private bed = { water: 0, mud: 0 }
  private seconds = { value: 0 }
  private written = { value: 0 }
  private upload: RingUpload
  private corners = new Float32Array(16)
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  constructor(private arena: Arena) {
    for (const model of fleetModels(arena.catalog)) this.shoes.set(model.id, contactShoes(model))
    const color = { coast: 0x332515, blossom: 0x392d24, mesa: 0x542c14, alpine: 0x56657c }[
      arena.map.style.biome
    ]
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: { soil: { value: new THREE.Color(color) }, seconds: this.seconds, written: this.written },
    })
    material.forceSinglePass = true
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(), material, capacity)
    this.mesh.name = 'Track impressions'
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.upload = new RingUpload(this.mesh.instanceMatrix)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
  }
  private cross(section: Contact, shoe: Shoe, scale: number, width: number, offset: number) {
    const c = Math.cos(section.yaw),
      s = Math.sin(section.yaw)
    const { map } = this.arena
    const ramp = section.y > 0 ? rampContact(map, section, 2 * scale, 0.09) : null
    for (let i = 0; i < 2; i++) {
      const u = (shoe.x + (i - 0.5) * shoe.width * 1.24) * scale * width
      const v = shoe.z * scale
      const dx = c * u - s * v,
        dz = s * u + c * v
      const x = section.x + dx,
        z = section.z + dz
      let y = 0
      if (section.y > 0.001) {
        const height =
          section.y + (ramp ? ramp.slope * (Math.sin(ramp.yaw) * dx - Math.cos(ramp.yaw) * dz) : 0)
        y = support(map, { x, z, y: height + 0.055 })
        // Do not span an overhang or carry a print off a deck into the air.
        if (Math.abs(y - height) > 0.06) return false
      }
      this.corners[offset] = x
      this.corners[offset + 1] = y + 0.003
      this.corners[offset + 2] = z
      offset += 4
    }
    return true
  }
  private mark(a: Anchor, b: Contact, shoe: Shoe, strides: number, hard: number) {
    if (!this.cross(a, shoe, a.scale, a.width, 0) || !this.cross(b, shoe, a.scale, a.width, 8)) return
    const sequence = this.written.value++
    const data = this.corners
    data[3] = this.seconds.value
    data[7] = sequence
    data[11] = hard
    data[15] = strides
    this.mesh.instanceMatrix.array.set(data, 16 * (sequence % capacity))
  }
  private drive(p: Pilot, dt: number, reduced: boolean, dust: Dust) {
    const shoes = this.shoes.get(p.model)
    const { scale, width } = extents(this.arena.catalog.flags[p.flag]?.motion)
    const speed = Math.hypot(p.vx, p.vz)
    if (!shoes?.length || speed < 0.11 || width < 0.11) {
      this.last.delete(p.id)
      return
    }
    const a = this.last.get(p.id)
    const { x, y, z, yaw, model } = p
    const stride = shoes[0].pitch * scale
    const n = clamp(Math.round(0.89 / stride), 2, 12)
    const spacing = Math.max(0.28, n * stride)
    if (
      !a ||
      a.model !== p.model ||
      scale !== a.scale ||
      width !== a.width ||
      dist(a, p) > spacing + Math.max(1.8, dt * speed * 1.65) ||
      Math.abs(a.y - y) > 2 ||
      Math.abs(wrap(a.yaw - yaw)) > 0.77
    ) {
      this.last.set(p.id, { x, y, z, yaw, scale, width, model })
      return
    }
    let remaining = dist(a, p)
    for (let i = 0; i < 10 && remaining >= spacing; i++) {
      const t = spacing / remaining
      const b = {
        x: mix(a.x, x, t),
        y: mix(a.y, y, t),
        z: mix(a.z, z, t),
        yaw: a.yaw + wrap(yaw - a.yaw) * t,
      }
      const { water, mud } = bedAt(this.arena.map, b.x, b.z, this.bed)
      const flooded = b.y < 0.001 && water > 0.18
      const clay = b.y < 0.001 && mud > 0.02
      const hard = !clay && paved(this.arena.map, b)
      for (const shoe of shoes) {
        if (flooded) continue
        this.mark(
          a,
          b,
          shoe,
          Math.max(1, Math.round(spacing / (shoe.pitch * scale))),
          clay ? -mud : Number(hard),
        )
        if (!clay && !reduced && speed > 11 && Math.random() < (hard ? 0.13 : 0.45)) {
          const c = Math.cos(b.yaw),
            s = Math.sin(b.yaw)
          const u = shoe.x * scale * width
          const v = scale * (shoe.z + Math.sign(p.vx * s - p.vz * c) * shoe.trailing)
          dust({ x: b.x + c * u - s * v, y: b.y + 0.1 * scale, z: b.z + s * u + c * v }, !!p.boost, hard)
        }
      }
      Object.assign(a, b)
      remaining -= spacing
    }
  }
  update(pilots: Pilot[], viewer: Pilot, dt: number, reduced: boolean, dust: Dust, attachments = true) {
    const begin = this.written.value
    this.seconds.value += dt
    for (const id of this.last.keys()) if (!pilots.some((p) => p.id === id)) this.last.delete(id)
    for (const p of pilots) {
      const style = this.arena.catalog.flags[p.flag]?.appearance
      const drive = attachments && !style?.flightOnly && style?.treads
      if (
        !p.grounded ||
        (drive && (drive.lift > 0.05 || Math.abs(drive.roll) > 30)) ||
        !visible(viewer, p, this.arena, 'scene') ||
        dist(p, viewer) > 79
      )
        this.last.delete(p.id)
      else this.drive(p, dt, reduced, dust)
    }
    const added = this.written.value - begin
    if (!added) return
    this.upload.write(begin, this.written.value)
    this.mesh.count = Math.min(capacity, this.written.value)
  }
}
