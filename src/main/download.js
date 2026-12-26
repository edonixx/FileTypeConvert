// Downloads a video from a link (YouTube, and the many other sites yt-dlp
// supports) as an MP4 video or an MP3 audio file.
//
// yt-dlp fetches the streams; the app's own FFmpeg merges them (MP4) or
// turns the sound track into MP3. Downloads run one at a time, in a scratch
// folder inside the destination, and the finished file is moved out with
// the same "if the name is taken" rule as conversions.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { spawn, execFile } = require('child_process');
const { place } = require('../engine/index');
const { ConvertError } = require('../engine/errors');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

const VIDEO_QUALITIES = {
  best: { label: 'Best available', height: null },
  2160: { label: '4K (2160p)', height: 2160 },
  1440: { label: '1440p', height: 1440 },
  1080: { label: 'Full HD (1080p)', height: 1080 },
  720: { label: 'HD (720p)', height: 720 },
  480: { label: '480p (smaller file)', height: 480 },
};
const AUDIO_QUALITIES = {
  320: { label: '320 kbps (best)' },
  192: { label: '192 kbps (recommended)' },
  128: { label: '128 kbps (smaller file)' },
};

const KINDS = {
  mp4: { label: 'MP4 video', category: 'video', ext: 'mp4' },
  mp3: { label: 'MP3 audio', category: 'audio', ext: 'mp3' },
};

/**
 * Pulls a usable link out of whatever was pasted (the text may have words
 * around it). Returns { url } or { error }.
 */
