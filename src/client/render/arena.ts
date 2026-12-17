import { bedAt, waterline } from '../../shared/wetlands.js'
import { cockpitFov, sceneTeam } from '../../shared/vision.js'
import { plumeTexture, preparePlume } from './gpu/plume.js'
import { PhaseGlass } from './gpu/phase.js'
import { Waves } from './gpu/waves.js'
import * as THREE from 'three'
import { dist, support, cast } from '../../shared/geometry.js'
import { Flares } from './gpu/flares.js'
import { shotTint } from '../../shared/shots.js'
import { extents } from '../../shared/motion.js'
import { alive, type Arena, type Frame, type GameEvent, type Pilot } from '../../shared/types.js'
import { KnockoutView } from './knockout.js'
import { silhouettes, visible, cloaked } from '../../shared/vision.js'
import type { Prefs } from '../profile.js'
import { device, renderPlan, type RenderPlan } from './gpu/profile.js'
import { Wind } from './gpu/wind.js'
import { PlumeSelection } from './gpu/plume-selection.js'
import { Lamps } from './gpu/lamps.js'
import { Pipeline } from './gpu/pipeline.js'
import { Headlights } from './gpu/headlights.js'
import { Cascades } from './gpu/cascades.js'
import { LightProbe } from './gpu/environment.js'
import { prepareSurfaces } from './gpu/surfaces.js'
import { Effects } from './effects.js'
import { Markers } from './markers.js'
import { FlagPrints, type FlagDecoder } from './pennant.js'
import { release } from './shapes.js'
import { Sky } from './sky.js'
import { Fleet } from './fleet.js'
import { terrain } from './terrain.js'

export class Field {
  zoom = 1
  roam?: { x: number; y: number; z: number; yaw: number; pitch: number; zoom: number }
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(63, 1, 0.065, 1800)
  readonly fx: Effects
  readonly flagPrints: FlagPrints
  private fleet: Fleet
  get tanks() {
    return this.fleet.live
  }
  private sky: Sky
  private flares = new Flares()
  private lamps: Lamps
  private volumes = new PlumeSelection()
  readonly phase: PhaseGlass
  private waves: Waves
  private markers: Markers
  private sun: Cascades
  readonly headlights: Headlights
  private pipeline: Pipeline
  private world: ReturnType<typeof terrain>
  get traceWorld() {
    return this.world
  }
  private low: boolean
  private probe: LightProbe
  private time = 0
  private wind = 0
  private cloth = { value: 0 }
  private motes?: Wind
  private fog: THREE.Fog
  private projection = new THREE.Vector3()
  constructor(
    readonly arena: Arena,
    low = false,
    maxTexture = 8192,
    decodeFlag?: FlagDecoder,
  ) {
    const { map } = arena
    this.flagPrints = new FlagPrints(arena.catalog, decodeFlag)
    this.pipeline = new Pipeline(map)
    const scene = this.scene
    this.fleet = new Fleet(scene, arena.catalog)
    scene.fog = this.fog = new THREE.Fog(map.style.mist, 57, 235)
    scene.background = new THREE.Color(map.style.sky)
    this.sky = new Sky(map, !low, maxTexture)
    this.markers = new Markers(arena)
    this.fx = new Effects(arena)
    this.phase = new PhaseGlass(arena)
    this.waves = new Waves(arena)
    this.lamps = new Lamps(scene, arena)
    this.world = terrain(arena, low, this.sky, this.cloth)
    this.low = low
    scene.add(this.sky.root, this.world, this.markers.root, this.fx.root, this.flares.mesh, this.phase.mesh)
    this.probe = new LightProbe(
      scene,
      this.sky.root,
      new THREE.Color(map.style.tile).multiplyScalar(map.style.night ? 0.024 : 0.49),
    )
    this.headlights = new Headlights(arena)
    this.sun = new Cascades(scene, map, this.headlights)
  }
  resize(w: number, h: number) {
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }
  event(e: GameEvent, viewer: Pilot, prefs: Prefs) {
    const tank = this.tanks.get(e.who)
    if (e.kind === 'hit' && (!e.defeat || e.defeat === 'blast')) tank?.hit()
    const mod = this.arena.catalog.flags[e.info ?? '']?.shot
    if (e.kind === 'fire' && (mod?.kind !== 'beam' || mod.visual?.flash)) tank?.shoot()
    // A molten hull is the entire laser death effect. It already uses
    // the distant vehicle mesh, with a bounded pool of transient shells.
    // Only disassembly and ash particles have a near-field budget.
    if (e.kind === 'blast' && tank && (e.defeat === 'melt' || dist(e, viewer) < 155)) {
      this.fx.wreckage.burst(e, tank, this.low, prefs.reduced)
      tank.root.visible = false
    }
    // Use the model's emitter for a visible remote beam when it is near
    // the actual launch. Reflections, gate exits and the cockpit always
    // keep their original locations. Never extend a line through cover.
    let visual = e
    if (
      (e.kind === 'beam' || (e.kind === 'fire' && mod?.visual?.flash)) &&
      tank &&
      tank.root.visible &&
      e.who !== viewer.id
    ) {
      const source = tank.attachments.worldEmitter(this.projection)
      if (source && source.distanceToSquared(e) < 0.73 && !cast(this.arena.map, e, source, 0.045))
        visual = { ...e, x: source.x, y: source.y, z: source.z }
    }
    if (e.kind === 'fire' && mod?.visual?.flash && !prefs.reduced)
      this.flares.flash(
        visual,
        shotTint(this.arena.catalog, e.team ?? viewer.team, e.info ?? ''),
        mod.visual.flash * (e.who === viewer.id ? 0.76 : 1),
        e.shot ?? 0,
        tank?.root.visible && e.who !== viewer.id ? tank.root.quaternion : undefined,
      )
    this.lamps.event(visual)
    this.fx.event(visual, viewer, prefs.reduced, prefs.raymarchedFire)
    this.waves.event(e, prefs.reduced)
  }

