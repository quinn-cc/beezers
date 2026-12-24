import type { Catalog, Rules } from '../../src/shared/content.js'
import { worldMesh } from '../../src/shared/world-mesh.js'
import { dist } from '../../src/shared/geometry.js'
import { lineupRules } from '../../src/shared/layout.js'
import { initialMotion } from '../../src/shared/motion.js'
import { HZ, individual, paletteFor, pos, type Pilot, type XZ } from '../../src/shared/types.js'
import { Match } from '../../src/server/match.js'

const get = (id: string) => document.getElementById(id)!
const select = (id: string) => get(id) as HTMLSelectElement
const catalog: Catalog = JSON.parse(get('catalog').textContent!)
const canvas = get('board') as HTMLCanvasElement
const ctx = canvas.getContext('2d')!
const background = document.createElement('canvas')
const map = select('map'),
  mode = select('mode'),
  level = select('level'),
  scenario = select('scenario')
for (const m of Object.values(catalog.maps).sort((a, b) => a.order - b.order))
  map.add(new Option(m.name, m.id))
map.value = 'windward'
let game: Match,
  focus: Pilot,
  paused = false,
  scale = 1,
  ratio = 1
const rows = new Map<Pilot, HTMLButtonElement>()
// Frame each short drill around the actual action. Normal matches always
// show the whole map. Mouse picking uses the same world-space center.
const drills: Record<string, XZ & { width: number; height: number }> = {
  roof: { x: 12, z: 80, width: 165, height: 212 },
  counter: { x: 0, z: 21, width: 127, height: 96 },
  leap: { x: 0, z: 157, width: 165, height: 118 },
  dodge: { x: -18, z: 0, width: 148, height: 108 },
}
const center = () => drills[scenario.value] ?? { x: 0, z: 0 }
function camera(context: CanvasRenderingContext2D) {
  const s = scale * ratio
  const { x, z } = center()
  context.setTransform(s, 0, 0, s, canvas.width / 2 - x * s, canvas.height / 2 - z * s)
}
const strokes: { from: XZ; to: XZ; team: string; end: number }[] = []
const colors = (team: string) => paletteFor(game.catalog, team).hud
const coordinate = (q?: XZ) => (q ? Math.round(q.x) + '  ' + Math.round(q.z) : '—')
const display = (id: string, text: string) => {
  if (get(id).textContent !== text) get(id).textContent = text
}
const power = (p: Pilot) => (p.teamFlag ? 'Carrier' : (catalog.flags[p.flag]?.name ?? 'No power'))
function restart() {
  const dodge = scenario.value === 'dodge'
  const leap = scenario.value === 'leap'
  const test = !!drills[scenario.value]
  mode.disabled = map.disabled = test
  if (test) {
    mode.value = 'skirmish'
    map.value = 'windward'
  }
  const teams = lineupRules(catalog, catalog.maps[map.value])
  const limit = scenario.value === 'lineup' ? teams.teams.length : 2
  game = new Match(
    catalog,
    {
      ...catalog.defaults,
      teams: teams.teams.slice(0, limit),
      teamDesigns: teams.teamDesigns?.slice(0, limit),
      map: map.value,
      mode: mode.value as Rules['mode'],
      difficulty: level.value.toLowerCase() as Rules['difficulty'],
      capacity: 8,
      fill: test ? 0 : 8,
      flags: test ? 'none' : 'boosts',
      goal: 0,
      minutes: 0,
    },
    73,
  )
  game.fill()
  if (test) {
    const missile = scenario.value === 'roof'
    const driver = game.addBot('sniper', 'Nimbus', game.rules.teams[0], 'exact')
    const target = game.add('target', 'Target', game.rules.teams[1], Object.keys(catalog.models)[0])
    driver.protected = target.protected = 0
    if (dodge || leap) {
      Object.assign(driver, initialMotion(leap ? pos(14, 159) : pos(0, 0), leap ? Math.PI / 2 : 0))
      Object.assign(target, initialMotion(leap ? pos(-29, 159) : pos(-57, 0), Math.PI / 2))
      game.combat.fire(target)
    } else {
      const base = missile ? pos(0, 159) : pos(0, 42)
      Object.assign(driver, initialMotion(base, missile ? Math.PI / 2 : 0))
      Object.assign(target, initialMotion(pos(0, 0), Math.PI))
      game.flags.equip(driver, catalog.flags[missile ? 'guided-missile' : 'cloaking'])
      if (!missile) game.flags.equip(target, catalog.flags.laser)
    }
  } else if (scenario.value === 'loadout') {
    for (const [i, p] of game.frame.pilots.entries()) {
      const f = ['', '', 'shield', 'machine-gun', 'guided-missile', 'laser', 'cloaking', 'stealth'][i]
      if (f) game.flags.equip(p, catalog.flags[f])
    }
  }
  game.frame.stage = 'play'
  strokes.length = 0
  credit = 0
  focus = game.frame.pilots[0]
  rows.clear()
  get('roster').replaceChildren()
  for (const team of new Set(game.frame.pilots.map((p) => p.team))) {
    const heading = document.createElement('div')
    heading.className = 'team'
    heading.textContent = game.catalog.teams[team]?.name ?? 'Drivers'
    heading.style.color = colors(team)
    get('roster').append(heading)
    for (const p of game.frame.pilots.filter((q) => q.team === team)) {
      const row = document.createElement('button')
      row.className = 'row'
      const icon = document.createElement('i')
      icon.style.background = colors(team)
      const name = document.createElement('b')
      name.textContent = p.name
      row.append(icon, name, document.createElement('span'), document.createElement('span'))
      row.onclick = () => {
        focus = p
        draw()
      }
      get('roster').append(row)
      rows.set(p, row)
    }
  }
  for (let n = 0; n < (leap || dodge ? 1 : 21); n++) step()
  resize()
}

