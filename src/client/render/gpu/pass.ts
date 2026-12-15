import * as THREE from 'three'

// One oversized triangle avoids interpolation seams on post effects.
const geometry = new THREE.BufferGeometry()
geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
const camera = new THREE.Camera()
export type Bindings = Record<string, THREE.IUniform>
export class ScreenPass {
  readonly material: THREE.ShaderMaterial
  private mesh: THREE.Mesh
  constructor(
    name: string,
    fragmentShader: string,
    uniforms: Bindings,
    defines: Record<string, number> = {},
  ) {
    this.material = new THREE.ShaderMaterial({
      name,
      uniforms,
      defines,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      vertexShader: `varying vec2 texCoord;
        void main(){
          texCoord=position.xy*.5+.5;
          gl_Position=vec4(position.xy,0.,1.);
        }`,
      fragmentShader: 'varying vec2 texCoord;\n' + fragmentShader,
    })
    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
  }
  draw(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null) {
    renderer.setRenderTarget(target)
    renderer.render(this.mesh, camera)
  }
  dispose() {
    this.material.dispose()
  }
}
