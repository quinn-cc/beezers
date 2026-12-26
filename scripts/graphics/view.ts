import { lineupFor } from '../../src/shared/layout.js'
import { device, renderPlan } from '../../src/client/render/gpu/profile.js'
import { shimmer } from './shimmer.js'
import { applyMods, type ModPack } from '../../src/shared/mods.js'
import { passTimers } from './timers.js'
import { take } from './take.js'
import { preparePlume } from '../../src/client/render/gpu/plume.js'
import { effectCounts } from './effect-counts.js'
import { verifyParts } from './parts.js'
import { verifyIdentify } from './identify.js'
import { rayProof } from './proof.js'
import * as THREE from 'three'
import { wetViews, nightViews, abbeyViews, crossingViews, apocalypseViews, terrainView } from './terrain.js'
import { Field } from '../../src/client/render/arena.js'
import { Garage } from '../../src/client/render/garage.js'
import { readPrefs, type Prefs } from '../../src/client/profile.js'
import type { Catalog, Rules } from '../../src/shared/content.js'
import type { Frame } from '../../src/shared/types.js'
import { randomSeed } from '../../src/shared/geometry.js'

const renderer = new THREE.WebGLRenderer({
  antialias: false,
  alpha: true,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
})
renderer.info.autoReset = false
document.body.style.margin = '0'
document.body.append(renderer.domElement)
renderer.setSize(innerWidth, innerHeight)
const gl = renderer.getContext() as WebGL2RenderingContext
const rf = gl.getExtension('WEBGL_debug_renderer_info')
const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
const tick = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
const q = (values: number[], frac: number) =>
  +([...values].sort((a, b) => a - b)[Math.floor(values.length * frac)] ?? 0).toFixed(2)