function parseLink(text) {
  const raw = String(text || '').trim();
  if (!raw) return { error: 'Paste a link first.' };
  let found = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (!found) {
    const bare = raw.match(/(?:^|\s)((?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be)\/[^\s<>"']+)/i);
    if (bare) found = [`https://${bare[1]}`];
  }
  if (!found) return { error: "That doesn't look like a link. It should start with https://" };
  let url;
  try {
    url = new URL(found[0]);
  } catch {
    return { error: "That link isn't complete. Copy it again from the address bar or the Share button." };
  }
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return { error: "That link isn't complete. Copy it again from the address bar or the Share button." };
  if (isYouTube(url) && url.pathname === '/playlist') {
    return { error: "That's a link to a whole playlist. Open one video from it and copy that video's link instead." };
  }
  return { url: url.href };
}

function isYouTube(url) {
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  return host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com';
}

// "YouTube", or the site's name from its address.
function siteLabel(link) {
  try {
    const url = new URL(link);
    if (isYouTube(url)) return 'YouTube';
    return url.hostname.replace(/^www\./, '');
  } catch {
    return 'Link';
  }
}

/** The yt-dlp command line for one download. */
function ytdlpArgs({ url, kind, quality, ffmpeg, jsRuntime, workDir, browser }) {
  const args = [
    '--ignore-config', '--no-playlist', '--newline', '--color', 'never',
    '--no-mtime', '--windows-filenames', '--no-overwrites',
    '--paths', workDir, '--output', '%(title).150B.%(ext)s',
    // Live streams never end, and premieres can't be fetched yet.
    '--match-filter', '!is_live & live_status!=is_upcoming',
    '--print', 'before_dl:FCINFO %(.{id,title,uploader,channel,duration,format_id})j',
    '--print', 'after_move:FCFILE %(filepath)s',
    '--no-simulate', '--progress',
    '--progress-template', 'download:FCPROG %(progress.status)s %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
    '--progress-template', 'postprocess:FCPP %(progress.postprocessor)s %(progress.status)s',
  ];
  if (ffmpeg) args.push('--ffmpeg-location', ffmpeg);
  // Borrow the YouTube sign-in from a browser on this computer. yt-dlp reads
  // its cookies locally and only sends them to the site being downloaded.
  if (browser) args.push('--cookies-from-browser', browser);
  if (jsRuntime) {
    // Only Deno is on by default, so other runtimes replace the default list.
    if (jsRuntime.name !== 'deno') args.push('--no-js-runtimes');
    args.push('--js-runtimes', `${jsRuntime.name}:${jsRuntime.path}`);
  }
  if (kind === 'mp3') {
    // Best sound track, plus the thumbnail as album art. FFmpeg makes the
    // MP3 afterwards (see toMp3).
    args.push('--format', 'ba/b', '--write-thumbnail', '--convert-thumbnails', 'jpg');
  } else {
    // Prefer H.264 + AAC so the MP4 plays everywhere (Windows' Films & TV,
    // phones, TVs), at the chosen height or the closest below it.
    const q = VIDEO_QUALITIES[quality] || VIDEO_QUALITIES[1080];
    args.push('--format', 'bv*+ba/b',
      '--format-sort', `${q.height ? `res:${q.height}` : 'res'},vcodec:h264,acodec:m4a`,
      '--merge-output-format', 'mp4', '--remux-video', 'mp4', '--embed-metadata');
  }
  args.push('--', url);
  return args;
}

const num = (s) => (s === undefined || s === 'NA' || s === 'None' || s === '' ? null : Number(s));

/** Reads one line of yt-dlp output. */
function parseLine(line) {
  const l = line.trim();
  if (l.startsWith('FCPROG ')) {
    const [status, done, total, estimate, speed, eta] = l.slice(7).split(' ');
    return { type: 'progress', status, done: num(done), total: num(total) || num(estimate), speed: num(speed), eta: num(eta) };
  }
  if (l.startsWith('FCPP ')) {
    const [name, status] = l.slice(5).split(' ');
    return { type: 'postprocess', name, status };
  }
  if (l.startsWith('FCINFO ')) {
    try { return { type: 'info', info: JSON.parse(l.slice(7)) }; } catch { return null; }
  }
  if (l.startsWith('FCFILE ')) return { type: 'file', file: l.slice(7) };
  return null;
}

// [pattern in yt-dlp's errors, message, hint, worth updating yt-dlp and retrying?, a browser sign-in may help?]
const ERRORS = [
  [/does not pass filter|is_live|live_status|This live event will begin|Premieres in|is a live stream/i,
    "Live streams and premieres can't be downloaded while they're live or before they start.", 'Try again once the stream has finished and the video is up.', false],
  [/Private video|This video is private/i, 'This video is private.', 'Only its owner can see it, so it can\'t be downloaded.', false],
  [/confirm your age|age[- ]restricted|inappropriate for some users/i, 'This video is age-restricted.', 'YouTube only shows it to signed-in adults. Sign in to YouTube in your browser with an adult account, then try again.', false, true],
  [/members-only|Join this channel|available to this channel's members/i, 'This video is for channel members only.', 'Sign in to YouTube in your browser with the account that has the membership, then try again.', false, true],
  [/Video unavailable|This video (?:is|has been) (?:no longer )?(?:available|removed)|has been removed|account .* terminated|HTTP Error 404|not available in your country|uploader has not made this video available/i,
    "This video isn't available.", 'It may have been removed, made private or blocked in your country. Check the link opens in your browser.', false],
  [/Unsupported URL|is not a valid URL|No video formats found|no suitable InfoExtractor/i,
    "There's no video the app can download at that link.", 'Copy the link of the video page itself (from the address bar or the Share button) and try again.', false],
  [/getaddrinfo|Name or service not known|nodename nor servname|Failed to resolve|Network is unreachable|Connection refused|timed out|ConnectionResetError|Unable to download webpage|Temporary failure in name resolution|No route to host|SSL:|CERTIFICATE_VERIFY_FAILED/i,
    "Couldn't reach the website.", 'Check you\'re connected to the internet and try again.', false],
  [/confirm you.?re not a bot|Sign in to confirm|Use --cookies/i,
    'YouTube wants you to be signed in to download this.', 'Sign in to YouTube in your web browser on this computer, then try again.', true, true],
  [/HTTP Error 429|Too Many Requests|rate.?limit/i,
    'YouTube is limiting downloads from this computer for now.', 'Wait a while (an hour or so) and try again.', true],
  [/ENOSPC|No space left on device/i, 'The disk is full.', 'Free up some space or choose a different folder under "Save to".', false],
  [/EACCES|EPERM|Permission denied|read-only file system/i, "The app isn't allowed to save in that folder.", 'Choose a different folder under "Save to".', false],
  [/Requested format is not available/i, "That quality isn't available for this video.", 'Pick a different quality and try again.', true],
];

const BROWSER_NAMES = { firefox: 'Firefox', chrome: 'Chrome', edge: 'Edge', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi', chromium: 'Chromium', safari: 'Safari', whale: 'Whale' };
const browserName = (id) => BROWSER_NAMES[id] || id;

// yt-dlp couldn't read a browser's sign-in. Returns { message, hint, kind } or null.
function cookieProblem(text, browser) {
  // YouTube's own "sign in" error also mentions --cookies: that isn't one.
  const hit = text.split(/\r?\n/).some((l) => /^ERROR:/.test(l) && !/--cookies|confirm you|Sign in to/i.test(l) && /cookie|DPAPI|keyring|decrypt|app.?bound/i.test(l));
  if (!hit) return null;
  const name = browser ? browserName(browser) : 'your browser';
  if (/Could not copy .*cookie database|database is locked|being used by another process/i.test(text)) {
    return { kind: 'locked', message: `${name} has its sign-in locked while it's open.`, hint: `Close ${name} completely (including any icon by the clock), then try again. Or sign in to YouTube in Firefox, which works while open.` };
  }
  if (/DPAPI|app.?bound|Failed to decrypt/i.test(text)) {
    return { kind: 'encrypted', message: `${name} protects its sign-in in a way the app can't read.`, hint: 'Sign in to YouTube in Firefox on this computer and choose Firefox under "Use sign-in from", then try again.' };
  }
  if (/could not find .*cookies? database|no such file|unsupported browser/i.test(text)) {
    return { kind: 'missing', message: `Couldn't find a sign-in in ${name}.`, hint: `Open ${name}, sign in to YouTube, then try again. Or choose a different browser under "Use sign-in from".` };
  }
  return { kind: 'other', message: `Couldn't use the sign-in from ${name}.`, hint: 'Choose a different browser under "Use sign-in from" (Firefox works best), then try again.' };
}

function explain(stderr, code, browser) {
  const errors = stderr.split(/\r?\n/).filter((l) => /^ERROR:/.test(l)).join('\n');
  const text = errors || stderr;
  const cookies = cookieProblem(text, browser);
  if (cookies) return { error: new ConvertError(cookies.message, cookies.hint, stderr.trim()), retry: false, cookieError: true };
  for (const [re, message, hint, retry, signIn = false] of ERRORS) {
    if (re.test(text)) return { error: new ConvertError(message, hint, stderr.trim()), retry, signIn };
  }
  return {
    error: new ConvertError("The video couldn't be downloaded.",
      'YouTube changes often, which can stop downloads working until the downloader is updated. Check the link opens in your browser, then try again.',
      stderr.trim() || `yt-dlp exited with code ${code}`),
    retry: true,
  };
}

// Stops a process and anything it started (yt-dlp runs FFmpeg).
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (isWin) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGTERM');
}

/** Runs a program, calling onLine for each output line. */
// `bin` can also be [program, ...first arguments] (the tests run a script).
function run(bin, args, { onLine, signal, env } = {}) {
  const [program, ...pre] = Array.isArray(bin) ? bin : [bin];
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(program, [...pre, ...args], { windowsHide: true, env: env || process.env });
    } catch (e) {
      reject(e);
      return;
    }
    let stderr = '';
    const feed = (stream, keep) => {
      let rest = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        const lines = (rest + chunk).split(/\r?\n|\r/);
        rest = lines.pop();
        for (const line of lines) {
          if (keep) stderr = (stderr + line + '\n').slice(-20000);
          if (onLine) onLine(line);
        }
      });
      stream.on('end', () => { if (rest) { if (keep) stderr += rest; if (onLine) onLine(rest); } });
    };
    feed(child.stdout, false);
    feed(child.stderr, true);
    const abort = () => killTree(child);
    if (signal) {
      if (signal.aborted) abort();
      signal.addEventListener('abort', abort, { once: true });
    }
    child.on('error', (e) => { if (signal) signal.removeEventListener('abort', abort); reject(e); });
    child.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', abort);
      resolve({ code, stderr });
    });
  });
}

