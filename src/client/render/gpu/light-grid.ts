import * as THREE from 'three'
export interface Fixture {
  center: THREE.Vector3
  normal: THREE.Vector3
  bulbs: THREE.Vector3[]
  power: number
}
// Like the scene roughness switch, this binding is set by the active arena
// before rendering any planar reflections or the main view.
export const fixtureUniforms = {
  fixtureAtlas: { value: null as THREE.DataTexture | null },
  fixtureDimensions: { value: new THREE.Vector4() },
}
const stride = 6
const maxPairs = 12
export class LightGrid {
  readonly texture: THREE.DataTexture
  readonly dims: THREE.Vector4
  readonly maximum: number
  readonly count: number
  constructor(fixtures: Fixture[], size: number[]) {
    const width = Math.max(16, Math.ceil(size[0] / stride) + 4)
    const height = Math.ceil(size[1] / stride) + 4
    const cells = width * height
    const buckets = Array.from({ length: cells }, () => [] as number[])
    const at = (p: number, n: number) => Math.floor(p / stride + n * 0.5)
    const data: number[] = Array(cells * 4).fill(0)
    this.dims = new THREE.Vector4(width, height, 1 / stride, 1)
    this.count = fixtures.length * 2
    // Header texels point to tightly packed lists. A repeated bulb pair
    // occupies one float per list, even when it crosses many cells.
    for (const pair of fixtures) {
      const { center: p, normal: n, bulbs, power } = pair
      const half = bulbs[0].distanceTo(bulbs[1]) * 0.5
      const reach = THREE.MathUtils.clamp(half * 4.4, 7.2, 12.8)
      const offset = data.length / 4
      data.push(p.x, p.y, p.z, power, n.x, n.z, half, 1 / (reach * reach))
      const bound = reach + half
      const endZ = Math.min(height - 1, at(p.z + bound, height))
      const endX = Math.min(width - 1, at(p.x + bound, width))
      for (let z = Math.max(0, at(p.z - bound, height)); z <= endZ; z++) {
        for (let x = Math.max(0, at(p.x - bound, width)); x <= endX; x++) {
          const dx = (x + 0.5 - width * 0.5) * stride - p.x,
            dz = (z + 0.5 - height * 0.5) * stride - p.z
          // Conservative cell/half-space rejection, with a half-cell diagonal
          // margin. The shader clips light at the back of the mounting wall.
          if (dx * n.x + dz * n.z < -Math.max(1.9, half) * 0.61 - stride * 0.708) continue
          if (dx * dx + dz * dz > (bound + stride * 0.708) ** 2) continue
          buckets[z * width + x].push(offset)
        }
      }
    }
    let maximum = 0
    buckets.forEach((list, i) => {
      maximum = Math.max(maximum, list.length)
      if (!list.length) return
      if (list.length > maxPairs) {
        // Bound work even for hundreds of overlapping modded buildings.
        const x = ((i % width) + 0.5 - width * 0.5) * stride,
          z = (Math.floor(i / width) + 0.5 - height * 0.5) * stride
        const score = (idx: number) =>
          data[4 * idx + 3] / (1 + (x - data[4 * idx]) ** 2 + (z - data[4 * idx + 2]) ** 2)
        list.sort((a, b) => score(b) - score(a))
        list.length = maxPairs
      }
      data[4 * i] = data.length / 4
      data[4 * i + 1] = list.length
      data.push(...list)
      while (data.length % 4) data.push(0)
    })
    this.maximum = maximum
    const rows = Math.ceil(data.length / (4 * width))
    const buffer = new Float32Array(rows * width * 4)
    buffer.set(data)
    this.texture = new THREE.DataTexture(buffer, width, rows, THREE.RGBAFormat, THREE.FloatType)
    this.texture.name = 'Static point lights · cell lists and fixture poses'
    this.texture.needsUpdate = true
  }
  bind() {
    fixtureUniforms.fixtureAtlas.value = this.texture
    fixtureUniforms.fixtureDimensions.value.copy(this.dims)
  }
  static unbind() {
    fixtureUniforms.fixtureDimensions.value.w = 0
    fixtureUniforms.fixtureAtlas.value = null
  }
  dispose() {
    if (fixtureUniforms.fixtureAtlas.value === this.texture) LightGrid.unbind()
    this.texture.dispose()
  }
}
export const gridHeader = `
  uniform highp sampler2D fixtureAtlas;
  uniform vec4 fixtureDimensions;
  vec4 lookupFixture(int addr){
    int pitch=int(fixtureDimensions.x);
    return texelFetch(fixtureAtlas,ivec2(addr%pitch,addr/pitch),0);
  }
`
// Evaluate before the material BRDF. Stone, bronze, glass and moving tanks
// each retain their own fine normals, Fresnel response and roughness.
export const gridLights = `
 #if defined(RE_Direct)
 if(fixtureDimensions.w>.5){
   vec3 surfacePoint=cameraPosition+geometryPosition*mat3(viewMatrix);
   vec2 cell=floor(surfacePoint.xz*fixtureDimensions.z+fixtureDimensions.xy*.5);
   if(all(greaterThanEqual(cell,vec2(0.)))&&all(lessThan(cell,fixtureDimensions.xy))){
     vec2 nodes=texelFetch(fixtureAtlas,ivec2(cell),0).xy;
     ivec4 keys=ivec4(0);
     for(int j=0;j<${maxPairs};j++){
       if(j>=int(nodes.y))break;
       if((j&3)==0)keys=ivec4(lookupFixture(int(nodes.x)+(j>>2)));
       int key=keys[j&3];
       vec4 center=lookupFixture(key),shape=lookupFixture(key+1);
       vec3 delta=center.xyz-surfacePoint;
       float side=dot(-delta.xz,shape.xy);
       float recess=max(1.9,shape.z);
       float housing=smoothstep(-.61*recess,-.38*recess,side);
       if(housing<=.001)continue;
       vec3 arm=vec3(shape.y,0.,-shape.x)*shape.z;
       for(int k=0;k<2;k++){
         vec3 offset=delta+(k==0?arm:-arm);
         float d2=max(dot(offset,offset),.0001);
         float ratio=d2*shape.w;
         if(ratio>=1.)continue;
         vec3 toward=offset*inversesqrt(d2);
         vec3 incident=mat3(viewMatrix)*toward;
         if(dot(incident,geometryNormal)<=.0)continue;
         float cutoff=1.-ratio*ratio;
         float cap=1.-.7*smoothstep(.69,.96,-toward.y);
         float energy=housing*cap*center.w*cutoff*cutoff/(d2+.028*shape.z*shape.z);
         directLight.direction=incident;
         directLight.color=vec3(1.,.431,.135)*energy;
         directLight.visible=true;
         RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,geometryClearcoatNormal,material,reflectedLight);
       }
     }
   }
 }
 #endif
`
