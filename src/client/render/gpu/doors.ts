import * as THREE from 'three'
import { apertureTick } from '../../presentation.js'
import type { Catalog } from '../../../shared/content.js'
import { aperture } from '../../../shared/door.js'
import { HZ, type Frame, type Pilot, type Position } from '../../../shared/types.js'
import { clamp } from '../../../shared/geometry.js'

// One depth-tested plane per aperture. Two counter-rotating streams share
// a thin bright rim. A much fainter interior leaves the sightline clear.
export const vertexShader = `
 varying vec2 radial;
 varying vec4 tune;
 void main(){
   vec4 origin=instanceMatrix[0],right=instanceMatrix[1];
   tune=instanceMatrix[2];
   radial=position.xy*(tune.z>.5?1.44:2.14);
   vec3 world=origin.xyz+(right.xyz*radial.x+vec3(0.,radial.y,0.))*origin.w;
   gl_Position=projectionMatrix*modelViewMatrix*vec4(world,1.);
 }
`
export const fragmentShader = `
 varying vec2 radial;
 varying vec4 tune;
 void main(){
   float d=length(radial),aa=clamp(.72*fwidth(d),.003,.23);
   if(d>2.13)discard;
   float a=atan(radial.y,radial.x+.00001);
   float t=tune.x;
   // The launch sheds a short spiral at the muzzle as the aperture flies away.
   if(tune.z>1.5){
     float coil=d-.83-.048*sin(3.*a-9.*t);
     float crest=exp(-abs(coil)*25.);
     float spiral=pow(.5+.5*cos(3.*a-11.*t+9.*d),5.)*exp(-abs(coil)*5.);
     float halo=exp(-abs(coil)*7.);
     float light=crest+.7*spiral;
     gl_FragColor=vec4(vec3(.12,.82,1.1)+vec3(.9,.36,.24)*light,
       tune.y*min(1.,.33*halo+light));
     return;
   }
   if(tune.z>.5){
     float band=exp(-6.*abs(d-.81-.063*sin(6.*a-2.*t)));
     float streak=pow(.5+.5*cos(43.*a+2.*sin(7.*a)+t),13.)*
        pow(.5+.5*sin(21.*a+2.*d-4.*t),2.)*smoothstep(.13,.8,d);
     float flash=band+.66*streak+.49*exp(-3.8*t);
     gl_FragColor=vec4(vec3(.18,1.,1.33)+vec3(1.9)*streak,tune.y*min(1.,flash)*(1.-smoothstep(1.05,1.37,d)));
     return;
   }
   float turns=sin(5.*a-3.9*t+.82*sin(3.*a+1.7*t));
   float trail=sin(3.*a+2.36*t-.54*cos(8.*a-2.2*t));
   float ripple=.020*turns+.022*trail+.006*sin(19.*a-5.7*t);
   float edge=abs(d-.91-ripple*.58);
   float bright=(1.-smoothstep(.009-aa,.021+aa,edge))*min(1.,.035/aa);
   float glow=tune.w;
   // Integrate a thin hot rim into a wider bloom. The second lobe
   // keeps a small or distant portal readable even with bloom disabled.
   float halo=exp(-11.*edge)+.54*exp(-4.8*edge);
   float corona=glow*exp(-3.3*edge*edge)*smoothstep(.08,.68,d);
   float lobe=sin(2.*a+2.4*t+12.*d);
   float outer=abs(d-1.01-.095*turns-.036*trail);
   float curl=exp(-outer*43.)*(.42+.38*trail);
   float braid=abs(d-.795+.084*lobe+.059*trail);
   float filaments=exp(-braid*36.)*(.73+.68*turns);
   float arc=.5+.5*sin(4.*a-3.3*t+5.*ripple);
   float swirl=sin(3.*a-3.*t+11.*d+.6*cos(6.*a+t+14.*d));
   float veil=smoothstep(.06,.82,d)*(1.-smoothstep(.74,.96,d))*(.12+.32*pow(.5+.5*swirl,2.));
   vec3 light=mix(vec3(.019,.23,1.18),vec3(.024,1.17,1.),arc);
   vec3 color=light*(.34+halo+filaments*1.9+curl*2.6)+vec3(1.72,2.09,2.3)*bright;
   float glint=pow(.5+.5*sin(12.*a-5.*t+.8*turns),8.)*exp(-54.*abs(d-1.164-.14*trail));
   color+=glint*vec3(1.24,2.03,1.8);
   color+=glow*(light*(.67*halo+.57*filaments)+vec3(1.5,1.83,2.15)*bright)
         +corona*vec3(.034,.45,.73);
   float alpha=min(1.,bright+.68*halo+.73*curl+.78*filaments+veil+glint+.24*corona);
   alpha*=tune.y*(1.-smoothstep(1.63,2.12,d));
   if(alpha<.003)discard;
   gl_FragColor=vec4(color,alpha);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }
`

