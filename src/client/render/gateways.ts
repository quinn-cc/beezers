import * as T from 'three'
import type { Gate, Layout } from '../../shared/content.js'
import { cast, DEG, gateLink, local, world } from '../../shared/geometry.js'
import { gateHeight, gateSide, halfGate } from '../../shared/layout.js'
import { GATE_RADIUS } from '../../shared/types.js'
import { gateLens } from './gpu/gate-lens.js'
import type { RenderPlan } from './gpu/profile.js'

// The native atlas has four tiles. Reuse the same visibility policy on both
// renderers. More distant apertures keep the animated membrane.
export const gateSlots = 4

export function gateFrame(gate: Gate) {
  const rectangular = !!(gate.halfWidth || gate.height || gate.floor)
  const half = rectangular ? halfGate(gate) : GATE_RADIUS + 0.19
  const rise = rectangular ? gateHeight(gate) / 2 : half
  const center = rectangular ? rise : 2.52
  return { half, rise, center, rectangular }
}

export class ExitView {
  readonly eye = new T.PerspectiveCamera()
  readonly frustum = new T.Frustum()
  readonly clip = new T.Matrix4()
  readonly invClip = new T.Matrix4()
  readonly shape
  constructor(
    readonly entry: Gate,
    readonly exit: Gate,
  ) {
    this.shape = gateFrame(entry)
  }
  // Project the actual four corners of the exit, off-axis. The near
  // clipping plane runs just beyond the portal, even at a glancing angle.
  project(viewer: T.Vector3, far: number) {
    const {
      eye,
      entry,
      exit,
      shape: { half, rise, center },
    } = this
    const v = local(viewer, entry)
    const side = v.z > 0 ? 1 : -1
    if (Math.abs(v.z) < 0.012 || (entry.entry && gateSide(entry.entry) !== side)) return 0
    const { out, sx, sy } = gateLink(entry, exit, side)
    const scale = Math.abs(sx)
    const distance = Math.abs(v.z) * scale
    const at = world(v.x * sx, -out * distance, exit)
    const y = (viewer.y - (entry.floor ?? 0)) * sy
    eye.position.set(at.x, (exit.floor ?? 0) + y, at.z)
    eye.rotation.set(0, -exit.yaw * DEG + (out > 0 ? Math.PI : 0), 0)
    eye.near = distance + 0.025
    eye.far = distance + far
    const r = eye.near / distance
    const x = -out * v.x * sx
    eye.projectionMatrix.makePerspective(
      (-half * scale - x) * r,
      (half * scale - x) * r,
      ((center + rise) * sy - y) * r,
      ((center - rise) * sy - y) * r,
      eye.near,
      eye.far,
    )
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()
    eye.updateMatrixWorld()
    this.clip.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse)
    this.invClip.copy(this.clip).invert()
    this.frustum.setFromProjectionMatrix(this.clip)
    return side
  }
}

