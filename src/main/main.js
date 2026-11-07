// Electron main process: the window, menus, settings, and the bridge
// between the interface and the background converter.
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Menu, Notification, screen } = require('electron');
const { Settings } = require('./settings');
const { Logger } = require('./logger');
const { JobRunner } = require('./jobs');
const { History } = require('./history');
const { describe } = require('./files');
const { printToPdf } = require('./printpdf');
const { detectTools, TOOL_INFO } = require('../engine/tools');
const { CATEGORIES, FORMATS, target } = require('../engine/formats');
const { detectDeep } = require('../engine/detect');
const { targetsFor, TABLE } = require('../engine/registry');
const { FIELDS, PRESETS, GROUP_LABELS, defaults } = require('../engine/options');

const ROOT = path.join(__dirname, '..', '..');

let win = null;
let settings;
let logger;
let tools = {};
let runner;
let history;
const jobInfo = new Map(); // job id -> { inputs, to, startedAt } for the history

const toolsForEngine = () => ({ ...tools, electron: true });

async function refreshTools() {
  tools = await detectTools();
  logger.log('tools', Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, v || 'missing'])));
  if (runner) runner.refreshTools();
  return toolStatus();
}

function toolStatus() {
  const all = toolsForEngine();
  return Object.entries(TOOL_INFO)
    .filter(([key]) => key !== 'electron')
    .map(([key, info]) => ({ key, ...info, installed: Boolean(all[key]) }));
}

// What each format can become, summarised for the Help dialog.
function formatSummary() {
  const all = toolsForEngine();
  const byCategory = {};
  for (const [id, f] of Object.entries(FORMATS)) {
    if (!TABLE.has(id)) continue;
    const targets = targetsFor(id, all).filter((t) => !['zip', '7z', 'tgz', 'b64'].includes(t.id) || f.category === 'archive');
    (byCategory[f.category] = byCategory[f.category] || []).push({
      id, label: f.label, exts: f.exts, targets: targets.map((t) => ({ id: t.id, label: t.label, available: t.available, missing: t.missing })),
    });
  }
  return byCategory;
}

