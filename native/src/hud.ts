import { InstrumentStream } from './instrument-stream.js'
import { Instruments } from '../../src/client/render/instruments.js'
import { driveKeys, keyName } from '../../src/client/bindings.js'
import { tr } from '../../src/client/i18n.js'
import type { Frame, Pilot } from '../../src/shared/types.js'
import type { GraphicsInfo } from './gpu.js'
import type { Room } from './network.js'
import type { Scene } from './scene.js'
import type { Controls } from './controls.js'
import type { Profile } from './preferences.js'
import { ConsolePort } from './console.js'

export class Hud {
  readonly console: ConsolePort
  private stream = new InstrumentStream()
  private instruments: Instruments
  constructor(
    readonly room: Room,
    readonly scene: Scene,
    readonly controls: Controls,
    profile: Profile,
    info: GraphicsInfo,
    practice: string,
  ) {
    this.console = new ConsolePort(room, scene, profile, info)
    this.console.practice = practice
    this.instruments = new Instruments(scene.field, this.stream)
    this.log(
      tr('{map}    /    Room {code}    /    Vulkan', { map: room.arena.map.name, code: room.hello.code }),
      '#a1ffdd',
    )
    const b = scene.prefs.bindings
    this.log(
      tr('{drive}   Drive      {fire}   Fire      {use}   Use      {identify}   Identify      Esc   Menu', {
        drive: driveKeys(b),
        fire: keyName(b, 'fire'),
        use: keyName(b, 'use'),
        identify: keyName(b, 'identify'),
      }),
      '#ffe59e',
    )
  }
  log(text: string, color = '#f9fbf0') {
    this.console.log(text, color)
  }
  draw(now: number, frame: Frame, viewer: Pilot, width: number, height: number) {
    const { console: s, scene } = this
    const prefs = s.watching && s.commands.forcedRadar ? { ...scene.prefs, showRadar: true } : scene.prefs
    this.instruments.resize(width, height)
    this.instruments.draw(viewer, frame, prefs, now * 0.001, this.controls.pointer, s.watching)
    return this.stream.frame()
  }
  dispose() {
    this.controls.reset()
    this.instruments.dispose()
  }
}
