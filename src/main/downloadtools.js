// Finds yt-dlp and a JavaScript runtime for it (Deno, or Node.js 22+),
// which yt-dlp needs to read YouTube pages.
//
// The Windows and macOS apps ship both in resources/bin. yt-dlp is copied from there
// into the app's data folder and run from that copy, so it can update
// itself (YouTube changes often and old versions stop working) without
// needing to write into the install folder.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { findOnSystem } = require('../engine/tools');

const isWin = process.platform === 'win32';
const exe = (name) => (isWin ? `${name}.exe` : name);

function output(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 30000, windowsHide: true }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}

// yt-dlp versions are dates: 2026.10.22 or 2026.10.22.1
function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0;
  }
  return false;
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * @param {{ bundledDir: string, dataDir: string, log?: Function }} o
 * @returns {Promise<{ ytdlp: string|null, canUpdate: boolean, jsRuntime: {name, path}|null, ytdlpVersion: string|null }>}
 */
async function findDownloadTools({ bundledDir, dataDir, log = () => {} }) {
  let ytdlp = null;
  let canUpdate = false;
  let version = null;

  const bundled = bundledDir ? path.join(bundledDir, exe('yt-dlp')) : null;
  if (bundled && isFile(bundled)) {
    const copy = path.join(dataDir, 'bin', exe('yt-dlp'));
    const [vBundled, vCopy] = await Promise.all([output(bundled, ['--version']), isFile(copy) ? output(copy, ['--version']) : null]);
    try {
      if (!vCopy || (vBundled && newer(vBundled, vCopy))) {
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        fs.copyFileSync(bundled, `${copy}.tmp`);
        if (!isWin) fs.chmodSync(`${copy}.tmp`, 0o755);
        // macOS would block a copy that still carries the download's quarantine mark.
        if (process.platform === 'darwin') await output('/usr/bin/xattr', ['-d', 'com.apple.quarantine', `${copy}.tmp`]);
        fs.renameSync(`${copy}.tmp`, copy);
        version = vBundled;
      } else {
        version = vCopy;
      }
      ytdlp = copy;
      canUpdate = true;
    } catch (e) {
      log(`yt-dlp: couldn't copy to ${copy}: ${e.message}`);
      ytdlp = vBundled ? bundled : null;
      version = vBundled;
    }
  }
  if (!ytdlp) {
    const system = findOnSystem(['yt-dlp']);
    if (system) {
      version = await output(system, ['--version']);
      if (version) ytdlp = system;
    }
  }

  let jsRuntime = null;
  const deno = [bundledDir && path.join(bundledDir, exe('deno')), findOnSystem(['deno'])].filter((p) => p && isFile(p));
  for (const p of deno) {
    if (await output(p, ['--version'])) { jsRuntime = { name: 'deno', path: p }; break; }
  }
  if (!jsRuntime) {
    const node = findOnSystem(['node']);
    const v = node && await output(node, ['--version']);
    if (v && Number((v.match(/^v(\d+)/) || [])[1]) >= 22) jsRuntime = { name: 'node', path: node };
  }

  return { ytdlp, canUpdate, jsRuntime, ytdlpVersion: version };
}

// Browsers yt-dlp can borrow a YouTube sign-in from, in the order they're
// tried. Firefox first: on Windows, Chrome, Edge and other Chromium browsers
// lock their cookies while open and encrypt them in a way that often can't
// be read (https://github.com/yt-dlp/yt-dlp/issues/10927).
const BROWSERS = [
  { id: 'firefox', label: 'Firefox', win: ['%APPDATA%/Mozilla/Firefox/Profiles'], mac: ['~/Library/Application Support/Firefox/Profiles'], linux: ['~/.mozilla/firefox', '~/snap/firefox/common/.mozilla/firefox'] },
  { id: 'chrome', label: 'Chrome', win: ['%LOCALAPPDATA%/Google/Chrome/User Data'], mac: ['~/Library/Application Support/Google/Chrome'], linux: ['~/.config/google-chrome'] },
  { id: 'edge', label: 'Edge', win: ['%LOCALAPPDATA%/Microsoft/Edge/User Data'], mac: ['~/Library/Application Support/Microsoft Edge'], linux: ['~/.config/microsoft-edge'] },
  { id: 'brave', label: 'Brave', win: ['%LOCALAPPDATA%/BraveSoftware/Brave-Browser/User Data'], mac: ['~/Library/Application Support/BraveSoftware/Brave-Browser'], linux: ['~/.config/BraveSoftware/Brave-Browser'] },
  { id: 'opera', label: 'Opera', win: ['%APPDATA%/Opera Software/Opera Stable'], mac: ['~/Library/Application Support/com.operasoftware.Opera'], linux: ['~/.config/opera'] },
  { id: 'vivaldi', label: 'Vivaldi', win: ['%LOCALAPPDATA%/Vivaldi/User Data'], mac: ['~/Library/Application Support/Vivaldi'], linux: ['~/.config/vivaldi'] },
  { id: 'chromium', label: 'Chromium', win: ['%LOCALAPPDATA%/Chromium/User Data'], mac: ['~/Library/Application Support/Chromium'], linux: ['~/.config/chromium'] },
  { id: 'safari', label: 'Safari', win: [], mac: ['~/Library/Containers/com.apple.Safari/Data/Library/Cookies', '~/Library/Cookies'], linux: [] },
];

function expand(p) {
  const home = require('os').homedir();
  return path.normalize(p.replace(/^~/, home).replace(/%(\w+)%/g, (_m, v) => process.env[v] || `%${v}%`));
}

/** The browsers that have a profile on this computer: [{ id, label }]. */
function findBrowsers(platform = process.platform) {
  const key = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : 'linux';
  return BROWSERS.filter((b) => b[key].some((p) => {
    try { return fs.statSync(expand(p)).isDirectory(); } catch { return false; }
  })).map(({ id, label }) => ({ id, label }));
}

module.exports = { findDownloadTools, findBrowsers, BROWSERS, newer };