// "1:02:03.45" -> seconds
const clock = (s) => s.split(':').reduce((t, x) => t * 60 + Number(x), 0);

/** Turns the downloaded sound track into an MP3, with title, artist and cover. */
async function toMp3({ ffmpeg, input, thumb, output, bitrate, info, url, duration, signal, onProgress }) {
  const tags = [];
  if (info.title) tags.push('-metadata', `title=${info.title}`);
  const artist = info.uploader || info.channel;
  if (artist) tags.push('-metadata', `artist=${artist}`);
  tags.push('-metadata', `comment=${url}`);
  const attempt = (withCover) => {
    const args = ['-hide_banner', '-nostdin', '-y', '-i', input];
    if (withCover) args.push('-i', thumb);
    args.push('-map', '0:a:0', '-map_metadata', '-1');
    if (withCover) args.push('-map', '1:v:0', '-c:v', 'mjpeg', '-disposition:v:0', 'attached_pic', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)');
    args.push('-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, '-id3v2_version', '3', ...tags, output);
    return run(ffmpeg, args, {
      signal,
      onLine: (line) => {
        const m = line.match(/time=(\d+:\d+:\d+(?:\.\d+)?)/);
        if (m && duration) onProgress(Math.min(1, clock(m[1]) / duration));
      },
    });
  };
  let res = await attempt(Boolean(thumb));
  if (res.code !== 0 && thumb && !(signal && signal.aborted)) res = await attempt(false); // odd cover image: skip it
  if (res.code !== 0) throw new ConvertError("The sound couldn't be turned into an MP3.", 'Try again, or try downloading it as MP4 instead.', res.stderr.trim());
}

const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };

