import * as THREE from 'three'
import { TriangleAtlas, maxReflectedTanks } from '../../src/client/render/gpu/bvh.js'
import { ScreenPass } from '../../src/client/render/gpu/pass.js'
import { rayQueries } from '../../src/client/render/gpu/rays.js'

// No screen color or depth input is bound. The camera convention faces -Z.
// A rear (+Z) ray must hit the box even though it could never be rasterized.
export function rayProof(renderer: THREE.WebGLRenderer) {
  const group = new THREE.Group()
  const material = new THREE.MeshBasicMaterial()
  const box = new THREE.BoxGeometry(2, 2, 2)
  for (const z of [12, 6]) {
    const cube = new THREE.Mesh(box, material)
    cube.position.set(0, 0, z)
    cube.userData.trace = true
    group.add(cube)
  }
  const model = new THREE.Mesh(box, material)
  model.userData.trace = true
  const tree = new TriangleAtlas()
  const fixed = tree.add(group),
    moving = tree.add(model, true),
    texture = tree.texture()
  const inverseModel = Array.from({ length: maxReflectedTanks }, () =>
    new THREE.Matrix4().makeTranslation(-5, 0, 0),
  )
  const modelPaint = Array.from({ length: maxReflectedTanks }, () => new THREE.Vector4(1, 0, 0, moving.root))
  const test = new ScreenPass(
    'Ray test',
    rayQueries +
      `
   void main(){
      int i=int(gl_FragCoord.x);
      vec3 origin=vec3(.16,.11,0.);
      vec3 direction=vec3(0.,0.,1.);
      if(i==1)direction=-direction;
      if(i==2)direction=vec3(1.,0.,0.);
      if(i==3)origin.z=8.;
      if(i==4)origin.x=2.;
      if(i==5)origin.z=6.;
      Hit hit=traceScene(origin,direction,i==6?2.:20.);
      gl_FragColor=vec4(hit.distanceAlong*.05,abs(hit.normal.z),abs(hit.normal.x),1.);
   }`,
    {
      triangles: { value: texture },
      worldEnd: { value: fixed.end },
      instanceCount: { value: 1 },
      inverseModel: { value: inverseModel },
      modelPaint: { value: modelPaint },
      modelBounds: {
        value: Array.from({ length: maxReflectedTanks }, () => new THREE.Vector4(5, 0, 0, 3.01)),
      },
    },
  )
  const rt = new THREE.WebGLRenderTarget(7, 1, { depthBuffer: false })
  try {
    test.draw(renderer, rt)
    const result = new Uint8Array(28)
    renderer.readRenderTargetPixels(rt, 0, 0, 7, 1, result)
    const expected = [5, 20, 3.84, 3, 20, 1, 2]
    const found = expected.map((_, i) => +((result[4 * i] * 20) / 255).toFixed(2))
    if (
      found.some((v, i) => Math.abs(v - expected[i]) > 0.05) ||
      result[1] !== 255 ||
      result[10] !== 255 ||
      result[5] !== 0
    )
      throw Error('Triangle hit or normal mismatch. Distances were ' + found.join(', '))
    return found
  } finally {
    renderer.setRenderTarget(null)
    rt.dispose()
    test.dispose()
    texture.dispose()
    box.dispose()
    material.dispose()
  }
}
