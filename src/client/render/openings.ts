import { Sconces, lantern, sconceMount } from './gpu/sconces.js'
import { WindowViews } from './gpu/glass.js'
import * as THREE from 'three'
import { Batch, hoop, transform, type V3 } from './shapes.js'
import { projected, swatch, roughness, material, type Finish } from './gpu/finishes.js'
import { panoramaShader, type Sky } from './sky.js'

const spring = 0.453,
  inside = 0.356,
  foot = -0.869
const halfPane = 0.3145
const fan = Array.from({ length: 9 }, (_, i) => {
  const a = (Math.PI * i) / 8
  return new THREE.Vector2(halfPane * Math.cos(a), spring + halfPane * Math.sin(a))
})
const aperture = [new THREE.Vector2(-halfPane, foot), new THREE.Vector2(halfPane, foot), ...fan]
const brass = '#bd9357',
  iron = '#443c38'
function profile(points: [number, number][], depth: number) {
  const path = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))
  return new THREE.ExtrudeGeometry(path, { depth, bevelEnabled: false, steps: 1 })
}
// An opening is recessed behind the outer rim. Stone and lead project only
// a few centimetres from the host wall. No change to the playable footprint.
function frame(low: boolean, door: boolean) {
  const stone = new Batch(),
    metal = new Batch(),
    surface = new Batch(),
    lights = new Batch()
  const rng = [0.99, 0.91, 1, 0.955, 1.025, 0.98, 0.94]
  const tint = (index: number) => new THREE.Color('#f1deb7').multiplyScalar(rng[index % rng.length])
  const voussoirs = low ? 7 : 13
  const corner = (r: number, a: number): [number, number] => [r * Math.cos(a), spring + r * Math.sin(a)]
  const strip = (
    batch: Batch,
    color: THREE.Color | number | string,
    left: number,
    right: number,
    inner: number,
    outer: number,
    z: number,
    depth: number,
  ) => {
    const block = profile(
      [corner(inner, left), corner(outer, left), corner(outer, right), corner(inner, right)],
      depth,
    )
    batch.add(block, color, transform([0, 0, z]), 0.25)
  }
  for (let i = 0; i < voussoirs; i++) {
    const a = (Math.PI * i) / voussoirs,
      b = (Math.PI * (i + 1)) / voussoirs
    const keystone = i === (voussoirs - 1) * 0.5
    strip(
      stone,
      tint(i),
      a + 0.0031,
      b - 0.0031,
      keystone ? 0.334 : inside,
      keystone ? 0.545 : 0.492,
      0.013,
      keystone ? 0.118 : 0.085,
    )
    if (!low) strip(stone, '#dec394', a, b, 0.481, 0.515, 0.019, 0.082)
    strip(metal, i % 4 ? '#4b4336' : '#6a5940', a, b, 0.307, 0.363, 0.006, 0.053)
  }
  for (const side of [-1, 1]) {
    const pieces = low ? 2 : 6
    const size = (spring - foot) / pieces
    for (let j = 0; j < pieces; j++) {
      stone.box(
        tint(j + (side + 1) * 2),
        [side * 0.425, foot + size * (j + 0.5), 0.052],
        [0.137, size - 0.0045, 0.093],
      )
    }
    stone.box('#d8bf92', [side * 0.494, (spring + foot) / 2, 0.054], [0.029, spring - foot, 0.094])
    if (!low) stone.box('#f9e6be', [side * 0.426, spring - 0.029, 0.07], [0.177, 0.058, 0.124])
    metal.box(iron, [side * 0.332, (spring + foot) / 2, 0.031], [0.056, spring - foot, 0.062])
    if (!low) metal.box(brass, [side * 0.341, (spring + foot) / 2, 0.066], [0.008, spring - foot, 0.018])
  }
  stone.box('#ac9474', [0, foot - 0.052, 0.076], [1.15, 0.095, 0.153])
  stone.box('#f9e5bd', [0, foot - 0.017, 0.08], [1.18, 0.049, 0.174])
  if (door) {
    const planks = low ? 6 : 12
    for (let j = 0; j < planks; j++) {
      const w = 0.63 / planks,
        x = (j + 0.5 - planks / 2) * w
      const height = spring - foot + Math.sqrt(0.32 ** 2 - x * x)
      surface.box(
        new THREE.Color('#965632').multiplyScalar(rng[j % 7]),
        [x, foot + height * 0.5, 0.017],
        [w - 0.0023, height, 0.023],
      )
    }
    metal.box('#372d24', [0, -0.051, 0.032], [0.011, 1.56, 0.018])
    for (const d of [-1, 1]) {
      if (low) {
        const x = d * sconceMount.x,
          { y, z } = sconceMount
        metal.box(iron, [x, y + 0.09, z * 0.5], [0.145, 0.049, 0.19])
        lights.box('#ffc264', [x, y, z], [0.114, 0.155, 0.114])
      } else {
        // Glazed copper sconces with a wall plate, vent hood and a warm core.
        const x = d * sconceMount.x,
          { y, z } = sconceMount
        metal.box(iron, [x, y + 0.09, 0.014], [0.081, 0.256, 0.046])
        metal.box(iron, [x, y + 0.171, z * 0.5], [0.023, 0.022, 0.198])
        metal.cylinder(brass, [x, y + 0.113, z], [0.169, 0.086, 0.169], 6, undefined, 0.24)
        metal.cylinder(brass, [x, y - 0.106, z], [0.12, 0.062, 0.12], 6, undefined, 1.21)
        metal.cylinder('#ecd4a2', [x, y + 0.16, z], [0.04, 0.041, 0.04], 8)
        lights.cylinder('#ffc264', [x, y, z], [0.112, 0.178, 0.112], 6, undefined, 1.14)
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3
          metal.cylinder(
            '#765638',
            [x + 0.06 * Math.sin(a), y, z + 0.06 * Math.cos(a)],
            [0.009, 0.184, 0.009],
            6,
          )
        }
      }
      for (const y of [-0.62, 0.169]) {
        metal.box('#45372e', [d * 0.206, y, 0.046], [0.246, 0.044, 0.023])
        if (!low)
          for (let k = 0; k < 3; k++)
            metal.cylinder('#d09e59', [d * (0.113 + k * 0.083), y, 0.061], [0.014, 0.015, 0.014], 7, [
              Math.PI / 2,
              0,
              0,
            ])
      }
      metal.add(hoop(0.092, 10), brass, transform([d * 0.053, -0.225, 0.068], [0.066, 0.094, 0.039]))
      metal.cylinder(brass, [d * 0.053, -0.187, 0.054], [0.029, 0.067, 0.029], 8, [Math.PI / 2, 0, 0])
    }
  } else {
    const rows = 4,
      cols = low ? 2 : 3,
      w = (2 * halfPane) / cols,
      h = (spring - foot) / rows
    for (let y = 0; y < rows; y++) {
      const height = foot + (y + 1) * h
      metal.box(iron, [0, height, 0.038], [0.656, y === rows - 1 ? 0.033 : 0.015, 0.045])
      if (!low) metal.box('#c89c64', [0, height + 0.006, 0.063], [0.651, 0.004, 0.007])
    }
    for (let x = 1; x < cols; x++) {
      const px = (x - cols / 2) * w
      metal.box('#554839', [px, (spring + foot) * 0.5, 0.042], [0.023, h * 4, 0.052])
      metal.box('#bd9c66', [px - 0.007, (spring + foot) * 0.5, 0.069], [0.005, h * 4, 0.009])
    }
    for (let j = 0; j + 1 < fan.length; j++) {
      const a = (Math.PI * j) / (fan.length - 1)
      if (j > 0 && (!low || j % 2 === 0))
        metal.box(
          brass,
          [0.159 * Math.cos(a), spring + 0.159 * Math.sin(a), 0.042],
          [0.321, 0.013, 0.028],
          [0, 0, a],
        )
    }
    metal.cylinder('#d2ae6c', [0, spring, 0.048], [0.102, 0.059, 0.102], 12, [Math.PI / 2, 0, 0])
  }
  return { stone, metal, surface, lights }
}

