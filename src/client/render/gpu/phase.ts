import * as THREE from 'three'
import { approach, blockTop, randomSeed, TAU, world } from '../../../shared/geometry.js'
import { hullContact, outline, type Outline } from '../../../shared/hull.js'
import { extents, insideCover } from '../../../shared/motion.js'
import { alive, type Arena, type Pilot } from '../../../shared/types.js'

// Independent controls for bad reception, game time, motion and the
// photographic negative. A flag can be carried before its effect is active.
export class PhaseGlass {
  readonly lens = new THREE.Vector4(0, 0, 1, 0)
  private clock = 0
  readonly mesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({
      transparent: true,
      blending: THREE.AdditiveBlending,
      opacity: 0.72,
      depthWrite: false,
    }),
    320,
  )
  private pose = new THREE.Object3D()
  private tint = new THREE.Color()
  constructor(private arena: Arena) {
    const m = this.mesh
    m.name = 'Phase crystals'
    m.frustumCulled = false
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    m.setColorAt(0, this.tint)
    m.instanceColor!.setUsage(THREE.DynamicDrawUsage)
    m.count = 0
    m.renderOrder = 6
  }
  update(p: Pilot, dt: number, reduced: boolean, roam: boolean) {
    const flag = this.arena.catalog.flags[p.flag]
    const visible = alive(p) && !roam
    const permitted = visible && flag?.sight.coverDistortion
    const inside = permitted && insideCover(p, this.arena)
    this.clock = (this.clock + dt) % 3600
    const strength = permitted ? approach(this.lens.x, inside ? 1 : 0, dt * 8) : 0
    this.lens.set(strength, reduced ? 0 : this.clock, reduced ? 0 : 1, visible && p.zoned ? 1 : 0)
    this.mesh.count = 0
    if (inside && !reduced) this.crystals(p, outline(p.yaw, extents(flag.motion)), strength)
  }
  // Seed each building separately. The fragments stay anchored inside it as
  // the driver turns, crosses a seam or drives into the same wall again.
  private crystals(p: Pilot, hull: Outline, strength: number) {
    const { mesh, pose, tint, clock } = this
    for (const [index, b] of this.arena.map.blocks.entries()) {
      if (p.y + hull.h <= b.floor + 0.001 || p.y >= b.floor + b.height - 0.01) continue
      const hit = hullContact(p, b, hull)
      if (!hit || hit.depth <= 0.000001 || p.y >= blockTop(b, hit.v) - 0.01) continue
      const rand = randomSeed(87201 + index * 67)
      const count = Math.min(320, Math.ceil(b.size[0] * b.size[1] * 0.34) + 44)
      for (let i = 0; i < count && mesh.count < mesh.instanceMatrix.count; i++) {
        const u = (rand() - 0.5) * b.size[0],
          v = (rand() - 0.5) * b.size[1]
        const at = world(u, v, b),
          height = blockTop(b, v) - b.floor
        const y = Math.min(height, 6) * rand()
        const seed = rand(),
          rate = 0.33 + rand() * 0.59,
          spin = rand() * TAU,
          size = 0.055 + rand() ** 2 * 0.38
        const life = (seed + clock * rate) % 1
        if (life > 0.78 || height < 0.15) continue
        const scale = Math.sin((life * Math.PI) / 0.78)
        const lift = b.floor + THREE.MathUtils.clamp(y + 0.25 * Math.sin(spin + clock), 0.06, height - 0.06)
        const range = Math.hypot(at.x - p.x, at.z - p.z, lift - p.y - 1.57)
        if (range < 0.94 || range > 38) continue
        const brightness = THREE.MathUtils.smoothstep(range, 0.94, 2.5) * strength * scale
        pose.position.set(at.x, lift, at.z)
        pose.rotation.set(Math.sin(spin) * 0.37, spin + life * 2.45, spin + Math.sin(life * Math.PI) * 0.45)
        pose.scale.set(size * (0.19 + 0.31 * seed), size * scale, size * 0.28)
        pose.updateMatrix()
        mesh.setMatrixAt(mesh.count, pose.matrix)
        mesh.setColorAt(mesh.count++, tint.setScalar((0.89 + seed * 1.52) * brightness))
      }
    }
    if (mesh.count) mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true
  }
}

