const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  on: (cb) => ipcRenderer.on('event', (_e, name, payload) => cb(name, payload)),
  // Chemin d'un fichier glissé dans la fenêtre (pour le joindre à un mail).
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } },
});
