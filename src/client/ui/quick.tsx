import { tr } from '../i18n.js'
import { installedWorld } from '../../shared/installed-worlds.js'
import { lineupFor } from '../../shared/layout.js'
import { useState } from 'preact/hooks'
import { Check, Crown, Flag, Play, Route, Shield, Swords, type LucideIcon } from 'lucide-preact'
import type { Catalog, Layout, Mode, Point } from '../../shared/content.js'
import { world } from '../../shared/geometry.js'
import { botLevels, modeInfo, paletteFor } from '../../shared/types.js'
import { ordered } from '../profile.js'
import { Row } from './options.js'
import { Picker, Popup, type PopupProps } from './common.js'
import { quickRequest } from '../join.js'
import type { MenuProps } from './home.js'
import { mapProjection } from '../map-projection.js'

export const symbols: Record<Mode, LucideIcon> = {
  capture: Flag,
  relay: Route,
  skirmish: Shield,
  solo: Swords,
  crown: Crown,
}
export const modes = Object.keys(symbols) as Mode[]

// A lightweight cutaway from the actual map data also works for custom maps.
export function MapArt({
  map,
  catalog: c,
  teams = lineupFor(c, map),
}: {
  map: Layout
  catalog: Catalog
  teams?: string[]
}) {
  const {
    style: h,
    size: [w, d],
  } = map
  const imported = installedWorld(map.surface)
  const { projection, scale, offset } = mapProjection(Math.max(w, d), map.surface)
  const prism = (outline: Point[], rise: number[], floor: number, roof: string, side: string) => {
    const bottom = outline.map(([x, z]) => projection(x, z, floor))
    const top = outline.map(([x, z], i) => projection(x, z, floor + rise[i]))
    return (
      <g>
        {bottom.map(([x, y], i) => {
          const j = (i + 1) % 4
          return (
            x > bottom[j][0] && (
              <polygon
                key={i}
                points={[[x, y], bottom[j], top[j], top[i]].join(' ')}
                fill={side}
                stroke={side}
                stroke-width=".4"
              />
            )
          )
        })}
        <polygon points={top.join(' ')} fill={roof} stroke="#ffffff95" stroke-width=".64" />
      </g>
    )
  }
  const obstacles = map.blocks.slice().sort((a, b) => projection(...a.at)[1] - projection(...b.at)[1])
  const x = w * 0.5,
    z = d * 0.5
  return (
    <svg
      class="map-art"
      viewBox="-140 -84 280 168"
      aria-hidden="true"
      style={{ background: 'linear-gradient(167deg,' + h.sky + ',' + h.horizon + ')' }}
    >
      <g fill={h.cloud} opacity=".56">
        <ellipse cx="-108" cy="-6" rx="80" ry="11" />
        <ellipse cx="-71" cy="-11" rx="33" ry="14" />
        <ellipse cx="-116" cy="-20" rx="21" ry="18" />
        <ellipse cx="102" cy="32" rx="56" ry="15" />
        <ellipse cx="76" cy="31" rx="31" ry="9" />
        <ellipse cx="118" cy="14" rx="29" ry="23" />
      </g>
      {prism(
        [
          [-x, -z],
          [x, -z],
          [x, z],
          [-x, z],
        ],
        [10, 10, 10, 10],
        -10,
        h.grass,
        h.cliff,
      )}
      {prism(
        [
          [-x, -z],
          [x, -z],
          [x, z],
          [-x, z],
        ],
        [3, 3, 3, 3],
        0,
        h.tile,
        h.trim,
      )}
      <g
        transform={
          'translate(0 ' + (offset - 3 * scale) + ') scale(' + scale + ' ' + scale * 0.52 + ') rotate(-25)'
        }
      >
        {!map.surface && (
          <>
            <rect x={-x} y={-d * 0.07} width={w} height={d * 0.14} fill={h.lane} />
            <rect y={-z} x={-w * 0.07} height={d} width={w * 0.14} fill={h.lane} />
          </>
        )}
        {map.wetlands?.map((wet, i) => (
          <polyline
            key={i}
            points={(wet.path.length === 1 ? [wet.path[0], wet.path[0]] : wet.path)
              .map((p) => p.join(','))
              .join(' ')}
            fill="none"
            stroke={wet.kind === 'water' ? '#489ea9' : '#a2825e'}
            stroke-linejoin="round"
            stroke-linecap="round"
            stroke-width={wet.width}
          />
        ))}
        {!map.surface && (
          <circle
            cx={map.relay[0]}
            cy={map.relay[1]}
            r="10"
            fill={h.trim}
            stroke={h.paint}
            stroke-width="2"
          />
        )}
        {!map.basePlatforms &&
          map.bases
            .slice(0, teams.length)
            .map(([px, pz], i) => (
              <circle
                key={i}
                cx={px}
                cy={pz}
                r={Math.max(w, d) * 0.047}
                fill={paletteFor(c, teams[i]).body}
                stroke="#fff"
                stroke-width="1.6"
              />
            ))}
        {map.pickups.map(({ at: [px, pz] }, i) => (
          <circle key={i} cx={px} cy={pz} r="1.38" fill={h.paint} />
        ))}
      </g>
      {map.surface === 'apocalypse' && (
        <image href="/art/apocalypse.webp" x="-140" y="-84" width="280" height="168" />
      )}
      {imported && (
        <g stroke-linejoin="round" stroke-width=".4">
          <path d={imported.preview.sides} fill={h.trim} stroke={h.trim} />
          <path d={imported.preview.roofs} fill={h.cloud} stroke="#ffffff95" />
        </g>
      )}
      {obstacles.map((b, i) => {
        const [x, z] = b.size.map((a) => a / 2)
        const corners: Point[] = [
          [-x, -z],
          [x, -z],
          [x, z],
          [-x, z],
        ]
        const at = corners.map(([dx, dz]): Point => {
          const p = world(dx, dz, b)
          return [p.x, p.z]
        })
        const y = b.height
        return (
          <g key={i}>
            {prism(
              at,
              b.kind === 'ramp' ? [y, y, 0, 0] : [y, y, y, y],
              b.floor + 3,
              b.kind === 'crate' ? h.paint : b.kind === 'ramp' ? h.lane : h.cloud,
              h.trim,
            )}
          </g>
        )
      })}
      {map.basePlatforms?.slice(0, teams.length).map(({ floor, size: [w, d], yaw = 0 }, i) => {
        const points = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([sx, sz]) => {
          const { x, z } = world(w * 0.5 * sx, d * 0.5 * sz, { at: map.bases[i], yaw })
          return projection(x, z, floor + 3.1)
        })
        return (
          <polygon
            key={i}
            points={points.join(' ')}
            fill={paletteFor(c, teams[i]).body}
            stroke="#fff"
            stroke-width=".6"
          />
        )
      })}
      {map.gates.flat().map((gate, i) => {
        const [x, z] = projection(...gate.at, (gate.floor ?? 0) + 4)
        return <circle key={i} cx={x} cy={z} r="1.22" fill="#b0fffb" stroke={h.trim} stroke-width=".52" />
      })}
    </svg>
  )
}
type Level = keyof typeof botLevels
const levels = (Object.keys(botLevels) as Level[]).map((key) => [key, botLevels[key]] as const)
const description: Record<Level, string> = {
  rookie: 'Slower reactions and fewer dodges.',
  pilot: 'Balanced steering, aim and jump timing.',
  ace: 'Faster reactions and more accurate tracking.',
  neural: 'A trained driver aims, banks shots and dodges incoming fire.',
}
export function BotPicker({ value, change }: { value: Level; change: (level: Level) => void }) {
  return (
    <Row title={tr('Bot difficulty')} description={tr(description[value])}>
      <Picker label={tr('Bot difficulty')} options={levels} value={value} change={change} />
    </Row>
  )
}
export function Quick({ prefs: p, catalog: c, close, update, launch }: MenuProps & PopupProps) {
  const [mode, setMode] = useState(p.mode)
  const [map, select] = useState(p.map)
  const [difficulty, setDifficulty] = useState(p.difficulty)
  const layout = c.maps[map]
  const next = { ...p, mode, map, difficulty }
  const apply = () => {
    update({ mode, map, difficulty })
    close()
  }
  return (
    <Popup title={tr('Quick Play')} close={close} wide extra="quick">
      <div class="stack">
        <h3>{tr('Game mode')}</h3>
        <div class="mode-cards">
          {modes.map((id) => {
            const Icon = symbols[id]
            return (
              <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
                <Icon />
                {tr(modeInfo[id].name)}
              </button>
            )
          })}
        </div>
        <p class="mode-hint">{tr(modeInfo[mode].description)}</p>
        <h3>{tr('Map')}</h3>
        <div class="map-cards">
          {ordered(c.maps).map((m) => (
            <button
              key={m.id}
              aria-pressed={map === m.id}
              onClick={() => {
                select(m.id)
                const preset = installedWorld(m.surface)?.preset
                if (preset) setMode(preset.mode)
              }}
            >
              <MapArt map={m} catalog={c} teams={mode === 'solo' ? [] : undefined} />
              <span>
                {m.name}
                {map === m.id && <Check />}
              </span>
            </button>
          ))}
        </div>
        <p class="mode-hint">{tr(layout.description)}</p>
        <BotPicker value={difficulty} change={setDifficulty} />
      </div>
      <div class="actions">
        <button class="secondary" onClick={apply}>
          {tr('Save choice')}
        </button>
        <button
          class="primary"
          onClick={() => {
            apply()
            launch(quickRequest(next, c))
          }}
        >
          <Play fill="currentColor" />
          {tr('Play now')}
        </button>
      </div>
    </Popup>
  )
}
