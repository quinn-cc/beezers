import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

const scenes = [
  [
    'fire',
    'Breakup',
    'A quarter second after impact',
    'Look for the hot core between the steel plates. Rolling flames catch the wheels and track links as each assembly separates from the tank.',
  ],
  [
    'superpaint',
    'Team glow',
    'One core, four colors',
    'The glow, wake and sparks use the firing tank’s paint. Each shot has a white-hot center, with a gentler falloff into its own color.',
  ],
  [
    'superSide',
    'Super Bullet',
    'Along the flight path',
    'Short glints catch the rim. Look for flecks breaking away from the head and a little refraction in the air behind them.',
  ],
  [
    'breakup43',
    'Hot metal',
    'The first second after impact',
    'The same panels tumble through both frames. Patches of exposed alloy glow through the smoke while parts of the blue enamel remain intact.',
  ],
  [
    'aperture',
    'Dimension Door',
    'A portal in flight',
    'The ring opens at the muzzle and moves through buildings. Compare the blue light spilling onto the road just after launch with the same portal 25 meters into its flight.',
    'In flight',
    'Opening',
  ],
  [
    'tracerSidePeak',
    'Machine Gun',
    'The first instant of a burst',
    'The flash follows the rotating attachment and lights the road. In the next 50 milliseconds the flare fades while a thin amber tracer remains visible.',
    'After 50 ms',
    'First flash',
  ],
  [
    'mushroom52',
    'Cascade',
    'The center of a chain reaction',
    'With Gruesome Killer the dust ring marks the reach of the next knockout. The cap rises as the hot column lifts sparks and fragments out of the dust.',
    'First flash',
    'Rising cloud',
  ],
  [
    'plate-osprey-air',
    'Wings',
    'From treads to thrusters',
    'The treads stay flat while the Osprey drives. Jump to rotate the track assemblies and engage the blue thrusters. They fold back before the treads touch down.',
    'Driving',
    'Airborne',
  ],
  [
    'plume40',
    'Fire',
    'Flame inside the smoke',
    'As the hot gas rises, cooler soot folds across it. The gaps reveal pockets of fire and the shadows reach across the paving.',
  ],
  [
    'smoke',
    'Smoke',
    'A second after impact',
    'The fireball has lifted above the wreck. Watch the embers near the road and the sunlight along the edge of the smoke.',
  ],
  [
    'incinerate18',
    'Incineration',
    'A shock wave crosses the hull',
    'Heat travels through the actual armor from the point of impact. The hot metal leaves an outline of glowing flakes as it disappears.',
    'Intact',
    'Shock wave',
  ],
  [
    'fracture14',
    'Fracture',
    'Steamroller breaks the tracks',
    'The drive wheels, treads and body panels separate and fall through a cloud of dust. This contact has no flame or blast light.',
    'Intact',
    'Steamroller',
  ],
  [
    'beams',
    'Rays',
    'Two rays across the courtyard',
    'The far tank fires a team-colored Laser. The near tank sends a short cyan Thief ray with a soft white core to take a flag. Both paths resolve immediately.',
  ],
  [
    'hollow',
    'Cockpit',
    'Looking down the beam',
    'Laser has a sharp hot center. Thief has a soft white core surrounded by a cyan glow that bends the scene behind it.',
    'Laser',
    'Thief',
  ],
  [
    'pane',
    'Glass',
    'A tank in the window',
    'The red tank is behind the driver. Its reflection moves across the glass as the driver turns. The stone arch and window bars stay in front.',
  ],
  [
    'doorway',
    'Sconces',
    'Warm light on stone',
    'Light spills from the two lanterns onto the door, moss and moving armor. The light fades with distance from each fixture.',
  ],
  [
    'farLamps',
    'Distant lamps',
    'Across the courtyard',
    'Look beneath the far team flag. The glass glows on both sides of the comparison. Turning on local lighting reveals the warm spill across the masonry.',
    'Lights off',
    'Lights on',
  ],
  [
    'rubber',
    'Track links',
    'Steel, rubber and packed earth',
    'Mud collects in the grooves between the pads while the exposed ribs wear bright. Follow the pins around the front wheel.',
  ],
  [
    'snowtracks',
    'Imprints',
    'Fresh tracks in the snow',
    'Two lines of prints follow the contact points of the tracks. Each pad turns with the tank and rests on the local slope.',
  ],
  [
    'facade',
    'Architecture',
    'Stone, glass and cloth',
    'Look at the glass reflections, separate arch stones and folds between the six team flag rings. The windows and doors leave the collision surface in place.',
  ],
  [
    'brass',
    'Lacquer',
    'Paint under a moving sky',
    'The new materials separate worn steel, rubber, brass and team paint. Compare the light along the roof, wheels and tread links.',
  ],
  [
    'shots',
    'Shot types',
    'Three trails at a glance',
    'From the left, an ordinary shot, the guided flare and the longer Super Bullet. The comparison uses the same positions with the regular effect on all three.',
    'Regular',
    'Specials',
  ],
  [
    'waveSky',
    'Shock Wave',
    'The outer shell',
    'An airborne pulse shows the whole sphere. The front bends the view through it, while a tank in front of the wave stays sharp.',
    'Off',
    'On',
  ],
  [
    'waveInside',
    'Heat haze',
    'Inside the wave',
    'Look through the same cockpit as the front crosses the camera. Warm light and rising ripples reach the scenery across the arena.',
    'Off',
    'On',
  ],
  [
    'patio',
    'Reflections',
    'A reflection in rain',
    'Both sides use the same wet paving. The right side adds GPU rays against scene triangles. Watch for the tank reflected beneath its tracks.',
    'Rays off',
    'Rays on',
  ],
  [
    'arch9',
    'Sunlight',
    'Light between the arches',
    'The same late sun with volumetric shafts off and on. Look at the air above the roofline and the shade of the bridge.',
    'Shafts off',
    'Shafts on',
  ],
  [
    'ridge',
    'Windward',
    'Across Windward Isle',
    'A continuous panorama wraps around the arena. Look beyond the nearest buildings for the aqueduct, river and eastern ridge.',
  ],
  [
    'frost',
    'Frostfall',
    'A sunlit pass',
    'Each direction has its own peaks and cloud formations. The most detailed part of the painted sky spans the horizon.',
  ],
  [
    'dune',
    'Red Rock',
    'Evening on the mesa',
    'Canyon walls and an elevated village catch the last light above the arena. The sky and the windows share one panorama.',
  ],
  [
    'petal',
    'Courtyard',
    'Across the blossom court',
    'The wet stone, soft distant light and glazing share the same sky. Compare the sense of distance and contact between the tracks and the ground.',
  ],
] as const
function capture(label: string, names: string, settings = {}, baseline = false) {
  execFileSync(process.execPath, ['--import', 'tsx', 'scripts/graphics.ts'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      GPU: process.env.GPU ?? '1',
      LABEL: label,
      SCENES: names,
      WIDTH: '1440',
      QUALITY: 'ultra',
      PREFS: JSON.stringify(settings),
      BASELINE: baseline ? '1' : '0',
      FRAMES: '0',
    },
  })
}
const paired: Partial<Record<(typeof scenes)[number][0], string>> = {
  aperture: 'portal',
  tracerSidePeak: 'tracerSideLate',
  mushroom52: 'mushroom12',
  'plate-osprey-air': 'plate-osprey-ground',
  hollow: 'solid',
  incinerate18: 'intact',
  fracture14: 'intact',
}
if (!process.env.USE_CAPTURES) {
  capture('compare-lit', [...new Set([...scenes.map((s) => s[0]), ...Object.values(paired)])].join(','))
  capture('compare-base', 'shots,waveSky,waveInside', {}, true)
  capture('compare-rayoff', 'patio', { tracing: 'off' })
  capture('compare-lampoff', 'farLamps', { lights: false })
  capture('compare-shaftoff', 'arch9', { shafts: false })
}
const read = (path: string) => readFileSync(path, 'utf8')
const b64 = (path: string) => readFileSync(path).toString('base64')
function webp(name: string, folder = 'compare-lit') {
  const data = execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-i',
      'artifacts/visuals/' + folder + '/' + name + '.png',
      '-frames:v',
      '1',
      '-c:v',
      'libwebp',
      '-quality',
      '93',
      '-f',
      'webp',
      '-',
    ],
    { maxBuffer: 1024 * 1024 * 9 },
  )
  return data.toString('base64')
}
const list = scenes
  .map(([id, title, heading, details, left = 'Earlier', right = 'Updated']) => {
    const old = paired[id]
      ? webp(paired[id])
      : id === 'farLamps'
        ? webp(id, 'compare-lampoff')
        : id === 'patio'
          ? webp(id, 'compare-rayoff')
          : id === 'arch9'
            ? webp(id, 'compare-shaftoff')
            : id === 'shots' || id.startsWith('wave')
              ? webp(id, 'compare-base')
              : b64('docs/images/earlier/' + id + '.webp')
    return `<button type="button" id="${id}" data-heading="${heading}" data-left="${left}" data-right="${right}" data-details="${details}" data-before="data:image/webp;base64,${old}">
 <img src="data:image/webp;base64,${webp(id)}" alt=""><span>${title}</span></button>`
  })
  .join('')
