// Finds the external programs the converters rely on.
// ffmpeg and 7-Zip ship with the app; Pandoc, LibreOffice and Calibre are
// looked up on the user's system.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

// Info shown to the user when a tool is missing.
const TOOL_INFO = {
  ffmpeg: {
    name: 'FFmpeg',
    purpose: 'audio, video, subtitles and some image formats',
    url: 'https://ffmpeg.org/download.html',
    install: 'FFmpeg normally comes with the app. Reinstalling the app should restore it.',
  },
  sevenzip: {
    name: '7-Zip',
    purpose: 'archives (ZIP, 7z, TAR)',
    url: 'https://www.7-zip.org/',
    install: '7-Zip normally comes with the app. Reinstalling the app should restore it.',
  },
  pandoc: {
    name: 'Pandoc',
    purpose: 'Word, Markdown, HTML, RTF and ePub conversions',
    url: 'https://pandoc.org/installing.html',
    install: isWin ? 'Download the Windows installer from pandoc.org, run it, then click "Check again".'
      : isMac ? 'Download the macOS installer (.pkg) from pandoc.org, or run "brew install pandoc", then click "Check again".'
        : 'Install the "pandoc" package with your package manager, then click "Check again".',
  },
  soffice: {
    name: 'LibreOffice',
    purpose: 'PDF output from Office files, old .doc/.xls/.ppt files, slides and ODS',
    url: 'https://www.libreoffice.org/download/download/',
    install: isWin ? 'Download LibreOffice (free) from libreoffice.org, install it, then click "Check again".'
      : isMac ? 'Download LibreOffice (free) from libreoffice.org, drag it to Applications, then click "Check again".'
      : 'Install the "libreoffice" package with your package manager, then click "Check again".',
  },
  calibre: {
    name: 'Calibre',
    purpose: 'Kindle ebooks (MOBI, AZW3) and FB2',
    url: 'https://calibre-ebook.com/download',
    install: isMac ? 'Download Calibre (free) from calibre-ebook.com, drag it to Applications, then click "Check again".'
      : 'Download Calibre (free) from calibre-ebook.com, install it, then click "Check again".',
  },
  ytdlp: {
    name: 'yt-dlp',
    purpose: 'downloading videos and music from YouTube links',
    url: 'https://github.com/yt-dlp/yt-dlp#installation',
    install: isWin || isMac ? 'yt-dlp normally comes with the app. Reinstalling the app should restore it.'
      : 'Install the "yt-dlp" package (or run "pip install yt-dlp"), then click "Check again".',
  },
  deno: {
    name: 'Deno',
    purpose: 'YouTube downloads (yt-dlp needs it to read YouTube pages)',
    url: 'https://docs.deno.com/runtime/getting_started/installation/',
    install: isWin || isMac ? 'Deno normally comes with the app. Reinstalling the app should restore it.'
      : 'Install Deno from deno.com (or Node.js 22 or newer), then click "Check again".',
  },
  electron: {
    name: 'Built-in PDF printer',
    purpose: 'HTML, Markdown and text to PDF',
    url: '',
    install: 'Only available inside the desktop app.',
  },
};

function bundled(modName, getPath) {
  try {
    // Inside a packaged app binaries live in app.asar.unpacked.
    const p = getPath(require(modName)).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    if (fs.existsSync(p)) return p;
  } catch {}
  return null;
}

// Apps launched from the macOS Finder get a minimal PATH, so also check
// the usual install locations directly.
const programFiles = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean);
const EXTRA_DIRS = isWin
  ? [
    ...programFiles.flatMap((p) => [path.join(p, 'Pandoc'), path.join(p, 'LibreOffice', 'program'), path.join(p, 'Calibre2')]),
    path.join(process.env.LOCALAPPDATA || '', 'Pandoc'),
  ]
  : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/snap/bin', '/opt/calibre',
    // macOS apps, in Applications or (without admin rights) ~/Applications
    ...['/Applications', path.join(require('os').homedir(), 'Applications')].flatMap((a) => [
      path.join(a, 'LibreOffice.app', 'Contents', 'MacOS'), path.join(a, 'calibre.app', 'Contents', 'MacOS')]),
  ];

function findOnSystem(names) {
  const dirs = [...(process.env.PATH || '').split(path.delimiter), ...EXTRA_DIRS];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const name of names) {
      const full = path.join(dir, isWin ? `${name}.exe` : name);
      try {
        if (fs.statSync(full).isFile()) return full;
      } catch {}
    }
  }
  return null;
}

function works(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 20000, windowsHide: true }, (err) => resolve(!err));
  });
}

// Returns { ffmpeg, sevenzip, pandoc, soffice, calibre }: a path, or null if
// missing. Runs each tool once to make sure it actually starts.
async function detectTools() {
  const bundledFfmpeg = bundled('ffmpeg-static', (p) => p);
  const systemFfmpeg = findOnSystem(['ffmpeg']);
  const ffmpeg = bundledFfmpeg || systemFfmpeg;
  const sevenzip = bundled('7zip-bin', (m) => m.path7za) || findOnSystem(['7za', '7z', '7zz']);
  const pandoc = findOnSystem(['pandoc']);
  const soffice = findOnSystem(['soffice', 'libreoffice']);
  const calibre = findOnSystem(['ebook-convert']);
  if (sevenzip && !isWin) {
    try { fs.chmodSync(sevenzip, 0o755); } catch {} // npm sometimes drops the exec bit
  }
  const [f, s, p, c, f2] = await Promise.all([
    ffmpeg && works(ffmpeg, ['-version']),
    sevenzip && works(sevenzip, ['i']),
    pandoc && works(pandoc, ['--version']),
    calibre && works(calibre, ['--version']),
    systemFfmpeg && systemFfmpeg !== ffmpeg && works(systemFfmpeg, ['-version']),
  ]);
  return {
    ffmpeg: f ? ffmpeg : null,
    // A system-installed FFmpeg, used as a fallback if the bundled one crashes.
    ffmpegAlt: f2 ? systemFfmpeg : null,
    sevenzip: s ? sevenzip : null,
    pandoc: p ? pandoc : null,
    soffice, // `soffice --version` can take many seconds on first launch, so trust the path
    calibre: c ? calibre : null,
  };
}

module.exports = { detectTools, findOnSystem, TOOL_INFO };
