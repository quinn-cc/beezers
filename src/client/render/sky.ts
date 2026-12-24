import * as THREE from 'three'
import type { Layout } from '../../shared/content.js'
import { sunVector } from './gpu/environment.js'
import { moonlight } from './gpu/night-sky.js'
import { eclipse } from './gpu/eclipse.js'
import { SkyTransfer } from './gpu/sky-transfer.js'

// The panorama, PMREM sky probe and distant window reflections use one
// coordinate system. At 8K the equatorial band has 22.8 samples per degree.
// The poles fade to the map's atmosphere before reaching either vertical edge.
export const panoramaShader =
  moonlight +
  eclipse +
  `
  uniform sampler2D sky;
  uniform vec3 skyZenith, skyMist;
  uniform bool skyReady;
  uniform bool nightSky;
  uniform bool duskSky;
  uniform bool eclipseSky;
  uniform vec3 skyPlacement;
  vec3 duskLight(float d){
    float disc=smoothstep(.99982,.9999,d);
    return vec3(1.,.42,.23)*(.065*pow(d,16.)+.15*pow(d,1160.)+.78*disc);
  }
  vec3 landscapeColor(vec3 v, float roughLod){
    float horizontal=max(1.e-7,dot(v.xz,v.xz));
    float a=horizontal>1.e-6?atan(v.x,-v.z):0.;
    float latitude=asin(clamp(v.y,-.95,.95));
    vec2 uv=vec2(a*.15915494309-skyPlacement.x,skyPlacement.y+skyPlacement.z*latitude);
    // atan changes by a full turn at the south meridian. An implicit
    // texture derivative there selects a blurry mip for a two-pixel strip.
    // Differentiate the continuous ray instead of the wrapped longitude.
    vec3 du=vec3(-v.z,0.,v.x)*(.15915494309/horizontal);
    vec2 dx=vec2(dot(du,dFdx(v)),dFdx(uv.y));
    vec2 dy=vec2(dot(du,dFdy(v)),dFdy(uv.y));
    vec3 atmosphere=mix(skyMist,skyZenith,smoothstep(-.12,.67,latitude));
    if(!skyReady)return atmosphere;
    vec3 c;
    if(roughLod>0.){
      float bias=log2(float(textureSize(sky,0).x)/4096.);
      c=textureLod(sky,uv,roughLod+bias).rgb;
    } else {
      c=textureGrad(sky,uv,dx,dy).rgb;
    }
    if(nightSky)c=moonLandscape(c,v,skyMist,skyZenith);
    else if(eclipseSky)c=ashLandscape(c,v,skyMist,skyZenith);
    else if(duskSky) {
      float l=dot(c,vec3(.2126,.7152,.0722));
      float rim=exp(-abs(latitude-.036)*8.2);
      vec3 blue=mix(skyZenith,vec3(.205,.26,.44),l);
      c=blue*.68+c*.081+vec3(.36,.14,.085)*rim*(.18+l);
      c=mix(c,skyMist,.38*rim);
    }
    c=mix(c,skyZenith,smoothstep(.824,.998,uv.y));
    return mix(skyMist,c,smoothstep(.002,.215,uv.y));
  }
`

