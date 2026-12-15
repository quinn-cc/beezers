import * as THREE from 'three'
import { plumeTexture, plumeTiles } from './plume.js'
import { ScreenPass } from './pass.js'

// Each 512-square layer holds the 64 slices of one 64³ simulation.
// Four layers fit even a minimum-size WebGL 2 renderbuffer. The shader
// draws only occupied layers. Never grow a framebuffer during a burst.
export const plumeSlots = 4
const edge = 512
export const lightVoxels = `
 uniform highp sampler3D flow;
 uniform vec4 phases[${plumeSlots}];
 uniform vec3 sun;
 const vec3 tiles=vec3(${plumeTiles.join(',')});
 vec3 tile(float k){
    return vec3(mod(k,tiles.x),mod(floor(k/tiles.x),tiles.y),floor(k/(tiles.x*tiles.y)))/tiles;
 }
 vec2 state(vec3 p, vec3 a, vec3 b,float t){
   vec3 uv=clamp(.5+.5*p,vec3(.0078125),vec3(.9921875))/tiles;
   return mix(textureLod(flow,a+uv,0.).rg,textureLod(flow,b+uv,0.).rg,t);
 }
 void main(){
   vec2 px=gl_FragCoord.xy;
   vec4 stage=phases[int(px.y/512.)];
   float k=stage.z*47.;
   vec3 a=tile(floor(k)),b=tile(min(47.,floor(k)+1.));
   float f=fract(k);
   vec2 cell=floor(mod(px,512.)/64.);
   vec3 p=vec3(mod(px,64.),cell.x+8.*cell.y+.5)/32.-1.;
   vec3 dir=sun;
   float c=cos(stage.y),s=sin(stage.y);
   dir.xz=mat2(c,s,-s,c)*dir.xz;
   // The thermal field is linear between simulation frames. Interpolate
   // once at each voxel center, before filtering or nonlinear extinction.
   vec2 gas=state(p,a,b,f);
   float farSun=state(p+.262*dir,a,b,f).r;
   #if THERMAL
     float cooling=.17+.625*stage.z+.14*stage.x;
     float local=state(p+.037*dir,a,b,f).r;
     float mid=state(p+.165*dir,a,b,f).r;
     float last=state(p+.455*dir,a,b,f).r;
     vec2 ember=state(p*.69-vec3(0.,.075,0.),a,b,f);
     float veil=.82*local+1.42*mid+2.16*farSun+2.12*last;
     float warm=1.12*max(.0,ember.g*2.12-cooling)*exp(-1.84*(local+gas.r+ember.r*.42));
   #else
     float veil=2.53*farSun;
     float warm=0.;
   #endif
   gl_FragColor=vec4(gas,veil,warm);
 }
`

// Each texture read interpolates X and Y. Use the pixel-center convention
// on Z too, to match hardware trilinear filtering without bleeding slices.
export const sampleVoxels = `
 uniform highp sampler2D illuminated;
 vec2 planeUV(vec2 uv,float z,float layer){
    return (vec2(mod(z,8.),floor(z*.125)+8.*layer)+uv)*vec2(.125,.125/${plumeSlots}.);
 }
 vec4 voxel(vec3 p,float layer){
    vec3 uv=clamp(.5+.5*p,vec3(.0078125),vec3(.9921875));
    float z=uv.z*64.-.5;
    float z0=floor(z);
    vec2 a=planeUV(uv.xy,z0,layer);
    vec2 b=planeUV(uv.xy,min(63.,z0+1.),layer);
    return mix(textureLod(illuminated,a,0.),textureLod(illuminated,b,0.),fract(z));
 }
`

export class PlumeLighting {
  private target?: THREE.WebGLRenderTarget
  private pass: ScreenPass
  constructor(sun: THREE.Vector3, phases: THREE.Vector4[]) {
    this.pass = new ScreenPass('Plume lighting', lightVoxels, {
      flow: { value: null },
      sun: { value: sun },
      phases: { value: phases },
    })
  }
  draw(renderer: THREE.WebGLRenderer, count: number, thermal: number) {
    this.target ??= new THREE.WebGLRenderTarget(edge, edge * plumeSlots, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
    })
    const material = this.pass.material
    if (material.defines.THERMAL !== thermal) {
      material.defines.THERMAL = thermal
      material.needsUpdate = true
    }
    material.uniforms.flow.value = plumeTexture()
    this.target.viewport.set(0, 0, edge, edge * Math.max(1, count))
    this.pass.draw(renderer, this.target)
    return this.target.texture
  }
  clear() {
    this.target?.dispose()
    this.target = undefined
  }
  dispose() {
    this.clear()
    this.pass.dispose()
  }
}