class Downloader extends EventEmitter {
  /**
   * @param {object} o
   * @param {() => Promise<{ ytdlp, ffmpeg, jsRuntime, canUpdate, browsers?: Array<{id, label}> }>} o.getTools
   * @param {(...a) => void} [o.log]
   */
  constructor({ getTools, log = () => {} }) {
    super();
    this.getTools = getTools;
    this.log = log;
    this.queue = [];
    this.current = null;
    this.updated = false; // yt-dlp updated (or tried) this session
    this.updating = null;
  }

  get busy() {
    return Boolean(this.current) || this.queue.length > 0;
  }

  /**
   * Queues a download.
   * @param {{ url, kind: 'mp4'|'mp3', quality, outDir, conflict, browser?: 'auto'|'none'|string }} d
   * @returns {string} its id
   */
  add(d) {
    const parsed = parseLink(d.url);
    if (parsed.error) throw new ConvertError(parsed.error);
    const job = {
      id: crypto.randomUUID(),
      url: parsed.url,
      kind: KINDS[d.kind] ? d.kind : 'mp4',
      quality: String(d.quality || (d.kind === 'mp3' ? '192' : '1080')),
      outDir: d.outDir,
      conflict: d.conflict || 'rename',
      browser: typeof d.browser === 'string' ? d.browser : 'auto',
      controller: new AbortController(),
      title: '',
      createdAt: Date.now(),
    };
    this.queue.push(job);
    this.emitUpdate(job, { state: 'queued' });
    this.next();
    return job.id;
  }

