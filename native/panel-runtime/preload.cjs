const { contextBridge, ipcRenderer } = require('electron')
// Expose the two directions of our message stream only. The page cannot
// access Electron, process handles, files, network configuration or Node.
contextBridge.exposeInMainWorld('beezersPanel', {
  send(text) {
    if (typeof text === 'string' && !text.includes('\n')) ipcRenderer.send('panel-out', text)
  },
  listen(callback) {
    ipcRenderer.removeAllListeners('panel-in')
    ipcRenderer.on('panel-in', (_event, packet) => callback(packet))
  },
})