// The frame hardware is instanced. Bake the much simpler glass directly in
// world space like the surrounding stone. The shared edges then undergo the
// same projection in both renderers, including the reflection / portal views.
function panes(fixtures: Fixture[]) {
  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    colors: number[] = []
  const tint = new THREE.Color('#3a6376')
  const triangles = THREE.ShapeUtils.triangulateShape(aperture, [])
  const v = new THREE.Vector3()
  for (const { pose, front } of fixtures) {
    for (const triangle of triangles) {
      for (const index of triangle) {
        const { x, y } = aperture[index]
        v.set(x, y, 0).applyMatrix4(pose)
        positions.push(v.x, v.y, v.z)
        normals.push(front.x, front.y, front.z)
        uv.push(x / 0.8, y / 0.8)
        colors.push(tint.r, tint.g, tint.b)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  return g
}

function glazing(sky: Sky, low: boolean, views: WindowViews) {
  const { normal, pigment, orm } = swatch('pane')
  const m = roughness(
    new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 1,
      roughnessMap: orm,
      aoMap: orm,
      metalness: 0.11,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.8, 0.74),
      map: pigment,
      clearcoat: low ? 0 : 0.67,
      clearcoatRoughness: 0.16,
      ior: 1.52,
    }),
  )
  const previous = m.onBeforeCompile
  m.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    views.inject(shader)
    sky.inject(shader.uniforms)
    shader.vertexShader =
      'varying vec3 panePoint;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\npanePoint=vec3(uv*.8,0.);',
      )
    shader.fragmentShader =
      `${panoramaShader}
       varying vec3 panePoint;
    ` +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
       vec3 looking=normalize(vViewPosition);
       vec3 skyRay=inverseTransformDirection(reflect(-looking,normal),viewMatrix);
       vec3 image=landscapeColor(skyRay,2.33);
       // Rolled panes vary slightly in pitch, roughness and refraction.
       vec3 n=inverseTransformDirection(normal,viewMatrix);
       vec2 grid=(panePoint.xy-vec2(-.3145,-.869))*vec2(${low ? '3.18' : '4.77'},3.0257);
       vec2 tile=floor(grid), pixel=fwidth(grid);
       float detail=1.-smoothstep(.15,.63,max(pixel.x,pixel.y));
       vec2 tilt=vec2(.011*cos(dot(tile,vec2(1.39,14.))),-.014*sin(dot(tile,vec2(13.,2.47))));
       vec2 ripple=(vec2(dot(n,cross(paneFront,vec3(0.,1.,0.))),n.y)+detail*tilt)*vec2(.085,.25);
       float soften=clamp((roughnessFactor-.078)*14.,.36,3.);
       vec4 live=localReflection(glassView0,glassLens0,glassPlane0,glassFade0,ripple,soften);
       if(live.a==0.)live=localReflection(glassView1,glassLens1,glassPlane1,glassFade1,ripple,soften);
       image=mix(image,live.rgb,live.a);
       float cosine=clamp(dot(normal,looking),0.,1.);
       float f=.405+.545*pow(1.-cosine,4.);
       f*=clamp(1.07-.81*roughnessFactor,.61,1.);
       float border=smoothstep(.012,.121,.321-abs(panePoint.x))*smoothstep(-.875,-.711,panePoint.y);
       vec3 back=vec3(.002,.008,.017)+.119*diffuseColor.rgb;
       vec3 silver=mix(image,vec3(dot(image,vec3(.34,.52,.14))),.19)*vec3(.76,.97,1.04)*(.79+diffuseColor.rgb*.73);
       vec2 cell=fract(grid);
       vec2 margin=min(cell,1.-cell);
       float joint=min(margin.x,margin.y);
       float lead=smoothstep(.025,.153,joint);
       if(panePoint.y<.46){
          silver*=mix(.88,.58+.42*lead,detail);
          float bevel=(1.-smoothstep(.0,.015,abs(joint-.055)));
          silver+=vec3(.39,.48,.51)*bevel*detail*smoothstep(.22,.82,cell.x+.43*cell.y);
       }
       // The high fanlight catches grazing light above the divide.
       silver*=.93+.26*smoothstep(-.83,.81,panePoint.y);
       outgoingLight=outgoingLight*.275+mix(back,silver,f)*(.68+border*.62);
       // This reflection already contains the whole scene. Do not mix
       // a second noisy reflection into it during the indirect pass.
       roughnessFactor=mix(roughnessFactor,.96,live.a);
       #include <opaque_fragment>
    `,
      )
  }
  m.name = 'Hand-set glass'
  return m
}
interface Fixture {
  pose: THREE.Matrix4
  center: THREE.Vector3
  front: THREE.Vector3
  size: number
}
interface Row {
  instances: THREE.InstancedMesh[]
  fixtures: Fixture[]
}
function row(): Row {
  return { instances: [], fixtures: [] }
}
export class Openings {
  readonly sconces = new Sconces()
  readonly views = new WindowViews()
  private panes = row()
  private doors = row()
  private frustum = new THREE.Frustum()
  private projection = new THREE.Matrix4()
  private eye = new THREE.Vector3()
  window(base: THREE.Matrix4, at: V3, w: number) {
    this.place(base, at, w, false)
    return aperture.map(({ x, y }) => new THREE.Vector2(at[0] + x * w, at[1] + y * w))
  }
  door(base: THREE.Matrix4, at: V3, w: number) {
    this.place(base, at, w, true)
  }
  private place(base: THREE.Matrix4, at: V3, w: number, door: boolean) {
    const pose = base.clone().multiply(transform(at, [w, door ? 0.722 * w : w, Math.min(3.6, w)]))
    const center = new THREE.Vector3().setFromMatrixPosition(pose)
    const front = new THREE.Vector3(0, 0, 1).transformDirection(pose)
    if (!door) this.views.register(center, front, w)
    else this.sconces.register(pose, front)
    const unit = door ? this.doors : this.panes
    unit.fixtures.push({ pose, center, front, size: 1.29 * w })
  }
  add(root: THREE.Group, sky: Sky, low: boolean) {
    for (const row of [this.panes, this.doors]) {
      if (!row.fixtures.length) continue
      const door = row === this.doors
      const { stone, metal, surface, lights } = frame(low, door)
      const add = (batch: Batch, type: Finish) => {
        const mat = low ? new THREE.MeshLambertMaterial({ vertexColors: true }) : material(type)
        if (
          batch === lights &&
          (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshLambertMaterial)
        )
          lantern(mat)
        const geometry = batch.mesh(mat).geometry
        projected(geometry, type, type === 'oak' ? 0.44 : 0.8)
        const group = new THREE.InstancedMesh(geometry, mat, row.fixtures.length)
        group.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        group.name = door ? 'Oak gate · ' + type : 'Arched window · ' + type
        group.receiveShadow = true
        group.castShadow = !low && type === 'sandstone'
        group.frustumCulled = false
        group.count = 0
        root.add(group)
        row.instances.push(group)
      }
      add(stone, 'sandstone')
      add(metal, 'bronze')
      if (door) add(surface, 'oak')
      else {
        const mesh = new THREE.Mesh(panes(row.fixtures), glazing(sky, low, this.views))
        mesh.name = 'Arched window · pane'
        mesh.castShadow = mesh.receiveShadow = true
        mesh.userData.trace = 'glass'
        root.add(mesh)
      }
      if (lights.count) add(lights, 'bronze')
    }
  }
  update(camera: THREE.PerspectiveCamera) {
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    const eye = camera.position
    for (const group of [this.panes, this.doors]) {
      let count = 0
      for (const f of group.fixtures) {
        if (this.eye.subVectors(eye, f.center).dot(f.front) < -0.32) continue
        if (this.frustum.planes.some((p) => p.distanceToPoint(f.center) < -f.size)) continue
        for (const mesh of group.instances) mesh.setMatrixAt(count, f.pose)
        count++
      }
      for (const mesh of group.instances) {
        mesh.count = count
        mesh.instanceMatrix.needsUpdate = true
      }
    }
  }
}
