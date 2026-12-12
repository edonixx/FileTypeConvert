// The only bridge between the interface and the rest of the app. The page
// can call these functions and nothing else.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, data) => cb(data);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('app:init'),
  pathForFile: (file) => webUtils.getPathForFile(file),
  describe: (paths) => ipcRenderer.invoke('files:describe', paths),
  pickFiles: () => ipcRenderer.invoke('dialog:add', 'files'),
  pickFolder: () => ipcRenderer.invoke('dialog:add', 'folder'),
  pickOutput: () => ipcRenderer.invoke('dialog:output'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  recheckTools: () => ipcRenderer.invoke('tools:recheck'),
  start: (jobs) => ipcRenderer.invoke('jobs:start', jobs),
  cancel: (ids) => ipcRenderer.invoke('jobs:cancel', ids),
  reveal: (p) => ipcRenderer.invoke('shell:reveal', p),
  open: (p) => ipcRenderer.invoke('shell:open', p),
  openExternal: (url) => ipcRenderer.invoke('shell:external', url),
  readLog: () => ipcRenderer.invoke('log:read'),
  openLog: () => ipcRenderer.invoke('log:open'),
  setProgress: (f) => ipcRenderer.invoke('app:progress', f),
  notify: (n) => ipcRenderer.invoke('app:notify', n),
  readClipboard: () => ipcRenderer.invoke('clipboard:text'),
  history: {
    list: (q) => ipcRenderer.invoke('history:list', q),
    matches: (paths) => ipcRenderer.invoke('history:matches', paths),
    remove: (ids) => ipcRenderer.invoke('history:remove', ids),
    clear: () => ipcRenderer.invoke('history:clear'),
  },
  download: {
    check: (text) => ipcRenderer.invoke('download:check', text),
    start: (d) => ipcRenderer.invoke('download:start', d),
    cancel: (id) => ipcRenderer.invoke('download:cancel', id),
    browsers: () => ipcRenderer.invoke('download:browsers'),
    update: () => ipcRenderer.invoke('download:update'),
    pickFolder: () => ipcRenderer.invoke('dialog:download-dir'),
  },
  onDownloadUpdate: on('download:update'),
  onDownloadUpdating: on('download:updating'),
  onToolsChanged: on('tools:changed'),
  onHistoryChanged: on('history:changed'),
  onJobUpdate: on('job:update'),
  onMenu: on('menu'),
  onTheme: on('theme'),
  onThemeUpdated: on('theme-updated'),
  onAddPaths: on('add-paths'),
});
