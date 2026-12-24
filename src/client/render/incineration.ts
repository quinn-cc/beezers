import * as THREE from 'three'
import type { Layout } from '../../shared/content.js'
import { cast } from '../../shared/geometry.js'
import type { GameEvent } from '../../shared/types.js'
import type { Tank } from './tank.js'

const drag = 3.8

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
      attribute vec4 launch;
      attribute vec4 drift;
      varying vec3 tint;
      varying vec2 life;
      void main(){
        float t=seconds-when(position)+.03;
        if(t<=0. || t>=drift.w){gl_Position=vec4(3.,3.,3.,1.);gl_PointSize=0.;return;}
        float k=t/drift.w;
        float r=hash31(position);
        float travel=(1.-exp(-${drag}*min(t,launch.w)))/${drag};
        float u=max(0.,t-launch.w)/(drift.w-launch.w);
        vec3 at=position+launch.xyz*travel+drift.xyz*(u*(1.25-.25*u));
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
  emit?: (age: number) => boolean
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
// Solve both straight sweeps once. The shader applies drag along the first
// segment, then follows a lighter rising path as the fleck cools. Neither leg
// can tunnel through a wall on a long frame. All coordinates are world axes.
function ashPaths(map: Layout, e: GameEvent, push: THREE.Vector3, count: number) {
  const origin = new THREE.BufferAttribute(new Float32Array(count * 3), 3)
  const launch = new THREE.BufferAttribute(new Float32Array(count * 4), 4)
  const drift = new THREE.BufferAttribute(new Float32Array(count * 4), 4)
  const ash = new THREE.BufferGeometry()
  ash.setAttribute('position', origin)
  ash.setAttribute('launch', launch)
  ash.setAttribute('drift', drift)
  ash.setDrawRange(0, 0)
  const attributes = [origin, launch, drift]
  for (const a of attributes) a.setUsage(THREE.DynamicDrawUsage)
  const anchor = new THREE.Vector3(e.x, e.y, e.z)
  const center = anchor.clone()
  center.y += 0.9
  const start = new THREE.Vector3(),
    end = new THREE.Vector3(),
    n = new THREE.Vector3(),
    v = new THREE.Vector3()
  function trace(i: number, p: THREE.Vector3, normal: THREE.Vector3) {
    start.addVectors(anchor, p)
    // A barrel or tread can already protrude through a thin wall or ramp.
    // Never emit from the wrong side of the surface.
    if (cast(map, center, start, 0.008)) return false
    origin.setXYZ(i, p.x, p.y, p.z)
    const lift = Math.random() * 3.8 + 0.24
    const life = 0.55 + lift * 0.33
    v.copy(normal).multiplyScalar(1.7)
    v.x += Math.random() * 4 - 2
    v.z += Math.random() * 4 - 2
    v.y = lift
    v.addScaledVector(push, 1.2 + 2 * Math.random())
    if (e.velocity) v.add(e.velocity)
    let duration = 0.32 + 0.064 * lift
    const travel = -Math.expm1(-drag * duration) / drag
    end.copy(start).addScaledVector(v, travel)
    const hit = cast(map, start, end, 0.008)
    if (hit) {
      // The cast reports a distance fraction. Undo exponential drag to
      // recover the contact time and the velocity remaining at impact.
      duration = -Math.log1p(-drag * travel * hit.t) / drag
      end.lerp(start, 1 - hit.t)
    }
    launch.setXYZW(i, v.x, v.y, v.z, duration)
    const rise = life - duration
    v.multiplyScalar(Math.exp(-drag * duration) * (-Math.expm1(-drag * rise) / drag))
    v.x += rise * (0.49 + Math.random() * 0.9)
    v.y += rise * (1.1 + lift * 1.35)
    v.z += rise * (Math.random() - 0.5)
    if (hit) {
      // A glancing impact keeps some tangential speed. A direct hit fans
      // back into open air rather than sticking all the ash to the wall.
      n.set(hit.nx, hit.ny, hit.nz)
      v.addScaledVector(n, -1.19 * Math.min(0, n.dot(v))).multiplyScalar(0.72)
    }
    start.copy(end)
    end.add(v)
    const stop = cast(map, start, end, 0.004)
    if (stop) v.multiplyScalar(stop.t)
    drift.setXYZW(i, v.x, v.y, v.z, life)
    return true
  }
  // Queue samples by the earliest possible release in when() above
  // (all three noise octaves are nonnegative). Append each flight once,
  // spreading the map queries over the burn instead of stalling the kill.
  const samples = new Float32Array(count * 6)
  const head = new Uint16Array(52)
  const next = new Uint16Array(count)
  const p = new THREE.Vector3(),
    normal = new THREE.Vector3()
  let bin = 0,
    last = 0
  function queue(i: number, point: THREE.Vector3, face: THREE.Vector3) {
    point.toArray(samples, i * 6)
    face.toArray(samples, i * 6 + 3)
    const earliest = 0.38 + 0.092 * push.dot(point) + 0.033 * point.y - 0.25 * 0.85
    const index = Math.floor(60 * (THREE.MathUtils.clamp(earliest, 0.052, 0.88) - 0.03))
    last = Math.max(last, index)
    next[i] = head[index]
    head[index] = i + 1
  }
  function emit(age: number) {
    const start = ash.drawRange.count
    let drawn = start
    while (bin <= last && bin <= age * 60) {
      for (let link = head[bin++]; link; link = next[link - 1]) {
        const offset = (link - 1) * 6
        if (trace(drawn, p.fromArray(samples, offset), normal.fromArray(samples, offset + 3))) drawn++
      }
    }
    if (drawn > start) {
      for (const a of attributes) {
        a.addUpdateRange(start * a.itemSize, (drawn - start) * a.itemSize)
        a.needsUpdate = true
      }
      ash.setDrawRange(0, drawn)
    }
    return bin <= last
  }
  return { ash, queue, emit }
}
function snapshot(tank: Tank, count: number, map: Layout, e: GameEvent, push: THREE.Vector3) {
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
  const paths = ashPaths(map, e, push, count)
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
    paths.queue(i, p, a.fromArray(norm, j))
  }
  return { skin, ash: paths.ash, emit: paths.emit }
}
export class Incineration {
  private live: Burn[] = []
  private shell = shellMaterial()
  private motes = flakeMaterial()
  constructor(
    private parent: THREE.Group,
    private map: Layout,
  ) {}
  prepare(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry()
    // Three includes the normal attribute in the shader cache key even
    // for unlit custom programs. Match the two live layouts separately.
    for (const k of ['position', 'normal', 'color'])
      g.setAttribute(k, new THREE.Float32BufferAttribute([0, 0, 0], 3))
    g.setDrawRange(0, 0)
    const particles = new THREE.BufferGeometry()
    particles.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    for (const k of ['launch', 'drift'])
      particles.setAttribute(k, new THREE.Float32BufferAttribute([0, 0, 0, 0], 4))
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
    const push = e.end
      ? new THREE.Vector3(e.x - e.end.x, e.y - e.end.y, e.z - e.end.z).normalize()
      : new THREE.Vector3(0.87, 0.3, -0.36)
    const geometry = snapshot(tank, reduced ? 340 : low ? 1050 : 5200, this.map, e, push)
    if (!geometry) return
    const root = new THREE.Group()
    const skin = new THREE.Mesh(geometry.skin, this.shell.clone())
    const ash = new THREE.Points(geometry.ash, this.motes.clone())
    root.name = 'Ash · ' + tank.model.name
    root.position.set(e.x, e.y, e.z)
    for (const o of [skin, ash]) {
      o.frustumCulled = false
      o.material.uniforms.push.value.copy(push)
      o.material.uniforms.energy.value = reduced ? 0.26 : 1
      root.add(o)
    }
    this.parent.add(root)
    this.live.push({ root, skin, ash, emit: geometry.emit, age: 0 })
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
      if (b.emit && !b.emit(b.age)) b.emit = undefined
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
