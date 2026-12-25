// Electron main process: the window, menus, settings, and the bridge
// between the interface and the background converter.
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme, Menu, Notification, screen, clipboard } = require('electron');
const { Settings } = require('./settings');
const { Logger } = require('./logger');
const { JobRunner } = require('./jobs');
const { History } = require('./history');
const { Downloader, parseLink, siteLabel, VIDEO_QUALITIES, AUDIO_QUALITIES, KINDS } = require('./download');
const { findDownloadTools, findBrowsers, BROWSERS } = require('./downloadtools');
const { describe } = require('./files');
const { printToPdf } = require('./printpdf');
const { detectTools, TOOL_INFO } = require('../engine/tools');
const { CATEGORIES, FORMATS, target } = require('../engine/formats');
const { detectDeep } = require('../engine/detect');
const { targetsFor, TABLE } = require('../engine/registry');
const { FIELDS, PRESETS, GROUP_LABELS, defaults } = require('../engine/options');

const ROOT = path.join(__dirname, '..', '..');
const isMac = process.platform === 'darwin';

let win = null;
let settings;
let logger;
let tools = {};
let runner;
let history;
let downloader;
let downloadTools = null; // a promise of { ytdlp, canUpdate, jsRuntime, ytdlpVersion }
const jobInfo = new Map(); // job id -> { inputs, to, startedAt } for the history

const toolsForEngine = () => ({ ...tools, electron: true });

async function refreshTools() {
  tools = { ...tools, ...(await detectTools()) };
  logger.log('tools', Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, v || 'missing'])));
  if (runner) runner.refreshTools();
  return toolStatus();
}

// yt-dlp and Deno are checked in the background, because starting them can
// take a few seconds and the window shouldn't wait for that.
function refreshDownloadTools() {
  const bundledDir = app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(ROOT, 'vendor', 'bin');
  downloadTools = findDownloadTools({ bundledDir, dataDir: app.getPath('userData'), log: (...a) => logger.log(...a) }).then((d) => {
    tools.ytdlp = d.ytdlp;
    tools.deno = d.jsRuntime ? d.jsRuntime.path : null;
    logger.log(`downloads: yt-dlp ${d.ytdlp ? `${d.ytdlpVersion} at ${d.ytdlp}` : 'missing'}, JavaScript runtime ${d.jsRuntime ? `${d.jsRuntime.name} at ${d.jsRuntime.path}` : 'missing'}`);
    send('tools:changed', toolStatus());
    return d;
  }, (e) => {
    logger.log(`downloads: ${e.message}`);
    return { ytdlp: null, canUpdate: false, jsRuntime: null, ytdlpVersion: null };
  });
  return downloadTools;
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
    if (runner.busy || downloader.busy) {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        // On macOS closing the window leaves the app running, so it doesn't quit.
        buttons: ['Keep converting', isMac && !quitting ? 'Stop and close' : 'Stop and quit'],
        defaultId: 0,
        cancelId: 0,
        message: runner.busy ? 'Files are still being converted.' : 'A video is still downloading.',
        detail: isMac && !quitting ? 'If you close the window now, the files in progress will be stopped. Finished files are kept.' : 'If you quit now, the files in progress will be stopped. Finished files are kept.',
      });
      if (choice === 0) { e.preventDefault(); return; }
      runner.cancel();
      downloader.cancel();
    }
    settings.save();
    history.save();
  });
  win.on('closed', () => { win = null; });
}

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };

