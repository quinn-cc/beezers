import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { randomSeed, DEG } from '../../../shared/geometry.js'
import { texture } from '../shapes.js'
import { sunVector } from './environment.js'

// One channel of overhead cover prevents snow and petals from passing through
// bridge decks. The mask is for atmosphere only. The host owns collisions.
function shelter(map: Layout) {
  const result = texture(512, 512, (c, n) => {
    c.fillStyle = '#000'
    c.fillRect(0, 0, n, n)
    c.translate(n / 2, n / 2)
    c.scale(n / map.size[0], n / map.size[1])
    c.globalCompositeOperation = 'lighten'
    for (const block of map.blocks) {
      const [w, h] = block.size
      c.save()
      c.translate(...block.at)
      c.rotate(block.yaw * DEG)
      c.fillStyle = 'rgb(' + Math.min(255, Math.ceil(2 * (block.floor + block.height))) + ',0,0)'
      c.fillRect(-w / 2, -h / 2, w, h)
      c.restore()
    }
  })
  result.flipY = false
  result.colorSpace = THREE.NoColorSpace
  result.minFilter = THREE.LinearFilter
  result.generateMipmaps = false
  return result
}

export const vertex = `
 uniform float time,lens;
 uniform vec3 sun;
 uniform vec2 arena;
 uniform sampler2D roofs;
 varying float alpha,angle;
 varying vec3 tone;
 void main(){
    // Wrap a fixed patch in world coordinates beyond the fade distance.
    // Camera turns and translations leave nearby particles in the same air.
    vec3 q=position;
    float seed=q.x*19.+q.y;
    float turn=seed+time*(1.08+.57*sin(seed));
    q.xz+=time*vec2(.61,.235)+.58*vec2(sin(turn),cos(.73*turn));
    #if PETAL
       q.y-=time*(1.01+.26*cos(seed));
       q.xz+=.82*vec2(sin(turn*1.67),cos(turn*1.32));
    #elif SNOW
       q.y-=time*(1.55+.44*cos(seed));
    #else
       q.y+=.63*cos(turn*.47);
    #endif
    vec3 span=vec3(56.,31.,56.);
    vec3 local=mod(q-cameraPosition+.5*span,span)-.5*span;
    vec3 p=local+cameraPosition;
    float distanceAlong=length(local);
    float roof=textureLod(roofs,p.xz/arena+.5,0.).r*127.5;
    float fade=smoothstep(.25,2.5,p.y-roof)*(1.-smoothstep(11.5,15.5,abs(local.y)));
    fade*=smoothstep(2.8,6.8,distanceAlong)*(1.-smoothstep(19.,28.,distanceAlong));
    vec4 view=viewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*view;
    float sunward=pow(max(0.,dot(normalize(local),sun)),5.);
    float radius=.029+.013*sin(seed*36.);
    angle=turn*1.86;
    #if PETAL
       radius*=2.3;
       tone=vec3(1.22,.47,.64)+vec3(.36,.52,.44)*(.5+.5*sin(angle));
       alpha=fade*.76;
    #elif SNOW
       tone=vec3(1.21,1.37,1.45);
       alpha=fade*(.46+.116*sin(turn));
    #else
       radius*=.84;
       tone=vec3(1.69,1.34,.71)*(1.+sunward);
       alpha=fade*(.084+.186*sunward)*(.61+.39*cos(turn*1.5));
    #endif
    float pixels=radius*lens/max(.15,-view.z);
    alpha*=smoothstep(.24,1.26,pixels);
    gl_PointSize=clamp(pixels,1.,22.);
 }
`
export const fragment = `
 varying float alpha,angle;
 varying vec3 tone;
 void main(){
    vec2 p=gl_PointCoord*2.-1.;
    #if PETAL
       float c=cos(angle),s=sin(angle);
       p=mat2(c,-s,s,c)*p;
       p.x*=1.65+.48*c+.24*p.y;
       p.x+=.18*p.y*p.y;
    #endif
    float shape=1.-smoothstep(.1,1.,dot(p,p));
    gl_FragColor=vec4(tone,alpha*shape);
    #include <colorspace_fragment>
 }
`
export class Wind {
  readonly mesh: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  private mask: THREE.Texture
  constructor(map: Layout) {
    const geometry = new THREE.BufferGeometry()
    const snow = map.style.biome === 'alpine',
      petals = map.style.biome === 'blossom'
    const rng = randomSeed(105881)
    const count = snow ? 3700 : petals ? 1600 : 2150
    const pos = Float32Array.from({ length: count * 3 }, (_, i) => rng() * (i % 3 === 1 ? 31 : 56))
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    this.mask = shelter(map)
    const material = new THREE.ShaderMaterial({
      name: 'Drifting ' + (snow ? 'snow' : petals ? 'petals' : 'dust'),
      uniforms: {
        time: { value: 0 },
        sun: { value: sunVector(map) },
        arena: { value: new THREE.Vector2(...map.size) },
        lens: { value: 1 },
        roofs: { value: this.mask },
      },
      defines: { PETAL: petals ? 1 : 0, SNOW: snow ? 1 : 0 },
      transparent: true,
      depthWrite: false,
      vertexShader: vertex,
      fragmentShader: fragment,
    })
    this.mesh = new THREE.Points(geometry, material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 4
  }
  update(camera: THREE.PerspectiveCamera, height: number, time: number, enabled: boolean) {
    this.mesh.visible = enabled
    const u = this.mesh.material.uniforms
    u.time.value = time
    u.lens.value = 0.5 * height * camera.projectionMatrix.elements[5]
  }
  dispose() {
    this.mask.dispose()
  }
}