class Aperture extends ExitView {
  readonly state = new T.Vector4()
  readonly sampler: { value: T.Texture | null } = { value: null }
  readonly mesh
  readonly right
  readonly normal
  pixels = 0
  priority = 0
  constructor(entry: Gate, exit: Gate, color: string) {
    super(entry, exit)
    const { half, center, rise, rectangular } = this.shape
    const mat = new T.ShaderMaterial({
      name: 'Linked gateway',
      side: T.DoubleSide,
      uniforms: { uGate: { value: this.state }, uView: this.sampler, uTint: { value: new T.Color(color) } },
      vertexShader: `varying vec2 st;
        void main(){st=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 st;
        uniform sampler2D uView;
        uniform vec4 uGate;
        uniform vec3 uTint;
        vec3 getGate(vec2 uv,float tile){return texture2D(uView,clamp(uv,.001,.999)).rgb;}
        ${gateLens}
        void main(){
          gl_FragColor=vec4(gateColor(st,uGate,uTint),1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    })
    const mesh = (this.mesh = new T.Mesh(
      rectangular ? new T.PlaneGeometry(2 * half, 2 * rise) : new T.CircleGeometry(half, 72),
      mat,
    ))
    mesh.name = 'Teleporter'
    mesh.rotation.y = -entry.yaw * DEG
    mesh.position.set(entry.at[0], (entry.floor ?? 0) + center, entry.at[1])
    this.right = new T.Vector3(half, 0, 0).applyQuaternion(mesh.quaternion)
    this.normal = new T.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion)
    this.state.z = Number(rectangular)
  }
}

const scratch = new T.Vector3()
const points = [
  [0, 0],
  [-0.78, 0.48],
  [0.78, 0.48],
  [-0.78, -0.48],
  [0.78, -0.48],
] as const
function obscured(surface: Aperture, viewer: T.Vector3, map: Layout) {
  const pos = surface.mesh.position
  for (const [x, y] of points) {
    scratch.copy(pos).addScaledVector(surface.right, x)
    scratch.y += y * surface.shape.rise
    if (!cast(map, viewer, scratch, 0.01)) return false
  }
  return true
}
class Slot {
  target?: T.WebGLRenderTarget
  prepare(pixels: number, plan: RenderPlan) {
    const max = plan.low ? 256 : plan.ultra ? 1024 : plan.high ? 768 : 512
    const type = plan.hdr ? T.HalfFloatType : T.UnsignedByteType
    const size = Math.min(max, Math.max(96, 2 ** Math.ceil(Math.log2(pixels))))
    // Keep a high-water mark per slot. Driving across a threshold must
    // never thrash GPU allocations.
    if (!this.target || this.target.texture.type !== type) {
      this.target?.dispose()
      this.target = new T.WebGLRenderTarget(size, size, { type, depthBuffer: true })
    } else if (this.target.width < size) this.target.setSize(size, size)
    return this.target
  }
}

export class GateViews {
  private readonly all: Aperture[] = []
  private readonly slots = Array.from({ length: gateSlots }, () => new Slot())
  private readonly frustum = new T.Frustum()
  private readonly projection = new T.Matrix4()
  readonly active: Aperture[] = []
  add(entry: Gate, exit: Gate, tint: string) {
    const surface = new Aperture(entry, exit, tint)
    this.all.push(surface)
    return surface.mesh
  }
  update(camera: T.PerspectiveCamera, height: number, time: number, map: Layout) {
    const active = this.active
    active.length = 0
    const viewer = camera.position
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    const focal = height * camera.projectionMatrix.elements[5] * 0.5
    for (const surface of this.all) {
      const { state, mesh, shape, right, normal } = surface
      const pos = mesh.position,
        last = state.x
      state.x = 0
      state.w = time
      surface.sampler.value = null
      if (
        this.frustum.planes.some(
          (p) => p.distanceToPoint(pos) < -Math.abs(p.normal.dot(right)) - Math.abs(p.normal.y) * shape.rise,
        )
      )
        continue
      const dist = Math.max(0.01, viewer.distanceTo(pos))
      const facing = Math.abs(scratch.subVectors(viewer, pos).dot(normal)) / dist
      const pixels = (2 * Math.max(shape.half, shape.rise) * focal) / dist
      if (pixels < 5 || pixels * facing < 1.25) continue
      state.y = surface.project(viewer, camera.far)
      if (!state.y || (dist > shape.half * 2 && obscured(surface, viewer, map))) continue
      surface.pixels = pixels
      surface.priority = pixels * pixels * facing * (last ? 1.1 : 1)
      active.push(surface)
    }
    active.sort((a, b) => b.priority - a.priority)
    if (active.length > gateSlots) active.length = gateSlots
    for (let i = 0; i < active.length; i++) active[i].state.x = i + 1
  }
  draw(renderer: T.WebGLRenderer, plan: RenderPlan, draw: (eye: T.PerspectiveCamera) => void) {
    if (!this.active.length) return
    const shadow = renderer.shadowMap,
      auto = shadow.autoUpdate,
      update = shadow.needsUpdate
    const prior = renderer.getRenderTarget(),
      xr = renderer.xr.enabled
    try {
      shadow.autoUpdate = shadow.needsUpdate = renderer.xr.enabled = false
      // Do not recursively render other portals or sample a bound attachment.
      for (const surface of this.all) surface.mesh.visible = false
      for (let i = 0; i < this.active.length; i++) {
        const surface = this.active[i]
        const target = this.slots[i].prepare(surface.pixels, plan)
        renderer.setRenderTarget(target)
        draw(surface.eye)
        surface.sampler.value = target.texture
      }
    } finally {
      renderer.setRenderTarget(prior)
      for (const surface of this.all) surface.mesh.visible = true
      shadow.autoUpdate = auto
      shadow.needsUpdate = update
      renderer.xr.enabled = xr
    }
  }
  dispose() {
    for (const surface of this.all) surface.sampler.value = null
    for (const slot of this.slots) {
      slot.target?.dispose()
      slot.target = undefined
    }
  }
}
