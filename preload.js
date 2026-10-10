const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('converter', {
  pathForFile: (file) => webUtils.getPathForFile(file),
  describe: (files) => ipcRenderer.invoke('describe', files),
  tools: () => ipcRenderer.invoke('tools'),
  pickFiles: () => ipcRenderer.invoke('pick-files'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  convert: (job) => ipcRenderer.invoke('convert', job),
  reveal: (file) => ipcRenderer.invoke('reveal', file),
  onProgress: (cb) => ipcRenderer.on('progress', (_e, data) => cb(data)),
});
