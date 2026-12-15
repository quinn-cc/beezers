import * as THREE from 'three'
import type { Layout } from '../../../shared/content.js'
import { cast } from '../../../shared/geometry.js'
import type { RenderPlan } from './profile.js'

interface Surface {
  normal: THREE.Vector3
  right: THREE.Vector3
  plane: number
  left: number
  rightEdge: number
  bottom: number
  top: number
  priority: number
  nearest: number
}
interface Aperture {
  at: THREE.Vector3
  size: number
  face: Surface
}
const up = new THREE.Vector3(0, 1, 0)
const scratch = new THREE.Vector3()

// Place the eye behind a vertical facade. The near plane passes through
// the visible window rectangle. This off-axis frustum clips the host wall
// and spends all of its pixels on the view available through the glass.
export function mirrorCamera(
  camera: THREE.PerspectiveCamera,
  eye: THREE.Vector3,
  face: Pick<Surface, 'normal' | 'right' | 'plane' | 'left' | 'rightEdge' | 'bottom' | 'top'>,
) {
  const distance = eye.dot(face.normal) - face.plane
  camera.position.copy(eye).addScaledVector(face.normal, -2 * distance)
  camera.lookAt(scratch.copy(camera.position).add(face.normal))
  camera.updateMatrixWorld()
  const x = eye.dot(face.right)
  const ratio = (distance + 0.11) / distance
  camera.near = distance + 0.11
  camera.far = 1250
  camera.projectionMatrix.makePerspective(
    (face.left - x) * ratio,
    (face.rightEdge - x) * ratio,
    (face.top - eye.y) * ratio,
    (face.bottom - eye.y) * ratio,
    camera.near,
    camera.far,
  )
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
}
const windowShader = `
  uniform sampler2D glassView0,glassView1;
  uniform mat4 glassLens0,glassLens1;
  uniform vec4 glassPlane0,glassPlane1;
  uniform float glassFade0,glassFade1;
  varying vec3 paneWorld,paneFront;
  vec4 localReflection(sampler2D image,mat4 lens,vec4 wall,float fade,vec2 offset,float blur){
     if(fade<=.001||dot(wall.xyz,paneFront)<.995||abs(dot(wall,vec4(paneWorld,1.)))>.24)return vec4(0.);
     vec4 clip=lens*vec4(paneWorld,1.);
     vec2 st=clip.xy/clip.w*.5+.5+offset;
     float pad=min(min(st.x,st.y),min(1.-st.x,1.-st.y));
     if(pad<0.)return vec4(0.);
     vec2 r=blur/vec2(textureSize(image,0));
     vec3 a=texture2D(image,st+vec2(.28,.68)*r).rgb+texture2D(image,st-vec2(.28,.68)*r).rgb;
     vec3 b=texture2D(image,st+vec2(.68,-.28)*r).rgb+texture2D(image,st-vec2(.68,-.28)*r).rgb;
     return vec4((a+b)*.25,fade*smoothstep(.0,.038,pad));
  }
`
class Mirror {
  target?: THREE.WebGLRenderTarget
  eye = new THREE.PerspectiveCamera()
  texture = { value: null as THREE.Texture | null }
  plane = { value: new THREE.Vector4() }
  lens = { value: new THREE.Matrix4() }
  fade = { value: 0 }
  constructor(readonly index: number) {}
  attach(shader: THREE.WebGLProgramParametersWithUniforms) {
    const u = shader.uniforms,
      i = this.index
    u['glassView' + i] = this.texture
    u['glassLens' + i] = this.lens
    u['glassFade' + i] = this.fade
    u['glassPlane' + i] = this.plane
  }
  prepare(ultra: boolean) {
    const w = this.index === 0 ? (ultra ? 1024 : 640) : 512
    const h = this.index === 0 ? (ultra ? 640 : 432) : 336
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true })
      this.target.texture.name = 'Window reflection ' + this.index
    }
    this.target.setSize(w, h)
    return this.target
  }
  clear() {
    this.fade.value = 0
    this.texture.value = null
  }
  dispose() {
    this.clear()
    this.target?.dispose()
    this.target = undefined
  }
}
export class WindowViews {
  private apertures: Aperture[] = []
  private faces: Surface[] = []
  private mirrors = [new Mirror(0), new Mirror(1)]
  private frustum = new THREE.Frustum()
  private projection = new THREE.Matrix4()
  private last?: Surface
  register(center: THREE.Vector3, front: THREE.Vector3, w: number) {
    const plane = center.dot(front) + 0.022 * Math.min(3.6, w)
    let face = this.faces.find((q) => q.normal.dot(front) > 0.99999 && Math.abs(q.plane - plane) < 0.14)
    if (!face) {
      face = {
        normal: front,
        right: new THREE.Vector3().crossVectors(front, up).normalize(),
        plane,
        priority: 0,
        nearest: 0,
        left: 0,
        rightEdge: 0,
        bottom: 0,
        top: 0,
      }
      this.faces.push(face)
    }
    this.apertures.push({ at: center, size: w, face })
  }
  inject(shader: THREE.WebGLProgramParametersWithUniforms) {
    for (const m of this.mirrors) m.attach(shader)
    shader.vertexShader =
      'varying vec3 paneWorld,paneFront;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      mat4 paneTransform=modelMatrix*instanceMatrix;
      paneWorld=(paneTransform*vec4(position,1.)).xyz;
      paneFront=normalize(paneTransform[2].xyz);
    `,
      )
    shader.fragmentShader = windowShader + shader.fragmentShader
  }
  private choose(camera: THREE.PerspectiveCamera, layout: Layout, limit: number) {
    const eye = camera.position
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    for (const face of this.faces) {
      face.priority = 0
      face.left = face.bottom = face.nearest = Infinity
      face.rightEdge = face.top = -Infinity
    }
    for (const { at, size: w, face } of this.apertures) {
      const dist = eye.distanceToSquared(at)
      if (dist > limit * limit) continue
      const depth = eye.dot(face.normal) - face.plane
      if (depth < 0.38 || this.frustum.planes.some((p) => p.distanceToPoint(at) < -1.05 * w)) continue
      if (cast(layout, eye, scratch.copy(at).addScaledVector(face.normal, 0.25), 0.01)) continue
      face.priority += (w * w * depth) / Math.pow(dist, 1.5)
      face.nearest = Math.min(face.nearest, dist)
      const x = face.right.dot(at)
      face.left = Math.min(face.left, x - 0.49 * w)
      face.rightEdge = Math.max(face.rightEdge, x + 0.49 * w)
      face.top = Math.max(face.top, at.y + 1.02 * w)
      face.bottom = Math.min(face.bottom, at.y - 1.08 * w)
    }
    if (this.last) this.last.priority *= 1.14
    const active = this.faces.filter((f) => f.priority > 0.0022).sort((a, b) => b.priority - a.priority)
    this.last = active[0]
    return active
  }
  draw(
    renderer: THREE.WebGLRenderer,
    camera: THREE.PerspectiveCamera,
    plan: RenderPlan,
    layout: Layout,
    draw: (eye: THREE.PerspectiveCamera) => void,
  ) {
    // Null both textures before rendering reflected windows. No recursive
    // mirrors, stale attachment sampling, or extra shadow-map redraws.
    for (const m of this.mirrors) m.clear()
    if (!plan.hdr || !plan.high) {
      for (const m of this.mirrors) m.dispose()
      return 0
    }
    const limit = plan.ultra ? 87 : 63
    const faces = this.choose(camera, layout, limit)
    if (!faces.length) return 0
    const shadow = renderer.shadowMap,
      auto = shadow.autoUpdate,
      update = shadow.needsUpdate
    const prior = renderer.getRenderTarget()
    const count = plan.ultra && faces.length > 1 && faces[1].priority > 0.023 ? 2 : 1
    try {
      shadow.autoUpdate = shadow.needsUpdate = false
      for (let i = 0; i < count; i++) {
        const m = this.mirrors[i],
          f = faces[i]
        mirrorCamera(m.eye, camera.position, f)
        m.plane.value.set(f.normal.x, f.normal.y, f.normal.z, -f.plane)
        m.lens.value.multiplyMatrices(m.eye.projectionMatrix, m.eye.matrixWorldInverse)
        renderer.setRenderTarget(m.prepare(plan.ultra))
        draw(m.eye)
      }
    } finally {
      renderer.setRenderTarget(prior)
      shadow.autoUpdate = auto
      shadow.needsUpdate = update
    }
    for (let i = 0; i < count; i++) {
      const m = this.mirrors[i],
        f = faces[i]
      m.fade.value =
        THREE.MathUtils.smoothstep(f.priority, i ? 0.023 : 0.0022, i ? 0.038 : 0.009) *
        (1 - THREE.MathUtils.smoothstep(Math.sqrt(f.nearest), limit * 0.72, limit))
      m.texture.value = m.target!.texture
    }
    return count
  }
  dispose() {
    for (const m of this.mirrors) m.dispose()
  }
}