  private readonly knockout = new KnockoutView()
  private follow(p: Pilot, dt: number, animate: boolean) {
    const { map, catalog } = this.arena
    const m = catalog.flags[p.flag],
      sight = m?.sight
    const cam = this.camera
    this.fog.near = sight?.haze ? 4 : 65
    this.fog.far = sight?.haze ? 33 : Math.max(...map.size) * (map.style.dusk ? 0.87 : 1.44)
    cam.fov = cockpitFov(cam.aspect, sight)
    cam.zoom = this.roam?.zoom ?? (alive(p) ? this.zoom : 1)
    cam.updateProjectionMatrix()
    const { from, yaw, pitch, bank } = this.knockout.sample(p, this.arena, dt, animate && !this.roam)
    cam.position.set(from.x, from.y, from.z)
    cam.rotation.set(p.id ? pitch : -0.3, -yaw, bank, 'YXZ')
    if (this.roam) {
      const { x, y, z, yaw, pitch } = this.roam
      cam.position.set(x, y, z)
      cam.rotation.set(pitch, -yaw, 0, 'YXZ')
    }
    cam.updateMatrixWorld()
  }
  project(p: { x: number; y: number; z: number }, height = 0) {
    const v = this.projection.set(p.x, p.y + height, p.z).project(this.camera)
    return { x: 0.5 + v.x * 0.5, y: 0.5 - v.y * 0.5, front: v.z < 1 && v.z > 0 }
  }

