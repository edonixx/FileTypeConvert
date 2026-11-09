// Finds yt-dlp and a JavaScript runtime for it (Deno, or Node.js 22+),
// which yt-dlp needs to read YouTube pages.
//
// The Windows app ships both in resources/bin. yt-dlp is copied from there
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

module.exports = { findDownloadTools, newer };
