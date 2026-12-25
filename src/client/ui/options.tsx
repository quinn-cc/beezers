import { renderPlan, type Adapter } from '../render/gpu/profile.js'
import { useAccount, nativeMenu } from './account.js'
import { KeyboardEditor } from './keyboard.js'
import { keyName } from '../bindings.js'
import { automaticLanguage, tr } from '../i18n.js'
import { languageNames, languages } from '../languages.js'
import type { ComponentChildren } from 'preact'
import { useEffect, useState, useRef } from 'preact/hooks'
import type { SoundPanel as Sound } from './contract.js'
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Gamepad2,
  Keyboard,
  Monitor,
  MousePointer2,
  PanelsTopLeft,
  Save,
  Smartphone,
  Volume2,
} from 'lucide-preact'
import type { Catalog } from '../../shared/content.js'
import {
  ordered,
  silenced,
  toggleAudio,
  defaultRadarSize,
  maxRadarSize,
  frameCaps,
  qualityChoices,
  preferenceRanges,
  type Prefs,
  type Update,
} from '../profile.js'
import { Picker, Popup, Switch, TeamPick, type PopupProps } from './common.js'

export function Row({
  title,
  children,
  description,
}: {
  title: string
  children: ComponentChildren
  description?: string
}) {
  return (
    <div class="option-row">
      <div>
        <b>{title}</b>
        {description && <p class="small">{description}</p>}
      </div>
      {children}
    </div>
  )
}
function Slider({
  label,
  value,
  range: [min, max],
  whole = false,
  change,
}: {
  label: string
  whole?: boolean
  value: number
  range: readonly [number, number]
  change: (v: number) => void
}) {
  return (
    <div class="slider">
      <input
        type="range"
        aria-label={label}
        step={whole ? 1 : 0.01}
        min={min}
        max={max}
        value={value}
        onInput={(e) => change(+e.currentTarget.value)}
      />
      <output>{whole ? value : Math.round(value * 100) + '%'}</output>
    </div>
  )
}
type OptionsProps = PopupProps & { prefs: Prefs; update: Update }
function SoundOutput({ sound }: { sound: Sound }) {
  const level = useRef<HTMLMeterElement>(null)
  const [state, update] = useState(sound.state)
  const [output, choose] = useState(sound.output)
  const [options, list] = useState<MediaDeviceInfo[]>([])
  const [reason, explain] = useState('')
  const devices = navigator.mediaDevices as
    (MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> }) | undefined
  useEffect(() => {
    sound.unlock()
    let monitor = sound.meter(),
      tick = 0,
      active = true
    let peak = 0
    const refresh = () => {
      if (!sound.canRoute || !devices?.enumerateDevices) return
      void devices
        .enumerateDevices()
        .then((d) => {
          if (active)
            list(
              d.filter(
                (it) => it.kind === 'audiooutput' && it.deviceId && it.deviceId !== 'default' && it.label,
              ),
            )
        })
        .catch(() => {})
    }
    devices?.addEventListener?.('devicechange', refresh)
    refresh()
    const read = () => {
      if (!monitor) monitor = sound.meter()
      peak = Math.max(peak * 0.78, monitor?.read() ?? 0)
      const value = Math.round(peak * 100) / 100
      if (level.current && level.current.value !== value) level.current.value = value
      update(sound.state)
      tick = window.setTimeout(read, 66)
    }
    read()
    return () => {
      active = false
      clearTimeout(tick)
      monitor?.close()
      devices?.removeEventListener?.('devicechange', refresh)
    }
  }, [sound, devices])
  async function route(id?: string) {
    explain('')
    try {
      if (id === undefined && devices?.selectAudioOutput) {
        const selected = await devices.selectAudioOutput()
        id = selected.deviceId
        if (!options.some((o) => o.deviceId === id)) list([...options, selected])
      }
      if (id === undefined) return
      await sound.route(id)
      choose(sound.output)
      sound.preview('fire')
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        explain(tr('Could not switch output. Check your browser audio settings.'))
    }
  }
  return (
    <div class="stack tight output-check">
      <div class="sound-heading">
        <strong>{tr(state === 'Playing' ? 'Audio ready' : state)}</strong>
        <meter ref={level} min={0} max={1} aria-label={tr('Output level')} />
        {state === 'Audio paused' && (
          <button data-ui-sound="none" class="secondary compact" onClick={() => sound.preview('fire')}>
            {tr('Resume')}
          </button>
        )}
      </div>
      {sound.canRoute && (options.length > 0 || output || devices?.selectAudioOutput) && (
        <div class="output-select">
          <select
            aria-label={tr('Sound output')}
            value={output}
            onChange={(e) => void route(e.currentTarget.value)}
          >
            <option value="">{tr('System default')}</option>
            {options.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || tr('Selected output')}
              </option>
            ))}
            {output && !options.some((d) => d.deviceId === output) && (
              <option value={output}>{tr('Selected output')}</option>
            )}
          </select>
          {devices?.selectAudioOutput && (
            <button data-ui-sound="none" class="secondary compact" onClick={() => void route()}>
              {tr('Choose output')}
            </button>
          )}
        </div>
      )}
      <p class="small">
        {reason ||
          (sound.local
            ? tr(
                'If the meter moves but you hear nothing, check the selected output in your system settings.',
              )
            : tr(
                'If the meter moves but you hear nothing, check the tab’s mute setting and your system output.',
              ))}
      </p>
    </div>
  )
}
function SoundMode({ prefs, update }: { prefs: Prefs; update: Update }) {
  return (
    <Row
      title={tr('Sound mode')}
      description={tr(
        'Ray-traced sound follows walls and adds delayed echoes. Regular uses direct stereo sound.',
      )}
    >
      <Picker
        label={tr('Sound mode')}
        options={[
          ['regular', tr('Regular')],
          ['traced', tr('Ray-traced')],
        ]}
        value={prefs.reflections ? 'traced' : 'regular'}
        change={(mode) => update({ reflections: mode === 'traced' })}
      />
    </Row>
  )
}
function DisplayMode({ desktop }: { desktop: boolean }) {
  const [full, setFull] = useState(!!document.fullscreenElement)
  useEffect(() => {
    const sync = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', sync)
    sync()
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  return (
    <Row
      title={tr('Display mode')}
      description={desktop ? tr('Saved for the next launch.') : tr('Applies to this tab.')}
    >
      <Picker
        label={tr('Display mode')}
        options={[
          ['fullscreen', tr('Fullscreen')],
          ['windowed', tr('Windowed')],
        ]}
        value={full ? 'fullscreen' : 'windowed'}
        change={(mode) => {
          if ((mode === 'fullscreen') === !!document.fullscreenElement) return
          void (
            mode === 'fullscreen' ? document.documentElement.requestFullscreen() : document.exitFullscreen()
          ).catch(() => {})
        }}
      />
    </Row>
  )
}
export function Settings({
  prefs: p,
  update,
  close,
  sound,
  gpu,
}: OptionsProps & { sound: Sound; gpu: Adapter }) {
  const plan = renderPlan(gpu, p)
  const adapter = gpu.name
    .replace(/^ANGLE \([^,]*,\s*/i, '')
    .split(/\/PCIe| Direct3D|, [A-Z]|\s*\(0x/)[0]
    .replace(/\s+\(TM\)/g, '')
  const primeHint =
    !sound.local &&
    !gpu.software &&
    !gpu.discrete &&
    /Intel/i.test(gpu.name) &&
    /Linux/.test(navigator.userAgent) &&
    !/Android/.test(navigator.userAgent) &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
  const power =
    plan.sceneScale < 1
      ? (p.quality === 'auto' ? tr('Auto selected Low. ') : '') +
        tr('3D resolution {percent}%. Menus and HUD stay sharp.', {
          percent: Math.round(plan.sceneScale * 100),
        })
      : p.quality === 'auto' && gpu.pressure > 0
        ? plan.low
          ? tr('Auto reduced lighting and effects for frame rate.')
          : tr('Auto reduced effects for frame rate.')
        : plan.low
          ? tr('Low uses static flags, fewer particles and sprite explosions.')
          : plan.ultra
            ? plan.volumes
              ? tr('Raymarched explosions with thermal lighting and supersampled edges.')
              : tr('Highest detail and supersampled edges.')
            : plan.high
              ? plan.volumes
                ? tr('High detail with sharp shadows and volumetric fire.')
                : tr('High detail with sharp shadows.')
              : p.quality === 'medium'
                ? tr('Dynamic lighting with a smaller effects budget.')
                : tr('Balanced for this device.')
  const [keysOpen, openKeys] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [tab, setTab] = useState<'play' | 'video' | 'hud' | 'audio'>('play')
  if (keysOpen) return <ControlsHelp prefs={p} update={update} close={() => openKeys(false)} />
  return (
    <Popup title={tr('Settings')} close={close} extra="options">
      <div class="stack">
        <div class="selector">
          {(
            [
              ['play', MousePointer2, tr('Gameplay')],
              ['video', Monitor, tr('Graphics')],
              ['hud', PanelsTopLeft, tr('HUD')],
              ['audio', Volume2, tr('Audio')],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              class={tab === id ? 'chosen' : ''}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        {tab === 'play' && (
          <div class="form-list">
            <Row title={tr('Language')}>
              <select
                class="language-picker"
                aria-label={tr('Language')}
                value={p.language}
                onChange={(e) => update({ language: e.currentTarget.value as Prefs['language'] })}
              >
                <option value="auto">
                  {tr('Automatic')} · {languageNames[automaticLanguage]}
                </option>
                {languages.map((id) => (
                  <option key={id} value={id} lang={id}>
                    {languageNames[id]}
                  </option>
                ))}
              </select>
            </Row>
            <button class="secondary" onClick={() => openKeys(true)}>
              <Keyboard />
              {tr('Customize controls')}
            </button>
            <Row
              title={tr('Mouse steering')}
              description={
                p.steering === 'classic'
                  ? tr('Point away from the center to drive. Return to the center to stop.')
                  : p.steering === 'lock'
                    ? tr('Click the arena to lock the pointer. Esc releases it.')
                    : tr('Turn with the keyboard.')
              }
            >
              <Picker
                label={tr('Mouse steering')}
                options={[
                  ['classic', tr('Center')],
                  ['lock', tr('Lock')],
                  ['keys', tr('Off')],
                ]}
                value={p.steering}
                change={(steering) => update({ steering })}
              />
            </Row>
            {p.steering !== 'keys' && (
              <Row title={tr('Sensitivity')}>
                <Slider
                  label={tr('Sensitivity')}
                  value={p.sensitivity}
                  range={preferenceRanges.sensitivity}
                  change={(sensitivity) => update({ sensitivity })}
                />
              </Row>
            )}
            <Row
              title={tr('Headlights')}
              description={tr(
                'Auto responds to dark tunnels. {key} switches to manual and toggles your lights.',
                { key: keyName(p.bindings, 'headlights') },
              )}
            >
              <Picker
                label={tr('Headlights')}
                options={[
                  ['auto', tr('Auto')],
                  ['on', tr('Manual on')],
                  ['off', tr('Manual off')],
                ]}
                value={p.headlights}
                change={(headlights) => update({ headlights })}
              />
            </Row>
            <Row title={tr('Radar range')}>
              <Picker
                label={tr('Radar range')}
                options={[
                  ['0', tr('Near')],
                  ['1', tr('Mid')],
                  ['2', tr('Far')],
                ]}
                value={String(Math.max(0, Math.round(p.radar)))}
                change={(v) => update({ radar: +v })}
              />
            </Row>
            <Row
              title={tr('Slow keyboard')}
              description={tr('{key} toggles half speed for the movement keys.', {
                key: keyName(p.bindings, 'slow'),
              })}
            >
              <Switch label={tr('Slow keyboard')} on={p.slow} toggle={(slow) => update({ slow })} />
            </Row>
            <Row
              title={tr('Flag attachments')}
              description={tr('Show changes to tank models while a power is held.')}
            >
              <Switch
                label={tr('Flag attachments')}
                on={p.attachments}
                toggle={(attachments) => update({ attachments })}
              />
            </Row>
            <Row title={tr('Touch controls')}>
              <Picker
                label={tr('Touch controls')}
                options={[
                  ['auto', tr('Auto')],
                  ['always', tr('On')],
                  ['never', tr('Off')],
                ]}
                value={p.touch}
                change={(touch) => update({ touch })}
              />
            </Row>
            <Row title={tr('Match chat')}>
              <Switch label={tr('Match chat')} on={p.chat} toggle={(chat) => update({ chat })} />
            </Row>
          </div>
        )}
        {tab === 'video' && (
          <div class="form-list">
            <div class="gpu-summary" aria-label={tr('Graphics device')}>
              <div>
                <b>{gpu.software ? tr('Software rendering') : adapter}</b>
                <span>
                  {plan.hdr ? tr('HDR lighting') : tr('Standard lighting')} ·{' '}
                  {plan.tracing ? tr('Ray tracing on') : tr('Raster lighting')} ·{' '}
                  {plan.aaLabel === 'Off' ? tr('AA off') : plan.aaLabel}
                </span>
              </div>
              <strong>{sound.local ? 'Vulkan' : 'WebGL 2'}</strong>
            </div>
            {primeHint && (
              <p class="render-note">
                {tr('This window uses Intel graphics. If you have NVIDIA PRIME, run')}{' '}
                <code>node Play-RTX.mjs</code>{' '}
                {tr('in the game folder to use the NVIDIA GPU in a separate browser profile.')}
              </p>
            )}
            <Row title={tr('Quality')} description={power}>
              <Picker
                label={tr('Quality')}
                options={qualityChoices}
                value={p.quality}
                change={(quality) => update({ quality })}
              />
            </Row>
            {document.fullscreenEnabled && <DisplayMode desktop={!!sound.local} />}
            <Row title={tr('Frame cap')} description={tr('Limit rendered frames per second.')}>
              <select
                aria-label={tr('Frame cap')}
                class="frame-cap"
                value={p.frameCap}
                onChange={(ev) => update({ frameCap: Number(ev.currentTarget.value) })}
              >
                {frameCaps.map((cap) => (
                  <option key={cap} value={cap}>
                    {cap ? cap + ' FPS' : tr('Unlimited')}
                  </option>
                ))}
              </select>
            </Row>
            <Row
              title={tr('Reduce motion')}
              description={tr('Disable motion blur and reduce particles, flashes and garage movement.')}
            >
              <Switch label={tr('Reduce motion')} on={p.reduced} toggle={(reduced) => update({ reduced })} />
            </Row>
            <button
              class="secondary compact graphics-advanced"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              {tr('Advanced')}
              {advanced ? <ChevronUp /> : <ChevronDown />}
            </button>
            {advanced && (
              <>
                <Row
                  title={tr('Frame pacing')}
                  description={tr(
                    'Auto evens out frame times at high refresh rates. Half rate uses every second refresh. The frame cap still applies.',
                  )}
                >
                  <Picker
                    label={tr('Frame pacing')}
                    options={[
                      ['auto', tr('Auto')],
                      ['native', tr('Native')],
                      ['half', tr('Half rate')],
                    ]}
                    value={p.pacing}
                    change={(pacing) => update({ pacing })}
                  />
                </Row>
                <Row
                  title={tr('Anti-aliasing')}
                  description={
                    gpu.samples || gpu.colorSamples
                      ? tr('MSAA smooths geometry. FXAA uses a faster edge filter.')
                      : tr('FXAA is available on this graphics device.')
                  }
                >
                  <Picker
                    label={tr('Anti-aliasing')}
                    options={[
                      ['auto', tr('Auto')],
                      ...(gpu.samples || gpu.colorSamples ? [['msaa', 'MSAA'] as ['msaa', string]] : []),
                      ['fxaa', 'FXAA'],
                      ['off', tr('Off')],
                    ]}
                    value={p.antialias}
                    change={(antialias) => update({ antialias })}
                  />
                </Row>
                <Row
                  title={tr('Raymarched explosions')}
                  description={
                    plan.low
                      ? tr('Choose Medium or higher for 3D fire and smoke.')
                      : tr('Render fire and smoke in 3D. Turn off to use sprites.')
                  }
                >
                  {plan.low ? (
                    <span>{tr('Sprites')}</span>
                  ) : (
                    <Switch
                      label={tr('Raymarched explosions')}
                      on={p.raymarchedFire}
                      toggle={(raymarchedFire) => update({ raymarchedFire })}
                    />
                  )}
                </Row>
                {gpu.tracing && !plan.low && (
                  <Row
                    title={tr('Ray tracing')}
                    description={tr('Trace reflections and indirect light against 3D geometry in a match.')}
                  >
                    <Picker
                      label={tr('Ray tracing')}
                      options={[
                        ['auto', tr('Auto')],
                        ['off', tr('Off')],
                        ['on', tr('On')],
                      ]}
                      value={p.tracing}
                      change={(tracing) => update({ tracing })}
                    />
                  </Row>
                )}
                {!gpu.tracing && (
                  <p class="render-note">
                    {gpu.software
                      ? tr('Ray tracing needs hardware acceleration. Auto uses Low on this device.')
                      : sound.local
                        ? tr('Ray tracing is unavailable on this graphics device.')
                        : tr('This browser lacks the graphics features needed for ray tracing.')}
                  </p>
                )}
                {gpu.tracing && plan.low && (
                  <p class="render-note">
                    {tr('Ray tracing is unavailable on Low. Select Medium or higher to use it.')}
                  </p>
                )}
                <SoundMode prefs={p} update={update} />
                {plan.hdr && (
                  <>
                    <Row
                      title={tr('Sun shafts')}
                      description={tr('Light streams through gaps in the scenery.')}
                    >
                      <Switch
                        label={tr('Sun shafts')}
                        on={p.shafts}
                        toggle={(shafts) => update({ shafts })}
                      />
                    </Row>
                    <Row title={tr('Ambient occlusion')}>
                      <Switch
                        label={tr('Ambient occlusion')}
                        on={p.ambient}
                        toggle={(ambient) => update({ ambient })}
                      />
                    </Row>
                    <Row title={tr('Bloom')}>
                      <Switch label={tr('Bloom')} on={p.bloom} toggle={(bloom) => update({ bloom })} />
                    </Row>
                    <Row
                      title={tr('Sharpness')}
                      description={tr('Restore fine surface detail after lighting.')}
                    >
                      <Slider
                        label={tr('Sharpness')}
                        range={preferenceRanges.clarity}
                        value={p.clarity}
                        change={(clarity) => update({ clarity })}
                      />
                    </Row>
                    <Row
                      title={tr('Motion blur')}
                      description={
                        p.reduced
                          ? tr('Disabled by Reduce motion.')
                          : tr('Soften camera motion while driving. Set to zero to turn off.')
                      }
                    >
                      <Slider
                        label={tr('Motion blur')}
                        range={preferenceRanges.motionBlur}
                        value={p.motionBlur}
                        change={(motionBlur) => update({ motionBlur })}
                      />
                    </Row>
                    <Row title={tr('Exposure')}>
                      <Slider
                        range={preferenceRanges.exposure}
                        label={tr('Exposure')}
                        value={p.exposure}
                        change={(exposure) => update({ exposure })}
                      />
                    </Row>
                  </>
                )}
                {!plan.low && (
                  <Row
                    title={tr('Dynamic lights')}
                    description={tr('Sconces, shots and blasts illuminate nearby surfaces.')}
                  >
                    <Switch
                      label={tr('Dynamic lights')}
                      on={p.lights}
                      toggle={(lights) => update({ lights })}
                    />
                  </Row>
                )}
              </>
            )}
          </div>
        )}
        {tab === 'hud' && (
          <div class="form-list">
            <Row
              title={tr('Radar size')}
              description={`0–${maxRadarSize} · Default ${defaultRadarSize}. Zoom changes the range separately.`}
            >
              <Slider
                label={tr('Radar size')}
                whole
                range={preferenceRanges.radarSize}
                value={p.radarSize}
                change={(radarSize) => update({ radarSize })}
              />
            </Row>
            <Row title={tr('Console size')}>
              <Slider
                range={preferenceRanges.panelScale}
                label={tr('Console size')}
                value={p.panelScale}
                change={(panelScale) => update({ panelScale })}
              />
            </Row>
            <Row title={tr('Panel opacity')}>
              <Slider
                range={preferenceRanges.opacity}
                label={tr('Panel opacity')}
                value={p.opacity}
                change={(opacity) => update({ opacity })}
              />
            </Row>
            <Row title={tr('HUD text size')}>
              <Slider
                range={preferenceRanges.hudScale}
                label={tr('HUD text size')}
                value={p.hudScale}
                change={(hudScale) => update({ hudScale })}
              />
            </Row>
            <Row title={tr('Show scores')}>
              <Switch label={tr('Show scores')} on={p.scores} toggle={(scores) => update({ scores })} />
            </Row>
            <Row title={tr('Show FPS')}>
              <Switch label={tr('Show FPS')} on={p.showFps} toggle={(showFps) => update({ showFps })} />
            </Row>
            {p.showFps && (
              <Row
                title={tr('Frame times')}
                description={tr(
                  'Show the 95th percentile and slowest frame in each half second. Lower times mean smoother motion.',
                )}
              >
                <Switch
                  label={tr('Frame times')}
                  on={p.showFrameTime}
                  toggle={(showFrameTime) => update({ showFrameTime })}
                />
              </Row>
            )}
            <Row title={tr('Show radar')}>
              <Switch
                label={tr('Show radar')}
                on={p.showRadar}
                toggle={(showRadar) => update({ showRadar })}
              />
            </Row>
            <Row title={tr('Show console')}>
              <Switch
                label={tr('Show console')}
                on={p.showConsole}
                toggle={(showConsole) => update({ showConsole })}
              />
            </Row>
            <Row title={tr('Radar flags')}>
              <Switch
                label={tr('Loose flags on radar')}
                on={p.radarFlags}
                toggle={(radarFlags) => update({ radarFlags })}
              />
            </Row>
            <Row title={tr('World flags')}>
              <Switch
                label={tr('World flags')}
                on={p.worldFlags}
                toggle={(worldFlags) => update({ worldFlags })}
              />
            </Row>
            <Row title={tr('Flag help')}>
              <Switch label={tr('Flag help')} on={p.help} toggle={(help) => update({ help })} />
            </Row>
            <Row title={tr('Player names')}>
              <Switch label={tr('Player names')} on={p.labels} toggle={(labels) => update({ labels })} />
            </Row>
          </div>
        )}
        {tab === 'audio' && (
          <div class="form-list">
            <Row title={tr('Sound')}>
              <Switch label={tr('Sound')} on={!silenced(p)} toggle={() => update(toggleAudio(p))} />
            </Row>
            <Row title={tr('Master volume')}>
              <Slider
                label={tr('Master volume')}
                value={p.volume}
                range={preferenceRanges.volume}
                change={(volume) => update({ volume, muted: false })}
              />
            </Row>
            <SoundMode prefs={p} update={update} />
            <SoundOutput sound={sound} />
          </div>
        )}
        <button data-ui-sound="drop" class="primary" onClick={close}>
          {tr('Done')}
        </button>
      </div>
    </Popup>
  )
}

const gamepad = [
  ['Drive and steer', 'Left stick'],
  ['Fire', 'RT'],
  ['Jump', 'A'],
  ['Spawn / identify / restart', 'B'],
  ['Drop flag', 'X'],
  ['Use flag / lock', 'RB'],
  ['Pass objective', 'Y'],
  ['Scoreboard', 'View'],
  ['Menu', 'Start'],
]
export function ControlsHelp({ close, prefs, update }: OptionsProps) {
  const [tab, select] = useState<'keyboard' | 'gamepad' | 'touch'>('keyboard')
  return (
    <Popup title={tr('Controls')} close={close} extra="help">
      <div class="stack">
        <div class="selector">
          {(
            [
              ['keyboard', Keyboard, tr('Keyboard')],
              ['gamepad', Gamepad2, tr('Gamepad')],
              ['touch', Smartphone, tr('Touch')],
            ] as const
          ).map(([id, Icon, label]) => (
            <button
              key={id}
              class={tab === id ? 'chosen' : ''}
              aria-pressed={tab === id}
              onClick={() => select(id)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
        <p>
          {tab === 'keyboard'
            ? tr(
                'Move the pointer to start steering. Center it to stop, or use a movement key to switch back to the keyboard. Left click fires, middle click drops a flag and right click identifies a driver.',
              )
            : tab === 'gamepad'
              ? tr(
                  'Connect a standard controller, then press a button in the arena. Use the mouse or touch to navigate menus.',
                )
              : tr(
                  'Steer with the left stick. Tap the large circle to fire. The arrow jumps, the scan button identifies a driver and the X drops your flag.',
                )}
        </p>
        {tab === 'keyboard' && <KeyboardEditor prefs={prefs} update={update} />}
        {tab === 'gamepad' && (
          <div class="binding-grid">
            {gamepad.map(([label, ...binding]) => (
              <div key={label}>
                <span>{tr(label)}</span>
                {binding.map((k) => (
                  <kbd key={k}>{tr(k)}</kbd>
                ))}
              </div>
            ))}
          </div>
        )}
        <h3>{tr('On the field')}</h3>
        <p>
          {tr(
            'White flags reveal their effect on pickup. Team flags keep their colors. Carry one flag at a time. Drop a power before taking a rival team’s flag.',
          )}
        </p>
        <p>
          {tr(
            'White bars beside the sight are ready shots. Green fills each red bar as it reloads. Tap once per shot or hold for repeat fire when available. A shield counts hits left and a lightning bolt counts remaining uses. Press {key} or right click to spawn when you join and to restart after a knockout.',
            { key: keyName(prefs.bindings, 'restart') },
          )}
        </p>
        <div class="tip">
          <Camera />
          {tr(
            'Hold jump to jump again when you land. With Wings, press jump again in midair to extend your flight.',
          )}
        </div>
      </div>
    </Popup>
  )
}

export function PilotForm({
  catalog: c,
  prefs: p,
  update,
  close,
  show,
}: OptionsProps & { catalog: Catalog; show: (screen: 'account' | 'register') => void }) {
  const { account } = useAccount()
  const [name, rename] = useState(p.name)
  const [team, choose] = useState(p.team)
  return (
    <Popup title={tr('Pilot profile')} close={close}>
      <form
        class="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          update(account?.player ? { team } : { name: name.trim(), team })
          close()
        }}
      >
        <label class="form-label">
          {tr('Call sign')}
          <input
            value={name}
            readOnly={!!account?.player}
            placeholder={tr('Pilot name')}
            onInput={(e) => rename(e.currentTarget.value.replace(/[\p{Cc}\p{Cf}]/gu, ''))}
            maxLength={16}
            required
            autoComplete="off"
            spellcheck={false}
          />
        </label>
        {account?.enabled && (
          <div class="account-links">
            <button class="link" type="button" onClick={() => show('account')}>
              {account.player ? tr('My account') : tr('Sign in')}
            </button>
            {!account.player && account.secure && account.delivery !== 'off' && (
              <button
                class="link"
                type="button"
                onClick={() => {
                  if (name.trim()) update({ name: name.trim() })
                  show('register')
                }}
              >
                {tr('Reserve name')}
              </button>
            )}
            {!nativeMenu() && (
              <a class="link" href="/community/">
                {tr('Groups and forums')}
              </a>
            )}
          </div>
        )}
        <div class="stack tight">
          <h3>{tr('Preferred team')}</h3>
          <TeamPick catalog={c} team={team} ids={ordered(c.teams).map((t) => t.id)} change={choose} />
          <p>
            <b>{c.teams[team].name}</b> {tr('· The server balances teams when you join.')}
          </p>
        </div>
        <button disabled={!name.trim()} class="primary" type="submit">
          <Save />
          {tr('Save profile')}
        </button>
      </form>
    </Popup>
  )
}
