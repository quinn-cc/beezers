import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { inflateSync } from 'fflate'

export interface DisplayModel {
  model: string
  number: string
  team: string
  color: string
  summary: string
  file: string
  payload: string
  triangles: number
}

const element = (id: string) => document.getElementById(id)!
async function hangar() {
  const models: DisplayModel[] = JSON.parse(element('assets').textContent!)
  const view = element('viewport'),
    nav = element('fleet')
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  view.appendChild(renderer.domElement)
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(31, 1, 0.1, 200)
  const orbit = new OrbitControls(camera, renderer.domElement)
  orbit.enableDamping = true
  orbit.enablePan = false
  orbit.minPolarAngle = 0.125
  orbit.maxPolarAngle = Math.PI * 0.499
  const key = new THREE.DirectionalLight(0xfff0ce, 2.85)
  key.position.set(4, 8, -5)
  key.castShadow = true
  Object.assign(key.shadow.camera, { left: -6, right: 6, bottom: -6, top: 6, near: 0.5, far: 20 })
  key.shadow.mapSize.setScalar(2048)
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.normalBias = 0.01
  key.shadow.bias = -0.00032
  const rim = new THREE.DirectionalLight(0xcde8fb, 2.46)
  rim.position.set(-2, 6, 4)
  const fill = new THREE.DirectionalLight(0xe5f1ff, 0.7)
  fill.position.set(-3, 1, -4)
  scene.add(key, rim, fill, new THREE.HemisphereLight(0xe6f4ff, 0xeec389, 1.49))
  const platform = new THREE.Group()
  scene.add(platform)
  function layer(radius: number, top: number, depth: number, color: string) {
    const disk = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, depth, 96),
      new THREE.MeshStandardMaterial({ color, roughness: 0.69, metalness: 0.1 }),
    )
    disk.receiveShadow = true
    disk.position.y = top - depth / 2
    platform.add(disk)
    return disk
  }
  layer(3.92, -0.03, 0.21, '#1a3637')
  const stripe = layer(3.961, -0.04, 0.071, '#df5143')
  layer(3.95, 0, 0.056, '#869892')
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(3.56, 3.601, 96),
    new THREE.MeshBasicMaterial({ color: 0x344844 }),
  )
  ring.rotation.x = -Math.PI / 2
  ring.position.y = 0.002
  platform.add(ring)
  const ticks = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.052, 0.009, 0.19),
    new THREE.MeshPhongMaterial({ color: 0xe5c184 }),
    56,
  )
  for (let i = 0; i < ticks.count; i++) {
    const theta = (i * Math.PI * 2) / ticks.count
    ticks.setMatrixAt(
      i,
      new THREE.Matrix4()
        .makeRotationY(theta)
        .setPosition(3.745 * Math.sin(theta), 0, 3.745 * Math.cos(theta)),
    )
  }
  platform.add(ticks)
  const shade = document.createElement('canvas')
  shade.width = shade.height = 128
  const c = shade.getContext('2d')!
  const gradient = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, '#122a52c5')
  gradient.addColorStop(0.68, '#122a52a0')
  gradient.addColorStop(1, '#122a5200')
  c.fillStyle = gradient
  c.fillRect(0, 0, 128, 128)
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(4.9, 5.43),
    new THREE.MeshBasicMaterial({
      transparent: true,
      map: new THREE.CanvasTexture(shade),
      depthWrite: false,
    }),
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.007
  platform.add(shadow)

  const loader = new GLTFLoader()
  async function read(item: DisplayModel) {
    const bytes = inflateSync(Uint8Array.from(atob(item.payload), (c) => c.charCodeAt(0)))
    const blob = new Blob([bytes.slice().buffer], { type: 'model/gltf-binary' })
    const gltf = await loader.parseAsync(await blob.arrayBuffer(), '')
    const root = gltf.scene
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true
        obj.receiveShadow = true
      }
    })
    const bounds = new THREE.Box3().setFromObject(root)
    root.position.y = -bounds.min.y + 0.013
    const mixer = new THREE.AnimationMixer(root)
    const clips = gltf.animations.map((clip) => mixer.clipAction(clip))
    return { root, mixer, clips, url: URL.createObjectURL(blob) }
  }
  const cache = new Map<number, ReturnType<typeof read>>()
  let current: Awaited<ReturnType<typeof read>> | undefined
  let selected = -1,
    animation = 0,
    paused = matchMedia('(prefers-reduced-motion: reduce)').matches
  const download = element('download') as HTMLAnchorElement
  function motion(index: number) {
    animation = index
    current?.mixer.stopAllAction()
    current?.clips[index].reset().play()
    current?.mixer.update(0)
    element('idle').setAttribute('aria-pressed', String(index === 0))
    element('drive').setAttribute('aria-pressed', String(index === 1))
  }
  function pause(value: boolean) {
    paused = value
    const btn = element('pause')
    btn.title = value ? 'Play' : 'Pause'
    btn.setAttribute('aria-label', btn.title)
  }
  async function choose(index: number) {
    if (selected === index) return
    const data = models[index]
    selected = index
    if (!cache.has(index)) cache.set(index, read(data))
    const model = await cache.get(index)!
    if (index !== selected) return
    if (current) scene.remove(current.root)
    current = model
    scene.add(current.root)
    motion(animation)
    document.documentElement.style.setProperty('--tint', data.color)
    stripe.material.color.set(data.color)
    element('name').textContent = data.model
    element('team').textContent = data.team
    element('summary').textContent = data.summary
    element('number').textContent = data.number
    element('details').textContent =
      data.triangles.toLocaleString('en-US') + ' triangles  ·  2 animation clips'
    download.download = data.file
    download.href = current.url
    Array.from(nav.children).forEach((child, i) => child.setAttribute('aria-pressed', String(index === i)))
    nav.children[index].scrollIntoView({ inline: 'nearest', block: 'nearest' })
    view.dataset.model = data.file
  }
  for (const [index, item] of models.entries()) {
    const button = document.createElement('button')
    button.style.setProperty('--color', item.color)
    button.setAttribute('aria-label', item.model)
    const number = document.createElement('i')
    number.textContent = item.number
    button.append(number, document.createTextNode(item.model))
    button.onclick = () => void choose(index)
    nav.appendChild(button)
  }
  function reset() {
    orbit.target.set(0, 1.31, 0)
    const distance = Math.max(13.55, 16.9 / camera.aspect)
    orbit.minDistance = 4
    orbit.maxDistance = Math.max(25, distance * 1.55)
    camera.position
      .copy(orbit.target)
      .addScaledVector(new THREE.Vector3(-0.91, 0.45, -1.04).normalize(), distance)
    orbit.update()
  }
  function resize() {
    const w = view.clientWidth,
      h = view.clientHeight
    camera.aspect = w / h
    renderer.setPixelRatio(Math.min(devicePixelRatio * 1.15, 2, Math.sqrt(3300000 / (w * h))))
    renderer.setSize(w, h, false)
    camera.updateProjectionMatrix()
    reset()
  }
  window.addEventListener('resize', resize)
  resize()
  pause(paused)
  await choose(0)
  element('idle').onclick = () => motion(0)
  element('drive').onclick = () => motion(1)
  element('pause').onclick = () => pause(!paused)
  element('reset').onclick = reset
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      void choose((selected + models.length + (e.key === 'ArrowLeft' ? -1 : 1)) % models.length)
    }
  })
  let last = 0
  renderer.setAnimationLoop((ms) => {
    const dt = Math.min(0.1, (ms - last) / 1000)
    last = ms
    if (document.hidden) return
    if (!paused) current?.mixer.update(dt)
    orbit.update()
    renderer.render(scene, camera)
  })
}
hangar().catch((err) => {
  element('error').hidden = false
  console.error(err)
})