  cancel(id) {
    const all = id ? [this.current, ...this.queue].filter((j) => j && j.id === id) : [this.current, ...this.queue].filter(Boolean);
    for (const job of all) {
      job.controller.abort();
      const i = this.queue.indexOf(job);
      if (i >= 0) {
        this.queue.splice(i, 1);
        this.emitUpdate(job, { state: 'cancelled' });
      }
    }
  }

  dispose() {
    this.cancel();
  }

  emitUpdate(job, patch) {
    if (patch.state && patch.state !== job.state) clearTimeout(job.progressTimer); // a late progress line mustn't undo this
    Object.assign(job, patch);
    this.emit('update', {
      id: job.id, url: job.url, site: siteLabel(job.url), kind: job.kind, kindLabel: KINDS[job.kind].label,
      quality: job.quality, title: job.title, createdAt: job.createdAt, ...patch,
    });
  }

  async next() {
    if (this.current || !this.queue.length) return;
    const job = this.queue.shift();
    this.current = job;
    job.startedAt = Date.now();
    try {
      const result = await this.runJob(job);
      this.emitUpdate(job, { state: result.skipped ? 'skipped' : 'done', output: result.output, progress: 1, startedAt: job.startedAt, finishedAt: Date.now() });
    } catch (e) {
      if (job.controller.signal.aborted) {
        this.emitUpdate(job, { state: 'cancelled' });
      } else {
        const err = e instanceof ConvertError ? e : new ConvertError("The video couldn't be downloaded.", 'Open Details to see what happened.', (e && e.stack) || String(e));
        this.log(`download failed: ${job.url}: ${err.message}\n${err.detail || ''}`);
        this.emitUpdate(job, { state: 'failed', error: { message: err.message, hint: err.hint, detail: err.detail }, startedAt: job.startedAt, finishedAt: Date.now() });
      }
    } finally {
      clearTimeout(job.progressTimer);
      this.current = null;
      this.next();
    }
  }

