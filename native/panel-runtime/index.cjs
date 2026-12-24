const { app, BrowserWindow, ipcMain, session } = require('electron')
const { createConnection } = require('node:net')
const { createInterface } = require('node:readline')
const { openSync, writeSync, closeSync } = require('node:fs')
const { join } = require('node:path')

const {
  BEEZERS_PANEL_HOME: folder,
  BEEZERS_PANEL_URL: url,
  BEEZERS_PANEL_PIPE: pipe,
  BEEZERS_PANEL_SIZE: size,
} = process.env
if (
  !folder ||
  !pipe ||
  !/^[0-9]+x[0-9]+$/.test(size ?? '') ||
  !/^http:\/\/127\.0\.0\.1:\d+\//.test(url ?? '')
)
  app.exit(1)
const [width, height] = size.split('x').map(Number)
app.setPath('userData', folder)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
// Offscreen rendering concerns only HUD text and menu controls.
// The parent draws the entire 3D world in Vulkan.
app.disableHardwareAcceleration()
app.dock?.hide()
const socket = createConnection(pipe)
const fd = openSync(join(folder, 'pixels'), 'r+')
let window,
  serial = 0,
  busy = false,
  next = null,
  stopped = false
function stop(code = 0) {
  if (stopped) return
  stopped = true
  closeSync(fd)
  app.exit(code)
}
socket.on('close', () => stop())
socket.on('error', () => stop(1))
function paint(image) {
  if (stopped) return
  if (busy) {
    next = image
    return
  }
  const { width: w, height: h } = image.getSize()
  if (w < 1 || h < 1 || w > 8192 || h > 8192) return
  const bytes = image.toBitmap({ scaleFactor: 1 })
  if (bytes.length !== w * h * 4) return
  busy = true
  for (let i = 0; i < bytes.length;) i += writeSync(fd, bytes, i, bytes.length - i, i)
  socket.write(JSON.stringify({ type: 'surface', width: w, height: h, serial: ++serial }) + '\n')
}
const keys = {
  Return: 'Enter',
  KP_Enter: 'Enter',
  BackSpace: 'Backspace',
  space: ' ',
  minus: '-',
  equal: '=',
  bracketleft: '[',
  bracketright: ']',
  backslash: '\\',
  semicolon: ';',
  apostrophe: "'",
  grave: '`',
  comma: ',',
  period: '.',
  slash: '/',
  Page_Up: 'PageUp',
  Page_Down: 'PageDown',
  Shift_L: 'Shift',
  Shift_R: 'Shift',
  Control_L: 'Control',
  Control_R: 'Control',
  KP_Add: '+',
  KP_Subtract: '-',
  KP_Divide: '/',
  KP_Multiply: '*',
  KP_Decimal: '.',
}
const plain = "1234567890-=[]\\;',./`"
const shift = '!@#$%^&*()_+{}|:"<>?~'
function input(line) {
  const tag = line[0],
    value = line.slice(1)
  const wc = window.webContents
  if (tag === 'X') return stop()
  if (tag === 'J') return wc.send('panel-in', JSON.parse(value))
  if (tag === 'A') {
    busy = false
    const image = next
    next = null
    if (image) paint(image)
    return
  }
  if (tag === 'F') {
    if (value === '1') wc.focus()
    else wc.blur()
    return
  }
  const [a, b, c] = value.split(' ')
  if (tag === 'V') {
    wc.setZoomFactor(Number(c))
    return window.setContentSize(Number(a), Number(b), false)
  }
  if (tag === 'K' || tag === 'U') {
    const flags = Number(b)
    const modifiers = [
      flags & 1 ? 'shift' : '',
      flags & 4 ? 'control' : '',
      flags & 8 ? 'alt' : '',
      flags & 2 ? 'meta' : '',
    ].filter(Boolean)
    const key = keys[a] ?? a.replace(/^KP_(\d)$/, '$1')
    const keyCode = key === ' ' ? 'Space' : key.length === 1 ? key.toUpperCase() : key
    wc.sendInputEvent({ type: tag === 'K' ? 'keyDown' : 'keyUp', keyCode, modifiers })
    if (tag === 'K' && !(flags & 14) && (key.length === 1 || key === 'Enter')) {
      const ch =
        key === 'Enter'
          ? '\r'
          : !(flags & 1)
            ? key
            : plain.includes(key)
              ? shift[plain.indexOf(key)]
              : key.toUpperCase()
      wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers })
    }
    return
  }
  if (['P', 'R', 'M'].includes(tag)) {
    const [w, h] = window.getContentSize()
    wc.sendInputEvent({
      type: tag === 'P' ? 'mouseDown' : tag === 'R' ? 'mouseUp' : 'mouseMove',
      x: Math.floor(Number(a) * w),
      y: Math.floor(Number(b) * h),
      button: c === '3' ? 'right' : c === '2' ? 'middle' : 'left',
      clickCount: tag === 'M' ? 0 : 1,
    })
  }
}
app
  .whenReady()
  .then(async () => {
    session.defaultSession.setPermissionRequestHandler((_w, _p, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const request = new URL(details.url)
      callback({ cancel: request.protocol !== 'data:' && request.origin !== new URL(url).origin })
    })
    window = new BrowserWindow({
      width,
      height,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      useContentSize: true,
      skipTaskbar: true,
      webPreferences: {
        offscreen: true,
        zoomFactor: Number(process.env.BEEZERS_PANEL_ZOOM || 1),
        backgroundThrottling: false,
        devTools: false,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        preload: join(__dirname, 'preload.cjs'),
      },
    })
    const wc = window.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (event) => event.preventDefault())
    wc.on('render-process-gone', () => stop(1))
    wc.on('paint', (_event, _rect, image) => paint(image))
    wc.setFrameRate(90)
    ipcMain.on('panel-out', (event, text) => {
      if (event.sender === wc && typeof text === 'string' && !text.includes('\n')) socket.write(text + '\n')
    })
    createInterface({ input: socket }).on('line', (line) => {
      try {
        input(line)
      } catch (e) {
        console.error('Invalid UI event ' + line[0] + ': ' + e.message)
      }
    })
    await window.loadURL(url)
    wc.focus()
  })
  .catch((e) => {
    console.error('Cannot start Beezers interface', e.message)
    stop(1)
  })