// Wobble and brief losses of horizontal sync distort the full world pass.
// Phosphor persistence, grain and the photographic negative belong in display
// space so that HDR lamps and sky are inverted with the rest of the scene.
export const refraction = `
  uniform vec4 phaseLens;
  vec3 phaseUV(inout vec2 uv){
    float t=phaseLens.y;
    vec2 size=vec2(textureSize(picture,0));
    vec2 angular=vec2(size.y/size.x,1.);
    vec2 p=(uv-.5)/angular;
    float radius=length(p);
    float n=fieldFog(p*vec2(6.,4.)+vec2(t*.75,-t*1.15));
    vec2 delta=vec2(0.);
    vec2 fringe=vec2(0.);
    float tear=0.;
    if(phaseLens.w>.0){
      vec2 radial=p/max(.001,radius);
      float wave=sin(radius*22.-t*2.75+1.8*n);
      vec2 tangent=vec2(radial.y,-radial.x);
      delta+=(radial*(.0036*wave+.005*(n-.5))+tangent*.0027*cos(18.*p.y+t*2.1))*smoothstep(.027,.25,radius)*phaseLens.w;
      fringe+=radial*.00175*phaseLens.w;
    }
    if(phaseLens.x>.0){
      float wave=sin(p.y*24.+n*5.+t*2.4);
      vec2 wobble=vec2(wave*.0026+(n-.5)*.013,cos(14.*p.x+5.*n+t*1.6)*.0028);
      float frame=floor(t*30.);
      float line=floor(uv.y*242.);
      float roll=fract(uv.y+t*.29+.018*sin(t*4.2));
      float band=1.-smoothstep(.004,.051,abs(roll-.51));
      float block=floor(line*.33);
      float sync=hashFog(vec2(block,floor(t*8.)));
      float slip=smoothstep(.946,.992,sync);
      float grain=hashFog(vec2(line,frame))-.5;
      tear=max(slip*.72,band);
      float offset=.00164*grain+band*(.012+.011*grain)+slip*(.011+.025*grain);
      delta+=phaseLens.x*(wobble+vec2(offset,.0011*band)+.018*dot(p,p)*p);
      fringe+=vec2(.0028+.006*tear+.00086*wave,0.)*phaseLens.x;
    }
    uv=clamp(uv+angular*phaseLens.z*delta,.5/size,1.-.5/size);
    return vec3(fringe*angular*phaseLens.z,tear);
  }
  vec3 phaseLight(vec3 color,vec2 uv,vec3 fringe){
    if(phaseLens.z<.5)return color;
    vec3 raw=textureLod(picture,uv,0.).rgb;
    vec3 left=textureLod(picture,uv-fringe.xy,0.).rgb;
    vec3 right=textureLod(picture,uv+fringe.xy,0.).rgb;
    vec3 split=vec3(right.r-raw.r,0.,left.b-raw.b);
    vec3 result=color+clamp(split,-.36,.36)*.6;
    if(phaseLens.x>0.){
      // Chroma travels more slowly than luma. Preserve center detail and
      // pull only the color component of the neighboring samples.
      vec3 weights=vec3(.299,.587,.114);
      vec3 smear=(left+right)*.5-raw;
      vec3 ghost=textureLod(picture,uv-vec2(.009+.012*fringe.z,0.),0.).rgb;
      result+=phaseLens.x*(.46*(smear-dot(smear,weights))+.16*clamp(ghost-raw,-.5,.5));
    }
    return max(result,vec3(0.));
  }
  vec3 phaseDisplay(vec3 rgb,vec2 uv,vec3 fringe){
    if(phaseLens.w>0.)return mix(rgb,1.-clamp(rgb,0.,1.),phaseLens.w);
    if(phaseLens.x<=0.)return rgb;
    float t=phaseLens.y;
    float motion=phaseLens.z;
    float frame=floor(t*30.);
    vec2 size=vec2(textureSize(picture,0));
    // Fit the scanlines under the pixel grid to prevent travelling moire
    // when the dynamic resolution changes.
    float lines=min(240.,floor(size.y*.309));
    vec2 sampleCell=floor(uv*vec2(lines*2.84,lines));
    float snow=hashFog(sampleCell+vec2(13.,29.)*mod(frame,117.))-.5;
    float band=fringe.z*motion;
    float dropout=hashFog(vec2(floor(sampleCell.x*.081),sampleCell.y+frame*7.));
    float scrape=smoothstep(.945,.999,dropout)*(.21+.49*band);
    float scan=.5+.5*cos(6.2831853*lines*uv.y);
    float roll=1.-smoothstep(.03,.16,abs(fract(uv.y+.166*t)-.5));
    float gray=dot(rgb,vec3(.299,.587,.114));
    // Monochrome CRT. Apply static and the tracking bar to luminance only,
    // after converting the HDR image to its final display space.
    float light=gray*1.035+.016;
    light*=1.034-(.092+.069*motion)*scan-.083*roll*motion;
    vec2 uv2=uv*2.-1.;
    light*=1.-.209*pow(dot(uv2,uv2)*.5,1.6);
    light+=snow*(.048+motion*(.089+.219*band));
    light=mix(light,.93,scrape*motion)+.04*band;
    vec3 color=vec3(light);
    return mix(rgb,clamp(color,0.,1.),phaseLens.x);
  }
`
