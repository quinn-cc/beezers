import * as THREE from 'three'
import { searVertex, searFragment } from './sear.js'
import { grainField } from './finishes.js'
import { mix, randomSeed } from '../../../shared/geometry.js'
import { exportRoughness, outputMaterial } from './surfaces.js'

// Each strip is its own physical finish. Keeping a shared atlas allows a
// complete hull to stay in one draw and makes the same maps portable in GLB.
const finishes = [
  // roughness, metalness, tooth, wear
  [0.31, 0.15, 0.16, 0.36], // lacquer
  [0.49, 0.86, 0.36, 0.61], // machined steel
  [0.275, 0.85, 0.15, 0.42], // brass
  [0.86, 0, 0.42, 0.12], // rubber
  [0.14, 0.35, 0.05, 0.05], // instrument glass
  [0.53, 0.81, 0.28, 0.83], // link casting
  [0.84, 0, 0.24, 0.44], // inset tread pad
]
const strip = 256,
  w = strip * finishes.length,
  h = 256
function atlas() {
  const rng = randomSeed(16913)
  const height = new Float32Array(w * h)
  const earth = new Float32Array(w * h)
  const wear = new Float32Array(w * h)
  const pigment = new Uint8ClampedArray(w * h * 4)
  const orm = new Uint8ClampedArray(w * h * 4)
  const normal = new Uint8ClampedArray(w * h * 4)
  for (let m = 0; m < finishes.length; m++) {
    const [, , tooth, patina] = finishes[m]
    const start = m * strip
    for (let y = 0; y < h; y++) {
      const brush = (rng() - 0.5) * (m === 1 ? 0.21 : 0.023)
      for (let x = 0; x < strip; x++) {
        const i = y * w + start + x
        height[i] = tooth * (rng() - 0.5 + brush)
        wear[i] = Math.pow(rng(), 7) * patina * 0.18
      }
    }
    // Short scratches catch glints on the raised lips of the paint.
    for (let j = 0; j < patina * 256; j++) {
      const sx = rng() * strip,
        sy = rng() * h,
        turn = rng() - 0.5,
        len = rng() * 21 + 2
      for (let t = 0; t < len; t++) {
        const i = ((Math.floor(sy + turn * t) + h) % h) * w + start + (Math.floor(sx + t) % strip)
        const amount = Math.sin((Math.PI * t) / len) * patina
        wear[i] += amount
        height[i] -= amount * 0.42
      }
    }
  }
  // Moist earth collects in irregular patches around sharper grains and
  // polished scratches. Height, reflectance and colour use the same deposit.
  for (const m of [5, 6]) {
    const { sample, hash } = grainField(strip, 83911 + m)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < strip; x++) {
        const i = y * w + m * strip + x
        const a = sample(x / 32, y / 32, 8),
          b = sample(x / 8, y / 8, 32)
        const grain = hash[y * strip + x]
        const mud = THREE.MathUtils.smoothstep(
          a + 0.74 * b + 0.46 * sample(x / 2, y / 2, 128) + 0.33 * grain,
          -0.099,
          m === 5 ? 0.43 : 0.61,
        )
        earth[i] = mud
        height[i] += mud * (1.48 + 0.58 * b + 0.54 * grain) + 0.07 * sample(x / 16, y, 256)
      }
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x,
        m = Math.floor(x / strip)
      const [roughness, metalness] = finishes[m]
      const wearLevel = Math.min(1, wear[i])
      const low = Math.max(0, -height[i])
      const light = 255 - 19 * low - 16 * wearLevel
      const noise = (rng() - 0.5) * 0.1
      const x0 = x - m * strip
      const dx = height[i + (x0 === 0 ? strip : 0) - 1] - height[i - (x0 === strip - 1 ? strip : 0) + 1]
      const dy = height[(i + w) % (w * h)] - height[(i + w * h - w) % (w * h)]
      const inv = 127 / Math.sqrt(1 + dx * dx + dy * dy)
      normal.set([128 + dx * inv, 128 + dy * inv, 128 + inv, 255], i * 4)
      if (m === 5 || m === 6) {
        const mud = earth[i] * (1 - 0.65 * wearLevel)
        const casting = m === 5
        const steel = (casting ? 73 : 43) + noise * 230 + (casting ? 92 : 49) * wearLevel
        const dirt = 78 + height[i] * 33 + noise * 548
        pigment.set(
          [mix(steel, dirt, mud), mix(steel + 3, dirt * 0.79, mud), mix(steel + 2, dirt * 0.594, mud), 255],
          i * 4,
        )
        orm.set(
          [
            255 - 58 * mud - 32 * low,
            255 * mix(roughness + noise - 0.28 * wearLevel, 0.89 + noise, mud),
            metalness * (1 - mud) * 255,
            255,
          ],
          i * 4,
        )
        continue
      }
      pigment.set([light, light - low * 7, light - low * 13, 255], i * 4)
      orm.set([255 - 55 * low, (roughness + noise + wearLevel * 0.4) * 255, metalness * 255, 255], i * 4)
    }
  function make(name: string, bytes: Uint8ClampedArray, srgb = false) {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')!,
      img = ctx.createImageData(w, h)
    img.data.set(bytes)
    ctx.putImageData(img, 0, 0)
    const tex = new THREE.CanvasTexture(c)
    tex.name = 'Workshop · ' + name
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    tex.userData.keep = true
    tex.anisotropy = 4
    return tex
  }
  return {
    color: make('finish', pigment, true),
    normal: make('brushed normal', normal),
    orm: make('occlusion, roughness, metalness', orm),
  }
}
let maps: ReturnType<typeof atlas> | undefined
const fields = new Map<number, number>([
  [0x232828, 3],
  [0x192126, 3],
  [0x536266, 1],
  [0xc68b41, 2],
  [0x18353c, 4],
  [0x9e8252, 2],
  [0x404944, 1],
  [0x978770, 2],
  [0x444946, 5],
  [0x29332f, 6],
  [0x3a4140, 5],
  [0x7b7b66, 1],
])

