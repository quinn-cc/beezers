import * as THREE from 'three'
import { ScreenPass } from './pass.js'

export type Stone = 'limestone' | 'courtyard'
export type Surface = Stone | 'meadow' | 'snow' | 'grit'
type Image = Surface | 'ivy'
const surfaces = new Map<Image, THREE.Texture>()
const basic = new Map<Image, THREE.Texture>()
export function surface(name: Image, low = false) {
  const textures = low ? basic : surfaces
  let map = textures.get(name)
  if (!map) {
    map = new THREE.TextureLoader().load('/art/' + name + '.webp')
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = low ? 1 : 8
    map.wrapS = map.wrapT = THREE.MirroredRepeatWrapping
    map.userData.keep = true
    textures.set(name, map)
  }
  return map
}

// Calibrate each material in linear color. The tuple is normal strength,
// perceptual roughness, seam contrast and grain. These are dielectrics.
const finishes: Record<Surface, [number, number, number, number]> = {
  courtyard: [2.15, 0.55, 0.67, 0.028],
  limestone: [2.62, 0.78, 0.81, 0.048],
  meadow: [1.22, 0.89, 0.43, 0.058],
  grit: [1.45, 0.83, 0.35, 0.075],
  snow: [1.07, 0.66, 0.24, 0.064],
}
interface Detail {
  input: THREE.Texture
  uniform: THREE.IUniform<THREE.Texture>
  target?: THREE.WebGLRenderTarget
}
const cache = new Map<Surface, Detail>()
const neutral = new THREE.DataTexture(new Uint8Array([128, 128, 183, 255]), 1, 1)
neutral.needsUpdate = true
neutral.userData.keep = true
export function relief(kind: Surface) {
  if (!cache.has(kind)) cache.set(kind, { input: surface(kind), uniform: { value: neutral } })
  return cache.get(kind)!.uniform
}

// Bake once per tile on the GPU. The local high pass separates mortar
// and stone relief from the broad gradients in the painted albedo. Store
// tangent normal XY, roughness and ambient occlusion in linear RGBA.
const bake = new ScreenPass(
  'Surface relief',
  `
  uniform sampler2D src;
  uniform vec4 finish;
  uniform vec2 stepSize;
  float heightAt(vec2 p,float lod){
    return sqrt(max(0.,dot(textureLod(src,p,lod).rgb,vec3(.28,.58,.14))));
  }
  vec2 slope(vec2 p,vec2 s,float level){
    vec2 x=vec2(s.x,0.),y=vec2(0.,s.y);
    return vec2(heightAt(p-x,level)-heightAt(p+x,level),heightAt(p-y,level)-heightAt(p+y,level));
  }
  float grain(vec2 p){
    vec3 v=fract(p.xyx*vec3(.0761,.1391,.1723));
    v+=dot(v,v.zxy+19.17);
    return fract(v.x*v.y+v.z)-.5;
  }
  void main(){
    vec2 p=texCoord;
    float n=grain(gl_FragCoord.xy);
    float h=heightAt(p,0.),mean=heightAt(p,3.6);
    float recess=smoothstep(.015,.155,mean-h)*finish.z;
    vec2 grad=slope(p,stepSize,0.)*.68+slope(p,stepSize*2.8,1.6)*.53;
    vec2 detail=vec2(n,grain(gl_FragCoord.yx+17.))*finish.w;
    vec3 norm=normalize(vec3((grad+detail)*finish.x,1.));
    float roughness=clamp(finish.y+.29*recess+(mean-h)*.74+n*.16,.27,.99);
    float ao=clamp(1.-recess*.62-min(.12,length(grad)*.55),.48,1.);
    gl_FragColor=vec4(norm.xy*.5+.5,roughness,ao);
  }
`,
  { src: { value: null }, stepSize: { value: new THREE.Vector2() }, finish: { value: new THREE.Vector4() } },
)

export function prepareSurfaces(renderer: THREE.WebGLRenderer) {
  const previous = renderer.getRenderTarget()
  let changed = false
  for (const [kind, item] of cache) {
    const image = item.input.image as HTMLImageElement | undefined
    if (item.target || !image?.width) continue
    const side = Math.min(1024, image.width)
    const rt = new THREE.WebGLRenderTarget(side, side, {
      depthBuffer: false,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      wrapS: THREE.MirroredRepeatWrapping,
      wrapT: THREE.MirroredRepeatWrapping,
      anisotropy: 4,
    })
    const u = bake.material.uniforms
    u.src.value = item.input
    u.stepSize.value.setScalar(1 / side)
    u.finish.value.fromArray(finishes[kind])
    bake.draw(renderer, rt)
    rt.texture.userData.keep = true
    rt.texture.name = kind + ' normal, roughness, occlusion'
    item.uniform.value = rt.texture
    item.target = rt
    changed = true
  }
  if (changed) renderer.setRenderTarget(previous)
}
export function resetSurfaces() {
  bake.dispose()
  neutral.dispose()
  for (const texture of surfaces.values()) texture.dispose()
  for (const texture of basic.values()) texture.dispose()
  for (const item of cache.values()) {
    item.target?.dispose()
    item.target = undefined
    item.uniform.value = neutral
  }
}

// The derivatives live in the same view space as Three's lighting model.
export const perturb = `
  vec2 mirrorSign(vec2 p){return 1.-2.*mod(floor(p),vec2(2.));}
  vec3 reliefNormal(vec3 normal, vec3 p, vec2 uv, vec2 xy){
    vec3 dx=dFdx(p),dy=dFdy(p);
    vec2 ux=dFdx(uv),uy=dFdy(uv);
    vec3 a=cross(dy,normal),b=cross(normal,dx);
    vec3 tangent=a*ux.x+b*uy.x;
    vec3 bitangent=a*ux.y+b*uy.y;
    float k=inversesqrt(max(1.e-16,max(dot(tangent,tangent),dot(bitangent,bitangent))));
    return normalize(normal*sqrt(max(.01,1.-dot(xy,xy)))+k*(tangent*xy.x+bitangent*xy.y));
  }
`

// The HDR renderer can keep an opaque surface's roughness in alpha.
// Direct canvas and GLB renders remain fully opaque.
export const exportRoughness = { value: false }
export const outputMaterial = `
  #include <dithering_fragment>
  #ifdef OPAQUE
    if(uSurfaceAlpha)gl_FragColor.a=clamp(roughnessFactor-.12*metalnessFactor,.02,.99);
  #endif
`
export function physicalTile(kind: Surface, params: THREE.MeshStandardMaterialParameters = {}) {
  const mat = new THREE.MeshStandardMaterial({ map: surface(kind), roughness: 1, metalness: 0, ...params })
  const detail = relief(kind)
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uDetail = detail
    shader.uniforms.uSurfaceAlpha = exportRoughness
    shader.fragmentShader =
      `uniform sampler2D uDetail;uniform bool uSurfaceAlpha;
     ` +
      perturb +
      shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          `
       vec4 packedSurface=texture2D(uDetail,vMapUv,.68);
       float roughnessFactor=packedSurface.b*roughness;
     `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
       normal=reliefNormal(normal,-vViewPosition,vMapUv,(packedSurface.xy*2.-1.)*mirrorSign(vMapUv));
     `,
        )
        .replace(
          '#include <aomap_fragment>',
          `
       reflectedLight.indirectDiffuse*=packedSurface.w;
       reflectedLight.indirectSpecular*=packedSurface.w;
     `,
        )
        .replace('#include <dithering_fragment>', outputMaterial)
  }
  return mat
}