function createWindow() {
  const saved = settings.get('windowBounds');
  const bounds = { width: 1180, height: 760 };
  if (saved && screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return saved.x >= a.x - 50 && saved.y >= a.y - 50 && saved.x < a.x + a.width - 100 && saved.y < a.y + a.height - 100;
  })) Object.assign(bounds, saved);

  win = new BrowserWindow({
    ...bounds,
    minWidth: 760,
    minHeight: 540,
    title: 'File Converter',
    icon: path.join(ROOT, 'build', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#16171a' : '#f5f6f8',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(ROOT, 'renderer', 'index.html'));

  // Never navigate away from the app or open new windows from it; external
  // links (install pages) open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  const saveBounds = () => {
    if (!win.isMinimized() && !win.isMaximized() && !win.isFullScreen()) settings.set({ windowBounds: win.getBounds() });
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('close', (e) => {
    if (runner.busy) {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        buttons: ['Keep converting', 'Stop and quit'],
        defaultId: 0,
        cancelId: 0,
        message: 'Files are still being converted.',
        detail: 'If you quit now, the files in progress will be stopped. Finished files are kept.',
      });
      if (choice === 0) { e.preventDefault(); return; }
      runner.cancel();
    }
    settings.save();
    history.save();
  });
  win.on('closed', () => { win = null; });
}

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const cmd = (action) => () => send('menu', action);
  const theme = settings.get('theme');
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add Files…', accelerator: 'CmdOrCtrl+O', click: cmd('add-files') },
        { label: 'Add Folder…', accelerator: 'CmdOrCtrl+Shift+O', click: cmd('add-folder') },
        { type: 'separator' },
        { label: 'Convert', accelerator: 'CmdOrCtrl+Enter', click: cmd('convert') },
        { label: 'Cancel All', accelerator: 'CmdOrCtrl+.', click: cmd('cancel') },
        { type: 'separator' },
        { label: 'Remove Finished from List', accelerator: 'CmdOrCtrl+Shift+Backspace', click: cmd('clear-done') },
        { label: 'Clear List', accelerator: 'CmdOrCtrl+Backspace', click: cmd('clear') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { label: 'Select All Files', accelerator: 'CmdOrCtrl+A', click: cmd('select-all') },
        { type: 'separator' },
        { label: 'Choose Format for All…', accelerator: 'CmdOrCtrl+F', click: cmd('pick-format') },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Theme',
          submenu: ['system', 'light', 'dark'].map((t) => ({
            label: t === 'system' ? 'Match System' : t[0].toUpperCase() + t.slice(1),
            type: 'radio',
            checked: theme === t,
            click: () => setTheme(t),
          })),
        },
        { label: 'Toggle Light/Dark', accelerator: 'CmdOrCtrl+Shift+L', click: () => setTheme(nativeTheme.shouldUseDarkColors ? 'light' : 'dark') },
        { type: 'separator' },
        { label: 'History…', accelerator: isMac ? 'Cmd+Y' : 'Ctrl+H', click: cmd('history') },
        { label: 'Details and Log', accelerator: 'CmdOrCtrl+L', click: cmd('details') },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'How to Use & Supported Formats', accelerator: 'F1', click: cmd('help') },
        { label: 'Extra Programs (LibreOffice, Pandoc…)', click: cmd('tools') },
        { label: 'Open Log File', click: () => shell.openPath(logger.file) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setTheme(theme) {
  settings.set({ theme });
  nativeTheme.themeSource = theme;
  buildMenu();
  send('theme', theme);
}

function registerIpc() {
  ipcMain.handle('app:init', async () => ({
    version: app.getVersion(),
    platform: process.platform,
    settings: settings.get(),
    categories: CATEGORIES,
    presets: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => [k, { label: p.label, values: { ...defaults(k) } }])),
    fields: FIELDS,
    groupLabels: GROUP_LABELS,
    tools: toolStatus(),
    formats: formatSummary(),
    logFile: logger.file,
  }));

  ipcMain.handle('files:describe', (_e, paths) => describe(paths.filter((p) => typeof p === 'string' && p), toolsForEngine()));

  ipcMain.handle('dialog:add', async (_e, kind) => {
    const res = await dialog.showOpenDialog(win, {
      title: kind === 'folder' ? 'Add a folder' : 'Add files',
      properties: kind === 'folder' ? ['openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dialog:output', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose where to save converted files',
      defaultPath: settings.get('outputDir') || app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('settings:set', (_e, patch) => {
    const out = settings.set(patch || {});
    if (patch && patch.theme) setTheme(patch.theme);
    return out;
  });

  ipcMain.handle('tools:recheck', async () => ({ tools: await refreshTools(), formats: formatSummary() }));

  ipcMain.handle('jobs:start', (_e, jobs) => {
    for (const j of jobs) jobInfo.set(String(j.id), { inputs: j.inputs && j.inputs.length ? j.inputs : [j.input], to: j.to, startedAt: null });
    runner.add(jobs.map((j) => ({
      id: String(j.id),
      input: j.input,
      inputs: j.inputs,
      to: j.to,
      outDir: j.outDir || undefined,
      options: j.options,
      conflict: j.conflict,
      name: j.name,
    })));
  });
  ipcMain.handle('jobs:cancel', (_e, ids) => runner.cancel(ids ? ids.map(String) : undefined));

  const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x) : []);
  ipcMain.handle('history:list', (_e, q) => history.list(q && typeof q === 'object' ? {
    query: String(q.query || ''), status: String(q.status || 'all'), offset: Number(q.offset) || 0, limit: Math.min(500, Number(q.limit) || 100),
  } : {}));
  ipcMain.handle('history:matches', (_e, paths) => (settings.get('keepHistory') ? history.matches(strings(paths)) : {}));
  ipcMain.handle('history:remove', (_e, ids) => { history.remove(strings(ids)); });
  ipcMain.handle('history:clear', () => { history.clear(); });

  ipcMain.handle('shell:reveal', (_e, p) => { if (fs.existsSync(p)) shell.showItemInFolder(p); });
  ipcMain.handle('shell:open', (_e, p) => (fs.existsSync(p) ? shell.openPath(p) : 'missing'));
  ipcMain.handle('shell:external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
  ipcMain.handle('log:read', () => logger.recent());
  ipcMain.handle('log:open', () => shell.openPath(logger.file));

  ipcMain.handle('app:progress', (_e, fraction) => {
    if (win) win.setProgressBar(fraction < 0 ? -1 : fraction);
  });
  ipcMain.handle('app:notify', (_e, { title, body }) => {
    if (!settings.get('notify') || !Notification.isSupported()) return;
    if (win && win.isFocused()) return; // the window already shows it
    const n = new Notification({ title, body, silent: false });
    n.on('click', () => { if (win) { win.show(); win.focus(); } });
    n.show();
    if (win && process.platform !== 'darwin') win.flashFrame(true);
  });
}

// Adds finished jobs to the conversion history (cancelled ones aren't kept).
async function recordHistory(u) {
  const info = jobInfo.get(u.id);
  if (!info || !u.state) return;
  if (u.state === 'converting') { if (!info.startedAt) info.startedAt = Date.now(); return; }
  if (!['done', 'skipped', 'failed', 'cancelled'].includes(u.state)) return;
  jobInfo.delete(u.id);
  if (u.state === 'cancelled' || !settings.get('keepHistory')) return;
  let from = null;
  try { from = info.inputs.length === 1 ? (await detectDeep(info.inputs[0], tools.ffmpeg)).format : null; } catch {}
  const t = target(info.to);
  history.add({
    inputs: info.inputs,
    from,
    fromLabel: info.inputs.length > 1 ? `${info.inputs.length} files` : from ? FORMATS[from].label : 'File',
    category: from ? FORMATS[from].category : null,
    to: info.to,
    toLabel: t ? t.label.replace(' (re-encode)', '') : info.to,
    status: u.state,
    output: u.output,
    error: u.error ? u.error.message : null,
    notes: u.notes,
    startedAt: info.startedAt,
    finishedAt: Date.now(),
  }).then(() => send('history:changed'), (e) => logger.log(`history: ${e.message}`));
}

// Files passed on the command line (e.g. "Open with File Converter"),
// ignoring flags and, when run from source, the app's own folder.
function pathsFromArgv(argv) {
  const appPath = path.resolve(app.getAppPath());
  return argv.slice(1).filter((a) => !a.startsWith('-') && path.resolve(a) !== appPath
    && path.resolve(a) !== path.resolve(process.execPath) && fs.existsSync(a));
}

// Single instance: opening the app again (e.g. "Open with") adds the files
// to the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const files = pathsFromArgv(argv);
    if (files.length) send('add-paths', files);
  });

  app.whenReady().then(async () => {
    const dataDir = app.getPath('userData');
    settings = new Settings(dataDir);
    logger = new Logger(path.join(dataDir, 'logs'));
    logger.log(`File Converter ${app.getVersion()} starting on ${process.platform} ${process.arch}`);
    nativeTheme.themeSource = settings.get('theme');
    await refreshTools();
    runner = new JobRunner({
      getTools: toolsForEngine,
      log: (...a) => logger.log(...a),
      host: async (op, args) => {
        if (op === 'printToPdf') return printToPdf(args);
        throw new Error(`Unknown host operation ${op}`);
      },
    });
    history = new History(dataDir);
    runner.on('update', (u) => {
      send('job:update', u);
      recordHistory(u);
    });
    registerIpc();
    buildMenu();
    createWindow();
    nativeTheme.on('updated', () => send('theme-updated', nativeTheme.shouldUseDarkColors));

    // Files passed on the command line (e.g. "Open with File Converter").
    const initial = pathsFromArgv(process.argv);
    if (initial.length) win.webContents.once('did-finish-load', () => send('add-paths', initial));

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (runner) runner.dispose();
    if (history) history.save();
    if (process.platform !== 'darwin') app.quit();
  });
}