function buildMenu() {
  const cmd = (action) => () => send('menu', action);
  const theme = settings.get('theme');
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Add Files…', accelerator: 'CmdOrCtrl+O', click: cmd('add-files') },
        { label: 'Add Folder…', accelerator: 'CmdOrCtrl+Shift+O', click: cmd('add-folder') },
        { label: 'Download from a Link (YouTube)…', accelerator: 'CmdOrCtrl+D', click: cmd('download') },
        { type: 'separator' },
        { label: 'Convert', accelerator: 'CmdOrCtrl+Enter', click: cmd('convert') },
        { label: 'Cancel All', accelerator: 'CmdOrCtrl+.', click: cmd('cancel') },
        { type: 'separator' },
        // The page handles these two keys itself, so that in a text box they still
        // delete text (Cmd+Backspace deletes to the start of the line on macOS).
        { label: 'Remove Finished from List', accelerator: 'CmdOrCtrl+Shift+Backspace', registerAccelerator: false, click: cmd('clear-done') },
        { label: 'Clear List', accelerator: 'CmdOrCtrl+Backspace', registerAccelerator: false, click: cmd('clear') },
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
    // Minimize (Cmd+M), Zoom and Bring All to Front, as in every Mac app.
    ...(isMac ? [{ role: 'windowMenu' }] : []),
    {
      role: 'help',
      submenu: [
        { label: 'How to Use & Supported Formats', accelerator: isMac ? 'Cmd+?' : 'F1', click: cmd('help') },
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
    download: {
      kinds: KINDS,
      videoQualities: Object.entries(VIDEO_QUALITIES).map(([id, q]) => ({ id, label: q.label })).reverse(),
      audioQualities: Object.entries(AUDIO_QUALITIES).map(([id, q]) => ({ id, label: q.label })).reverse(),
      defaultDir: app.getPath('downloads'),
      allBrowsers: BROWSERS.map(({ id, label }) => ({ id, label })),
    },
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

  ipcMain.handle('tools:recheck', async () => {
    await Promise.all([refreshTools(), refreshDownloadTools()]);
    return { tools: toolStatus(), formats: formatSummary() };
  });

  ipcMain.handle('clipboard:text', async () => String((await clipboard.readText()) || '').slice(0, 4000));
  ipcMain.handle('download:check', (_e, text) => parseLink(text));
  ipcMain.handle('download:start', (_e, d) => {
    if (!d || typeof d !== 'object') return { error: 'Nothing to download.' };
    const parsed = parseLink(d.url);
    if (parsed.error) return parsed;
    const outDir = settings.get('downloadDir') || app.getPath('downloads');
    const kind = KINDS[d.kind] ? d.kind : 'mp4';
    const quality = String(d.quality || '');
    settings.set({ downloadKind: kind, [kind === 'mp3' ? 'downloadAudioQuality' : 'downloadVideoQuality']: quality });
    if (typeof d.browser === 'string') settings.set({ downloadBrowser: d.browser });
    try {
      return { id: downloader.add({ url: parsed.url, kind, quality, outDir, conflict: settings.get('conflict'), browser: settings.get('downloadBrowser') }) };
    } catch (e) {
      return { error: e.message };
    }
  });
  ipcMain.handle('download:browsers', () => findBrowsers());
  ipcMain.handle('download:cancel', (_e, id) => downloader.cancel(typeof id === 'string' ? id : undefined));
  ipcMain.handle('download:update', async () => {
    const before = (await downloadTools).ytdlpVersion;
    const ok = await downloader.update();
    const after = ok ? (await refreshDownloadTools()).ytdlpVersion : before;
    return { ok, before, after, canUpdate: (await downloadTools).canUpdate };
  });
  ipcMain.handle('dialog:download-dir', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Choose where to save downloads',
      defaultPath: settings.get('downloadDir') || app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    settings.set({ downloadDir: res.filePaths[0] });
    return res.filePaths[0];
  });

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

// Adds finished downloads to the history, like conversions.
function recordDownload(u) {
  if (!['done', 'skipped', 'failed'].includes(u.state) || !settings.get('keepHistory')) return;
  const kind = KINDS[u.kind];
  history.add({
    link: { url: u.url, title: u.title, quality: u.quality },
    from: 'link',
    fromLabel: siteLabel(u.url),
    category: kind.category,
    to: u.kind,
    toLabel: kind.label,
    status: u.state,
    output: u.output,
    error: u.error ? u.error.message : null,
    startedAt: u.startedAt,
    finishedAt: u.finishedAt || Date.now(),
  }).then(() => send('history:changed'), (e) => logger.log(`history: ${e.message}`));
}

// Files passed on the command line (e.g. "Open with File Converter"),
// ignoring flags and, when run from source, the app's own folder.
function pathsFromArgv(argv) {
  const appPath = path.resolve(app.getAppPath());
  return argv.slice(1).filter((a) => !a.startsWith('-') && path.resolve(a) !== appPath
    && path.resolve(a) !== path.resolve(process.execPath) && fs.existsSync(a));
}

// macOS: files opened with the app (Finder's "Open With", dropping them on
// the Dock icon) arrive as open-file events, which can come before the
// window exists.
const pendingOpen = [];
let quitting = false;
let started = false; // settings and the converter are ready, so windows can open
app.on('open-file', (e, file) => {
  e.preventDefault();
  if (win && !win.webContents.isLoading()) {
    send('add-paths', [file]);
    if (win.isMinimized()) win.restore();
    win.focus();
  } else {
    pendingOpen.push(file);
    if (started && !win) { createWindow(); flushPendingOpen(); }
  }
});

// Sends files that were opened before the window was ready.
function flushPendingOpen() {
  if (!win || !pendingOpen.length) return;
  const files = pendingOpen.splice(0);
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => send('add-paths', files));
  else send('add-paths', files);
}

// A copy of the app downloaded with a browser is "quarantined" by macOS.
// Once the person has agreed to open the app, that mark is cleared from the
// app's own folder, so its helper programs (FFmpeg, 7-Zip, yt-dlp, Deno)
// aren't each blocked as "from an unidentified developer".
function clearQuarantine() {
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  if (!isMac || !app.isPackaged || !bundle.endsWith('.app')) return Promise.resolve();
  return new Promise((resolve) => {
    require('child_process').execFile('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', bundle], { timeout: 30000 }, (err) => {
      resolve(err ? `couldn't clear quarantine on ${bundle}: ${err.message}` : null);
    });
  });
}

