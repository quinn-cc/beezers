import { readFileSync } from 'node:fs'
import { compileMod } from '../../src/shared/mods.js'
import { gameplayMods } from '../../src/server/mods.js'
import type { Match } from '../../src/server/match.js'
import { initialMotion } from '../../src/shared/motion.js'
import { pos, type Pilot } from '../../src/shared/types.js'

const locations = {
  mirage: { map: 'red-rock', mode: 'capture', settings: {} },
  // Reduce motion keeps the tank readable through the sphere in a still.
  tremors: { map: 'ashfall', mode: 'capture', settings: { exposure: 1.16, reduced: true } },
  moonrise: { map: 'moonrise-pass', mode: 'solo', settings: { exposure: 1.25 } },
} as const
export const modScenes = Object.keys(locations)

export function modScene(scene: string) {
  if (!Object.hasOwn(locations, scene)) return
  const id = scene as keyof typeof locations
  const { pack } = compileMod(JSON.parse(readFileSync('content/mods/' + id + '.json', 'utf8')))
  if (pack.preview !== id) throw Error('Preview slug does not match ' + id)
  return { pack, ...locations[id] }
}

// Stage actual pickup and landing effects. The renderer advances those
// events after texture and shader warmup so they don't expire off camera.
export function poseMod(scene: string, g: Match) {
  const [eye, driver, other] = g.frame.pilots
  const move = (p: Pilot, x: number, z: number, yaw: number, y = 0, pitch = 0) => {
    Object.assign(p, initialMotion(pos(x, z, y), yaw), { pitch, protected: 0 })
  }
  g.frame.stage = 'play'
  g.frame.pickups = []
  g.frame.pilots = [eye, driver]
  g.frame.events = []
  eye.headlights = 'on'
  if (scene === 'mirage') {
    // The echo stays at the pickup while the driver surges across the bridge.
    move(eye, -25, 136, -0.204, 20.02, -0.023)
    move(driver, -33.46, 119.57, 1.946, 19.44)
    g.flags.equip(driver, g.catalog.flags['high-speed'])
    gameplayMods(g)?.(driver, {}, true)
    if (!g.frame.echoes.length) throw Error('Missing Mirage decoy')
    move(driver, -25.33, 120.29, 2.186, 19.44)
    driver.vx = Math.sin(driver.yaw) * 29
    driver.vz = -Math.cos(driver.yaw) * 29
    return 0.292
  }
  driver.headlights = 'on'
  if (scene === 'tremors') {
    move(eye, -19, 142, 2.95, 3.1, -0.133)
    move(driver, -15.23, 161.44, 0.59)
    driver.model = 'badger'
    driver.team = 'kites'
    gameplayMods(g)?.(driver, { land: 17 }, false)
    if (!g.frame.events.some((e) => e.kind === 'wave')) throw Error('Missing landing wave')
    return 0.16
  }
  move(eye, 0, 170, -0.03, 0.58, 0.048)
  move(driver, 3.4, 150.09, -2.51)
  move(other, -4.92, 122.63, 2.92)
  g.frame.pilots.push(other)
}