  async runJob(job) {
    const tools = await this.getTools();
    if (!tools.ytdlp) {
      throw new ConvertError("The downloader (yt-dlp) isn't installed.",
        isWin || isMac ? 'It normally comes with the app. Reinstalling the app should restore it.' : 'Install yt-dlp (for example "pip install yt-dlp" or your package manager), then try again.');
    }
    if (!tools.ffmpeg) throw new ConvertError("FFmpeg couldn't be started, so videos can't be saved.", 'Reinstalling the app should fix this.');
    let dest = job.outDir;
    let workDir;
    try {
      fs.mkdirSync(dest, { recursive: true });
      workDir = fs.mkdtempSync(path.join(dest, '.downloading-'));
    } catch (e) {
      throw new ConvertError("Can't save to this folder: it's read-only or you don't have permission.", 'Choose a different folder under "Save to".', e.message);
    }
    try {
      const fresh = () => { fs.rmSync(workDir, { recursive: true, force: true }); fs.mkdirSync(workDir, { recursive: true }); };
      const mode = job.browser || 'auto'; // 'auto', 'none', or a browser id
      let attempt = await this.fetch(job, tools, workDir, mode === 'auto' || mode === 'none' ? null : mode);
      if (!attempt.ok && attempt.signIn && mode === 'auto' && !job.controller.signal.aborted) {
        // YouTube wants a signed-in user: try the browsers on this computer.
        attempt = await this.withBrowserSignIn(job, tools, workDir, fresh, attempt);
      }
      if (!attempt.ok && attempt.retry && !attempt.triedBrowsers && tools.canUpdate && !this.updated && !job.controller.signal.aborted) {
        // YouTube changes break older versions of yt-dlp; update and retry once.
        this.emitUpdate(job, { state: 'updating', progress: 0, speed: null, eta: null });
        const updated = await this.update();
        if (updated && !job.controller.signal.aborted) {
          fresh();
          attempt = await this.fetch(job, await this.getTools(), workDir, mode === 'auto' || mode === 'none' ? null : mode);
        }
      }
      if (job.controller.signal.aborted) throw new Error('cancelled');
      if (!attempt.ok) throw attempt.error;

      let produced = attempt.file;
      if (job.kind === 'mp3') {
        this.emitUpdate(job, { state: 'finishing', progress: 0.9, speed: null, eta: null });
        const outDir = path.join(workDir, 'out');
        fs.mkdirSync(outDir);
        const base = path.basename(produced, path.extname(produced));
        const output = path.join(outDir, `${base}.mp3`);
        const thumb = fs.readdirSync(workDir).map((f) => path.join(workDir, f)).find((f) => /\.jpe?g$/i.test(f));
        await toMp3({
          ffmpeg: tools.ffmpeg, input: produced, thumb, output, bitrate: AUDIO_QUALITIES[job.quality] ? job.quality : '192',
          info: attempt.info, url: job.url, duration: attempt.info.duration, signal: job.controller.signal,
          onProgress: (f) => this.progress(job, { state: 'finishing', progress: 0.9 + 0.1 * f }),
        });
        if (job.controller.signal.aborted) throw new Error('cancelled');
        produced = output;
      }
      const name = path.basename(produced);
      if (job.conflict === 'skip' && exists(path.join(dest, name))) return { skipped: true, output: path.join(dest, name) };
      return { output: place(produced, dest, job.conflict, []) };
    } finally {
      try { fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 3 }); } catch {} // a leftover is hidden and harmless
    }
  }

  /**
   * Retries with each browser's sign-in until one works. If none does, the
   * error says why, browser by browser where that helps.
   */
  async withBrowserSignIn(job, tools, workDir, fresh, first) {
    const browsers = tools.browsers || [];
    if (!browsers.length) {
      return { ...first, triedBrowsers: true, error: new ConvertError(first.error.message, 'Sign in to YouTube in a web browser on this computer (Firefox works best), then try again.', first.error.detail) };
    }
    const problems = [];
    for (const b of browsers) {
      if (job.controller.signal.aborted) break;
      fresh();
      this.emitUpdate(job, { state: 'signin', browser: b.label, progress: 0, speed: null, eta: null });
      const a = await this.fetch(job, tools, workDir, b.id);
      if (a.ok) return a;
      if (!a.cookieError && !a.signIn) return a; // a different problem: report it
      problems.push({ browser: b, attempt: a });
    }
    const unreadable = problems.filter((p) => p.attempt.cookieError);
    const signedOut = problems.filter((p) => !p.attempt.cookieError).map((p) => p.browser.label);
    let hint;
    if (signedOut.length) {
      hint = `The app used the sign-in from ${signedOut.join(' and ')}, but YouTube still asked to sign in. Open YouTube there and check you're signed in, then try again.`;
    } else {
      hint = unreadable.map((p) => `${p.attempt.error.message} ${p.attempt.error.hint}`).join(' ');
    }
    const detail = problems.map((p) => `--- ${p.browser.label} ---\n${p.attempt.error.detail}`).join('\n');
    return { ok: false, triedBrowsers: true, retry: false, error: new ConvertError(first.error.message, hint, `${first.error.detail}\n${detail}`) };
  }

  // One run of yt-dlp. Resolves { ok, file, info } or { ok: false, error, retry, signIn, cookieError }.
  async fetch(job, tools, workDir, browser = null) {
    const args = ytdlpArgs({ url: job.url, kind: job.kind, quality: job.quality, ffmpeg: tools.ffmpeg, jsRuntime: tools.jsRuntime, workDir, browser });
    this.log(`download: ${[].concat(tools.ytdlp).join(' ')} ${args.join(' ')}`);
    let info = {};
    let file = null;
    let stages = 1;
    let stage = 0;
    // MP3: the download is 90% of the work, the conversion the rest.
    const share = job.kind === 'mp3' ? 0.9 : 0.98;
    this.emitUpdate(job, { state: 'starting', progress: 0 });
    let res;
    try {
      res = await run(tools.ytdlp, args, {
        signal: job.controller.signal,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
        onLine: (line) => {
          const m = parseLine(line);
          if (!m) return;
          if (m.type === 'info') {
            info = m.info || {};
            stages = Math.max(1, String(info.format_id || '').split('+').length);
            stage = 0;
            this.emitUpdate(job, { title: info.title || '', duration: info.duration || null });
          } else if (m.type === 'progress') {
            if (m.status === 'finished') { stage = Math.min(stages, stage + 1); }
            const frac = m.status === 'finished' ? 0 : m.total ? Math.min(1, m.done / m.total) : 0;
            this.progress(job, { state: 'downloading', progress: share * Math.min(1, (stage + frac) / stages), speed: m.speed, eta: m.eta });
          } else if (m.type === 'postprocess' && m.status === 'started' && /Merger|VideoRemuxer|Metadata|FixupM/.test(m.name)) {
            this.progress(job, { state: 'finishing', progress: share, speed: null, eta: null }, true);
          } else if (m.type === 'file') {
            file = m.file;
          }
        },
      });
    } catch (e) {
      return { ok: false, error: new ConvertError("The downloader couldn't be started.", isWin || isMac ? 'Reinstalling the app should fix this.' : 'Check yt-dlp is installed and works from a terminal.', e.message), retry: false };
    }
    if (job.controller.signal.aborted) return { ok: false, error: new Error('cancelled'), retry: false };
    if (!file || !exists(file)) {
      // Fall back to whatever finished file is in the scratch folder.
      const want = job.kind === 'mp4' ? /\.mp4$/i : /\.(m4a|webm|opus|mp3|ogg|aac|mp4|mka|flac|wav)$/i;
      const found = fs.readdirSync(workDir).filter((f) => want.test(f)).map((f) => path.join(workDir, f));
      file = found.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0] || null;
    }
    if (res.code === 0 && file) return { ok: true, file, info };
    if (res.code === 0 && /does not pass filter/i.test(res.stderr)) return { ok: false, ...explain(res.stderr, res.code, browser) };
    if (res.code === 0) return { ok: false, ...explain(`${res.stderr}\nERROR: no file was saved`, res.code, browser) };
    return { ok: false, ...explain(res.stderr, res.code, browser) };
  }

  // Progress updates, at most five a second.
  // The latest one is always sent, a moment later, so a stall shows the
  // right numbers.
  progress(job, patch, force = false) {
    const now = Date.now();
    clearTimeout(job.progressTimer);
    const wait = job.lastProgress ? 200 - (now - job.lastProgress) : 0;
    if (!force && wait > 0 && patch.state === job.state) {
      job.progressTimer = setTimeout(() => { if (this.current === job) this.progress(job, patch, true); }, wait);
      return;
    }
    job.lastProgress = now;
    this.emitUpdate(job, patch);
  }

  /** Updates yt-dlp to its latest version. Resolves true if it can be used. */
  update() {
    if (this.updating) return this.updating;
    this.updating = this.runUpdate().finally(() => {
      this.updating = null;
      this.emit('updating', false);
    });
    return this.updating;
  }

  async runUpdate() {
    const tools = await this.getTools();
    if (!tools.ytdlp || !tools.canUpdate) return false;
    this.emit('updating', true);
    const out = [];
    return run(tools.ytdlp, ['--ignore-config', '--update'], { onLine: (l) => { if (l.trim()) out.push(l.trim()); } }).then((res) => {
      this.updated = true;
      this.log(`yt-dlp update: ${out.slice(-3).join(' | ')}`);
      return res.code === 0;
    }, (e) => { this.log(`yt-dlp update failed: ${e.message}`); return false; });
  }
}

module.exports = { Downloader, parseLink, siteLabel, ytdlpArgs, parseLine, explain, cookieProblem, VIDEO_QUALITIES, AUDIO_QUALITIES, KINDS };
