import { EYE_HEIGHT, type Frame, type GameEvent } from '../../src/shared/types.js'
import type { Field } from '../../src/client/render/arena.js'
import type { Prefs } from '../../src/client/profile.js'
import { areaRadius } from '../../src/shared/shots.js'
import { clamp, mix } from '../../src/shared/geometry.js'

// Fixed-step shots for motion review. These run only in the graphics lab.
// Moving the camera here does not add a camera mode to the browser game.
const lengths: Record<string, number> = {
  fire: 4.6,
  formation: 3.6,
  cockpitBreak: 5.35,
  plume25: 3.5,
  incinerate25: 3.65,
  melt25: 5.28,
  fracture25: 3.8,
  pane: 2.8,
  doorway: 2.6,
  rubber: 2.35,
  snowtracks: 3.1,
  beams: 3.1,
  shots: 2.2,
  waveSky: 2.7,
  ridge: 3.6,
  frost: 3.3,
  dune: 3.5,
  petal: 3.4,
}
export async function take(
  scene: string,
  frame: Frame,
  field: Field,
  prefs: Prefs,
  draw: (dt: number) => void,
  write: (index: number) => Promise<void>,
  fps: number,
) {
  const duration = lengths[scene]
  if (!duration) throw new Error('Unknown motion study ' + scene)
  const [eye, driver] = frame.pilots
  const start = { ...eye }
  const base = { ...driver }
  const emit = (e: GameEvent) => field.event(e, eye, prefs)
  const ease = (t: number) => t * t * (3 - 2 * t)
  const look = (x: number, y: number, z: number) => {
    eye.yaw = Math.atan2(x - eye.x, eye.z - z)
    eye.pitch = Math.atan2(y - eye.y - EYE_HEIGHT, Math.hypot(x - eye.x, eye.z - z))
  }
  const trigger = [0.2, 0.48, 0.79]
  const shots = frame.shots.map((q) => ({ ...q }))
  let last = -1 / fps
  const total = Math.round(duration * fps)
  for (let i = 0; i < total; i++) {
    const u = i / total
    const t = i / fps
    let dt = 1 / fps
    switch (scene) {
      case 'ridge':
      case 'frost':
      case 'dune':
      case 'petal': {
        // A steady pan through the texture wrap, an interior join, or
        // the atan meridian. Raise the eye as if clearing the outer walls.
        eye.y = 17.5 + 1.5 * Math.sin(Math.PI * u)
        const heading =
          scene === 'dune' ? -0.138 : scene === 'ridge' ? Math.PI + 0.13 : scene === 'petal' ? 0.38 : 0.13
        eye.yaw = heading + (u - 0.5) * (scene === 'frost' ? -0.7 : 0.77)
        eye.pitch = 0.029 + 0.026 * Math.sin(Math.PI * u)
        eye.z = (scene === 'ridge' ? 80 : start.z) + mix(1, -5, u)
        break
      }
      case 'cockpitBreak': {
        if (i === 0) {
          eye.hp = 0
          emit({ kind: 'blast', x: eye.x, y: eye.y, z: eye.z, team: eye.team, who: eye.id })
        }
        break
      }
      case 'formation': {
        // A single continuous shot across three overlapping debris fields.
        eye.x = mix(-5, 5, u)
        eye.z = start.z + mix(-5, 4, u)
        eye.y = 1.95 + 1.42 * u
        look(0, 1.36 + 4.6 * ease(u), base.z + 2)
        const times = [0.39, 0.8, 1.18]
        for (let k = 0; k < times.length; k++) {
          const p = frame.pilots[k + 1]
          if (t < times[k] || !p.hp) continue
          p.hp = 0
          emit({ kind: 'blast', x: p.x, y: p.y, z: p.z, team: p.team, who: p.id })
        }
        break
      }
      case 'fire':
      case 'fracture25':
      case 'melt25':
      case 'incinerate25':
      case 'plume25': {
        const slow = scene === 'fire',
          melt = scene === 'melt25'
        const angle = mix(slow ? -0.19 : 0.56, slow ? 0.22 : 0.19, u)
        const distance = slow
          ? 29 - 3.9 * u
          : scene === 'plume25'
            ? 24 + 6 * u
            : melt
              ? 11.5 - 4 * u
              : 13 + 3 * u
        eye.x = base.x + distance * Math.sin(angle)
        eye.z = base.z + distance * Math.cos(angle)
        eye.y = slow ? 1.34 * (1 - ease(u)) : melt ? 0.78 + 4.23 * ease(u) : 0.15 + 2.85 * u
        look(
          base.x + 0.52,
          melt
            ? 1.3 - 1.22 * ease(clamp(u * 2.1, 0, 1))
            : 1.38 + (slow || scene === 'plume25' ? 5.8 : 1.25) * ease(clamp((u - 0.13) / 0.91, 0, 1)),
          base.z,
        )
        if (slow) dt *= 0.43 + 0.42 * ease(u)
        if (t >= (slow ? 0.46 : 0.32) && driver.hp) {
          if (melt)
            emit({
              kind: 'beam',
              who: 'distant',
              team: eye.team,
              info: 'laser',
              x: base.x - 14,
              y: base.y + 1.33,
              z: base.z - 2,
              end: { x: base.x + 11, y: base.y + 1.33, z: base.z + 1.57 },
            })
          driver.hp = 0
          emit({
            kind: 'blast',
            x: base.x,
            y: base.y,
            z: base.z,
            team: driver.team,
            who: driver.id,
            defeat: melt
              ? 'melt'
              : scene === 'fracture25'
                ? 'fracture'
                : scene === 'incinerate25'
                  ? 'incinerate'
                  : undefined,
            end: { x: base.x - 3, y: base.y, z: base.z + 0.75 },
          })
        }
        break
      }
      case 'pane': {
        eye.x = start.x + mix(-1.64, 1.64, u)
        eye.z = start.z + 0.22 - 0.54 * Math.sin(Math.PI * u)
        eye.y = start.y + 0.16 * u
        look(171, 3.9, 118.3)
        driver.x = base.x - 7.5 + 15 * u
        driver.z = base.z + 1.9 * u
        driver.vx = 15 / duration
        driver.vz = 1.9 / duration
        break
      }
      case 'doorway': {
        eye.x = start.x + 1.02 - 2.04 * u
        eye.z = start.z + 0.25 - 0.5 * u
        eye.y = start.y - 0.42 * u
        look(-31.75, 1.82, 159.7)
        driver.z = base.z - 3.65 + 9.89 * u
        driver.yaw = Math.PI
        driver.vz = 9.89 / duration
        break
      }
      case 'rubber': {
        driver.vz = -3.8
        driver.z = base.z + driver.vz * t
        eye.z = driver.z + 4.9 - 1.09 * u
        eye.x = start.x + 0.87 * u
        eye.y = start.y + 0.085 * u
        look(base.x + 0.57, 0.63, driver.z + 1.43)
        break
      }
      case 'snowtracks': {
        const speed = 8.8
        driver.yaw = -0.52 + 0.85 * ease(u)
        driver.vx = Math.sin(driver.yaw) * speed
        driver.vz = -Math.cos(driver.yaw) * speed
        driver.x += driver.vx * dt
        driver.z += driver.vz * dt
        eye.x = driver.x + 4.61 - 6 * u
        eye.z = driver.z + 9.4 + 4.1 * u
        eye.y = 0.13 + 2.92 * ease(u)
        look(driver.x, 0.32, driver.z + 3.76)
        break
      }
      case 'beams': {
        dt *= 0.355
        eye.x = start.x + 3.3 - 6.6 * u
        eye.z = start.z + 0.63 - 1.2 * u
        eye.y = start.y + 0.72 - 0.93 * u
        look(-1.7, 1.23, 161.4)
        for (const [n, at] of trigger.entries())
          if (last < at * duration && t >= at * duration) {
            for (const e of frame.events) if (n === 2 || e.who === frame.pilots[n + 1].id) emit(e)
          }
        break
      }
      case 'shots': {
        dt *= 0.045
        for (const [k, q] of frame.shots.entries()) {
          const ref = shots[k],
            d = 5.1 - u * 8.1
          q.x = ref.x + d
          q.z = ref.z + Math.cos(q.yaw) * d
          q.life = ref.life - t * 0.045
        }
        break
      }
      case 'waveSky': {
        dt *= 0.166
        const w = frame.shots[0]
        if (!w) break
        const age = clamp(t * 0.166, 0, w.maxLife)
        w.life = w.maxLife - age
        w.radius = (age / w.maxLife) * areaRadius(field.arena.catalog.flags[w.flag]?.shot)
        if (!w.life) frame.shots.length = 0
        break
      }
    }
    last = t
    draw(dt)
    await write(i)
  }
}
