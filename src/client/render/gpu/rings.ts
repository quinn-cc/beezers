import * as THREE from 'three'
import { cascadeTime } from '../../../shared/shots.js'
import { rampContact } from '../../../shared/geometry.js'
import type { Position } from '../../../shared/types.js'
import type { Layout } from '../../../shared/content.js'

// A single, permanently allocated vertex buffer covers every short pulse.
// Each instance stores its origin and radius, linear tint and lifetime,
// gradient and start time. The shader evaluates the circle at pixel scale.
const capacity = 128
export const vertexShader = `
  #include <fog_pars_vertex>
  uniform float clock;
  varying vec3 unit;
  varying float wash;
  varying vec4 tint;
  void main(){
    vec4 origin=instanceMatrix[0], paint=instanceMatrix[1];
    vec4 plane=instanceMatrix[2];
    float elapsed=clock-plane.z;
    float t=clamp(elapsed/paint.a,0.,1.);
    wash=plane.w>0.?t:-1.;
    float travel=plane.w>0.?clamp(elapsed/plane.w,0.,1.):t;
    vec2 projected=position.xy*1.28;
    float slope=dot(projected,plane.xy);
    // The intersection of the three-dimensional reach with the ramp is
    // circular in the plane of the ramp, not in horizontal projection.
    unit=vec3(projected,plane.w>0.?slope:0.);
    float span=origin.w*travel*(2.-travel);
    vec3 at=origin.xyz+vec3(projected.x,slope,projected.y)*span;
    vec4 mvPosition=modelViewMatrix*vec4(at,1.);
    gl_Position=projectionMatrix*mvPosition;
    tint=vec4(paint.rgb,.94*(1.-t*t));
    if(t>=1.)gl_Position=vec4(2.,2.,2.,1.);
    #include <fog_vertex>
  }
`
export const fragmentShader = `
  #include <fog_pars_fragment>
  varying vec3 unit;
  varying float wash;
  varying vec4 tint;
  float grit(vec2 p){
    vec3 q=fract(p.xyx*vec3(.1031,.11369,.13787));
    q+=dot(q,q.yzx+19.19);
    return fract((q.x+q.y)*q.z);
  }
  float rolling(vec2 p){
    vec2 u=fract(p),i=floor(p);
    u=u*u*(3.-2.*u);
    return mix(mix(grit(i),grit(i+vec2(1.,0.)),u.x),
               mix(grit(i+vec2(0.,1.)),grit(i+1.),u.x),u.y);
  }
  void main(){
    float r=length(unit);
    float d=abs(r-.954);
    float aa=clamp(.56*fwidth(d),.003,.21);
    float edge=1.-smoothstep(.045-aa,.045+aa,d);
    float glow=exp2(-62.*d*d);
    float a=tint.a*(.83*edge+.17*glow)*min(1.,.08/aa);
    vec3 pigment=tint.rgb;
    if(wash>=0.){
      // A crisp leading lip marks the exact limit. Break up the slower
      // trailing dust behind it without pushing the edge past that limit.
      float pixel=clamp(.65*fwidth(r),.001,.15);
      float edgeIn=1.-r;
      if(edgeIn < -pixel || edgeIn>.51)discard;
      vec2 p=unit.xy*(12.+1.7*wash);
      float roll=rolling(p+vec2(wash,-wash*1.8));
      float grain=rolling(3.6*p+roll);
      float plumes=roll*.67+grain*.33;
      float spread=.065+.23*plumes+.16*wash;
      float sand=(.32+.62*plumes)*(1.-smoothstep(.018,spread,edgeIn));
      float crest=(1.-smoothstep(.0,.026+pixel,edgeIn))*min(1.,.052/pixel);
      float limit=smoothstep(-pixel,pixel,edgeIn);
      a=tint.a*limit*(sand+(1.-sand)*crest)*(1.-smoothstep(.42,1.,wash));
      pigment=mix(vec3(.33,.188,.106),pigment,plumes*.92);
      pigment+=vec3(1.76,.87,.24)*crest*(1.-wash);
    }
    if(a<.003)discard;
    gl_FragColor=vec4(pigment,a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`

const tint = new THREE.Color()
export class Rings {
  private readonly clock = { value: 0 }
  private cursor = 0
  private until = 0
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  constructor(private map: Layout) {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), clock: this.clock },
      vertexShader,
      fragmentShader,
    })
    mat.forceSinglePass = true
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), mat, capacity)
    this.mesh.name = 'Pickup and jump signals'
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  }
  cascade(p: Position, radius: number, reduced: boolean) {
    this.add(p, reduced ? '#d0b69a' : '#ffc379', radius, 1.2, cascadeTime)
  }
  add(p: Position, color: string, radius: number, life: number, travel = 0) {
    const ramp = p.y > 0 ? rampContact(this.map, p, 0, 0.08) : null
    const data = this.mesh.instanceMatrix.array
    const i = this.cursor * 16
    data[i] = p.x
    data[i + 1] = p.y + (travel ? 0.1 : 0.23)
    data[i + 2] = p.z
    data[i + 3] = radius
    tint
      .set(color)
      .multiplyScalar(1.42)
      .toArray(data, i + 4)
    data[i + 7] = life
    data[i + 8] = ramp ? ramp.slope * Math.sin(ramp.yaw) : 0
    data[i + 9] = ramp ? -ramp.slope * Math.cos(ramp.yaw) : 0
    data[i + 10] = this.clock.value
    data[i + 11] = travel
    this.until = Math.max(this.until, this.clock.value + life)
    this.mesh.count = Math.max(this.mesh.count, this.cursor + 1)
    this.cursor = (this.cursor + 1) % capacity
    this.mesh.instanceMatrix.needsUpdate = true
  }
  update(dt: number) {
    this.clock.value += dt
    if (this.clock.value >= this.until) {
      this.mesh.count = this.cursor = 0
      this.until = this.clock.value = 0
    }
  }
}
