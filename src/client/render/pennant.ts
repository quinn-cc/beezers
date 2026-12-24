import { pennantWave, clothSlope, clothPoint, FabricResponse } from './gpu/flag-cloth.js'
import { swatch, roughness } from './gpu/finishes.js'
import * as THREE from 'three'
import type { Catalog, Team } from '../../shared/content.js'
import { texture } from './shapes.js'

export const crests: Record<Team['symbol'], string> = {
  star: 'M50 3L63 35L98 36L71 58L80 93L50 73L20 93L29 58L2 36L37 35Z',
  bolt: 'M50 3H87L59 40H86L19 98L40 55H13Z',
  moon: 'M72 7A46 46 0 1 0 94 72A43 43 0 0 1 72 7Z',
  leaf: 'M15 72Q-4 12 94 9Q87 99 29 84L9 98L4 91L61 38Z',
  heart: 'M50 94L10 56C-20 11 26 -11 50 25C74 -11 120 11 90 56Z',
  sun: 'M50 0L62 19L85 15L81 38L100 50L81 62L85 85L62 81L50 100L38 81L15 85L19 62L0 50L19 38L15 15L38 19Z',
  wings: 'M50 35L98 11L90 34L58 49L87 43L78 62L58 67L72 69L50 90L28 69L42 67L22 62L13 43L42 49L10 34L2 11Z',
  diamond: 'M50 3L93 50L50 97L7 50Z',
  circle: 'M7 50A43 43 0 1 1 93 50A43 43 0 1 1 7 50Z',
  crown: 'M7 22L34 46L50 10L66 46L93 22L84 80H16ZM17 86H83V94H17Z',
}

function crest(c: CanvasRenderingContext2D, name: Team['symbol'], size: number, x: number, y: number) {
  c.save()
  c.translate(x - size / 2, y - size / 2)
  c.scale(size / 100, size / 100)
  c.fill(new Path2D(crests[name]))
  c.restore()
}
export function decal(label: string, kind: 'badge' | 'number') {
  return texture(512, 256, (c) => {
    c.fillStyle = '#fff8e5'
    if (kind === 'number') {
      c.transform(1.14, 0, 0, 1, -30, 0)
      c.font = '700 226px "Barlow Condensed",sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.lineWidth = 1
      c.strokeStyle = '#fff8e5'
      c.strokeText(label, 254, 132)
      c.fillText(label, 254, 132)
    } else {
      c.scale(2, 1)
      crest(c, label as Team['symbol'], 246, 128, 128)
    }
  })
}

// Baked enamel inserts. The paired sides have their own right-facing UVs
// so each serial stays legible from either side.
export function plateArt(body: string, number?: string) {
  return texture(number ? 512 : 320, 184, (c, w, h) => {
    c.fillStyle = '#172225'
    c.fillRect(0, 0, w, h)
    const x = number ? 18 : 9,
      y = 10,
      fw = number ? 259 : w - x * 2,
      fh = h - 2 * y
    c.strokeStyle = '#eee6ca'
    c.lineWidth = 5
    c.strokeRect(x - 2, y - 2, fw + 4, fh + 4)
    c.fillStyle = body
    c.fillRect(x, y, fw, fh)
    if (number) {
      c.fillStyle = '#aca483'
      c.fillRect(299, 15, 3, h - 30)
      c.fillStyle = '#fff3d3'
      c.font = '800 145px "Barlow Condensed",sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.fillText(number, 405, 98, 165)
    }
    const gloss = c.createLinearGradient(0, 0, 0, h)
    gloss.addColorStop(0, '#fffae842')
    gloss.addColorStop(0.28, '#ffffff00')
    gloss.addColorStop(0.86, '#00000000')
    gloss.addColorStop(1, '#281e1642')
    c.fillStyle = gloss
    c.fillRect(0, 0, w, h)
  })
}

