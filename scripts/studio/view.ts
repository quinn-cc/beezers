import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

function verifyClip(root: THREE.Object3D, clip: THREE.AnimationClip) {
  const mixer = new THREE.AnimationMixer(root)
  const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  mixer.setTime(0)
  const objects: THREE.Object3D[] = []
  root.traverse((node) => objects.push(node))
  const pose = objects.map((node) => ({
    position: node.position.clone(),
    quaternion: node.quaternion.clone(),
    scale: node.scale.clone(),
    weights: node instanceof THREE.Mesh ? node.morphTargetInfluences?.slice() : undefined,
  }))
  const animated = new Set<number>(),
    translated = new Set<number>(),
    morphed = new Set<number>()
  let maxSeam = 0
  for (const time of [0.43, 1.11, 2.065, 3.77, clip.duration]) {
    mixer.setTime(time)
    objects.forEach((node, i) => {
      const initial = pose[i]
      const travel = node.position.distanceTo(initial.position)
      const angle = 1 - Math.abs(node.quaternion.dot(initial.quaternion))
      const size = node.scale.distanceTo(initial.scale)
      let cloth = 0
      if (node instanceof THREE.Mesh && initial.weights && node.morphTargetInfluences) {
        for (const [j, w] of initial.weights.entries())
          cloth = Math.max(cloth, Math.abs(w - node.morphTargetInfluences[j]))
      }
      const change = Math.max(travel, angle, size, cloth)
      if (!Number.isFinite(change)) throw new Error('Non-finite pose in ' + clip.name)
      if (change > 1e-7) animated.add(i)
      if (travel > 0.03) translated.add(i)
      if (cloth > 0.05) morphed.add(i)
      if (time === clip.duration) maxSeam = Math.max(maxSeam, change)
    })
  }
  mixer.stopAllAction()
  mixer.uncacheRoot(root)
  return {
    name: clip.name,
    seconds: clip.duration,
    moving: animated.size,
    translated: translated.size,
    cloth: morphed.size,
    maxSeam,
  }
}

// This viewer only sees the .glb. It does not import the game or its blueprints.
export async function preview(url: string) {
  const { scene: root, animations } = await new GLTFLoader().loadAsync(url)
  const clips = animations.map((clip) => verifyClip(root, clip))
  const scene = new THREE.Scene()
  scene.add(root)
  const bounds = new THREE.Box3().setFromObject(root)
  const center = bounds.getCenter(new THREE.Vector3())
  const camera = new THREE.PerspectiveCamera(31, 1.33, 0.1, 1000)
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(960, 720)
  document.body.style.margin = '0'
  document.body.appendChild(renderer.domElement)
  scene.background = new THREE.Color(0x365054)
  const sun = new THREE.DirectionalLight(0xfff6cf, 2.55)
  sun.position.set(6, 9, -4)
  const edge = new THREE.DirectionalLight(0xd2f6ff, 1.85)
  edge.position.set(-5, 2, 6)
  scene.add(new THREE.HemisphereLight(0xe6f4ff, 0xebc68c, 1.63), sun, edge)
  const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius
  camera.position.copy(center).addScaledVector(new THREE.Vector3(0.95, 0.45, -1).normalize(), radius * 3.18)
  camera.lookAt(center)
  // Wait for all material variants, including the vertex-colour batch used for the hull.
  await renderer.compileAsync(scene, camera)
  renderer.render(scene, camera)
  await new Promise(requestAnimationFrame)
  renderer.render(scene, camera)
  // Verify the actual frame that is saved. A partial render can still have a valid GLB
  // and a full triangle count if a shader failed or the compositor has not caught up.
  const canvas = renderer.domElement
  const gl = renderer.getContext()
  const pixels = new Uint8Array(canvas.width * canvas.height * 4)
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('GLB preview failed in WebGL')
  let visible = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (
      Math.abs(pixels[i] - pixels[0]) +
        Math.abs(pixels[i + 1] - pixels[1]) +
        Math.abs(pixels[i + 2] - pixels[2]) >
      12
    )
      visible++
  }
  const coverage = visible / (canvas.width * canvas.height)
  const png = canvas.toDataURL('image/png').split(',')[1]
  let count = 0
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) count++
  })
  return {
    clips,
    coverage,
    png,
    count,
    radius,
    dimensions: new THREE.Box3().setFromObject(root, true).getSize(new THREE.Vector3()).toArray(),
    children: root.children.map((c) => c.name),
    triangles: renderer.info.render.triangles,
  }
}
