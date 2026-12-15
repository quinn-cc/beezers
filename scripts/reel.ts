// Reproducible visual review from the actual renderer. Each input capture
// advances the simulation by a known amount in graphics/take.ts. No local
// microphone, live match or sound library is opened for the reel.
import { execFileSync } from 'node:child_process'
import { renameSync, readdirSync, statSync } from 'node:fs'
const cuts = [
  ['plume25', 'STANDARD   /   BLAST'],
  ['melt25', 'LASER   /   MOLTEN METAL'],
  ['incinerate25', 'SHOCK WAVE   /   INCINERATION'],
  ['fracture25', 'STEAMROLLER   /   FRACTURE'],
  ['beams', 'LASER AND THIEF'],
  ['shots', 'PROJECTILE TRAILS'],
  ['waveSky', 'SHOCK WAVE   /   REFRACTION'],
  ['ridge', 'WINDWARD ISLE'],
  ['frost', 'FROSTFALL'],
  ['dune', 'RED ROCK RIDGE'],
  ['petal', 'PETAL PLAZA'],
  ['doorway', 'LANTERN LIGHT'],
  ['pane', 'WINDOW REFLECTIONS'],
  ['rubber', 'TREAD LINKS'],
  ['snowtracks', 'TRACKS IN SNOW'],
  ['fire', 'SLOW MOTION   /   IGNITION'],
  ['cockpitBreak', 'COCKPIT'],
  ['formation', 'SKYTREADS'],
]
const label = process.env.LABEL ?? 'effects'
const dir = 'artifacts/visuals/' + label
if (!process.env.USE_CAPTURES) {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/graphics.ts'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      GPU: process.env.GPU ?? '1',
      LABEL: label,
      WIDTH: '1920',
      QUALITY: 'ultra',
      CLIP_EVERY: '1',
      FRAMES: '0',
      SCENES: cuts.map((c) => c[0]).join(','),
    },
  })
}
const tmp = dir + '/effects.mp4'
const inputs: string[] = []
const filters: string[] = []
const font = 'node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff'
for (const [i, [scene, heading]] of cuts.entries()) {
  const root = dir + '/' + scene
  const frames = readdirSync(root).filter((f) => /^\d{4}\.jpg$/.test(f)).length
  if (frames < 60) throw Error('Missing frames for ' + scene)
  inputs.push('-threads', '2', '-framerate', '60', '-i', root + '/%04d.jpg')
  const caption =
    'drawtext=fontfile=' +
    font +
    ':text=' +
    heading +
    ':x=65:y=60:fontsize=33:fontcolor=0xF9F3D9:box=1:boxcolor=0x09202F@0.79:boxborderw=15'
  const fade = i === cuts.length - 1 ? ',fade=out:s=' + (frames - 30) + ':n=30' : ''
  filters.push('[' + i + ':v]setpts=PTS-STARTPTS,' + caption + fade + ',format=yuv420p[v' + i + ']')
}
filters.push(cuts.map((_, i) => '[v' + i + ']').join('') + 'concat=n=' + cuts.length + ':v=1:a=0[reel]')
execFileSync(
  'ffmpeg',
  [
    '-v',
    'error',
    '-nostdin',
    '-y',
    ...inputs,
    '-filter_complex_threads',
    '3',
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[reel]',
    '-c:v',
    'libx264',
    '-threads',
    '8',
    '-crf',
    '17',
    '-preset',
    'medium',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    '-metadata',
    'title=SkyTreads • Light and motion',
    tmp,
  ],
  { stdio: 'inherit' },
)
if (statSync(tmp).size < 1024 * 1024) throw Error('Incomplete reel.')
renameSync(tmp, 'artifacts/SkyTreads-effects.mp4')
console.log('Saved ' + cuts.length + ' scenes to artifacts/SkyTreads-effects.mp4')