export class Doors {
  private matrix = new THREE.Matrix4()
  readonly mesh: THREE.InstancedMesh
  constructor(private catalog: Catalog) {
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader,
      fragmentShader,
    })
    material.forceSinglePass = true
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), material, 81)
    this.mesh.name = 'Dimensional apertures'
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    this.mesh.renderOrder = 7
  }
  private flash = 1
  warp() {
    this.flash = 0
  }
  update(f: Frame, eye: Position, me: Pilot, reduced: boolean, dt: number) {
    this.mesh.count = 0
    const tick = apertureTick(f)
    for (const p of f.pilots) {
      if (!p.hp || !p.door || this.mesh.count >= this.mesh.instanceMatrix.count) continue
      const door = p.door
      if (tick < door.start || tick >= door.expires) continue
      const style = this.catalog.flags[p.flag]?.use
      if (style?.kind !== 'door') continue
      const pos = aperture(door, tick)
      const age = Math.max(0, (tick - door.start) / HZ)
      const landed = clamp((tick - door.stop) / (HZ * 0.26), 0, 1)
      const fade = clamp((door.expires - tick) / (HZ * 0.17), 0, 1)
      const radius = (style.radius ?? 0.9) * (1 + 0.26 * landed) * (1 - 0.27 * Math.exp(-age * 32))
      const dx = eye.x - pos.x,
        dz = eye.z - pos.z
      const length = Math.hypot(dx, dz)
      if (length < 0.15) continue
      // Open towards the original shooter. Keep some thickness readable
      // when another driver passes the opening almost edge-on.
      const side = Math.cos(door.yaw) * dx + Math.sin(door.yaw) * dz
      const tilt = Math.asin(clamp(side / length, -1, 1)) * 0.34
      const yaw = door.yaw - tilt * Math.sign(dz * Math.cos(door.yaw) - dx * Math.sin(door.yaw) || 1)
      const intensity = clamp((length - 0.15) * 1.45, 0, 1) * (reduced ? 0.74 : 1) * fade
      this.matrix.set(
        pos.x,
        Math.cos(yaw),
        reduced ? 0 : age,
        0,
        pos.y,
        0,
        intensity,
        0,
        pos.z,
        Math.sin(yaw),
        0,
        0,
        radius,
        0,
        style.glow ?? 1,
        1,
      )
      this.mesh.setMatrixAt(this.mesh.count++, this.matrix)
      const launch = age / 0.4
      if (!reduced && launch < 1 && this.mesh.count < this.mesh.instanceMatrix.count) {
        const expansion = launch * (2 - launch)
        const origin = door.from
        // Keep this ring near the muzzle. The moving portal already represents
        // the full distance and continues independently after the whoosh.
        const along = 0.12 * (1 - launch)
        this.matrix.set(
          origin.x + (pos.x - origin.x) * along,
          Math.cos(door.yaw),
          launch,
          0,
          origin.y + (pos.y - origin.y) * along,
          0,
          0.86 * (1 - expansion),
          0,
          origin.z + (pos.z - origin.z) * along,
          Math.sin(door.yaw),
          2,
          0,
          (style.radius ?? 0.9) * (0.48 + expansion * 1.57),
          0,
          0,
          1,
        )
        this.mesh.setMatrixAt(this.mesh.count++, this.matrix)
      }
    }
    this.flash = Math.min(1, this.flash + dt / 0.35)
    if (this.flash < 1 && !reduced && this.mesh.count < this.mesh.instanceMatrix.count) {
      const t = this.flash,
        s = Math.sin(me.yaw),
        c = Math.cos(me.yaw)
      const dz = 0.65 * Math.cos(me.pitch)
      this.matrix.set(
        eye.x + dz * s,
        c,
        t,
        0,
        eye.y + 0.65 * Math.sin(me.pitch),
        0,
        0.64 * (1 - t) * (1 - t),
        0,
        eye.z - dz * c,
        s,
        1,
        0,
        0.206 + 1.4 * t,
        0,
        0,
        1,
      )
      this.mesh.setMatrixAt(this.mesh.count++, this.matrix)
    }
    this.mesh.visible = this.mesh.count > 0
    if (this.mesh.visible) this.mesh.instanceMatrix.needsUpdate = true
  }
}
