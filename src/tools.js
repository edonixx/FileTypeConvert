// Finds the external programs the converters rely on.
// ffmpeg ships with the app; pandoc and LibreOffice are found on the system.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const isWin = process.platform === 'win32';

function bundledFfmpeg() {
  try {
    // Inside a packaged app the binary lives in app.asar.unpacked.
    const p = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(p)) return p;
  } catch {}
  return null;
}

// Apps launched from the macOS Finder get a minimal PATH, so also check
// the usual install locations directly.
const EXTRA_DIRS = isWin
  ? ['C:\\Program Files\\Pandoc', 'C:\\Program Files\\LibreOffice\\program',
     'C:\\Program Files (x86)\\LibreOffice\\program',
     path.join(process.env.LOCALAPPDATA || '', 'Pandoc')]
  : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin',
     '/Applications/LibreOffice.app/Contents/MacOS'];

function findOnSystem(names) {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...EXTRA_DIRS];
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, isWin ? `${name}.exe` : name);
      if (dir && fs.existsSync(full)) return full;
    }
  }
  return null;
}

function works(bin, args) {
  try {
    execFileSync(bin, args, { stdio: 'ignore', timeout: 20000 });
    return true;
  } catch {
    return false;
  }
}

let cache = null;
function getTools() {
  if (cache) return cache;
  const ffmpeg = bundledFfmpeg() || findOnSystem(['ffmpeg']);
  const pandoc = findOnSystem(['pandoc']);
  const soffice = findOnSystem(['soffice', 'libreoffice']);
  cache = {
    ffmpeg: ffmpeg && works(ffmpeg, ['-version']) ? ffmpeg : null,
    pandoc: pandoc && works(pandoc, ['--version']) ? pandoc : null,
    soffice, // `soffice --version` can be slow on first launch, so trust the path
  };
  return cache;
}

module.exports = { getTools };
