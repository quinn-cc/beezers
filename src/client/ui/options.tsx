import { renderPlan, type Adapter } from '../render/gpu/profile.js'
import { useAccount, nativeMenu } from './account.js'
import { matchClips } from '../clips.js'
import { KeyboardEditor } from './keyboard.js'
import { keyName } from '../bindings.js'
import type { ComponentChildren } from 'preact'
import { useEffect, useState, useRef } from 'preact/hooks'
import { cueNames, type Cue } from '../cues.js'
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
      peak = Math.max(peak * 0.935, monitor?.read() ?? 0)
      if (level.current) level.current.value = peak
      update(sound.state)
      tick = requestAnimationFrame(read)
    }
    read()
    return () => {
      active = false
      cancelAnimationFrame(tick)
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
        explain('Could not switch output. Check your browser audio settings.')
    }
  }
  return (
    <div class="stack tight output-check">
      <div class="sound-heading">
        <strong>{state === 'Playing' ? 'Audio ready' : state}</strong>
        <meter ref={level} min={0} max={1} aria-label="Output level" />
        {state === 'Audio paused' && (
          <button data-ui-sound="none" class="secondary compact" onClick={() => sound.preview('fire')}>
            Resume
          </button>
        )}
      </div>
      {sound.canRoute && (options.length > 0 || output || devices?.selectAudioOutput) && (
        <div class="clip-select">
          <select
            aria-label="Sound output"
            value={output}
            onChange={(e) => void route(e.currentTarget.value)}
          >
            <option value="">System default</option>
            {options.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || 'Selected output'}
              </option>
            ))}
            {output && !options.some((d) => d.deviceId === output) && (
              <option value={output}>Selected output</option>
            )}
          </select>
          {devices?.selectAudioOutput && (
            <button data-ui-sound="none" class="secondary compact" onClick={() => void route()}>
              Choose output
            </button>
          )}
        </div>
      )}
      <p class="small">
        {reason ||
          (sound.local
            ? 'If the meter moves but you hear nothing, check the selected output in your system settings.'
            : 'If the meter moves but you hear nothing, check the tab’s mute setting and your system output.')}
      </p>
    </div>
  )
}
function AudioLibrary({ sound, muted }: { sound: Sound; muted: boolean }) {
  const [key, select] = useState<Cue>('fire')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const pick = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement>(null)
  const [batch, review] = useState<Map<Cue, File>>()
  const [reset, askReset] = useState(false)
  const bank = sound.clips
  const [clip, show] = useState(bank.get(key))
  const [scanning, scan] = useState(true)
  useEffect(() => {
    let active = true
    void bank.loaded.then(() => {
      if (active) {
        show(bank.get(key))
        scan(false)
      }
    })
    return () => {
      active = false
    }
  }, [bank, key])
  const inUse = () => Object.keys(cueNames).filter((c) => bank.override(c as Cue)) as Cue[]
  async function applyBatch() {
    setBusy(true)
    setStatus('')
    try {
      await bank.loaded
      if (reset) {
        for (const cue of inUse()) await bank.remove(cue)
        setStatus('Local overrides removed.')
      } else if (batch) {
        let ok = 0,
          local = 0
        for (const [cue, file] of batch) {
          try {
            await bank.set(cue, file)
            ok++
            if (!bank.override(cue)?.saved) local++
          } catch {
            /* Keep the previous clip if this decode failed. */
          }
        }
        setStatus(
          'Imported ' +
            ok +
            ' of ' +
            batch.size +
            ' sounds.' +
            (local ? ' ' + local + ' for this tab only.' : '') +
            (batch.size > ok ? ' Check the file types, size and length.' : ''),
        )
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'The library could not be updated.')
    } finally {
      show(bank.get(key))
      review(undefined)
      askReset(false)
      setBusy(false)
    }
  }
  async function change(file?: File) {
    setBusy(true)
    setStatus('')
    try {
      if (file) await bank.set(key, file)
      else await bank.remove(key)
      show(bank.get(key))
      if (!muted) sound.preview(key)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Could not update this sound.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section class="custom-sounds stack tight" aria-label="Sound library">
      <div class="sound-heading">
        <h3>Sound library</h3>
        <button
          class="secondary compact"
          disabled={scanning || busy}
          onClick={async () => {
            sound.unlock()
            scan(true)
            await bank.refresh()
            show(bank.get(key))
            scan(false)
            setStatus(
              bank.available ? 'Sound library refreshed.' : 'Couldn’t load the built-in sounds. Try again.',
            )
          }}
        >
          Rescan
        </button>
      </div>
      <p class="small">
        {scanning
          ? 'Loading sounds…'
          : bank.installed
            ? bank.installed + ' installed WAVs · Ready to play.'
            : 'Couldn’t load the built-in sounds. Try Rescan.'}{' '}
        You can replace individual sounds on this device.
      </p>
      <div class="clip-select">
        <select
          aria-label="Sound event"
          disabled={busy}
          value={key}
          onChange={(e) => {
            select(e.currentTarget.value as Cue)
            setStatus('')
          }}
        >
          {Object.entries(cueNames).map(([value, title]) => (
            <option key={value} value={value}>
              {title}
            </option>
          ))}
        </select>
        <button
          class="secondary compact"
          data-ui-sound="none"
          disabled={muted || busy || !bank.get(key)}
          onClick={() => sound.preview(key)}
        >
          <Volume2 />
          Listen
        </button>
      </div>
      <div class="clip-select">
        <input
          ref={pick}
          hidden
          type="file"
          aria-label="Audio file"
          accept="audio/wav,.wav"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) void change(f)
          }}
        />
        <button
          class="secondary compact"
          disabled={busy || !!batch || reset}
          onClick={() => pick.current?.click()}
        >
          Choose clip
        </button>
        {bank.override(key) && (
          <button
            data-ui-sound="none"
            class="secondary compact"
            disabled={busy || !!batch || reset}
            onClick={() => void change()}
          >
            Reset sound
          </button>
        )}
      </div>
      <input
        ref={(node) => {
          folder.current = node
          if (node) node.setAttribute('webkitdirectory', '')
        }}
        hidden
        type="file"
        multiple
        aria-label="Sound folder"
        onChange={(e) => {
          const matches = matchClips(Array.from(e.currentTarget.files ?? []))
          e.currentTarget.value = ''
          setStatus(matches.size ? '' : 'No matching sound names. Try fire.wav, jump.wav or explosion.wav.')
          if (matches.size) review(matches)
        }}
      />
      {!batch && !reset ? (
        <div class="clip-select">
          <button class="secondary compact" disabled={busy} onClick={() => folder.current?.click()}>
            Import folder
          </button>
          {!!inUse().length && (
            <button
              class="secondary compact"
              disabled={busy}
              onClick={() => {
                askReset(true)
                setStatus('')
              }}
            >
              Reset all clips
            </button>
          )}
        </div>
      ) : (
        <div class="clip-review stack tight">
          {batch ? (
            <>
              <strong>
                {batch.size} matching sounds · Replacing{' '}
                {Array.from(batch.keys()).filter((k) => bank.override(k)).length}
              </strong>
              <ul>
                {Array.from(batch).map(([cue, file]) => (
                  <li key={cue}>
                    <span>{cueNames[cue]}</span>
                    <span>{file.name}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Remove all imported sounds from {sound.local ? 'this profile' : 'this browser'}?</p>
          )}
          <div class="clip-select">
            <button class="secondary compact" disabled={busy} onClick={() => void applyBatch()}>
              {reset ? 'Remove clips' : 'Import sounds'}
            </button>
            <button
              class="secondary compact"
              data-ui-sound="drop"
              disabled={busy}
              onClick={() => {
                review(undefined)
                askReset(false)
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <p class="small clip-status" role="status">
        {status ||
          (busy
            ? 'Loading audio…'
            : clip
              ? clip.name + (bank.override(key) ? (clip.saved ? '' : ' · This tab only') : ' · Installed')
              : 'No WAV loaded')}
        {muted ? ' · Sound muted' : ''}
      </p>
      <p class="small">
        {sound.local ? 'Imported WAVs stay on this computer.' : 'Imported WAVs stay in this browser.'} Up to 6
        seconds and 4 MB each.
      </p>
    </section>
  )
}
function SoundMode({ prefs, update }: { prefs: Prefs; update: Update }) {
  return (
    <Row
      title="Sound mode"
      description="Ray-traced sound follows walls and adds delayed echoes. Regular uses direct stereo sound."
    >
      <Picker
        label="Sound mode"
        options={[
          ['regular', 'Regular'],
          ['traced', 'Ray-traced'],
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
    <Row title="Display mode" description={desktop ? 'Saved for the next launch.' : 'Applies to this tab.'}>
      <Picker
        label="Display mode"
        options={[
          ['fullscreen', 'Fullscreen'],
          ['windowed', 'Windowed'],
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
    p.quality === 'auto' && gpu.pressure > 0
      ? 'Auto adjusted for frame rate. ' +
        (plan.low ? 'Basic lighting.' : Math.round(plan.scale * 100) + '% render scale.')
      : plan.low
        ? 'Low uses static flags, fewer particles and sprite explosions.'
        : plan.ultra
          ? plan.volumes
            ? 'Raymarched explosions with thermal lighting and supersampled edges.'
            : 'Highest detail and supersampled edges.'
          : plan.high
            ? plan.volumes
              ? 'High detail with sharp shadows and volumetric fire.'
              : 'High detail with sharp shadows.'
            : p.quality === 'medium'
              ? 'Dynamic lighting with a smaller effects budget.'
              : 'Balanced for this device.'
  const [keysOpen, openKeys] = useState(false)
  const [advanced, setAdvanced] = useState(false)
  const [tab, setTab] = useState<'play' | 'video' | 'hud' | 'audio'>('play')
  if (keysOpen) return <ControlsHelp prefs={p} update={update} close={() => openKeys(false)} />
  return (
    <Popup title="Settings" close={close} extra="options">
      <div class="stack">
        <div class="selector">
          {(
            [
              ['play', MousePointer2, 'Gameplay'],
              ['video', Monitor, 'Graphics'],
              ['hud', PanelsTopLeft, 'HUD'],
              ['audio', Volume2, 'Audio'],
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
            <button class="secondary" onClick={() => openKeys(true)}>
              <Keyboard />
              Customize controls
            </button>
            <Row
              title="Mouse steering"
              description={
                p.steering === 'classic'
                  ? 'Point away from the center to drive. Return to the center to stop.'
                  : p.steering === 'lock'
                    ? 'Click the arena to lock the pointer. Esc releases it.'
                    : 'Turn with the keyboard.'
              }
            >
              <Picker
                label="Mouse steering"
                options={[
                  ['classic', 'Center'],
                  ['lock', 'Lock'],
                  ['keys', 'Off'],
                ]}
                value={p.steering}
                change={(steering) => update({ steering })}
              />
            </Row>
            {p.steering !== 'keys' && (
              <Row title="Sensitivity">
                <Slider
                  label="Sensitivity"
                  value={p.sensitivity}
                  range={preferenceRanges.sensitivity}
                  change={(sensitivity) => update({ sensitivity })}
                />
              </Row>
            )}
            <Row
              title="Headlights"
              description={`Auto responds to dark tunnels. ${keyName(p.bindings, 'headlights')} switches to manual and toggles your lights.`}
            >
              <Picker
                label="Headlights"
                options={[
                  ['auto', 'Auto'],
                  ['on', 'Manual on'],
                  ['off', 'Manual off'],
                ]}
                value={p.headlights}
                change={(headlights) => update({ headlights })}
              />
            </Row>
            <Row title="Radar range">
              <Picker
                label="Radar range"
                options={[
                  ['0', 'Near'],
                  ['1', 'Mid'],
                  ['2', 'Far'],
                ]}
                value={String(Math.max(0, Math.round(p.radar)))}
                change={(v) => update({ radar: +v })}
              />
            </Row>
            <Row
              title="Slow keyboard"
              description={keyName(p.bindings, 'slow') + ' toggles half speed for the movement keys.'}
            >
              <Switch label="Slow keyboard" on={p.slow} toggle={(slow) => update({ slow })} />
            </Row>
            <Row title="Flag attachments" description="Show changes to tank models while a power is held.">
              <Switch
                label="Flag attachments"
                on={p.attachments}
                toggle={(attachments) => update({ attachments })}
              />
            </Row>
            <Row title="Touch controls">
              <Picker
                label="Touch controls"
                options={[
                  ['auto', 'Auto'],
                  ['always', 'On'],
                  ['never', 'Off'],
                ]}
                value={p.touch}
                change={(touch) => update({ touch })}
              />
            </Row>
            <Row title="Match chat">
              <Switch label="Match chat" on={p.chat} toggle={(chat) => update({ chat })} />
            </Row>
          </div>
        )}
        {tab === 'video' && (
          <div class="form-list">
            <div class="gpu-summary" aria-label="Graphics device">
              <div>
                <b>{gpu.software ? 'Software rendering' : adapter}</b>
                <span>
                  {plan.hdr ? 'HDR lighting' : 'Standard lighting'} ·{' '}
                  {plan.tracing ? 'Ray tracing on' : 'Raster lighting'} ·{' '}
                  {plan.aaLabel === 'Off' ? 'AA off' : plan.aaLabel}
                </span>
              </div>
              <strong>{sound.local ? 'Vulkan' : 'WebGL 2'}</strong>
            </div>
            {primeHint && (
              <p class="render-note">
                This window uses Intel graphics. If you have NVIDIA PRIME, run <code>node Play-RTX.mjs</code>{' '}
                in the game folder to use the NVIDIA GPU in a separate browser profile.
              </p>
            )}
            <Row title="Quality" description={power}>
              <Picker
                label="Quality"
                options={qualityChoices}
                value={p.quality}
                change={(quality) => update({ quality })}
              />
            </Row>
            {document.fullscreenEnabled && <DisplayMode desktop={!!sound.local} />}
            <Row title="Frame cap" description="Limit rendered frames per second.">
              <select
                aria-label="Frame cap"
                class="frame-cap"
                value={p.frameCap}
                onChange={(ev) => update({ frameCap: Number(ev.currentTarget.value) })}
              >
                {frameCaps.map((cap) => (
                  <option key={cap} value={cap}>
                    {cap ? cap + ' FPS' : 'Unlimited'}
                  </option>
                ))}
              </select>
            </Row>
            <Row
              title="Reduce motion"
              description="Disable motion blur and reduce particles, flashes and garage movement."
            >
              <Switch label="Reduce motion" on={p.reduced} toggle={(reduced) => update({ reduced })} />
            </Row>
            <button
              class="secondary compact graphics-advanced"
              aria-expanded={advanced}
              onClick={() => setAdvanced(!advanced)}
            >
              Advanced
              {advanced ? <ChevronUp /> : <ChevronDown />}
            </button>
            {advanced && (
              <>
                <Row
                  title="Frame pacing"
                  description="Auto evens out frame times at high refresh rates. Half rate uses every second refresh. The frame cap still applies."
                >
                  <Picker
                    label="Frame pacing"
                    options={[
                      ['auto', 'Auto'],
                      ['native', 'Native'],
                      ['half', 'Half rate'],
                    ]}
                    value={p.pacing}
                    change={(pacing) => update({ pacing })}
                  />
                </Row>
                <Row
                  title="Anti-aliasing"
                  description={
                    gpu.samples || gpu.colorSamples
                      ? 'MSAA smooths geometry. FXAA uses a faster edge filter.'
                      : 'FXAA is available on this graphics device.'
                  }
                >
                  <Picker
                    label="Anti-aliasing"
                    options={[
                      ['auto', 'Auto'],
                      ...(gpu.samples || gpu.colorSamples ? [['msaa', 'MSAA'] as ['msaa', string]] : []),
                      ['fxaa', 'FXAA'],
                      ['off', 'Off'],
                    ]}
                    value={p.antialias}
                    change={(antialias) => update({ antialias })}
                  />
                </Row>
                <Row
                  title="Raymarched explosions"
                  description={
                    plan.low
                      ? 'Choose Medium or higher for 3D fire and smoke.'
                      : 'Render fire and smoke in 3D. Turn off to use sprites.'
                  }
                >
                  {plan.low ? (
                    <span>Sprites</span>
                  ) : (
                    <Switch
                      label="Raymarched explosions"
                      on={p.raymarchedFire}
                      toggle={(raymarchedFire) => update({ raymarchedFire })}
                    />
                  )}
                </Row>
                {gpu.tracing && !plan.low && (
                  <Row
                    title="Ray tracing"
                    description="Trace reflections and indirect light against 3D geometry in a match."
                  >
                    <Picker
                      label="Ray tracing"
                      options={[
                        ['auto', 'Auto'],
                        ['off', 'Off'],
                        ['on', 'On'],
                      ]}
                      value={p.tracing}
                      change={(tracing) => update({ tracing })}
                    />
                  </Row>
                )}
                {!gpu.tracing && (
                  <p class="render-note">
                    {gpu.software
                      ? 'Ray tracing needs hardware acceleration. Auto uses Low on this device.'
                      : sound.local
                        ? 'Ray tracing is unavailable on this graphics device.'
                        : 'This browser lacks the graphics features needed for ray tracing.'}
                  </p>
                )}
                {gpu.tracing && plan.low && (
                  <p class="render-note">
                    Ray tracing is unavailable on Low. Select Medium or higher to use it.
                  </p>
                )}
                <SoundMode prefs={p} update={update} />
                {plan.hdr && (
                  <>
                    <Row title="Sun shafts" description="Light streams through gaps in the scenery.">
                      <Switch label="Sun shafts" on={p.shafts} toggle={(shafts) => update({ shafts })} />
                    </Row>
                    <Row title="Ambient occlusion">
                      <Switch
                        label="Ambient occlusion"
                        on={p.ambient}
                        toggle={(ambient) => update({ ambient })}
                      />
                    </Row>
                    <Row title="Bloom">
                      <Switch label="Bloom" on={p.bloom} toggle={(bloom) => update({ bloom })} />
                    </Row>
                    <Row title="Sharpness" description="Restore fine surface detail after lighting.">
                      <Slider
                        label="Sharpness"
                        range={preferenceRanges.clarity}
                        value={p.clarity}
                        change={(clarity) => update({ clarity })}
                      />
                    </Row>
                    <Row
                      title="Motion blur"
                      description={
                        p.reduced
                          ? 'Disabled by Reduce motion.'
                          : 'Soften camera motion while driving. Set to zero to turn off.'
                      }
                    >
                      <Slider
                        label="Motion blur"
                        range={preferenceRanges.motionBlur}
                        value={p.motionBlur}
                        change={(motionBlur) => update({ motionBlur })}
                      />
                    </Row>
                    <Row title="Exposure">
                      <Slider
                        range={preferenceRanges.exposure}
                        label="Exposure"
                        value={p.exposure}
                        change={(exposure) => update({ exposure })}
                      />
                    </Row>
                  </>
                )}
                {!plan.low && (
                  <Row
                    title="Dynamic lights"
                    description="Sconces, shots and blasts illuminate nearby surfaces."
                  >
                    <Switch label="Dynamic lights" on={p.lights} toggle={(lights) => update({ lights })} />
                  </Row>
                )}
              </>
            )}
          </div>
        )}
        {tab === 'hud' && (
          <div class="form-list">
            <Row
              title="Radar size"
              description={`0–${maxRadarSize} · Default ${defaultRadarSize}. Zoom changes the range separately.`}
            >
              <Slider
                label="Radar size"
                whole
                range={preferenceRanges.radarSize}
                value={p.radarSize}
                change={(radarSize) => update({ radarSize })}
              />
            </Row>
            <Row title="Console size">
              <Slider
                range={preferenceRanges.panelScale}
                label="Console size"
                value={p.panelScale}
                change={(panelScale) => update({ panelScale })}
              />
            </Row>
            <Row title="Panel opacity">
              <Slider
                range={preferenceRanges.opacity}
                label="Panel opacity"
                value={p.opacity}
                change={(opacity) => update({ opacity })}
              />
            </Row>
            <Row title="HUD text size">
              <Slider
                range={preferenceRanges.hudScale}
                label="HUD text size"
                value={p.hudScale}
                change={(hudScale) => update({ hudScale })}
              />
            </Row>
            <Row title="Show scores">
              <Switch label="Show scores" on={p.scores} toggle={(scores) => update({ scores })} />
            </Row>
            <Row title="Show FPS">
              <Switch label="Show FPS" on={p.showFps} toggle={(showFps) => update({ showFps })} />
            </Row>
            {p.showFps && (
              <Row
                title="Frame times"
                description="Show the 95th percentile and slowest frame in each half second. Lower times mean smoother motion."
              >
                <Switch
                  label="Frame times"
                  on={p.showFrameTime}
                  toggle={(showFrameTime) => update({ showFrameTime })}
                />
              </Row>
            )}
            <Row title="Show radar">
              <Switch label="Show radar" on={p.showRadar} toggle={(showRadar) => update({ showRadar })} />
            </Row>
            <Row title="Show console">
              <Switch
                label="Show console"
                on={p.showConsole}
                toggle={(showConsole) => update({ showConsole })}
              />
            </Row>
            <Row title="Radar flags">
              <Switch label="Radar flags" on={p.radarFlags} toggle={(radarFlags) => update({ radarFlags })} />
            </Row>
            <Row title="World flags">
              <Switch label="World flags" on={p.worldFlags} toggle={(worldFlags) => update({ worldFlags })} />
            </Row>
            <Row title="Flag help">
              <Switch label="Flag help" on={p.help} toggle={(help) => update({ help })} />
            </Row>
            <Row title="Player names">
              <Switch label="Player names" on={p.labels} toggle={(labels) => update({ labels })} />
            </Row>
          </div>
        )}
        {tab === 'audio' && (
          <div class="form-list">
            <Row title="Sound">
              <Switch label="Sound" on={!silenced(p)} toggle={() => update(toggleAudio(p))} />
            </Row>
            <Row title="Master volume">
              <Slider
                label="Master volume"
                value={p.volume}
                range={preferenceRanges.volume}
                change={(volume) => update({ volume, muted: false })}
              />
            </Row>
            <SoundMode prefs={p} update={update} />
            <SoundOutput sound={sound} />
            <AudioLibrary sound={sound} muted={silenced(p)} />
          </div>
        )}
        <button data-ui-sound="drop" class="primary" onClick={close}>
          Done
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
  ['Pass objective', 'Y'],
  ['Scoreboard', 'View'],
  ['Menu', 'Start'],
]
export function ControlsHelp({ close, prefs, update }: OptionsProps) {
  const [tab, select] = useState<'keyboard' | 'gamepad' | 'touch'>('keyboard')
  return (
    <Popup title="Controls" close={close} extra="help">
      <div class="stack">
        <div class="selector">
          {(
            [
              ['keyboard', Keyboard, 'Keyboard'],
              ['gamepad', Gamepad2, 'Gamepad'],
              ['touch', Smartphone, 'Touch'],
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
            ? 'Move the pointer to start steering. Center it to stop, or use a movement key to switch back to the keyboard. Left click fires, middle click drops a flag and right click identifies a driver.'
            : tab === 'gamepad'
              ? 'Connect a standard controller, then press a button in the arena. Use the mouse or touch to navigate menus.'
              : 'Steer with the left stick. Tap the large circle to fire. The arrow jumps, the scan button identifies a driver and the X drops your flag.'}
        </p>
        {tab === 'keyboard' && <KeyboardEditor prefs={prefs} update={update} />}
        {tab === 'gamepad' && (
          <div class="binding-grid">
            {gamepad.map(([label, ...binding]) => (
              <div key={label}>
                <span>{label}</span>
                {binding.map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </div>
            ))}
          </div>
        )}
        <h3>On the field</h3>
        <p>
          White flags reveal their effect on pickup. Team flags keep their colors. Carry one flag at a time.
          Drop a power before taking a rival team’s flag.
        </p>
        <p>
          White bars beside the sight are ready shots. Green fills each red bar as it reloads. Tap once per
          shot or hold for repeat fire when available. A shield counts hits left and a lightning bolt counts
          remaining uses. Press {keyName(prefs.bindings, 'restart')} or right click to spawn when you join and
          to restart after a knockout.
        </p>
        <div class="tip">
          <Camera />
          Hold jump to jump again when you land. With Wings, press jump again in midair to extend your flight.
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
    <Popup title="Pilot profile" close={close}>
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
          Call sign
          <input
            value={name}
            readOnly={!!account?.player}
            placeholder="Pilot name"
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
              {account.player ? 'My account' : 'Sign in'}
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
                Reserve name
              </button>
            )}
            {!nativeMenu() && (
              <a class="link" href="/community/">
                Groups and forums
              </a>
            )}
          </div>
        )}
        <div class="stack tight">
          <h3>Preferred team</h3>
          <TeamPick catalog={c} team={team} ids={ordered(c.teams).map((t) => t.id)} change={choose} />
          <p>
            <b>{c.teams[team].name}</b> · The server balances teams when you join.
          </p>
        </div>
        <button disabled={!name.trim()} class="primary" type="submit">
          <Save />
          Save profile
        </button>
      </form>
    </Popup>
  )
}