function dome(map: Layout) {
  const { style } = map
  const mat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      sky: { value: new THREE.Texture() },
      skyReady: { value: false },
      nightSky: { value: !!style.night },
      duskSky: { value: !!style.dusk },
      eclipseSky: { value: !!style.dusk && map.surface === 'apocalypse' },
      skyPlacement: {
        value: new THREE.Vector3(
          (style.panorama?.heading ?? 5) / 360,
          style.panorama?.horizon ?? 0.322,
          style.panorama?.verticalScale ?? 1.37,
        ),
      },
      skyZenith: { value: new THREE.Color(style.sky) },
      skyMist: { value: new THREE.Color(style.mist) },
      sun: { value: new THREE.Color(style.sun) },
      lightDirection: { value: sunVector(map) },
      probe: { value: false },
    },
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec3 ray;
      ${panoramaShader}
      uniform vec3 sun;
      uniform vec3 lightDirection;
      uniform bool probe;
      void main(){
        vec3 v=normalize(ray);
        vec3 c=landscapeColor(v,0.);
        float d=max(0.,dot(v,lightDirection));
        float disc=smoothstep(.999897,.999948,d);
        if(nightSky)c+=nightLights(v,lightDirection,probe?.37:1.43);
        else if(eclipseSky)c=eclipseLight(c,v,lightDirection);
        else if(duskSky)c+=duskLight(d);
        else c+=sun*(pow(d,9.)*.064 + pow(d,127.)*.22 + pow(d,1650.)*.64 + disc*(probe?1.5:7.5));
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }
    `,
  })
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(740, 48, 22), mat)
  sphere.renderOrder = -200
  sphere.frustumCulled = false
  return sphere
}

export function skyWidth(low: boolean, maxTexture: number) {
  return !low && maxTexture >= 8192 ? 8192 : 4096
}

// Decode in one worker per page. Shutting down a worker that has just
// used a canvas can synchronously wait for the graphics queue to drain.
// Each request owns its reply port so map switches can complete out of order.
let decoder: Worker | undefined
function decodeSky(blob: Blob): Promise<THREE.DataTexture> {
  return new Promise((resolve, reject) => {
    const worker = (decoder ??= new Worker('/sky-worker.js'))
    const { port1, port2 } = new MessageChannel()
    const finish = () => {
      clearTimeout(timeout)
      worker.removeEventListener('error', error)
      port1.close()
    }
    const error = () => {
      if (decoder === worker) {
        worker.terminate()
        decoder = undefined
      }
      finish()
      reject()
    }
    const timeout = setTimeout(error, 10000)
    worker.addEventListener('error', error)
    port1.onmessageerror = error
    port1.onmessage = ({ data }) => {
      finish()
      if (!data) return reject()
      const map = new THREE.DataTexture(new Uint8Array(data.pixels), data.width, data.height)
      map.minFilter = THREE.LinearMipmapLinearFilter
      map.magFilter = THREE.LinearFilter
      map.generateMipmaps = true
      map.needsUpdate = true
      resolve(map)
    }
    worker.postMessage(blob, [port2])
  })
}

function releaseSky(texture: THREE.Texture) {
  texture.dispose()
  if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close()
}

// One texture owner per scene. Changing maps releases the old 32 MiB
// pyramid, even if the player leaves before the image has decoded.
export class Sky {
  readonly root
  private request = 0
  private inPlay = false
  private pending?: SkyTransfer
  private wanted = 0
  private readonly image: string
  constructor(map: Layout, full = false, maxTexture = 8192) {
    this.root = dome(map)
    this.image = map.style.panorama?.texture ?? map.style.biome
    this.configure(!full, maxTexture)
  }
  configure(low: boolean, maxTexture: number) {
    const width = skyWidth(low, maxTexture)
    if (width === this.wanted) return
    this.wanted = width
    this.pending?.reset()
    this.pending = undefined
    this.load(width, ++this.request)
  }
  private load(width: number, serial: number) {
    const url = '/art/sky/' + this.image + (width === 8192 ? '-8k' : '-4k') + '.webp'
    const u = this.root.material.uniforms
    if (u.sky.value.name === url) return
    const ready = (map: THREE.Texture) => {
      if (this.request !== serial) {
        releaseSky(map)
        return
      }
      map.name = url
      map.colorSpace = THREE.SRGBColorSpace
      map.wrapS = THREE.RepeatWrapping
      map.wrapT = THREE.ClampToEdgeWrapping
      map.anisotropy = 4
      if (this.inPlay && map instanceof THREE.DataTexture) {
        this.pending = new SkyTransfer(map)
      } else this.show(map)
    }
    const fail = () => {
      if (serial === this.request && width === 8192) this.load(4096, serial)
    }
    if (typeof createImageBitmap !== 'function') {
      new THREE.TextureLoader().load(url, ready, undefined, fail)
      return
    }
    const manager = THREE.DefaultLoadingManager
    manager.itemStart(url)
    void fetch(url)
      .then(async (response) => {
        if (!response.ok) throw Error('Missing panorama')
        const blob = await response.blob()
        if (this.request !== serial) return
        if (typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined') {
          const map = await decodeSky(blob).catch(() => null)
          if (map) return ready(map)
        }
        const bitmap = await createImageBitmap(blob, {
          imageOrientation: 'flipY',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        })
        const map = new THREE.Texture(bitmap)
        map.needsUpdate = true
        ready(map)
      })
      .catch(fail)
      .finally(() => manager.itemEnd(url))
  }
  private show(map: THREE.Texture) {
    const u = this.root.material.uniforms
    releaseSky(u.sky.value)
    u.sky.value = map
    u.skyReady.value = true
  }
  // Limit the amount of data queued by one frame if a large sky finishes
  // downloading during play. Both the dome and its probe continue to use
  // the previous texture until all strips and mip levels are available.
  prepare(renderer: THREE.WebGLRenderer, playing: boolean) {
    this.inPlay = playing
    const transfer = this.pending
    if (transfer?.advance(renderer)) {
      this.pending = undefined
      this.show(transfer.map)
    }
  }
  inject(uniforms: Record<string, THREE.IUniform>) {
    const u = this.root.material.uniforms
    for (const key of [
      'sky',
      'skyReady',
      'skyPlacement',
      'skyZenith',
      'skyMist',
      'nightSky',
      'duskSky',
      'eclipseSky',
    ])
      uniforms[key] = u[key]
  }
  animate(camera: THREE.Camera) {
    this.root.position.copy(camera.position)
  }
  invalidate() {
    // The shared sampler lives inside shader uniforms, outside the ordinary
    // material texture traversal. Detach its old-context dispose listener
    // before Three restores WebGL. Keep the image for the next upload.
    this.root.material.uniforms.sky.value.dispose()
    this.pending?.reset()
  }
  dispose() {
    this.request++
    this.pending?.reset()
    this.pending = undefined
    releaseSky(this.root.material.uniforms.sky.value)
  }
}