let whiteCloth: THREE.Texture | undefined
export function silk(
  color: string,
  image?: HTMLImageElement,
  print?: (c: CanvasRenderingContext2D, w: number, h: number) => void,
) {
  const plain = color === '#ffffff'
  if (plain && !image && !print && whiteCloth) return whiteCloth
  // Custom prints share one small fabric texture per power in the arena.
  const scale = image ? 0.5 : 1
  const w = 512,
    h = 288
  const cloth = texture(w * scale, h * scale, (c) => {
    c.scale(scale, scale)
    c.fillStyle = color
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(w, 0)
    c.lineTo(w - 10, h / 2)
    c.lineTo(w, h)
    c.lineTo(0, h)
    c.closePath()
    c.clip()
    c.fillRect(0, 0, w, h)
    c.globalCompositeOperation = 'source-atop'
    print?.(c, w, h)
    if (image) {
      const fit = Math.min((w - 68) / image.width, (h - 36) / image.height)
      const width = image.width * fit,
        height = image.height * fit
      // Print underneath the stitching and weave. Transparent PNG pixels
      // expose the cloth itself and cannot cut holes in the silhouette.
      c.drawImage(image, (w - width) / 2 + 8, (h - height) / 2, width, height)
    }
    c.fillStyle = 'rgba(35,36,66,.21)'
    c.fillRect(0, h - 19, w, 19)
    c.fillRect(0, 0, 28, h)
    if (plain) {
      c.fillStyle = '#fffae9'
      c.fillRect(29, 0, 12, h)
    }
    // Alternating warp and weft, two rows of stitches and a raised pole sleeve.
    for (let y = 0; y < h; y += 3) {
      c.fillStyle = y % 2 ? 'rgba(0,16,42,.046)' : 'rgba(255,245,222,.076)'
      c.fillRect(0, y, w, 1)
    }
    c.fillStyle = 'rgba(17,29,42,.038)'
    for (let x = 0; x < w; x += 5) c.fillRect(x, 0, 1, h)
    const sleeve = c.createLinearGradient(0, 0, 34, 0)
    sleeve.addColorStop(0, '#18263460')
    sleeve.addColorStop(0.38, '#fff8e67e')
    sleeve.addColorStop(1, '#14213361')
    c.fillStyle = sleeve
    c.fillRect(0, 0, 30, h)
    c.strokeStyle = '#15253655'
    c.lineWidth = 2
    c.setLineDash([4, 4])
    c.strokeRect(15, 15, w - 35, h - 31)
    c.setLineDash([8, 8])
    c.strokeStyle = '#fff5d677'
    c.lineWidth = 3
    c.strokeRect(6, 9, w - 12, h - 18)
    if (plain) {
      // The folded hem catches a cool shadow against pale sky and snow.
      c.strokeStyle = '#526077ae'
      c.lineWidth = 14
      c.setLineDash([])
      c.strokeRect(0, 0, w, h)
      for (let y = 12; y < h - 6; y += 4) {
        c.fillStyle = y % 8 === 0 ? '#6e8bab0b' : '#7e86a004'
        c.fillRect(11, y, w - 18, 1)
      }
    }
  })
  if (plain && !image && !print) {
    cloth.userData.keep = true
    whiteCloth = cloth
  }
  return cloth
}