function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  ratio = window.devicePixelRatio || 1
  canvas.width = background.width = Math.round(w * ratio)
  canvas.height = background.height = Math.round(h * ratio)
  const m = game.map,
    [dx, dz] = m.size
  const drill = drills[scenario.value]
  scale = Math.min((w - 26) / (drill?.width ?? dx), (h - 26) / (drill?.height ?? dz))
  const c = background.getContext('2d')!
  camera(c)
  c.fillStyle = '#15282f'
  c.fillRect(-dx / 2, -dz / 2, dx, dz)
  c.strokeStyle = '#294149'
  c.lineWidth = 1 / scale
  c.strokeRect(-dx / 2, -dz / 2, dx, dz)
  for (let axis = 0; axis <= 1; axis++) {
    c.save()
    c.rotate((axis * Math.PI) / 2)
    const width = m.size[axis],
      height = m.size[1 - axis]
    for (let x = 0; x < width / 2; x += 50)
      for (const dir of [-1, 1]) {
        c.beginPath()
        c.moveTo(dir * x, -height / 2)
        c.lineTo(dir * x, height / 2)
        c.stroke()
      }
    c.restore()
  }
  c.fillStyle = '#37505a'
  if (m.surface)
    for (const f of worldMesh(m.surface).faces) {
      if (f.driveThrough || f.normal[1] < 0.3 || f.vertices[0][1] < 0.2) continue
      c.beginPath()
      for (const [x, , z] of f.vertices) c.lineTo(x, z)
      c.closePath()
      c.fill()
    }
  for (const b of m.blocks) {
    c.save()
    c.translate(...b.at)
    c.rotate((b.yaw * Math.PI) / 180)
    const [a, d] = b.size
    c.fillStyle = b.kind === 'ramp' ? '#30505c' : b.height > 12 ? '#46626b' : '#354f59'
    c.strokeStyle = '#63818b'
    c.fillRect(-a / 2, -d / 2, a, d)
    c.strokeRect(-a / 2, -d / 2, a, d)
    c.restore()
  }
  if (!individual(game.rules.mode))
    for (const [i, t] of game.rules.teams.entries()) {
      const [x, z] = m.bases[i]
      c.fillStyle = colors(t)
      c.globalAlpha = 0.23
      c.beginPath()
      c.arc(x, z, 17, 0, 2 * Math.PI)
      c.fill()
      c.globalAlpha = 1
      c.strokeStyle = colors(t)
      c.stroke()
    }
  if (game.rules.mode === 'relay')
    for (const q of m.beacons) {
      c.strokeStyle = '#eaecbb'
      c.strokeRect(q[0] - 7, q[1] - 7, 14, 14)
    }
  draw()
}

