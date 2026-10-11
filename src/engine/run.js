// Runs an external program, collecting its error output and supporting
// cancellation (AbortSignal) and timeouts. Kills the whole process tree so
// helper processes (e.g. LibreOffice's soffice.bin) don't linger.
const path = require('path');
const { spawn, execFile } = require('child_process');
const { CancelledError } = require('./errors');

const isWin = process.platform === 'win32';

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (isWin) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else process.kill(-child.pid, 'SIGKILL'); // negative pid = the process group
  } catch {
    try { child.kill('SIGKILL'); } catch {}
  }
}

/**
 * @param {string} bin
 * @param {string[]} args
 * @param {object} [o]
 * @param {AbortSignal} [o.signal]
 * @param {(chunk: string) => void} [o.onStderr]
 * @param {(chunk: string) => void} [o.onStdout]
 * @param {string} [o.cwd]
 * @param {number} [o.timeout] ms
 * @param {object} [o.env]
 */
function run(bin, args, { signal, onStderr, onStdout, cwd, timeout = 0, env } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new CancelledError());
    const child = spawn(bin, args, {
      cwd,
      env: env ? { ...process.env, ...env } : process.env,
      windowsHide: true,
      detached: !isWin, // own process group, so killTree can take children too
      stdio: ['ignore', 'pipe', 'pipe'], // no stdin: tools must never wait for input
    });
    let err = '';
    let out = '';
    let timedOut = false;
    let cancelled = false;
    child.stderr.on('data', (d) => {
      const s = d.toString();
      err = (err + s).slice(-8000);
      if (onStderr) onStderr(s);
    });
    child.stdout.on('data', (d) => {
      const s = d.toString();
      out = (out + s).slice(-8000);
      if (onStdout) onStdout(s);
    });
    const onAbort = () => { cancelled = true; killTree(child); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = timeout ? setTimeout(() => { timedOut = true; killTree(child); }, timeout) : null;
    const done = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    child.on('error', (e) => { done(); reject(e); });
    child.on('close', (code, sig) => {
      done();
      if (cancelled) return reject(new CancelledError());
      if (timedOut) return reject(new Error(`${path.basename(bin)} timed out`));
      if (code === 0) return resolve({ stdout: out, stderr: err });
      const e = new Error(`${path.basename(bin)} ${sig ? `crashed (${sig})` : `failed (exit ${code})`}`);
      e.detail = `${err.trim()}\n${out.trim()}`.trim();
      e.crashed = Boolean(sig);
      reject(e);
    });
  });
}

module.exports = { run };
