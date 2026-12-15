import * as THREE from 'three'
import type { GameEvent } from '../../shared/types.js'
import type { Tank } from './tank.js'

// Hull and flakes share a continuous, object-space arrival time. Each fleck
// remains attached to the painted surface until the hot front reaches it.
const front = `
  uniform float seconds, energy;
  uniform vec3 push;
  float hash31(vec3 p){
    p=fract(p*vec3(.1031,.1019,.1097));
    p+=dot(p,p.yzx+33.33);
    return fract((p.x+p.y)*p.z);
  }
  float ashNoise(vec3 x){
    vec3 p=floor(x),f=fract(x);
    f=f*f*(3.-2.*f);
    vec3 o=vec3(0.,1.,0.);
    return mix(
      mix(mix(hash31(p),hash31(p+o.yxx),f.x),mix(hash31(p+o),hash31(p+o.yyx),f.x),f.y),
      mix(mix(hash31(p+o.xxy),hash31(p+o.yxy),f.x),mix(hash31(p+o.xyy),hash31(p+1.),f.x),f.y),f.z);
  }
  float when(vec3 p){
    float n=ashNoise(p*2.64);
    n+=.47*ashNoise(p*9.3+vec3(.7,2.,1.3))+.24*ashNoise(p*34.);
    return clamp(.38+.092*dot(push,p)+.033*p.y+.25*(n-.85),.052,.88);
  }
`
export function shellMaterial() {
  return new THREE.ShaderMaterial({
    name: 'Incandescent shell',
    uniforms: { seconds: { value: 0 }, energy: { value: 1 }, push: { value: new THREE.Vector3() } },
    vertexColors: true,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 localPos,tint,normalW;
      void main(){
        localPos=position;
        tint=color;
        normalW=normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:
      front +
      `
      varying vec3 localPos,tint,normalW;
      void main(){
        float t=when(localPos)-seconds;
        if(t<0. || gl_FragCoord.w>1.8)discard;
        float scorched=1.-smoothstep(.08,.37,t);
        float live=1.-smoothstep(0.,.105,t);
        vec3 n=normalize(normalW);
        vec3 base=tint*(.34+.64*max(dot(n,normalize(vec3(.6,1.,.3))),0.));
        float c=ashNoise(localPos*11.6);
        base=mix(base,vec3(.025,.012,.007)*(.5+c),scorched);
        vec3 hot=vec3(2.95,.23,.009)*pow(scorched,2.)*(.5+c);
        hot+=vec3(7.25,2.74,.38)*live+vec3(4.8,5.7,4.8)*pow(live,6.);
        gl_FragColor=vec4(base+hot*energy,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}
export function flakeMaterial() {
  return new THREE.ShaderMaterial({
    name: 'Ash particles',
    uniforms: { seconds: { value: 0 }, energy: { value: 1 }, push: { value: new THREE.Vector3() } },
    transparent: true,
    depthWrite: false,
    vertexShader:
      front +
      `
      attribute vec3 drift;
      varying vec3 tint;
      varying vec2 life;
      void main(){
        float t=seconds-when(position)+.03;
        float k=t/(.55+drift.y*.33);
        if(t<=0. || k>=1.){gl_Position=vec4(3.,3.,3.,1.);gl_PointSize=0.;return;}
        float r=hash31(position);
        vec3 wind=drift+push*(1.2+2.*r);
        float drag=(1.-exp(-2.5*t))*.4;
        vec3 at=position+wind*drag;
        at.y+=t*t*(1.+1.3*drift.y);
        at.xz+=t*vec2(.95+.36*sin(at.z*2.+t*6.),.38*cos(position.x*2.+t*5.));
        vec4 view=modelViewMatrix*vec4(at,1.);
        gl_Position=projectionMatrix*view;
        float px=projectionMatrix[1][1]*(6.+r*40.)/max(.6,-view.z);
        gl_PointSize=clamp(px*(1.-.44*k),1.,24.);
        float heat=(1.-smoothstep(0.,.69,k))*(.33+.77*r);
        tint=vec3(.036,.025,.018)+energy*heat*mix(vec3(4.,.36,.01),vec3(9.,4.2,.57),heat*heat);
        life=vec2((1.-smoothstep(.64,1.,k))*smoothstep(.45,2.3,-view.z)*min(1.,px),r*6.+t*7.);
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      varying vec2 life;
      void main(){
        vec2 p=gl_PointCoord-.5;
        float a=sin(life.y),b=cos(life.y);
        vec2 uv=mat2(a,b,-b,a)*p;
        float alpha=(1.-smoothstep(.19,.48,length(uv*vec2(1.,1.7))))*life.x;
        if(alpha<.002)discard;
        gl_FragColor=vec4(tint,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
}
type Burn = {
  root: THREE.Group
  skin: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>
  ash: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  age: number
}
function release(b: Burn) {
  b.root.removeFromParent()
  for (const obj of [b.skin, b.ash]) {
    obj.geometry.dispose()
    obj.material.dispose()
  }
}

// Snapshot the posed panels, wheels and individual tread links once. No
// references to a pilot's live model survive a respawn or a paint change.
export function snapshotSkin(tank: Tank) {
  tank.root.updateWorldMatrix(true, true)
  const anchor = tank.root.position
  const sources: { g: THREE.BufferGeometry; m: THREE.Matrix4; link?: boolean }[] = []
  for (const [mesh, parts] of tank.pieces)
    if (mesh.userData.trace && parts.length) sources.push({ g: mesh.geometry, m: mesh.matrixWorld })
  for (const { links } of tank.belts)
    for (let i = 0; i < links.count; i++) {
      const m = new THREE.Matrix4()
      links.getMatrixAt(i, m)
      sources.push({ g: links.geometry, m: m.premultiply(links.matrixWorld), link: true })
    }
  const length = sources.reduce((n, { g }) => n + (g.index?.count ?? g.attributes.position.count), 0)
  if (length === 0) return
  const pos = new Float32Array(length * 3),
    col = new Float32Array(length * 3),
    norm = new Float32Array(length * 3)
  const p = new THREE.Vector3(),
    n = new THREE.Matrix3()
  let offset = 0
  for (const { g, m, link } of sources) {
    const { position, normal, color } = g.attributes
    n.getNormalMatrix(m)
    for (let j = 0; j < (g.index?.count ?? position.count); j++) {
      const i = g.index?.getX(j) ?? j
      p.fromBufferAttribute(position, i).applyMatrix4(m).sub(anchor).toArray(pos, offset)
      p.fromBufferAttribute(normal, i).applyNormalMatrix(n).toArray(norm, offset)
      if (color) {
        p.fromBufferAttribute(color, i)
        // The link atlas normally supplies the pigment of the two
        // white-backed castings. Give them a dark iron base in this pass.
        if (link && p.x === 1 && p.y === 1 && p.z === 1) p.set(0.061, 0.058, 0.05)
        p.toArray(col, offset)
      }
      offset += 3
    }
  }
  const skin = new THREE.BufferGeometry()
  skin.userData.transient = true
  skin.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  skin.setAttribute('normal', new THREE.BufferAttribute(norm, 3))
  skin.setAttribute('color', new THREE.BufferAttribute(col, 3))
  return skin
}
function snapshot(tank: Tank, count: number) {
  const skin = snapshotSkin(tank)
  if (!skin) return
  const pos = skin.attributes.position.array,
    norm = skin.attributes.normal.array
  const length = skin.attributes.position.count
  const p = new THREE.Vector3()
  // Sample triangles by area. Small decorative hinges shouldn't absorb
  // a disproportionate fraction of the particle budget.
  const area = new Float32Array(length / 3)
  const a = new THREE.Vector3(),
    b = new THREE.Vector3()
  let total = 0
  for (let i = 0; i < area.length; i++) {
    const j = i * 9
    p.fromArray(pos, j)
    a.fromArray(pos, j + 3).sub(p)
    b.fromArray(pos, j + 6).sub(p)
    total += a.cross(b).length()
    area[i] = total
  }
  const origin = new Float32Array(count * 3),
    velocity = new Float32Array(count * 3)
  let face = 0
  for (let i = 0; i < count; i++) {
    const sample = ((i + Math.random()) / count) * total
    while (face + 1 < area.length && area[face] < sample) face++
    const j = face * 9,
      r = Math.sqrt(Math.random()),
      u = Math.random() * r
    p.fromArray(pos, j)
      .multiplyScalar(1 - r)
      .addScaledVector(a.fromArray(pos, j + 3), u)
      .addScaledVector(b.fromArray(pos, j + 6), r - u)
    p.toArray(origin, i * 3)
    p.fromArray(norm, j).multiplyScalar(1.7)
    p.x += Math.random() * 4 - 2
    p.z += Math.random() * 4 - 2
    p.y = Math.random() * 3.8 + 0.24
    p.toArray(velocity, i * 3)
  }
  const ash = new THREE.BufferGeometry()
  ash.setAttribute('position', new THREE.BufferAttribute(origin, 3))
  ash.setAttribute('drift', new THREE.BufferAttribute(velocity, 3))
  return { skin, ash }
}
export class Incineration {
  private live: Burn[] = []
  private shell = shellMaterial()
  private motes = flakeMaterial()
  constructor(private parent: THREE.Group) {}
  prepare(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry()
    // Three includes the normal attribute in the shader cache key even
    // for unlit custom programs. Match the two live layouts separately.
    for (const k of ['position', 'normal', 'color'])
      g.setAttribute(k, new THREE.Float32BufferAttribute([0, 0, 0], 3))
    g.setDrawRange(0, 0)
    const particles = new THREE.BufferGeometry()
    for (const k of ['position', 'drift'])
      particles.setAttribute(k, new THREE.Float32BufferAttribute([0, 0, 0], 3))
    particles.setDrawRange(0, 0)
    const a = new THREE.Mesh(g, this.shell),
      b = new THREE.Points(particles, this.motes)
    a.frustumCulled = b.frustumCulled = false
    scene.add(a, b)
    return () => {
      scene.remove(a, b)
      g.dispose()
      particles.dispose()
    }
  }
  burst(e: GameEvent, tank: Tank, low: boolean, reduced: boolean) {
    const geometry = snapshot(tank, reduced ? 340 : low ? 1050 : 5200)
    if (!geometry) return
    const root = new THREE.Group()
    const skin = new THREE.Mesh(geometry.skin, this.shell.clone())
    const ash = new THREE.Points(geometry.ash, this.motes.clone())
    root.name = 'Ash · ' + tank.model.name
    root.position.set(e.x, e.y, e.z)
    const push = e.end
      ? new THREE.Vector3(e.x - e.end.x, e.y - e.end.y, e.z - e.end.z).normalize()
      : new THREE.Vector3(0.87, 0.3, -0.36)
    for (const o of [skin, ash]) {
      o.frustumCulled = false
      o.material.uniforms.push.value.copy(push)
      o.material.uniforms.energy.value = reduced ? 0.26 : 1
      root.add(o)
    }
    this.parent.add(root)
    this.live.push({ root, skin, ash, age: 0 })
    while (this.live.length > (low ? 3 : 7)) release(this.live.shift()!)
  }
  update(dt: number) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const b = this.live[i]
      b.age += dt
      if (b.age > 2.8) {
        release(b)
        this.live.splice(i, 1)
        continue
      }
      b.skin.visible = b.age < 0.9
      b.skin.material.uniforms.seconds.value = b.ash.material.uniforms.seconds.value = b.age
    }
  }
  dispose() {
    for (const b of this.live) release(b)
    this.live = []
    this.shell.dispose()
    this.motes.dispose()
  }
}
