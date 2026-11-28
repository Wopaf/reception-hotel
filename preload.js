const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (cb) => ipcRenderer.on('event', (_e, name, payload) => cb(name, payload)),
});