export function coatGeometry(geo: THREE.BufferGeometry, link: boolean) {
  const { position: p, color: c, normal: n } = geo.attributes
  const uv = new Float32Array(p.count * 2)
  const color = new THREE.Color()
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    d = new THREE.Vector3(),
    face = new THREE.Vector3()
  for (let i = 0; i < p.count; i += 3) {
    THREE.Triangle.getNormal(
      a.fromBufferAttribute(p, i),
      b.fromBufferAttribute(p, i + 1),
      d.fromBufferAttribute(p, i + 2),
      face,
    )
    if (face.lengthSq() < 0.1) face.fromBufferAttribute(n, i)
    const horiz = Math.abs(face.y) > Math.max(Math.abs(face.x), Math.abs(face.z))
    const side = !horiz && Math.abs(face.x) > Math.abs(face.z)
    const finish = fields.get(color.fromBufferAttribute(c, i).getHex()) ?? 0
    const kind = finish >= 5 && !link ? 0 : finish
    for (let k = i; k < i + 3; k++) {
      const x = p.getX(k),
        y = p.getY(k),
        z = p.getZ(k)
      const u = side ? z : x,
        v = horiz ? z : y
      const scale = link ? 1.05 : 0.094
      if (kind === 5 || kind === 6) c.setXYZ(k, 1, 1, 1)
      uv[k * 2] = (kind + THREE.MathUtils.clamp(0.5 + u * scale, 0.027, 0.973)) / finishes.length
      uv[k * 2 + 1] = THREE.MathUtils.clamp(0.5 + v * scale, 0.027, 0.973)
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
}
export function enamel() {
  const { color, normal, orm } = (maps ??= atlas())
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 1,
    map: color,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.43, 0.43),
    aoMap: orm,
    metalnessMap: orm,
    roughnessMap: orm,
  })
  mat.name = 'Lacquer and running gear'
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSurfaceAlpha = exportRoughness
    shader.vertexShader =
      'varying vec3 vPaint;\n' +
      shader.vertexShader
        .replace(
          '#include <uv_vertex>',
          `
        #include <uv_vertex>
        #ifdef USE_INSTANCING
          // Vary the deposited earth from link to link without creating
          // separate texture sets. UVs stay attached when a link detaches.
          if(uv.x>5./${finishes.length}.){
            float yShift=.56*(fract((float(gl_InstanceID)+.5)*.618034)-.5);
            vMapUv.y+=yShift;
            vAoMapUv.y+=yShift;
            vMetalnessMapUv.y+=yShift;
            vRoughnessMapUv.y+=yShift;
            vNormalMapUv.y+=yShift;
          }
        #endif
      `,
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint=position;')
    shader.fragmentShader =
      'varying vec3 vPaint;uniform bool uSurfaceAlpha;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
       #include <color_fragment>
       #if !defined(USE_INSTANCING) && !defined(USE_SKINNING)
         float dust=1.-smoothstep(.12,1.18,vPaint.y);
         vec2 continuous=vec2(vPaint.z+vPaint.x*.72,vPaint.y)*.86+.42;
         vec2 soil=fract(continuous);
         soil.x=(5.016+.968*soil.x)/${finishes.length}.;
         // Differentiate unwrapped coordinates. Differentiating fract()
         // across a tile edge selects the coarsest level of the atlas.
         vec2 footprint=continuous*vec2(.968/${finishes.length}.,1.);
         vec3 earth=textureGrad(map,soil,dFdx(footprint),dFdy(footprint)).rgb;
         float amount=dust*clamp(.027+2.18*(earth.r-earth.b),0.,.79);
         diffuseColor.rgb=mix(diffuseColor.rgb,earth,amount);
       #endif
     `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
       float edge=pow(1.-max(0.,dot(normal,normalize(vViewPosition))),4.);
       outgoingLight+=vec3(.033,.047,.052)*edge;
       #include <opaque_fragment>
     `,
        )
        .replace('#include <dithering_fragment>', outputMaterial)
  }
  return mat
}
// Each wreck has its own cooling clock. It retains the same atlas,
// shadow variants and program as other wrecks, including the tread links.
export function wreckFinish() {
  const material = enamel()
  const heat = { value: 0 }
  material.userData.wreckHeat = heat
  const base = material.onBeforeCompile
  material.customProgramCacheKey = () => 'Cooling enamel'
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer)
    shader.uniforms.wreckHeat = heat
    shader.vertexShader =
      searVertex +
      shader.vertexShader.replace(
        'vPaint=position;',
        `
      #ifdef USE_SKINNING
        vPaint=heatPoint(position,skinIndex.x);
      #elif defined(USE_INSTANCING)
        vPaint=heatPoint(position,float(gl_InstanceID));
      #else
        vPaint=position;
      #endif
    `,
      )
    shader.fragmentShader =
      'uniform float wreckHeat;\n' +
      searFragment +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      if(wreckHeat>0.)outgoingLight=hotMetal(outgoingLight,vPaint,1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),wreckHeat);
      #include <opaque_fragment>
    `,
      )
  }
  return { material, heat }
}
