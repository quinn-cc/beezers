import * as THREE from 'three'
import type { Pilot } from '../../../shared/types.js'

// Keep only the previous camera transform. Reconstruct the displacement
// of the current surface with depth, without sampling any older image.
export class CameraShutter {
  readonly uniforms = {
    previousClip: { value: new THREE.Matrix4() },
    shutter: { value: 0 },
  }
  private readonly previous = new THREE.Matrix4()
  private readonly projection = new THREE.Matrix4()
  private readonly position = new THREE.Vector3()
  private readonly rotation = new THREE.Quaternion()
  private owner?: string
  private gate = 0

  update(camera: THREE.PerspectiveCamera, viewer: Pilot, dt: number, strength: number) {
    this.uniforms.shutter.value = 0
    if (!(strength > 0) || viewer.hp <= 0) {
      this.owner = undefined
      return
    }
    const distance = this.position.distanceToSquared(camera.position)
    const alignment = Math.abs(this.rotation.dot(camera.quaternion))
    const moving = !!(viewer.vx || viewer.vy || viewer.vz || viewer.spin)
    if (
      moving &&
      viewer.id === this.owner &&
      dt > 0 &&
      dt <= 0.075 &&
      viewer.gateCd <= this.gate &&
      distance < 25 &&
      alignment > 0.985 &&
      (distance > 1e-9 || alignment < 1 - 1e-10) &&
      this.projection.equals(camera.projectionMatrix)
    ) {
      this.uniforms.previousClip.value
        .multiplyMatrices(this.previous, camera.matrixWorld)
        .multiply(camera.projectionMatrixInverse)
      // Maximum 1/60 s exposure at full strength. Shorten on faster
      // displays and avoid extra blur when the browser misses a frame.
      this.uniforms.shutter.value = Math.min(1, 1 / (60 * dt)) * strength
    }
    this.owner = viewer.id
    this.gate = viewer.gateCd
    this.position.copy(camera.position)
    this.rotation.copy(camera.quaternion)
    this.projection.copy(camera.projectionMatrix)
    this.previous.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  }
}

export const cameraMotion = `
  uniform mat4 previousClip;
  uniform float shutter;
  vec3 exposeMotion(vec3 value,vec2 uv) {
    float z=textureLod(sceneDepth,uv,0.).x;
    vec4 previous=previousClip*vec4(uv*2.-1.,z*2.-1.,1.);
    if(previous.w<=0.)return value;
    vec2 size=vec2(textureSize(picture,0));
    vec2 offset=(uv-(.5+.5*previous.xy/previous.w))*size*(.36*shutter);
    float speed=length(offset);
    if(speed<.12)return value;
    // Limit the spread to about one pixel at 1080p. The two samples
    // straddle the current instant, so the image doesn't trail the aim.
    float limit=clamp(size.y*.0011,.72,1.85);
    vec2 tap=offset*(min(1.,limit/speed)/size);
    float front=textureLod(sceneDepth,uv+tap,0.).x;
    float back=textureLod(sceneDepth,uv-tap,0.).x;
    float gap=max(abs(z-front),abs(z-back))/max(1.-z+range.x/range.y,1.e-6);
    float weight=.52*smoothstep(.12,.52,speed)*(1.-smoothstep(.018,.065,gap));
    // Protect hot cores and luminous effects from bleeding into the scene.
    vec3 a=textureLod(picture,uv+tap,0.).rgb;
    vec3 b=textureLod(picture,uv-tap,0.).rgb;
    weight*=1.-smoothstep(1.5,4.,max(luma(value),max(luma(a),luma(b))));
    return mix(value,(a+b)*.5,weight);
  }
`