function line(a: XZ, b: XZ, color: string, width = 1.6) {
  ctx.beginPath()
  ctx.moveTo(a.x, a.z)
  ctx.lineTo(b.x, b.z)
  ctx.strokeStyle = color
  ctx.lineWidth = width / scale
  ctx.stroke()
}
function dot(p: XZ, r: number, color: string, outline = false) {
  ctx.beginPath()
  ctx.arc(p.x, p.z, r, 0, Math.PI * 2)
  if (outline) {
    ctx.lineWidth = 1.8 / scale
    ctx.strokeStyle = color
    ctx.stroke()
  } else {
    ctx.fillStyle = color
    ctx.fill()
  }
}
function draw() {
  const { frame } = game
  const info = game.bots.inspect(focus.id)
  ctx.resetTransform()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(background, 0, 0)
  camera(ctx)
  for (const q of frame.pickups) if (!q.cooldown) dot(q, 2 / scale, '#afc0c7')
  for (const f of frame.teamFlags) {
    ctx.fillStyle = f.team === '*' ? '#ffd77a' : colors(f.team)
    ctx.fillRect(f.x, f.z - 20 / scale, 11 / scale, 8 / scale)
    line(f, { x: f.x, z: f.z - 20 / scale }, '#fbf9ef')
  }
  for (const shot of frame.shots) {
    const tail = Math.min(5, 14 / scale)
    const trail = { x: shot.x - tail * Math.sin(shot.yaw), z: shot.z + tail * Math.cos(shot.yaw) }
    line(trail, shot, colors(shot.team), 2.6)
    dot(shot, 2.8 / scale, '#fcfce5')
  }
  for (const beam of strokes) line(beam.from, beam.to, colors(beam.team), 2.2)
  if (info) {
    ctx.setLineDash([5 / scale, 4 / scale])
    const green = '#dbf87d',
      orange = '#ff9f85'
    for (const risk of info.risks ?? []) dot(risk, risk.radius, orange, true)
    if (info.enemy) line(focus, info.enemy, orange, 1.8)
    if (info.landing) dot(info.landing, 13 / scale, '#83edff', true)
    ctx.setLineDash([])
    if (info.landing && drills[scenario.value]) {
      ctx.fillStyle = '#aef1ff'
      ctx.font = 'bold ' + 13 / scale + 'px system-ui'
      ctx.fillText(info.landing.y.toFixed(1) + ' m', info.landing.x + 19 / scale, info.landing.z + 4 / scale)
    }
    if (info.target) {
      let a: XZ = focus
      for (const q of [...info.path, info.target]) {
        line(a, q, green, 1.7)
        a = q
      }
      dot(info.target, 5 / scale, green, true)
    }
  }
  for (const p of frame.pilots) {
    if (!p.hp) continue
    const color = colors(p.team)
    if (p === focus) dot(p, 15 / scale, '#dbf87d', true)
    ctx.save()
    ctx.translate(p.x, p.z)
    ctx.scale(1 / scale, 1 / scale)
    if (p.y > 1) dot({ x: 0, z: 0 }, 9, '#0b141b99')
    ctx.translate(0, -Math.min(10, p.y * 0.43))
    ctx.fillStyle = p === focus ? '#e4fa89' : '#f3fafb'
    ctx.font = 'bold 12px system-ui'
    ctx.textAlign = 'center'
    ctx.fillText(p.name, 0, -17)
    ctx.rotate(p.yaw)
    ctx.beginPath()
    ctx.moveTo(0, -11)
    ctx.lineTo(-7, 8)
    ctx.lineTo(0, 5)
    ctx.lineTo(7, 8)
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
    ctx.lineWidth = 1.4
    ctx.strokeStyle = '#0a1218'
    ctx.stroke()
    ctx.restore()
  }
  const time = Math.floor(frame.tick / HZ)
  display(
    'clock',
    String(Math.floor(time / 60)).padStart(2, '0') + ' ∶ ' + String(time % 60).padStart(2, '0'),
  )
  display(
    'score',
    individual(game.rules.mode)
      ? 'Tick ' + frame.tick
      : game.rules.teams.map((t) => game.catalog.teams[t].name + '  ' + frame.scores[t]).join('    /    '),
  )
  display('name', focus.name + ' · ' + (info?.role ?? (focus.hp ? 'Observing' : 'Respawn')))
  display(
    'details',
    [info?.style && 'Style · ' + info.style, power(focus), focus.kills + (focus.kills === 1 ? ' KO' : ' KOs')]
      .filter(Boolean)
      .join(' · '),
  )
  display('intent', info?.reason ?? (focus.hp ? 'Awaiting a decision' : 'Waiting for respawn'))
  display(
    'move',
    info?.maneuver || (!focus.grounded ? 'In flight' : focus.hp ? 'On the ground' : 'Out of play'),
  )
  display('position', coordinate(focus))
  display('goal', coordinate(info?.target))
  display('height', focus.y.toFixed(1) + ' m')
  display('landing', coordinate(info?.landing))
  for (const [p, row] of rows) {
    const plan = p === focus ? info : game.bots.inspect(p.id)
    const role = p.hp ? (plan?.role ?? '—') : 'out'
    if (row.children[2].textContent !== role) row.children[2].textContent = role
    if (row.children[3].textContent !== power(p)) row.children[3].textContent = power(p)
    row.setAttribute('aria-pressed', String(p === focus))
    row.classList.toggle('dead', !p.hp)
  }
}

