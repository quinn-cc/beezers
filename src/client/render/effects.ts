import { debrisScale } from './debris.js'
import { Doors } from './gpu/doors.js'
import { Rings } from './gpu/rings.js'
import { ShieldFlashes } from './gpu/shield.js'
import { Beams } from './gpu/beams.js'
import { shotStyle, shotTint, cascadeProgress } from '../../shared/shots.js'
import { smokeMap } from './gpu/soot.js'
import { Wreckage } from './wreckage.js'
import { Bolts } from './gpu/bolts.js'
import type { EffectPlan } from './gpu/profile.js'
import { Blasts } from './blast.js'
import * as THREE from 'three'
import { TAU, cast, rampContact } from '../../shared/geometry.js'
import {
  paletteFor,
  type Arena,
  type Frame,
  type GameEvent,
  type Pilot,
  type Position,
} from '../../shared/types.js'
import { TrackPrints } from './gpu/prints.js'

interface Fleck extends Position {
  vx: number
  vy: number
  vz: number
  g: number
  color: string
  size: number
  life: number
  age: number
  smoke: boolean
  carry?: THREE.Vector3
  swirl?: number
  front?: Position
}
const tint = new THREE.Color()
const point = new THREE.Vector3()
const normal = new THREE.Vector3(0, 0, 1)
const direction = new THREE.Vector3()
const rotation = new THREE.Quaternion()
const scale = new THREE.Vector3()
const matrix = new THREE.Matrix4()