// Single instance: opening the app again (e.g. "Open with") adds the files
// to the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win && started) createWindow();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    pendingOpen.push(...pathsFromArgv(argv));
    flushPendingOpen();
  });

  app.whenReady().then(async () => {
    const quarantine = clearQuarantine(); // before any helper program is started
    const dataDir = app.getPath('userData');
    settings = new Settings(dataDir);
    logger = new Logger(path.join(dataDir, 'logs'));
    logger.log(`File Converter ${app.getVersion()} starting on ${process.platform} ${process.arch}`);
    nativeTheme.themeSource = settings.get('theme');
    const quarantineError = await quarantine;
    if (quarantineError) logger.log(quarantineError);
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
    refreshDownloadTools();
    downloader = new Downloader({
      getTools: async () => {
        const d = await downloadTools;
        return { ytdlp: d.ytdlp, canUpdate: d.canUpdate, jsRuntime: d.jsRuntime, ffmpeg: tools.ffmpeg, browsers: findBrowsers() };
      },
      log: (...a) => logger.log(...a),
    });
    downloader.on('update', (u) => {
      send('download:update', u);
      recordDownload(u);
    });
    downloader.on('updating', (on) => send('download:updating', on));
    runner.on('update', (u) => {
      send('job:update', u);
      recordHistory(u);
    });
    registerIpc();
    buildMenu();
    createWindow();
    nativeTheme.on('updated', () => send('theme-updated', nativeTheme.shouldUseDarkColors));

    // Adds finished downloads to the history, like conversions.
function recordDownload(u) {
  if (!['done', 'skipped', 'failed'].includes(u.state) || !settings.get('keepHistory')) return;
  const kind = KINDS[u.kind];
  history.add({
    link: { url: u.url, title: u.title, quality: u.quality },
    from: 'link',
    fromLabel: siteLabel(u.url),
    category: kind.category,
    to: u.kind,
    toLabel: kind.label,
    status: u.state,
    output: u.output,
    error: u.error ? u.error.message : null,
    startedAt: u.startedAt,
    finishedAt: u.finishedAt || Date.now(),
  }).then(() => send('history:changed'), (e) => logger.log(`history: ${e.message}`));
}

// Files passed on the command line (e.g. "Open with File Converter").
    const initial = pathsFromArgv(process.argv);
    if (initial.length) win.webContents.once('did-finish-load', () => send('add-paths', initial));
    started = true;
    flushPendingOpen();

    // macOS: clicking the Dock icon after closing the window opens a new one.
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      flushPendingOpen();
    });
  });

  app.on('before-quit', () => { quitting = true; });

  // On macOS the app stays open (in the Dock) when its window is closed, as
  // Mac apps do, so the converter and downloader are kept for the next window.
  app.on('window-all-closed', () => {
    if (history) history.save();
    if (!isMac) app.quit();
  });

  app.on('will-quit', () => {
    if (runner) runner.dispose();
    if (downloader) downloader.dispose();
    if (history) history.save();
  });
}
