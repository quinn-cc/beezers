import * as T from 'three'
import { clamp, randomSeed } from '../../../shared/geometry.js'
import { extents } from '../../../shared/motion.js'
import type { Arena, Frame, Pilot, Position } from '../../../shared/types.js'
import { visible } from '../../../shared/vision.js'
import { bedAt, waterline } from '../../../shared/wetlands.js'
import { RingUpload } from './ring-upload.js'
import { wakeLimit } from './river.js'

// Each pair of treads throws a fan of water or heavier clumps of wet soil.
// Particle motion is evaluated from the launch time, independent of FPS.
export const vertex = `
  uniform float uSprayTime;
  varying vec2 dropUV;
  varying vec4 drop;
  void main(){
    vec4 origin=instanceMatrix[0];
    vec4 initial=instanceMatrix[1];
    vec4 look=instanceMatrix[2];
    float t=max(0.,uSprayTime-origin.w);
    float sink=8.1+look.x*2.4;
    vec3 offset=initial.xyz*t-vec3(0.,sink*t*t,0.);
    drop=vec4(0.);
    dropUV=position.xy*2.;
    if(offset.y<-.07||t>1.0){gl_Position=vec4(2.,2.,2.,1.);return;}
    vec3 center=(modelViewMatrix*vec4(origin.xyz+offset,1.)).xyz;
    vec3 velocity=mat3(modelViewMatrix)*(initial.xyz-vec3(0.,2.*sink*t,0.));
    vec2 axis=velocity.xy/max(.001,length(velocity.xy));
    float r=max(initial.w,-center.z*.00047);
    float stretch=min(.058,length(velocity.xy)*.004);
    center.xy+=dropUV.x*r*vec2(-axis.y,axis.x)+dropUV.y*(r+stretch)*axis;
    drop=vec4(look.x,look.y,look.z,
      smoothstep(.35,1.4,-center.z)*(1.-smoothstep(41.,78.,-center.z))*
      smoothstep(-.065,.02,offset.y)*(1.-smoothstep(.61,1.,t))*initial.w/r);
    gl_Position=projectionMatrix*vec4(center,1.);
  }
`
export const fragment = `
  varying vec2 dropUV;
  varying vec4 drop;
  void main(){
    vec2 p=dropUV;
    float clay=drop.x;
    float radius=dot(p,p);
    float edge=radius+clay*.14*sin(9.*p.x+drop.y*7.)*sin(11.*p.y);
    if(edge>1.)discard;
    float spec=exp(-13.*dot(p-vec2(.29,.37),p-vec2(.29,.37)));
    float rim=smoothstep(.35,.88,radius);
    vec3 water=vec3(.32,.71,.85)*(drop.y+.49*rim)+.31+spec*2.65;
    vec3 silt=vec3(.163,.069,.025)*(.49+drop.y+.35*p.y)+vec3(.24,.19,.12)*spec;
    float fade=(1.-smoothstep(.61,1.,edge))*drop.w;
    vec3 c=mix(water,silt,clay)*drop.z;
    gl_FragColor=vec4(c,fade*mix(.53,.98,clay));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const capacity = 1600
type Wake = {
  shape: T.Vector4
  motion: T.Vector4
  tick: number
  distance: number
  distanceToEye: number
  airborne: boolean
}

export class Tide {
  readonly uniforms = {
    uTideTime: { value: 0 },
    uWakeCount: { value: 0 },
    uWakeShape: { value: Array.from({ length: wakeLimit }, () => new T.Vector4()) },
    uWakeMotion: { value: Array.from({ length: wakeLimit }, () => new T.Vector4()) },
  }
  readonly mesh: T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>
  private tracks = new Map<string, Wake>()
  private nearest: Wake[] = []
  private random = randomSeed(274011)
  private tick = 0
  private written = 0
  private upload: RingUpload
  private lastLaunch = 0
  private bed = { water: 0, mud: 0 }
  private readonly seconds = { value: 0 }
  constructor(private arena: Arena) {
    const material = new T.ShaderMaterial({
      uniforms: { uSprayTime: this.seconds },
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
    })
    material.forceSinglePass = true
    this.mesh = new T.InstancedMesh(new T.PlaneGeometry(), material, capacity)
    this.mesh.frustumCulled = false
    this.mesh.name = 'Bank spray'
    this.mesh.count = 0
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    this.upload = new RingUpload(this.mesh.instanceMatrix)
  }
  private flick(
    p: Pilot,
    w: Wake,
    wet: number,
    soil: number,
    level: number,
    scale: number,
    width: number,
    landing: boolean,
  ) {
    const rng = this.random,
      values = this.mesh.instanceMatrix.array
    const { z: dx, w: dz } = w.shape
    const force = clamp(Math.hypot(p.vx, p.vz) / 24, 0.14, 1.42)
    const sun = this.arena.map.style.sunIntensity
    const brightness = clamp(0.194 * sun, 0.055, 1.09)
    const pairs = landing ? 22 : 5
    for (let j = 0; j < pairs; j++)
      for (const s of [-1, 1]) {
        const k = (this.written++ % capacity) * 16
        const short = soil > 0.65
        const side = s * (1.07 + 0.32 * rng()) * width
        const along = landing ? (rng() - 0.5) * 4.8 : short && j === 0 ? -2.45 : 2.45 + rng() * 0.62
        const ahead = (rng() - 0.38) * (short ? 3.2 : 5.1)
        const throwOut = (1.4 + rng() * (short ? 1.9 : 4.68)) * s
        const lift = (0.86 + rng() * (short ? 2.37 : 3.68)) * (landing ? 1.36 : force)
        const slip = (short ? 0.54 : 0.71) + rng() * 0.23
        values[k] = p.x + (dx * along - dz * side) * scale
        values[k + 1] = level + 0.026
        values[k + 2] = p.z + (dz * along + dx * side) * scale
        values[k + 3] = this.seconds.value
        values[k + 4] = p.vx * slip + dx * ahead - dz * throwOut * force
        values[k + 5] = lift
        values[k + 6] = p.vz * slip + dz * ahead + dx * throwOut * force
        values[k + 7] = (0.009 + rng() ** 2 * (short ? 0.039 : 0.033)) * Math.sqrt(scale * wet)
        values[k + 8] = soil
        values[k + 9] = rng()
        values[k + 10] = brightness
      }
  }
  update(
    frame: Frame,
    viewer: Pilot,
    eye: Position,
    wind: number,
    dt: number,
    reduced: boolean,
    low: boolean,
  ) {
    this.tick++
    this.uniforms.uTideTime.value = wind
    this.seconds.value += dt
    this.nearest.length = 0
    const begin = this.written
    if (reduced) {
      this.tracks.clear()
      this.uniforms.uWakeCount.value = this.mesh.count = this.written = 0
      return
    }
    for (const p of frame.pilots) {
      const d = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2
      if (d > 104 * 104 || p.zoned || !visible(viewer, p, this.arena, 'scene')) continue
      const speed = Math.hypot(p.vx, p.vz)
      let w = this.tracks.get(p.id)
      if (!w) {
        w = {
          shape: new T.Vector4(),
          motion: new T.Vector4(0, 0, 0, 0),
          tick: 0,
          distance: 0,
          distanceToEye: d,
          airborne: false,
        }
        this.tracks.set(p.id, w)
      }
      w.distanceToEye = d
      w.tick = this.tick
      const landed = w.airborne && p.grounded
      w.airborne = !p.grounded
      if (p.y > 0.24 || (speed < 0.19 && !landed)) continue
      const { water, mud } = bedAt(this.arena.map, p.x, p.z, this.bed)
      const wet = Math.max(water, mud)
      if (wet < 0.035 || p.y > waterline(this.bed) + 0.008) continue
      const { scale, width } = extents(this.arena.catalog.flags[p.flag]?.motion)
      const dx = speed > 0.2 ? p.vx / speed : Math.sin(p.yaw)
      const dz = speed > 0.2 ? p.vz / speed : -Math.cos(p.yaw)
      w.shape.set(p.x, p.z, dx, dz)
      w.motion.set(
        Math.max(w.motion.x, water * (landed ? 1.25 : Math.min(1.17, speed * 0.041))),
        2.84 * scale,
        1.24 * scale * width,
        wind * 2.6,
      )
      if (d > 75 * 75) continue
      w.distance += Math.min(0.06, dt) * speed
      const spacing = low ? 1.85 : 0.67
      const count = Math.min(3, Math.floor(w.distance / spacing))
      w.distance -= count * spacing
      if (landed || count > 0) {
        for (let i = 0; i < (landed ? 1 : count); i++)
          this.flick(p, w, wet, 1 - water, waterline(this.bed), scale, width, landed)
      }
    }
    for (const [id, w] of this.tracks) {
      if (w.tick !== this.tick) {
        this.tracks.delete(id)
        continue
      }
      if (w.motion.x < 0.008) continue
      this.nearest.push(w)
    }
    this.nearest.sort((a, b) => a.distanceToEye - b.distanceToEye)
    const n = (this.uniforms.uWakeCount.value = Math.min(low ? 3 : wakeLimit, this.nearest.length))
    for (let i = 0; i < n; i++) {
      this.uniforms.uWakeShape.value[i].copy(this.nearest[i].shape)
      this.uniforms.uWakeMotion.value[i].copy(this.nearest[i].motion)
    }
    const added = this.written - begin
    for (const w of this.nearest) w.motion.x *= Math.exp(-3.1 * dt)
    if (!added) {
      if (this.seconds.value - this.lastLaunch > 1) this.mesh.count = this.written = 0
      return
    }
    this.lastLaunch = this.seconds.value
    this.upload.write(begin, this.written)
    this.mesh.count = Math.min(this.written, capacity)
  }
}