function smokeMaterial() {
  const map = smokeMap()
  const mat = new THREE.MeshBasicMaterial({ map, transparent: true, opacity: 0.58, depthWrite: false })
  mat.onBeforeCompile = (shader) => {
    // One camera-facing quad per puff. The instance's Y axis carries
    // normalized age, Z holds a stable angle, X holds size in metres.
    shader.vertexShader =
      'varying float vMist;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `
      vec4 mvPosition=modelViewMatrix*vec4(instanceMatrix[3].xyz,1.);
      float angle=instanceMatrix[2].z;
      float c=cos(angle),s=sin(angle);
      mvPosition.xy+=mat2(c,s,-s,c)*position.xy*instanceMatrix[0].x;
      // Fade the sheet as the camera crosses it. Otherwise a single
      // translucent puff can cover every sample of the MSAA target.
      float proximity=smoothstep(.18,max(.58,instanceMatrix[0].x*.51),-mvPosition.z);
      vMist=(1.-smoothstep(.12,1.,instanceMatrix[1].y))*proximity*instanceMatrix[3].w;
      gl_Position=vMist<.002 ? vec4(2.,2.,2.,1.) : projectionMatrix*mvPosition;
   `,
      )
    shader.fragmentShader =
      'varying float vMist;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        '#include <opaque_fragment>\n gl_FragColor.a*=vMist;',
      )
  }
  return mat
}

// Pool frequently changing meshes. A full scene of tracers, light cores,
// sparks and rising smoke costs a few draws independent of projectile count.
export class Effects {
  readonly root = new THREE.Group()
  private bits: Fleck[] = []
  private readonly doors: Doors
  private readonly rings: Rings
  private readonly shields: ShieldFlashes
  private hot = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial(),
    2080,
  )
  private smoke = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), smokeMaterial(), 1072)
  readonly beams = new Beams()
  readonly bolts: Bolts
  private pods = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.52, 24, 16),
    new THREE.MeshBasicMaterial(),
    440,
  )
  private exhaust = (p: Position) => {
    // Spawn at equal distances along the curve. Each wisp retains its
    // rotation and drift as the hot trail opens into cooler billows.
    if (this.bits.length >= 2940) return
    const theta = Math.random() * TAU
    this.bits.push({
      x: p.x,
      y: p.y,
      z: p.z,
      vx: 0.49 * Math.cos(theta),
      vz: 0.48 * Math.sin(theta),
      vy: 0.39 + Math.random() * 0.59,
      g: -0.29,
      color: Math.random() < 0.53 ? '#706c6d' : '#ddd4c4',
      age: 0,
      life: 0.89 + 0.51 * Math.random(),
      size: 0.89 + 0.64 * Math.random(),
      smoke: true,
      swirl: theta,
    })
  }
  private prints: TrackPrints
  private trailDust = (at: Position, boost: boolean, paved: boolean) => {
    const region = this.arena.map.style.biome
    const color = boost
      ? '#ffe78e'
      : paved
        ? '#bfb9aa'
        : region === 'alpine'
          ? '#eaf6ff'
          : region === 'mesa'
            ? '#db9766'
            : '#a88c68'
    this.puff(at, color, 1, boost ? 0.58 : paved ? 0.21 : 0.32, 1.15, paved ? 0.31 : 0.59, true)
  }
  readonly wreckage: Wreckage
  private drifting = (at: Position, t: number) => {
    if (t < 0.46 && Math.random() > 0.26) this.puff(at, '#ffc15c', 2, 0.074, 2.67, 0.36)
    this.puff(
      { ...at, y: at.y - 0.23 },
      t < 0.31 ? '#8a5739' : t < 0.85 ? '#403939' : '#5b5651',
      1,
      0.8 + 0.38 * Math.random(),
      0.69,
      0.87,
      true,
    )
  }
  private readonly blasts: Blasts
  hurt = 0
  hit = 0
  constructor(private arena: Arena) {
    this.doors = new Doors(arena.catalog)
    this.rings = new Rings(arena.map)
    this.shields = new ShieldFlashes(arena)
    this.root.add(this.rings.mesh, this.doors.mesh, this.shields.mesh)
    this.prints = new TrackPrints(arena)
    this.root.add(this.prints.mesh)
    this.wreckage = new Wreckage(this.root, arena.map)
    this.blasts = new Blasts(this.root, arena.map)
    this.bolts = new Bolts(this.blasts.embers)
    this.smoke.name = 'Smoke'
    this.hot.name = 'Sparks'
    this.root.add(this.bolts.mesh, this.bolts.darts, this.bolts.crossings.mesh, this.beams.mesh)
    for (const m of [this.hot, this.smoke, this.pods]) {
      m.frustumCulled = false
      m.setColorAt(0, tint.set(0xffffff))
      m.instanceColor!.setUsage(THREE.DynamicDrawUsage)
      m.count = 0
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.root.add(m)
    }
  }
  private puff(
    p: Position,
    color: string,
    count: number,
    size: number,
    speed: number,
    life: number,
    smoke = false,
    carry?: Position,
  ) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU,
        r = Math.random() * speed
      this.bits.push({
        x: p.x,
        y: p.y + size * 0.51,
        z: p.z,
        vx: Math.sin(a) * r,
        vy: speed * (Math.random() + 0.18),
        vz: Math.cos(a) * r,
        g: smoke ? 1.2 : 18,
        color,
        size: size * (0.5 + Math.random() * 0.75),
        life: life * (0.66 + Math.random() * 0.5),
        age: 0,
        smoke,
        carry: carry && new THREE.Vector3().copy(carry),
      })
    }
    if (this.bits.length > 2940) this.bits.splice(0, this.bits.length - 2940)
  }
  private dust(e: Position) {
    for (let i = 0; i < 35; i++) {
      const a = (TAU * (i + Math.random())) / 35,
        r = 2.4 + Math.random(),
        v = 8 + Math.random() * 5
      this.bits.push({
        x: e.x + r * Math.sin(a),
        y: e.y + 0.39,
        z: e.z + r * Math.cos(a),
        vx: v * Math.sin(a),
        vz: v * Math.cos(a),
        vy: 0.92 + Math.random(),
        age: 0,
        life: 1.32 + Math.random() * 0.65,
        size: 1.9 + Math.random() * 1.22,
        g: 1.1,
        color: i % 2 ? '#beaa8b' : '#a69889',
        smoke: true,
      })
    }
  }
  // Dust rides just behind the leading edge. Anchor it to the destroyed
  // tank, not one of the moving pieces, and never integrate beyond reach.
  private groundFront(e: Position, radius: number, reduced: boolean) {
    this.rings.cascade(e, radius, reduced)
    const front = { x: e.x, y: e.y, z: e.z }
    const ramp = e.y > 0 ? rampContact(this.arena.map, e, 0, 0.08) : null
    const count = reduced ? 16 : Math.round(THREE.MathUtils.clamp(6.4 * radius, 32, 124))
    const scale = Math.min(1.22, radius / 13)
    for (let i = 0; i < count; i++) {
      const a = (TAU * (i + Math.random() * 0.93)) / count,
        x = Math.sin(a),
        z = Math.cos(a)
      const slope = ramp ? -ramp.slope * Math.cos(a + ramp.yaw) : 0
      const size = scale * (1.07 + Math.random() * 1.18)
      const r = (radius - size * (0.86 + Math.random() * 0.52)) / Math.sqrt(1 + slope * slope)
      this.bits.push({
        ...front,
        front,
        vx: x * r,
        vy: slope * r,
        vz: z * r,
        g: scale * (0.48 + Math.random() * 1.23),
        age: 0,
        life: 1.02 + Math.random() * 0.71,
        size,
        color: i % 4 === 0 ? '#947358' : i % 3 === 0 ? '#ebc390' : '#cba679',
        smoke: true,
        swirl: Math.random() * TAU,
      })
    }
    if (this.bits.length > 2940) this.bits.splice(0, this.bits.length - 2940)
  }
  // A rising column and a rolling crown for the optional particle renderer.
  private fallout(p: Position, reduced: boolean) {
    const n = reduced ? 13 : 44
    for (let i = 0; i < n; i++) {
      const u = i / n,
        a = i * 2.4 + Math.random() * 0.35,
        stem = u < 0.33
      const r = stem ? 1.5 : 7 + Math.random() * 4
      const y = stem ? 1 + u * 29 : 12 + Math.sin(u * 27) * 1.4
      this.bits.push({
        x: p.x,
        y: p.y + 0.4,
        z: p.z,
        vx: Math.sin(a) * r,
        vy: y,
        vz: Math.cos(a) * r,
        g: 3.82,
        color: stem ? '#554a43' : i % 2 ? '#765c4c' : '#584a43',
        size: stem ? 1.71 : 3.8,
        life: 3.15 + Math.random() * 0.36,
        age: 0,
        smoke: true,
        swirl: a,
      })
    }
  }
  event(e: GameEvent, me: Pilot, plan: EffectPlan) {
    const { sparseParticles: reduced, volumes } = plan
    const color = paletteFor(this.arena.catalog, e.team ?? me.team).hud
    const self = e.who === me.id
    switch (e.kind) {
      case 'beam':
        this.beams.add(e, this.arena.catalog)
        break
      case 'blast':
        if (e.defeat === 'melt') {
          this.puff(e, '#997e6c', reduced ? 2 : 8, 0.68, 1.35, 1.78, true)
          break
        }
        if (e.defeat === 'fracture') {
          this.puff(e, '#998f7a', reduced ? 7 : 20, 1.16, 2.2, 1.05, true)
          if (!reduced) this.dust(e)
          break
        }
        if (e.defeat === 'incinerate') {
          // Light wisps travel with the ash. The heavier soot marks the burn site.
          this.puff(e, '#6e6258', reduced ? 4 : 13, 1.17, 1.54, 2.34, true, e.velocity)
          this.puff(e, '#403b3c', reduced ? 3 : 9, 1.25, 2.15, 1.73, true)
          break
        }
        if (e.defeat === 'mushroom') {
          this.blasts.burst(e, color, plan, true)
          if (e.value) this.groundFront(e, e.value, reduced)
          if (!volumes) this.fallout(e, reduced)
          break
        }
        this.blasts.burst(e, color, plan)
        this.puff(e, '#ed7b3a', reduced ? 4 : 14, 1.27, 4.1, 0.87, true)
        if (!volumes) this.puff(e, '#483d39', reduced ? 4 : 15, 1.86, 4.26, 3.51, true)
        this.puff(e, '#988776', reduced ? 3 : 9, 1.83, 2.43, 2.71, true)
        if (!reduced) this.dust(e)
        break
      case 'hit':
        if (self) {
          this.hurt = 0.56
        }
        if (e.other === me.id) this.hit = 0.25
        if (e.defeat && e.defeat !== 'blast') break
        this.puff({ ...e, y: e.y + 1.1 }, '#ffb834', reduced ? 3 : 8, 0.21, 6.5, 0.44)
        break
      case 'block': {
        if (e.info) {
          // Avenger uses the same event but returns the damage.
          this.rings.add(e, '#89ffff', 4, 0.3)
          this.puff(e, '#7effff', reduced ? 3 : 8, 0.18, 3, 0.4)
          break
        }
        this.shields.add(e, plan.softFlash)
        this.rings.add(e, '#3fafff', 5.2, 0.47)
        if (!self) {
          const d = e.direction
          this.puff(
            { x: e.x + 2.4 * (d?.x ?? 0), y: e.y + 1.3 + 1.1 * (d?.y ?? 0), z: e.z + 2.4 * (d?.z ?? 0) },
            '#87deff',
            reduced ? 4 : 15,
            0.118,
            6.4,
            0.38,
          )
        }
        break
      }
      case 'spark':
      case 'bounce': {
        const { catalog } = this.arena
        const flag = e.info ?? ''
        const spark = shotStyle(catalog.flags[flag]?.shot).tint
          ? shotTint(catalog, e.team ?? me.team, flag)
          : '#ffe18e'
        this.puff(e, spark, reduced ? 3 : 9, 0.071, 6, 0.28)
        if (!reduced) this.puff(e, '#e5d1b8', 3, 0.32, 1.6, 0.47, true)
        break
      }
      case 'heal':
      case 'grab':
      case 'squall':
      case 'charge':
      case 'take':
      case 'score':
        this.puff(
          e,
          e.kind === 'grab' || e.kind === 'squall'
            ? (this.arena.catalog.flags[e.info ?? '']?.color ?? color)
            : e.kind === 'heal'
              ? '#68ffa6'
              : '#ffda37',
          reduced ? 5 : 16,
          0.18,
          4,
          0.73,
        )
        this.rings.add(e, color, 3.6, 0.39)
        if (e.kind === 'score')
          for (let i = 0; i < 3; i++)
            this.puff(e, [color, '#ffe237', '#fff1ca'][i], reduced ? 6 : 21, 0.26, 9, 1.4)
        break
      case 'door':
        if (e.info !== 'blocked') this.puff(e, '#8cfff7', reduced ? 3 : 12, 0.087, 4, 0.27)
        break
      case 'warp':
      case 'launch':
      case 'dash':
        if (e.kind === 'warp' && e.end) {
          if (self) this.doors.warp()
          for (const spot of [e.end, e]) {
            this.rings.add(spot, '#72fffa', 6.8, 0.45)
            this.puff({ ...spot, y: spot.y + 0.63 }, '#66d8ff', reduced ? 5 : 40, 0.095, 9.8, 0.59)
            this.puff({ ...spot, y: spot.y + 1.42 }, '#e5fffe', reduced ? 2 : 17, 0.127, 7.8, 0.36)
          }
          break
        }
        this.puff(e, e.kind === 'warp' ? '#af9bff' : '#c6f6ff', reduced ? 3 : 7, 0.26, 3.5, 0.51)
        this.rings.add(e, '#e3fdff', 3, 0.31)
        break
      case 'echo':
        this.rings.add(e, color, 2.3, 0.42)
        this.puff(e, color, reduced ? 3 : 8, 0.22, 1.6, 0.42, true)
        break
    }
  }
  update(
    f: Frame,
    me: Pilot,
    eye: Position,
    dt: number,
    { sparseParticles: reduced, volumes }: EffectPlan,
    attachments: boolean,
  ) {
    this.wreckage.update(dt, this.drifting, eye)
    this.hurt = Math.max(0, this.hurt - dt * 1.75)
    this.hit = Math.max(0, this.hit - dt)
    this.prints.update(f.pilots, me, dt, reduced, this.trailDust, attachments)
    this.hot.count = this.smoke.count = this.pods.count = 0
    this.bits = this.bits.filter((b) => {
      b.age += dt
      if (b.age >= b.life) return false
      const m = b.smoke ? this.smoke : this.hot
      if (m.count === m.instanceMatrix.count) return false
      if (b.front) {
        const advance = cascadeProgress(b.age)
        b.x = b.front.x + b.vx * advance
        b.z = b.front.z + b.vz * advance
        b.y = Math.max(0, b.front.y + b.vy * advance) + 0.19 * advance + b.g * b.age
      } else if (b.carry) {
        const decay = Math.exp(-5 * dt)
        point.set(b.x + b.vx * dt, b.y + b.vy * dt, b.z + b.vz * dt).addScaledVector(b.carry, (1 - decay) / 5)
        b.carry.multiplyScalar(decay)
        const hit = cast(this.arena.map, b, point, 0.035)
        if (hit) {
          direction.set(hit.nx, hit.ny, hit.nz)
          point.lerp(b, 1 - hit.t).addScaledVector(direction, 0.01)
          b.carry.reflect(direction).multiplyScalar(0.2)
        }
        b.x = point.x
        b.z = point.z
        b.y = point.y
        b.vy += (0.91 - b.vy) * (1 - decay)
      } else {
        b.x += b.vx * dt
        b.z += b.vz * dt
        b.y += b.vy * dt
        b.vy -= dt * b.g
      }
      const t = b.age / b.life,
        size = b.size * (b.smoke ? Math.sin(Math.PI * t) : 1 - t)
      if (b.front) {
        const width = b.size * (0.77 + 2.37 * Math.sqrt(t))
        const angle = (b.swirl ?? 0) + (b.g - 1) * t * 2
        matrix.makeScale(width, t, angle).setPosition(b.x, b.y, b.z)
        matrix.elements[15] = 1.77 * THREE.MathUtils.smoothstep(b.age, 0, 0.08)
        m.setMatrixAt(m.count, matrix)
      } else if (b.smoke) {
        b.vx *= Math.exp(-1.19 * dt)
        b.vz *= Math.exp(-1.19 * dt)
        const width = b.swirl === undefined ? 0.81 + 3.78 * t : 0.71 + 3.24 * Math.sqrt(t)
        const theta = b.swirl === undefined ? b.vx * 0.21 + t * 0.48 : b.swirl + (b.vx * 2 + 0.13) * t
        matrix.makeScale(b.size * width, t, theta).setPosition(b.x, b.y, b.z)
        if (b.swirl !== undefined) matrix.elements[15] = 1.48
        m.setMatrixAt(m.count, matrix)
      } else {
        direction.set(b.vx, b.vy, b.vz)
        const length = size * (1 + Math.min(4.4, direction.length() * 0.28))
        rotation.setFromUnitVectors(normal, direction.normalize())
        const visible = debrisScale(eye, b, length)
        if (!visible) return true
        scale.set(size * 0.48, size * 0.48, length).multiplyScalar(visible)
        m.setMatrixAt(m.count, matrix.compose(point.set(b.x, b.y, b.z), rotation, scale))
      }
      m.setColorAt(m.count++, tint.set(b.color).multiplyScalar(b.smoke ? 1 : 1.15 + 2.55 * (1 - t)))
      return true
    })
    this.doors.update(f, eye, me, reduced, dt)
    this.rings.update(dt)
    this.shields.update(f, dt)
    this.beams.update(dt, reduced, me.id, eye)
    this.bolts.begin(dt, eye)
    for (const q of f.shots) {
      if (q.kind === 'wave') continue
      const color = shotTint(this.arena.catalog, q.team, q.flag)
      if (q.kind === 'pod') {
        const look = shotStyle(this.arena.catalog.flags[q.flag]?.shot)
        const size = look.width ?? 1
        this.pods.setMatrixAt(this.pods.count, matrix.makeScale(size, size, size).setPosition(q.x, q.y, q.z))
        this.pods.setColorAt(this.pods.count++, tint.set(color).multiplyScalar(1.79 * (look.brightness ?? 1)))
      } else
        this.bolts.add(
          q,
          this.arena.catalog.flags[q.flag]?.shot,
          color,
          reduced,
          this.exhaust,
          this.arena.map,
        )
    }
    this.bolts.end()
    this.blasts.update(dt, eye, volumes)
    for (const m of [this.hot, this.smoke, this.pods]) {
      m.instanceMatrix.needsUpdate = true
      if (m.instanceColor) m.instanceColor.needsUpdate = true
    }
  }
}
