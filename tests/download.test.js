// Downloading from a link: reading pasted links, yt-dlp's command line and
// output, error messages, and whole downloads through a stand-in yt-dlp.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Downloader, parseLink, siteLabel, ytdlpArgs, parseLine, explain, cookieProblem } = require('../src/main/download');
const { newer } = require('../src/main/downloadtools');
const { History } = require('../src/main/history');
const { detectTools } = require('../src/engine/tools');

const FAKE = path.join(__dirname, 'fixtures', 'fake-yt-dlp.js');

test('finds the link in pasted text', () => {
  assert.equal(parseLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ').url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseLink('  check this out https://youtu.be/dQw4w9WgXcQ?si=abc  ').url, 'https://youtu.be/dQw4w9WgXcQ?si=abc');
  assert.equal(parseLink('youtube.com/watch?v=dQw4w9WgXcQ').url, 'https://youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(parseLink('https://www.youtube.com/shorts/abcdefghijk').url, 'https://www.youtube.com/shorts/abcdefghijk');
  assert.match(parseLink('').error, /Paste a link/);
  assert.match(parseLink('hello there').error, /doesn't look like a link/);
  assert.match(parseLink('https://www.youtube.com/playlist?list=PL123').error, /playlist/);
  assert.match(parseLink('ftp://example.com/x').error, /link/);
});

test('names the site', () => {
  assert.equal(siteLabel('https://m.youtube.com/watch?v=x'), 'YouTube');
  assert.equal(siteLabel('https://youtu.be/x'), 'YouTube');
  assert.equal(siteLabel('https://www.vimeo.com/123'), 'vimeo.com');
});

test('builds the yt-dlp command line', () => {
  const mp4 = ytdlpArgs({ url: 'https://youtu.be/x', kind: 'mp4', quality: '720', ffmpeg: '/f/ffmpeg', jsRuntime: { name: 'deno', path: '/d/deno' }, workDir: '/w' });
  assert.equal(mp4[mp4.length - 1], 'https://youtu.be/x');
  assert.equal(mp4[mp4.length - 2], '--', 'the link can never be read as an option');
  assert.ok(mp4.includes('--no-playlist'));
  assert.equal(mp4[mp4.indexOf('--format-sort') + 1], 'res:720,vcodec:h264,acodec:m4a');
  assert.equal(mp4[mp4.indexOf('--merge-output-format') + 1], 'mp4');
  assert.equal(mp4[mp4.indexOf('--js-runtimes') + 1], 'deno:/d/deno');
  assert.ok(!mp4.includes('--no-js-runtimes'));
  assert.equal(mp4[mp4.indexOf('--ffmpeg-location') + 1], '/f/ffmpeg');
  const best = ytdlpArgs({ url: 'https://youtu.be/x', kind: 'mp4', quality: 'best', workDir: '/w' });
  assert.equal(best[best.indexOf('--format-sort') + 1], 'res,vcodec:h264,acodec:m4a');
  const mp3 = ytdlpArgs({ url: 'https://youtu.be/x', kind: 'mp3', quality: '320', jsRuntime: { name: 'node', path: '/n/node' }, workDir: '/w' });
  assert.equal(mp3[mp3.indexOf('--format') + 1], 'ba/b');
  assert.ok(mp3.includes('--write-thumbnail'));
  assert.ok(mp3.indexOf('--no-js-runtimes') < mp3.indexOf('--js-runtimes'));
});

test('reads yt-dlp progress lines', () => {
  assert.deepEqual(parseLine('FCPROG downloading 500 1000 NA 1234.5 7'), { type: 'progress', status: 'downloading', done: 500, total: 1000, speed: 1234.5, eta: 7 });
  assert.equal(parseLine('FCPROG downloading 500 NA 2000 NA NA').total, 2000, 'falls back to the estimate');
  assert.deepEqual(parseLine('FCINFO {"title":"Hi"}'), { type: 'info', info: { title: 'Hi' } });
  assert.deepEqual(parseLine('FCFILE /w/Hi.mp4'), { type: 'file', file: '/w/Hi.mp4' });
  assert.equal(parseLine('[youtube] something else'), null);
});

test('explains yt-dlp errors in plain words', () => {
  assert.match(explain('ERROR: [youtube] x: Private video. Sign in', 1).error.message, /private/);
  assert.match(explain("ERROR: [youtube] x: Sign in to confirm your age. This video may be inappropriate for some users.", 1).error.message, /age-restricted/);
  assert.match(explain('ERROR: [youtube] x: Video unavailable. This video has been removed by the uploader', 1).error.message, /isn't available/);
  assert.match(explain('ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>', 1).error.message, /reach the website/);
  assert.match(explain('ERROR: Unsupported URL: https://example.com/', 1).error.message, /no video/);
  const unknown = explain('ERROR: something brand new', 1);
  assert.match(unknown.error.message, /couldn't be downloaded/);
  assert.equal(unknown.retry, true, 'unknown errors are worth an update and a retry');
  assert.equal(explain('ERROR: Private video', 1).retry, false);
});

test('compares yt-dlp versions', () => {
  assert.equal(newer('2026.10.22', '2026.9.30'), true);
  assert.equal(newer('2026.10.22', '2026.10.22.1'), false);
  assert.equal(newer('2026.10.22', '2026.10.22'), false);
});

test('tells cookie problems apart from YouTube asking to sign in', () => {
  const bot = explain("ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication.", 1);
  assert.equal(bot.signIn, true);
  assert.ok(!bot.cookieError);
  assert.equal(cookieProblem('ERROR: Could not copy Chrome cookie database.', 'chrome').kind, 'locked');
  assert.match(cookieProblem('ERROR: Could not copy Chrome cookie database.', 'chrome').hint, /Close Chrome/);
  assert.equal(cookieProblem('ERROR: Failed to decrypt with DPAPI', 'edge').kind, 'encrypted');
  assert.equal(cookieProblem('ERROR: could not find firefox cookies database in /x', 'firefox').kind, 'missing');
  assert.equal(explain('ERROR: Failed to decrypt with DPAPI', 1, 'edge').cookieError, true);
  const args = ytdlpArgs({ url: 'https://youtu.be/x', kind: 'mp4', workDir: '/w', browser: 'firefox' });
  assert.equal(args[args.indexOf('--cookies-from-browser') + 1], 'firefox');
  assert.ok(!ytdlpArgs({ url: 'https://youtu.be/x', kind: 'mp4', workDir: '/w' }).includes('--cookies-from-browser'));
});

async function setup(t, browsers = []) {
  const tools = await detectTools();
  if (!tools.ffmpeg) { t.skip('FFmpeg not available'); return null; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-test-'));
  const marker = path.join(dir, 'updated');
  process.env.FAKE_YTDLP_STATE = marker;
  const updates = [];
  const dl = new Downloader({
    getTools: async () => ({ ytdlp: [process.execPath, FAKE], ffmpeg: tools.ffmpeg, jsRuntime: null, canUpdate: true, browsers }),
  });
  dl.on('update', (u) => updates.push(u));
  const finished = (id) => new Promise((resolve) => {
    const check = (u) => { if (u.id === id && ['done', 'failed', 'skipped', 'cancelled'].includes(u.state)) { dl.off('update', check); resolve(u); } };
    dl.on('update', check);
  });
  return { dir, dl, updates, finished, tools, marker, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const probe = (ffmpeg, file) => {
  try { execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: 'pipe' }); } catch (e) { return String(e.stderr); }
  return '';
};

test('downloads as MP4 and as MP3, keeping both when the name is taken', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const out = path.join(s.dir, 'Downloads');
  const id = s.dl.add({ url: 'https://www.youtube.com/watch?v=abc123', kind: 'mp4', quality: '1080', outDir: out });
  const u = await s.finished(id);
  assert.equal(u.state, 'done', JSON.stringify(u.error));
  assert.equal(path.dirname(u.output), out);
  assert.match(path.basename(u.output), /^Test_ a _video__clip\.mp4$/);
  assert.match(probe(s.tools.ffmpeg, u.output), /Video: h264/);
  const progress = s.updates.filter((x) => x.id === id && x.state === 'downloading').map((x) => x.progress);
  assert.ok(progress.length > 0);
  assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1] - 1e-9), `progress only goes forward: ${progress}`);
  assert.equal(s.updates.find((x) => x.id === id && x.title).title, 'Test: a "video"/clip');

  const id2 = s.dl.add({ url: 'https://youtu.be/abc123', kind: 'mp3', quality: '128', outDir: out, conflict: 'rename' });
  const u2 = await s.finished(id2);
  assert.equal(u2.state, 'done', JSON.stringify(u2.error));
  assert.match(u2.output, /\.mp3$/);
  const info = probe(s.tools.ffmpeg, u2.output);
  assert.match(info, /Audio: mp3/);
  assert.match(info, /title\s*: Test: a "video"\/clip/);
  assert.match(info, /artist\s*: Test Channel/);
  assert.match(info, /Video: mjpeg/, 'has the thumbnail as cover art');

  const id3 = s.dl.add({ url: 'https://youtu.be/abc123', kind: 'mp4', outDir: out, conflict: 'rename' });
  const u3 = await s.finished(id3);
  assert.equal(u3.state, 'done');
  assert.notEqual(u3.output, u.output, 'kept both');
  const id4 = s.dl.add({ url: 'https://youtu.be/abc123', kind: 'mp4', outDir: out, conflict: 'skip' });
  assert.equal((await s.finished(id4)).state, 'skipped');
  assert.deepEqual(fs.readdirSync(out).filter((f) => f.startsWith('.')), [], 'no scratch folders left behind');
  s.done();
});

test('explains failures, and updates yt-dlp and retries once for unknown ones', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const out = path.join(s.dir, 'out');
  const u = await s.finished(s.dl.add({ url: 'https://youtu.be/private', kind: 'mp4', outDir: out }));
  assert.equal(u.state, 'failed');
  assert.equal(u.error.message, 'This video is private.');
  assert.ok(!fs.existsSync(s.marker), 'no update for errors an update cannot fix');

  const id = s.dl.add({ url: 'https://youtu.be/broken', kind: 'mp3', outDir: out });
  const u2 = await s.finished(id);
  assert.equal(u2.state, 'done', JSON.stringify(u2.error));
  assert.ok(fs.existsSync(s.marker), 'updated yt-dlp');
  assert.ok(s.updates.some((x) => x.id === id && x.state === 'updating'));
  s.done();
});

test('cancels a download and cleans up', async (t) => {
  const s = await setup(t);
  if (!s) return;
  const out = path.join(s.dir, 'out');
  const id = s.dl.add({ url: 'https://youtu.be/slow', kind: 'mp4', outDir: out });
  const queued = s.dl.add({ url: 'https://youtu.be/abc123', kind: 'mp4', outDir: out });
  await new Promise((resolve) => { const f = (u) => { if (u.id === id && u.state === 'downloading') { s.dl.off('update', f); resolve(); } }; s.dl.on('update', f); });
  s.dl.cancel(id);
  assert.equal((await s.finished(id)).state, 'cancelled');
  assert.equal((await s.finished(queued)).state, 'done', 'the next one still runs');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(fs.readdirSync(out).filter((f) => f.startsWith('.')), []);
  s.done();
});

const B = { firefox: { id: 'firefox', label: 'Firefox' }, chrome: { id: 'chrome', label: 'Chrome' }, edge: { id: 'edge', label: 'Edge' } };

test('uses a browser sign-in when YouTube asks, trying each browser', async (t) => {
  const s = await setup(t, [B.chrome, B.edge, B.firefox]);
  if (!s) return;
  const out = path.join(s.dir, 'out');
  const id = s.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp3', outDir: out });
  const u = await s.finished(id);
  assert.equal(u.state, 'done', JSON.stringify(u.error));
  assert.deepEqual(s.updates.filter((x) => x.id === id && x.state === 'signin').map((x) => x.browser), ['Chrome', 'Edge', 'Firefox']);
  assert.ok(!fs.existsSync(s.marker), 'no yt-dlp update needed');

  // Never asks to sign in: no browser is touched.
  const id2 = s.dl.add({ url: 'https://youtu.be/abc123', kind: 'mp4', outDir: out });
  assert.equal((await s.finished(id2)).state, 'done');
  assert.ok(!s.updates.some((x) => x.id === id2 && x.state === 'signin'));

  // "Don't use a sign-in"
  const id3 = s.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp4', outDir: out, browser: 'none' });
  const u3 = await s.finished(id3);
  assert.equal(u3.state, 'failed');
  assert.ok(!s.updates.some((x) => x.id === id3 && x.state === 'signin'));

  // One browser chosen: used straight away.
  const id4 = s.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp4', outDir: out, browser: 'firefox' });
  assert.equal((await s.finished(id4)).state, 'done');
  s.done();
});

test('explains why no browser sign-in worked', async (t) => {
  const s = await setup(t, [B.chrome, B.edge]);
  if (!s) return;
  const out = path.join(s.dir, 'out');
  const u = await s.finished(s.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp4', outDir: out }));
  assert.equal(u.state, 'failed');
  assert.match(u.error.message, /signed in/);
  assert.match(u.error.hint, /Close Chrome/);
  assert.match(u.error.hint, /Edge protects its sign-in/);
  assert.match(u.error.hint, /Firefox/);

  const s2 = await setup(t, [B.firefox]);
  const u2 = await s2.finished(s2.dl.add({ url: 'https://youtu.be/signed-out', kind: 'mp4', outDir: out }));
  assert.equal(u2.state, 'failed');
  assert.match(u2.error.hint, /used the sign-in from Firefox, but YouTube still asked/);

  const s3 = await setup(t, []);
  const u3 = await s3.finished(s3.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp4', outDir: out }));
  assert.match(u3.error.hint, /Sign in to YouTube in a web browser/);

  const u4 = await s3.finished(s3.dl.add({ url: 'https://youtu.be/needs-signin', kind: 'mp4', outDir: out, browser: 'chrome' }));
  assert.equal(u4.error.message, 'Chrome has its sign-in locked while it\'s open.');
  [s, s2, s3].forEach((x) => x.done());
});

test('history records downloads with their link', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-dl-'));
  const h = new History(dir);
  const file = path.join(dir, 'Song.mp3');
  fs.writeFileSync(file, 'x'.repeat(10));
  await h.add({ link: { url: 'https://youtu.be/abc', title: 'Song', quality: '192' }, from: 'link', fromLabel: 'YouTube', category: 'audio', to: 'mp3', toLabel: 'MP3 audio', status: 'done', output: file });
  const [e] = h.list().entries;
  assert.equal(e.source, 'link');
  assert.equal(e.inputs[0].path, 'https://youtu.be/abc');
  assert.equal(e.inputs[0].name, 'Song');
  assert.equal(e.quality, '192');
  assert.equal(e.outputSize, 10);
  assert.equal(h.list({ query: 'youtu.be song' }).matched, 1);
  assert.deepEqual(await h.matches([file]), {}, 'downloads are not "converted before" matches');
  fs.rmSync(dir, { recursive: true, force: true });
});
