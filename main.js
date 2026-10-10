const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const { convert } = require('./src/convert');
const { categoryOf, targetsFor } = require('./src/formats');
const { getTools } = require('./src/tools');

function createWindow() {
  const win = new BrowserWindow({
    width: 760,
    height: 620,
    minWidth: 520,
    minHeight: 420,
    title: 'File Converter',
    backgroundColor: '#f6f7f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

ipcMain.handle('describe', (_e, files) =>
  files.map((file) => ({ file, name: path.basename(file), category: categoryOf(file), targets: targetsFor(file) })));

ipcMain.handle('tools', () => {
  const t = getTools();
  return { ffmpeg: !!t.ffmpeg, pandoc: !!t.pandoc, soffice: !!t.soffice };
});

ipcMain.handle('pick-files', async (e) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    properties: ['openFile', 'multiSelections'],
  });
  return res.canceled ? [] : res.filePaths;
});

ipcMain.handle('pick-folder', async (e) => {
  const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
    properties: ['openDirectory', 'createDirectory'],
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('convert', async (e, { id, file, target, outDir }) => {
  try {
    const output = await convert(file, target, {
      outDir,
      onProgress: (p) => e.sender.send('progress', { id, progress: p }),
    });
    return { ok: true, output };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('reveal', (_e, file) => shell.showItemInFolder(file));

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
