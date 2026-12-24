import * as T from 'three'
import { apocalypse, type ApocalypsePoint } from '../../shared/apocalypse.js'
import type { Team } from '../../shared/content.js'
import { paletteFor, type Arena } from '../../shared/types.js'
import { Batch } from './shapes.js'
import { crests, Pennant, silk } from './pennant.js'

const panels = new Map([['Red_for_Flag', 0], ['Green_for_Flag', 1]])
function bounds(points: ApocalypsePoint[]) {
  const box = new T.Box3()
  for (const [x,y,z] of points) box.expandByPoint(new T.Vector3(x,y,z))
  return box
}

// Each original tower sign consists of a mast and a thick, rigid wave.
// The dark seams use the awning material. Replace the whole drawing, with
// dimensions from its foot and fabric, without changing the collision mesh.
function readMasts() {
  const towers = new Map<number, { team: number; foot: T.Box3; top: number; cloth: T.Box3 }>()
  for (const mesh of apocalypse().meshes) {
    const panel = mesh.faces.find(f => panels.has(f.material))
    if (!panel) continue
    const {min,max} = bounds(mesh.vertices)
    const foot = bounds(mesh.vertices.filter(v => v[1] === min.y))
    const cloth = bounds(mesh.faces.filter(f => f.material === panel.material).flatMap(f => f.vertices))
    towers.set(panel.mesh,{ team: panels.get(panel.material)!, foot, top: max.y, cloth })
  }
  return towers
}
let masts: ReturnType<typeof readMasts> | undefined
function towers() {
  return masts ??= readMasts()
}

export function isTeamFlagMesh(mesh: number) {
  return towers().has(mesh)
}

// Broad shapes keep the team marks readable across the valley. The emblem
// is printed on the same woven surface as the hem, not a second polygon.
function standard(color: string, deep: string, mark: Team['symbol']) {
  return silk(color, undefined, (c,w,h) => {
    c.fillStyle = deep
    c.fillRect(0,0,62,h)
    c.fillRect(0,0,w,16)
    c.fillRect(0,h-16,w,16)
    c.fill(new Path2D('M432 0L369 144L432 288H512V0Z'))
    c.fillStyle = '#ffeaba'
    c.fillRect(54,0,6,h)
    c.fillRect(60,18,w,3)
    c.fillRect(60,h-21,w,3)
    c.fill(new Path2D('M444 0L381 144L444 288H464L401 144L464 0Z'))
    c.save()
    c.translate(225,h/2)
    c.scale(1.16,1)
    c.beginPath()
    c.arc(0,0,102,0,2*Math.PI)
    c.fillStyle=deep
    c.fill()
    c.strokeStyle='#ffeaba'
    c.lineWidth=5
    c.stroke()
    c.scale(1.65,1.65)
    c.translate(-50,-50)
    c.fillStyle='#fff0c8'
    c.fill(new Path2D(crests[mark]))
    c.restore()
  })
}

export function towerTeamFlags(root: T.Group, arena: Arena, low: boolean) {
  const hardware = new Batch()
  const flags: Pennant[] = []
  for (const {team,foot,top,cloth} of towers().values()) {
    const { x,y,z } = foot.getCenter(new T.Vector3())
    const diameter = foot.max.x-foot.min.x
    hardware.cylinder('#475057', [x,(y+top)/2,z], [diameter,top-y,diameter])
    for(const h of [y+0.5, cloth.min.y, cloth.max.y, top-.15])
      hardware.cylinder('#c69f64',[x,h,z],[diameter*1.36,h<y+1 ? 1.06:.28,diameter*1.36])
    const id = arena.rules.teams[team] ?? arena.map.lineup?.[team] ?? (team ? 'finches' : 'kites')
    const { body,deep } = paletteFor(arena.catalog,id)
    const mark = arena.catalog.teams[id]?.symbol ?? (team ? 'leaf' : 'star')
    const { z:width, y:height } = cloth.getSize(new T.Vector3())
    const flag = new Pennant(width, height, body, low ? 'fixed' : 'wave', standard(body,deep,mark))
    flag.root.name = 'Apocalypse · tower standard'
    const reverse = cloth.max.z < z
    flag.root.position.set(x,cloth.max.y,reverse ? cloth.max.z : cloth.min.z)
    flag.root.rotation.y = reverse ? Math.PI : 0
    root.add(flag.root)
    flags.push(flag)
  }
  const poles = hardware.mesh(new T.MeshStandardMaterial({ vertexColors:true,roughness:0.62,metalness:0.43 }))
  poles.name = 'Apocalypse · signal masts'
  root.add(poles)
  if (low) return
  // These huge sheets take longer to billow than a tank pennant. Offset
  // the gusts between towers and share the field's reduced-motion clock.
  return (wind: number) => {
    for (const [i,flag] of flags.entries()) flag.update(wind*.36 + i*1.7, 7)
  }
}