export type Sample = {
  scene: string
  pack?: ModPack
  mode?: Rules['mode']
  eventAge?: number
  webp?: boolean
  frame: Frame
  map: string
  settings: Partial<Prefs>
  frames: number
  measure?: boolean
  passes?: boolean
  clip?: number
}
async function sample({
  scene,
  frame,
  map,
  settings,
  frames,
  clip,
  passes,
  measure,
  pack,
  mode,
  eventAge,
  webp,
}: Sample) {
  Math.random = randomSeed(1937)
  const base: Catalog = await (await fetch('/api/catalog')).json()
  const catalog = pack ? applyMods(base, [pack]) : base
  const prefs = { ...readPrefs(catalog), ...settings }
  const initialPlan = renderPlan(device(renderer), prefs)
  const { low } = initialPlan
  renderer.shadowMap.enabled = !low
  const arena = {
    catalog,
    map: catalog.maps[map],
    rules: {
      ...catalog.defaults,
      map,
      mode: mode ?? catalog.defaults.mode,
      teams: lineupFor(catalog, catalog.maps[map]),
    },
  }
  const me = frame.pilots[0]
  if (clip && scene === 'waveSky') {
    const front = frame.shots[0]
    front.life = front.maxLife
    front.radius = 0
  }
  if (clip && scene === 'snowtracks') frame.pilots[1].z += 25
  let ready!: () => void,
    loading = false
  const textures = new Promise<void>((resolve) => (ready = resolve))
  THREE.DefaultLoadingManager.onStart = () => {
    loading = true
  }
  THREE.DefaultLoadingManager.onLoad = () => ready()
  const start = performance.now()
  const garage = scene === 'garage' ? new Garage(catalog) : null
  garage?.select('comet', 'kites')
  garage?.resize(innerWidth, innerHeight)
  const field = garage ? null : new Field(arena, device(renderer), prefs)
  field?.resize(innerWidth, innerHeight)
  function draw(dt = 1 / 60) {
    renderer.info.reset()
    if (field) field.draw(renderer, frame, me, prefs, dt)
    else garage?.render(renderer, 2, dt, true, initialPlan)
  }
  if (loading) await textures
  if (field) await field.flagPrints.ready
  if (field && initialPlan.volumes && !(await preparePlume())) throw Error('Missing 3D field')
  draw()
  sync()
  if (field && scene === 'flagPrint') await verifyIdentify(field, frame, () => draw(0))
  if ((scene.startsWith('portal') || scene === 'scarPortal') && !field?.gateways.active.length)
    throw Error('No live exit view')
  const cold = Math.round(performance.now() - start)
  for (let i = 0; i < 3; i++) {
    draw(0.09)
    await tick()
  }
  if (
    field &&
    [...wetViews, ...nightViews, ...abbeyViews, ...crossingViews, ...apocalypseViews].some((s) => s === scene)
  ) {
    for (let i = -30; i <= 0; i++) {
      terrainView(scene, frame, i / 60)
      field.advance(frame, me, prefs, 1 / 60, renderPlan(device(renderer), prefs), innerHeight)
    }
    draw()
  }
  if (scene.startsWith('plate-') && field) {
    for (let i = 0; i < 14; i++)
      field.advance(frame, me, prefs, 0.05, renderPlan(device(renderer), prefs), innerHeight)
    draw()
    const vehicle = frame.pilots[1]
    const tank = field.tanks.get(vehicle.id)!
    const deployed = tank.attachments.deployment
    if (vehicle.flag === 'wings' && deployed !== (vehicle.grounded ? 0 : 1))
      throw Error('Incorrect flight deployment')
  }
  if (scene === 'cockpitBreak' && !clip && field) {
    me.hp = 0
    field.event({ kind: 'blast', x: me.x, y: me.y, z: me.z, team: me.team, who: me.id }, me, prefs)
    for (let i = 0; i < 60; i++)
      field.advance(frame, me, prefs, 1 / 30, renderPlan(device(renderer), prefs), innerHeight)
    draw()
  }
  const times: number[] = [],
    costs: number[] = []
  const queries: WebGLQuery[] = []
  const tracker = passes && ext ? passTimers(gl, ext) : null
  const baseYaw = me.yaw
  const startFrame = await tick()
  let then = startFrame
  for (let i = 0; i < frames; i++) {
    if (field && scene.startsWith('stress')) {
      if (i === 0 && scene !== 'stressBlank') {
        const b = frame.pilots[1]
        b.hp = 0
        field.event({ kind: 'blast', x: b.x, y: b.y, z: b.z, who: b.id, team: b.team }, me, prefs)
      }
      if (scene === 'stressPile' && i < 30 && i % 5 === 0) {
        const b = frame.pilots[2 + i / 5]
        field.event(
          {
            kind: 'blast',
            x: me.x + Math.sin(me.yaw + (i - 15) * 0.016) * (6 + i * 0.46),
            y: 0,
            z: me.z - Math.cos(me.yaw + (i - 15) * 0.016) * (6 + i * 0.46),
            who: b.id,
            team: b.team,
          },
          me,
          prefs,
        )
        b.hp = 0
      }
      if (scene === 'stressStack' && i < 32 && i % 4 === 0) {
        field.event(
          {
            kind: 'blast',
            x: (i % 8 === 0 ? -1 : 1) * (4 + i * 0.41),
            y: 0,
            z: me.z - 24 - i * 0.15,
            who: 'other' + i,
          },
          me,
          prefs,
        )
      }
    } else me.yaw = baseYaw + Math.sin(0.018 * i) * 0.35
    tracker?.begin()
    const query = !tracker && ext ? gl.createQuery() : null
    if (query) gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    draw()
    tracker?.end()
    if (query) {
      gl.endQuery(ext.TIME_ELAPSED_EXT)
      queries.push(query)
    }
    const now = await tick()
    times.push(now - then)
    then = now
  }
  tracker?.detach()
  me.yaw = baseYaw
  if (clip && field) {
    await take(
      scene,
      frame,
      field,
      prefs,
      draw,
      async (index) => {
        if (index % clip) return
        const jpeg = renderer.domElement.toDataURL('image/jpeg', 0.97)
        await window.storeFrame(index / clip, jpeg.substring(jpeg.indexOf(',') + 1))
      },
      60,
    )
  }
  if (!clip && scene.startsWith('super')) {
    // Walk the final part of each real trajectory at 120 Hz, then draw
    // without a further step. Exercise particles and light at the same instant.
    const poses = frame.shots.map((q) => ({ ...q }))
    for (let i = 14; i >= 0; i--) {
      poses.forEach((p, index) => {
        const t = i / 120
        const d = p.speed * t * Math.cos(p.pitch)
        Object.assign(frame.shots[index], {
          x: p.x - Math.sin(p.yaw) * d,
          y: p.y - Math.sin(p.pitch) * p.speed * t,
          z: p.z + Math.cos(p.yaw) * d,
          life: p.life + t,
        })
      })
      field?.advance(frame, me, prefs, 1 / 120, renderPlan(device(renderer), prefs), innerHeight)
    }
  }
  if (!clip && scene === 'crossing') {
    const q = frame.shots[0]
    for (let i = 0; i < 10; i++) {
      q.x += 1.65
      q.life -= 1 / 60
      draw()
    }
  }
  if (!clip && (scene === 'shots' || scene === 'airtrail')) {
    const q = frame.shots.at(scene === 'shots' ? 1 : 0)!,
      end = { ...q }
    for (let i = 18; i >= 0; i--) {
      q.x = end.x - (Math.sin(q.yaw) * q.speed * i) / 60
      q.z = end.z + (Math.cos(q.yaw) * q.speed * i) / 60
      draw()
    }
  }
  if (!clip && field && scene.startsWith('tracer')) {
    for (const e of frame.events) field.event(e, me, prefs)
    const steps = scene.endsWith('Late') ? 3 : scene.endsWith('Peak') ? 0 : 1
    for (let i = 0; i < steps; i++) draw()
  }
  if (!clip && field && ['beams', 'hollow', 'solid'].includes(scene)) {
    for (const e of frame.events) field.event(e, me, prefs)
    draw()
    draw()
  }
  if (!clip && field && scene.endsWith('tracks')) {
    const vehicle = frame.pilots[1],
      stop = vehicle.z
    vehicle.vz = -18
    for (let i = 60; i >= 0; i--) {
      vehicle.z = stop + 0.3 * i
      draw()
    }
    vehicle.vz = 0
  }
  const breakup = /^(breakup|metal|crush)(\d+)$/.exec(scene)
  if (field && !clip && breakup) {
    // Keep the part impulses identical across poses, regardless of which
    // texture atlases were loaded on earlier captures.
    Math.random = randomSeed(8247)
    const b = frame.pilots[1]
    b.hp = 0
    const e = {
      kind: 'blast' as const,
      x: b.x,
      y: b.y,
      z: b.z,
      who: b.id,
      team: b.team,
      defeat: breakup[1] === 'crush' ? ('fracture' as const) : ('blast' as const),
    }
    if (breakup[1] === 'metal') field.fx.wreckage.burst(e, field.tanks.get(b.id)!, low, prefs.reduced)
    else field.event(e, me, prefs)
    const plan = renderPlan(device(renderer), prefs)
    for (let i = 1; i < Number(breakup[2]); i++) field.advance(frame, me, prefs, 1 / 60, plan, innerHeight)
  }
  const effect = /^(incinerate|fracture|melt|mushroom)(\d+)$/.exec(scene.replace('distantMelt', 'melt'))
  if (field && scene.startsWith('distantMelt')) field.zoom = 4
  const blast =
    !!effect || scene === 'fire' || scene === 'smoke' || scene === 'impact' || scene.startsWith('plume')
  if (!clip && field && blast) {
    const b = frame.pilots[1]
    b.hp = 0
    field.event(
      {
        kind: 'blast',
        x: b.x,
        y: b.y,
        z: b.z,
        who: b.id,
        team: b.team,
        value: effect?.[1] === 'mushroom' ? catalog.flags['gruesome-killer'].shot.cascadeRadius : undefined,
        defeat: effect?.[1] as 'incinerate' | 'fracture' | 'melt' | 'mushroom' | undefined,
        end: { x: b.x - 3, y: b.y, z: b.z + 0.75 },
      },
      me,
      prefs,
    )
    if (
      scene.startsWith('distantMelt') &&
      !field.fx.root.children.some((mesh) => mesh.name.startsWith('Molten · '))
    )
      throw Error('No melt at long range')
    for (
      let i = 0;
      i <
      (effect
        ? Number(effect[2])
        : scene.startsWith('plume')
          ? Number(scene.slice(5))
          : scene === 'fire'
            ? 14
            : scene === 'smoke'
              ? 68
              : 3);
      i++
    )
      draw()
  }
  if (field && eventAge) {
    for (const e of frame.events) field.event(e, me, prefs)
    const plan = renderPlan(device(renderer), prefs)
    const steps = Math.ceil(60 * eventAge)
    for (let i = 1; i < steps; i++) field.advance(frame, me, prefs, eventAge / steps, plan, innerHeight)
    draw(eventAge / steps)
  } else draw(scene.startsWith('super') ? 0 : 1 / 60)
  sync()
  const image = webp
    ? renderer.domElement.toDataURL('image/webp', 0.91)
    : renderer.domElement.toDataURL('image/png')
  const { calls, triangles } = renderer.info.render
  const memory = { ...renderer.info.memory }
  await tick()
  if (ext && !gl.getParameter(ext.GPU_DISJOINT_EXT)) {
    for (const query of queries)
      if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))
        costs.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
  }
  for (const query of queries) gl.deleteQuery(query)
  const trace = tracker?.results()
  if (trace) for (const row of trace) costs.push(Object.values(row).reduce((a, b) => a + b, 0))
  const { dataset } = renderer.domElement
  const effects = effectCounts((field ?? garage!).scene)
  if (low && effects.simulatedCloth) throw Error('Cloth simulation active on Low')
  if (low && field && (dataset.fireMarch !== 'off' || dataset.plumes !== '0'))
    throw Error('Unexpected volume work on Low')
  if (low && scene === 'fire' && !frames) {
    if (!effects.fireSheets) throw Error('Missing sprite explosion on Low')
    if (field?.lighting.waves.visible(field.camera.position).some((w) => w.pressure))
      throw Error('Unexpected blast refraction on Low')
    if (effects.wrecks || !effects.fragments || effects.fragments > 6) throw Error('Unexpected debris on Low')
  }
  const info = {
    scene,
    quality: prefs.quality,
    effects,
    ...(field && measure ? { shimmer: shimmer(gl, field.camera, draw) } : {}),
    driver: rf ? gl.getParameter(rf.UNMASKED_RENDERER_WEBGL) : 'unknown',
    cold,
    calls,
    triangles,
    memory,
    gpu: {
      samples: costs.length,
      p50: q(costs, 0.5),
      p95: q(costs, 0.95),
      max: q(costs, 0.999),
      first: q(costs.slice(0, 1), 0),
    },
    raf: {
      samples: times.length,
      p50: q(times, 0.5),
      p95: q(times, 0.95),
      hz: Math.round((frames * 1000) / Math.max(1, then - startFrame)),
    },
    ...(scene === 'crossing' && field
      ? { flashes: (field.scene.getObjectByName('Prismatic crossings') as THREE.InstancedMesh).count }
      : {}),
    ...dataset,
  }
  field?.dispose()
  garage?.dispose()
  const error = gl.getError()
  if (error) throw Error('WebGL error ' + error)
  return { image, info, trace }
}
declare global {
  interface Window {
    storeFrame: (index: number, jpeg: string) => Promise<void>
    checkParts: typeof verifyParts
    sample: typeof sample
    verifyTracing: () => number[]
  }
}
window.sample = sample
window.verifyTracing = () => rayProof(renderer)

window.checkParts = verifyParts