function pause(value: boolean) {
  paused = value
  display('pause', paused ? 'Play' : 'Pause')
}
function step() {
  if (scenario.value === 'counter') game.combat.fire(game.frame.pilots[1])
  const driver = game.frame.pilots[0]
  const airborne = !driver.grounded
  game.advance()
  const { events, tick } = game.frame
  while (strokes[0]?.end <= tick) strokes.shift()
  for (const e of events)
    if (e.kind === 'beam' && e.end && e.team)
      strokes.push({ from: e, to: e.end, team: e.team, end: tick + 12 })
  if (
    (scenario.value === 'counter' || scenario.value === 'roof') &&
    events.some((e) => e.kind === 'blast' && e.who === 'target')
  )
    pause(true)
  if (scenario.value === 'dodge' && tick === 34) pause(true)
  // A gentle touchdown doesn't generate the audible landing event.
  if (scenario.value === 'leap' && (!driver.hp || (airborne && driver.grounded))) pause(true)
  game.drainEvents()
}
function next() {
  pause(true)
  step()
  draw()
}
get('pause').onclick = () => pause(!paused)
get('step').onclick = next
get('reset').onclick = restart
for (const element of [level, map, mode, scenario]) element.onchange = restart
window.addEventListener('resize', resize)
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLSelectElement) return
  if (e.code === 'Space') {
    pause(!paused)
    e.preventDefault()
  }
  if (e.code === 'ArrowRight') {
    next()
    e.preventDefault()
  }
})
canvas.onclick = (e) => {
  const q = {
    x: center().x + (e.offsetX - canvas.clientWidth / 2) / scale,
    z: center().z + (e.offsetY - canvas.clientHeight / 2) / scale,
  }
  const p = game.frame.pilots.filter((p) => p.hp > 0).sort((a, b) => dist(a, q) - dist(b, q))[0]
  if (p && dist(p, q) * scale < 28) {
    focus = p
    draw()
  }
}
let previous = 0,
  credit = 0
function frame(now: number) {
  if (!paused) {
    credit += Math.min(0.12, (now - previous) / 1000) * HZ * Number(select('speed').value)
    if (credit >= 1) {
      while (credit >= 1 && !paused) {
        step()
        credit--
      }
      draw()
    }
  }
  previous = now
  requestAnimationFrame(frame)
}
restart()
requestAnimationFrame(frame)