  // Scene construction and animation are shared by both renderers.
  // No graphics context is required for this part of the frame.
  advance(f: Frame, viewer: Pilot, prefs: Prefs, dt: number, plan: RenderPlan, height: number) {
    if (plan.low !== this.low) {
      this.world.openings.views.dispose()
      this.world.openings.sconces.dispose()
      release(this.world)
      this.low = plan.low
      this.world = terrain(this.arena, this.low, this.sky, this.cloth)
      this.scene.add(this.world)
    }
    this.time += dt
    if (!prefs.reduced) this.wind += dt
    this.cloth.value = this.wind
    this.follow(viewer, dt, !prefs.reduced && f.stage === 'play')
    this.pipeline.visor.update(viewer, dt, !this.roam && f.stage === 'play', prefs.reduced)
    this.pipeline.shutter.update(
      this.camera,
      viewer,
      dt,
      plan.hdr && !prefs.reduced && !this.roam && f.stage === 'play' ? prefs.motionBlur : 0,
    )
    const { catalog, map } = this.arena
    const active = new Set<string>()
    this.flares.begin(dt, prefs.reduced)
    this.fleet.begin(plan.high)
    for (const p of silhouettes(f)) {
      active.add(p.id)
      const paint = sceneTeam(viewer, p, catalog)
      const m = catalog.flags[p.flag],
        size = extents(m?.motion)
      const deployment = this.fleet.flight.sample(p, m, map)
      const showStyle = prefs.attachments && deployment > 0
      const tank = this.fleet.select(
        paint === p.team ? p : { ...p, team: paint },
        viewer,
        plan,
        f.stage === 'ready',
        showStyle,
      )
      tank.root.visible =
        (viewer.id !== p.id || !!this.roam) &&
        alive(p) &&
        !this.fx.wreckage.hide(p.id) &&
        visible(viewer, p, this.arena, 'scene')
      if (!tank.root.visible && viewer.id !== p.id) continue
      const span = dist(p, viewer)
      const far = span > 55
      tank.root.position.set(p.x, p.y, p.z)
      tank.root.rotation.set(p.pitch, -p.yaw, p.bank, 'YXZ')
      const groundY = p.grounded ? p.y : support(map, p)
      const surfaceY = this.world.tide && groundY === 0 ? waterline(bedAt(map, p.x, p.z)) : groundY
      tank.shade.position.y = (surfaceY - p.y + 0.04) / size.height
      tank.shade.material.opacity =
        Math.max(0.1, 0.72 - 0.08 * Math.abs(tank.shade.position.y)) *
        (1 - THREE.MathUtils.smoothstep(span, 74, 142))
      tank.shade.visible = span < 142
      const speed = p.vx * Math.sin(p.yaw) - p.vz * Math.cos(p.yaw)
      tank.animate(
        this.time,
        far ? 0 : speed,
        far ? 0 : p.spin,
        p.vy,
        p.flag,
        p.banner,
        p.protected > 0,
        prefs.reduced,
        showStyle,
        p.buried,
        deployment,
        this.flagPrints.get(p.flag),
      )
      this.flares.exhaust(tank, this.time, prefs.reduced, p.vy)
    }
    this.world.tide?.update(f, viewer, this.camera.position, this.wind, dt, prefs.reduced, plan.low)
    this.fx.update(f, viewer, this.camera.position, dt, prefs.reduced, prefs.attachments, plan.volumes)
    if (!prefs.reduced) this.fx.wreckage.glow(this.flares, this.camera.position)
    this.headlights.update(f, viewer, this.tanks, this.camera.position, this.flares, plan.low)
    this.flares.end()
    this.fleet.removeDeparted(active)
    this.markers.update(f, this.camera, this.time, viewer, prefs.worldFlags, prefs.reduced)
    this.sky.animate(this.camera)
    this.lamps.update(
      f,
      this.camera,
      dt,
      plan.lights,
      prefs.reduced,
      plan.ultra ? 10 : plan.high ? 6 : 4,
      this.flares,
    )
    this.volumes.update(this.lamps.bursts, this.camera, dt, plan.prelight)
    this.waves.update(f, dt)
    this.phase.update(viewer, dt, prefs.reduced, !!this.roam)
    const particles = plan.high && plan.hdr && !prefs.reduced
    if (particles && !this.motes) {
      this.motes = new Wind(map)
      this.scene.add(this.motes.mesh)
    }
    this.motes?.update(this.camera, height, this.wind, particles)
    const fixtures = this.world.openings.sconces
    fixtures.update(map, plan.lights)
    this.sun.update(this.camera, plan)
    this.world.openings.update(this.camera)
    this.gateways.update(this.camera, height, this.wind, map)
  }
  get gateways() {
    return this.markers.gateways
  }
  get lighting() {
    return {
      visor: this.pipeline.visor,
      waves: this.waves,
      shutter: this.pipeline.shutter,
      sky: this.sky.root,
      lamps: this.lamps,
      wind: this.wind,
      fixtures: this.world.openings.sconces,
      tide: this.world.tide,
    }
  }
  draw(renderer: THREE.WebGLRenderer, f: Frame, viewer: Pilot, prefs: Prefs, dt: number) {
    const adapter = device(renderer)
    const plan = renderPlan(adapter, prefs)
    this.sky.configure(
      prefs.quality === 'low' || (prefs.quality === 'auto' && adapter.software),
      adapter.maxTexture,
    )
    if (plan.volumes && !plumeTexture()) void preparePlume()
    const medium = plan.volumes ? 'volume' : 'particles'
    if (renderer.domElement.dataset.fire !== medium) renderer.domElement.dataset.fire = medium
    this.advance(f, viewer, prefs, dt, plan, renderer.domElement.height)
    const map = this.arena.map
    const fixtures = this.world.openings.sconces
    const data = renderer.domElement.dataset
    const lampCount = String(plan.lights ? fixtures.count : 0)
    if (data.staticLights !== lampCount) data.staticLights = lampCount
    const cellPeak = String(plan.lights ? fixtures.population : 0)
    if (data.lightsPerCell !== cellPeak) data.lightsPerCell = cellPeak
    const beamCount = String(this.headlights.count)
    if (data.headlights !== beamCount) data.headlights = beamCount
    const driverLights = this.headlights.driverActive ? 'on' : 'off'
    if (data.driverLights !== driverLights) data.driverLights = driverLights
    this.sky.prepare(renderer, f.stage === 'play')
    this.probe.prepare(renderer)
    if (!plan.low) prepareSurfaces(renderer)
    const openings = this.world.openings
    const driver = this.tanks.get(viewer.id)
    const reflectDriver =
      driver && alive(viewer) && !cloaked(viewer, this.arena) && !this.fx.wreckage.hide(viewer.id)
    const secondary = (eye: THREE.PerspectiveCamera) => {
      if (reflectDriver) driver.root.visible = true
      this.sky.animate(eye)
      openings.update(eye)
      try {
        renderer.render(this.scene, eye)
      } finally {
        if (reflectDriver) driver.root.visible = false
        this.sky.animate(this.camera)
      }
    }
    this.gateways.draw(renderer, plan, secondary)
    const count = String(this.gateways.active.length)
    if (data.gateViews !== count) data.gateViews = count
    const views = openings.views.draw(renderer, this.camera, plan, map, secondary)
    if (renderer.domElement.dataset.windowViews !== String(views))
      renderer.domElement.dataset.windowViews = String(views)
    openings.update(this.camera)
    this.pipeline.draw(
      renderer,
      this.scene,
      this.camera,
      plan,
      prefs,
      {
        world: this.world,
        tanks: this.tanks,
        bursts: this.lamps.bursts,
        wind: this.wind,
        headlights: this.headlights,
      },
      this.waves,
      this.fx.beams,
      this.fx.bolts,
      this.fx.wreckage,
      this.phase.lens,
    )
  }
  invalidate() {
    this.gateways.dispose()
    this.sky.invalidate()
    this.motes?.dispose()
    this.fleet.invalidate()
    this.world.openings.views.dispose()
    this.world.openings.sconces.dispose()
    release(this.scene, true)
    this.headlights.dispose()
    this.probe.dispose()
    this.pipeline.dispose()
    this.pipeline = new Pipeline(this.arena.map)
  }
  dispose() {
    this.pipeline.dispose()
    this.headlights.dispose()
    this.probe.dispose()
    this.motes?.dispose()
    this.gateways.dispose()
    this.sky.dispose()
    this.fx.wreckage.dispose()
    this.fleet.dispose()
    this.flagPrints.dispose()
    this.world.openings.views.dispose()
    this.world.openings.sconces.dispose()
    release(this.scene)
  }
}