export type FlagDecoder = (base64: string) => Promise<HTMLImageElement>
async function decodeImage(base64: string) {
  const image = new Image()
  image.src = 'data:image/png;base64,' + base64
  await image.decode()
  return image
}
// Only hash-checked packs provide flag artwork. The decoder gets raw PNG
// data, never an asset path. Keep the cache scoped to one match, since two
// hosts may define the same flag id with different art.
export class FlagPrints {
  private disposed = false
  private textures = new Map<string, THREE.Texture>()
  private codes = new Map<string, THREE.Texture>()
  readonly ready: Promise<void>
  constructor(
    private catalog: Catalog,
    decode: FlagDecoder = decodeImage,
  ) {
    this.ready = this.prepare(catalog, decode)
  }
  private async prepare(catalog: Catalog, decode: FlagDecoder) {
    if (!catalog.art) return
    // Decode serially to bound peak memory even on servers with many flags.
    for (const [id, data] of Object.entries(catalog.art)) {
      if (this.disposed) return
      if (!Object.hasOwn(catalog.flags, id) || typeof data !== 'string' || !data.startsWith('iVBORw0KGgo'))
        continue
      try {
        const image = await decode(data)
        if (this.disposed) return
        if (!image.width || !image.height || image.width > 512 || image.height > 512) continue
        const fabric = silk('#ffffff', image)
        fabric.userData.keep = true
        this.textures.set(id, fabric)
      } catch {
        // An undecodable image leaves the ordinary white pennant in place.
      }
    }
  }
  get(id: string) {
    return this.textures.get(id)
  }
  // Stamp the flag's own abbreviation onto the shared white fabric once.
  // Keep the ordinary artwork so dropping Identify restores it immediately.
  identified(id: string) {
    const code = this.catalog.flags[id]?.code
    if (!code || this.disposed) return
    const cached = this.codes.get(code)
    if (cached) return cached
    const cloth = silk('#ffffff').image as HTMLCanvasElement
    const print = texture(256, 144, (c, w, h) => {
      c.drawImage(cloth, 0, 0, w, h)
      c.globalCompositeOperation = 'multiply'
      c.fillStyle = '#14243b'
      c.font = '800 131px "Barlow Condensed", sans-serif'
      c.textAlign = 'center'
      const m = c.measureText(code)
      const baseline = (h + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2 - 2
      c.fillText(code, w / 2, baseline, w * 0.72)
    })
    print.userData.keep = true
    print.userData.flagCode = code
    this.codes.set(code, print)
    return print
  }
  dispose() {
    this.disposed = true
    for (const texture of this.textures.values()) texture.dispose()
    for (const texture of this.codes.values()) texture.dispose()
    this.textures.clear()
    this.codes.clear()
  }
}

// Flip only the printed region on the reverse face. Sample with the cloth's
// continuous gradients so the edges of this region don't form dark lines.
function doubleSidedInk(material: THREE.MeshStandardMaterial) {
  const previous = material.onBeforeCompile
  const lettered = { value: false }
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.uniforms.lettered = lettered
    shader.fragmentShader =
      'uniform bool lettered;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
          vec2 silkUV=vMapUv;
          if(lettered && !gl_FrontFacing && abs(silkUV.x-.5)<.395) silkUV.x=1.-silkUV.x;
          vec4 dye=textureGrad(map,silkUV,dFdx(vMapUv),dFdy(vMapUv));
          diffuseColor*=dye;
          `,
        )
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance*=dye.rgb;')
  }
  return lettered
}

function animateCloth(material: THREE.Material, state: THREE.Vector4) {
  const previous = material.onBeforeCompile
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    shader.uniforms.pennantState = { value: state }
    shader.vertexShader =
      'uniform vec4 pennantState;\n' +
      pennantWave +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          'vec3 objectNormal; vec3 clothPosition=pennantPoint(uv,pennantState,objectNormal);',
        )
        .replace(
          '#include <begin_vertex>',
          material instanceof THREE.MeshDepthMaterial
            ? 'vec3 sheetNormal; vec3 transformed=pennantPoint(uv,pennantState,sheetNormal);'
            : 'vec3 transformed=clothPosition;',
        )
  }
}
export type ClothMode = 'fixed' | 'wave' | 'bake'

// A shallow bend keeps a flag readable even when looking along its pole.
// The four triangles use a regular mesh in both backends, including shadows.
export function fixedPennant(w: number, h: number) {
  const geo = new THREE.PlaneGeometry(w, h, 2, 1)
  const { position, uv } = geo.attributes
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i)
    position.setXYZ(i, u === 0.5 ? 0.13 * w : 0, (uv.getY(i) - 1) * h - 0.11 * u * w, 0.96 * u * w)
  }
  geo.computeVertexNormals()
  return geo
}

export class Pennant {
  readonly root = new THREE.Group()
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>
  private readonly w: number
  private readonly h: number
  private readonly wave?: THREE.Vector4
  private readonly response?: FabricResponse
  private label = ''
  private print?: THREE.Texture
  private readonly lettered: { value: boolean }
  constructor(
    w: number,
    h: number,
    color: string,
    readonly mode: ClothMode = 'wave',
    print?: THREE.Texture,
  ) {
    this.w = w
    this.h = h
    const geo = mode === 'fixed' ? fixedPennant(w, h) : new THREE.PlaneGeometry(w, h, 24, 8)
    const cloth = mode === 'fixed' ? undefined : swatch('wool')
    const mat = roughness(
      new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide,
        alphaTest: 0.46,
        emissive: 0x151518,
        roughness: 1,
        metalness: 0,
        metalnessMap: cloth?.orm ?? null,
        roughnessMap: cloth?.orm ?? null,
        aoMap: cloth?.orm ?? null,
        normalMap: cloth?.normal ?? null,
        normalScale: new THREE.Vector2(0.38, 0.38),
      }),
    )
    this.lettered = doubleSidedInk(mat)
    this.mesh = new THREE.Mesh(geo, mat)
    this.mesh.name = 'Silk'
    this.mesh.frustumCulled = mode === 'fixed'
    if (mode === 'wave') {
      this.response = new FabricResponse()
      this.wave = new THREE.Vector4(w, h, 0, 0)
      geo.userData.pennant = this.wave
      animateCloth(mat, this.wave)
      const depth = new THREE.MeshDepthMaterial({
        depthPacking: THREE.RGBADepthPacking,
        side: THREE.DoubleSide,
      })
      animateCloth(depth, this.wave)
      this.mesh.customDepthMaterial = depth
    }
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.root.add(this.mesh)
    this.paint(color, print)
    this.update(0)
  }
  paint(color: string, print?: THREE.Texture) {
    if (this.label === color && this.print === print) return
    this.label = color
    this.print = print
    this.lettered.value = !!print?.userData.flagCode
    const mat = this.mesh.material
    if (!mat.map?.userData.keep) mat.map?.dispose()
    mat.map = print ?? silk(color)
    mat.emissiveMap = mat.map
    mat.emissive.setHex(color === '#ffffff' ? 0x8c9096 : 0x464446)
    mat.needsUpdate = true
  }
  update(t: number, speed = 0, vertical = 0) {
    if (this.mode === 'fixed') return
    const goal = clothSlope(t, speed, vertical)
    if (this.wave && this.response) {
      this.wave.z = t
      this.wave.w = this.response.sample(t, goal)
      return
    }
    const { position, uv } = this.mesh.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const p = clothPoint(uv.getX(i), uv.getY(i), this.w, this.h, t, goal)
      position.setXYZ(i, p.x, p.y, p.z)
    }
    position.needsUpdate = true
    this.mesh.geometry.computeVertexNormals()
  }
}
