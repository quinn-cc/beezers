import * as T from 'three'

// The distortion is sampled in world space, so moving treads, turret and
// hull all bend together. Keep contact with the ground and the aim point
// stable. The simulation, labels and collision geometry stay at rest.
export const phantomVertex = `
  vec3 phantomPoint(vec3 p, vec4 phase){
    float y=p.y-phase.x;
    float a=sin(4.7*y-3.35*phase.y+phase.w);
    float b=sin(8.3*y-1.9*phase.y+.71*p.x+.49*p.z);
    vec2 drift=vec2(a+.47*b, .82*cos(5.2*y-2.93*phase.y+phase.w)-.29*b);
    p.xz+=.116*phase.z*smoothstep(-.12,.76,y)*drift;
    return p;
  }
`
export const phantomFragment = `
  vec4 phantomColor(vec3 pigment, vec3 p, vec3 normal, vec3 viewDir, vec4 phase, vec3 team){
    float rim=pow(1.-min(1.,abs(dot(normal,viewDir))),2.1);
    float band=3.4*(p.y-phase.x)-phase.y*3.+phase.w+.54*sin(.89*p.x+1.2*p.z-phase.y*1.5);
    float wave=pow(max(0.,cos(band)),9.);
    float light=.68+.32*max(0.,dot(normal,vec3(-.34,.79,.49)));
    vec3 cool=vec3(.17,.83,1.22);
    vec3 paint=mix(pigment*1.32,team,.25)*light;
    vec3 color=paint+.055*cool+cool*(.83*rim+.37*wave);
    return vec4(color,.28+.32*rim+.13*wave);
  }
`

export class PhantomHull {
  private parts: { mesh: T.Mesh; material: T.Material | T.Material[]; shadow: boolean }[] = []
  private readonly phase = new T.Vector4()
  private readonly material: T.ShaderMaterial
  private readonly seed: number
  constructor(team: string, pilot: string) {
    let hash = 0
    for (let i = 0; i < pilot.length; i++) hash = (Math.imul(31, hash) + pilot.charCodeAt(i)) >>> 0
    this.seed = (hash % 47) * 0.89
    this.material = new T.ShaderMaterial({
      name: 'Phantom hull',
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: {
        ...T.UniformsUtils.clone(T.UniformsLib.fog),
        uPhase: { value: this.phase },
        uTeam: { value: new T.Color(team) },
      },
      vertexShader: `
        #include <fog_pars_vertex>
        uniform vec4 uPhase;
        varying vec3 vWorld, vFacing, vPaint;
        ${phantomVertex}
        void main(){
          mat4 pose = modelMatrix;
          #ifdef USE_INSTANCING
            pose *= instanceMatrix;
          #endif
          vWorld=phantomPoint((pose*vec4(position,1.)).xyz,uPhase);
          vFacing=mat3(pose)*normal;
          vPaint=color.rgb;
          vec4 mvPosition=viewMatrix * vec4(vWorld,1.);
          gl_Position=projectionMatrix*mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        #include <fog_pars_fragment>
        uniform vec4 uPhase;
        uniform vec3 uTeam;
        varying vec3 vWorld, vFacing, vPaint;
        ${phantomFragment}
        void main(){
          gl_FragColor=phantomColor(vPaint,vWorld,normalize(vFacing),normalize(cameraPosition-vWorld),uPhase,uTeam);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })
  }
  show(body: T.Group, cloth: readonly { root: T.Object3D }[], y: number, time: number, reduced: boolean) {
    if (!this.parts.length) {
      const shade = (o: T.Object3D) => {
        if (cloth.some((flag) => flag.root === o)) return
        if (o instanceof T.Mesh) {
          this.parts.push({ mesh: o, material: o.material, shadow: o.castShadow })
          o.castShadow = false
          o.material = this.material
        }
        for (const child of o.children) shade(child)
      }
      shade(body)
    }
    this.phase.set(y, reduced ? 0 : time, reduced ? 0 : 1, this.seed)
  }
  hide() {
    for (const { mesh, material, shadow } of this.parts) {
      mesh.material = material
      mesh.castShadow = shadow
    }
    this.parts.length = 0
  }
  dispose() {
    this.hide()
    this.material.dispose()
  }
}