const font = (name: string, family: string, weight: number) =>
  `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${b64('node_modules/@fontsource/' + name + '/files/' + name + '-latin-' + weight + '-normal.woff2')}) format('woff2')}`
const fonts =
  font('barlow', 'Barlow', 500) + font('barlow', 'Barlow', 600) + font('barlow-condensed', 'Condensed', 700)
const compiled = await build({
  entryPoints: ['scripts/graphics/compare-view.ts'],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
})
const licenses = read('node_modules/@fontsource/barlow/LICENSE')
const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Beezers · Graphics comparison</title>
<link rel="icon" href="data:image/svg+xml;base64,${b64('public/crest.svg')}">
<style>${fonts}${read('scripts/graphics/compare.css')}</style>
</head>
<body>
<main>
<header>
<div class="brand"><img src="data:image/svg+xml;base64,${b64('public/crest.svg')}" alt="">Beezers <small>Graphics comparison</small></div>
<a id="play" href="/" hidden>Play Beezers</a>
</header>
<div class="intro">
<h1 id="heading" aria-live="polite">Graphics comparison</h1>
<div class="controls"><span id="number"></span><button type="button" id="previous" aria-label="Previous scene">‹</button><button type="button" id="next" aria-label="Next scene">›</button></div>
</div>
<div class="layout">
<figure>
<div class="scene">
 <img id="after" alt="Current rendering">
 <div class="old"><img id="before" alt="Reference rendering"></div>
 <div class="label left" id="left"></div><div class="label right" id="right"></div>
 <div class="divider"></div><div class="grip"><svg viewBox="0 0 24 24"><path d="M8 7l-5 5 5 5m8-10l5 5-5 5"/></svg></div>
 <input type="range" min="0" max="100" value="50" id="slider" aria-label="Drag to compare scene renderings">
</div>
<figcaption class="caption"><p id="description"></p>
<div class="modes" role="group" aria-label="Compare views"><button>Earlier</button><button>Split</button><button>Updated</button></div></figcaption>
</figure>
<nav aria-label="Scenes">${list}</nav>
</div>
</main>
<!-- Beezers
${read('LICENSE')}
Barlow and Barlow Condensed
${licenses}
-->
<script>${compiled.outputFiles[0].text}</script>
</body>
</html>`
writeFileSync('artifacts/Beezers-graphics.html', page)
console.log(
  'Side-by-side comparison · ' + scenes.length + ' scenes · ' + (page.length / 1048576).toFixed(1) + ' MiB',
)
