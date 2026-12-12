// Tries a real download end to end (yt-dlp + Deno + FFmpeg), as MP4 and MP3.
//   node scripts/try-download.js [folder with yt-dlp and deno] [link]
// The Windows build runs this against the packaged app's copies. YouTube
// sometimes blocks cloud machines, so a failure here is a warning, not proof
// that the app is broken.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Downloader } = require('../src/main/download');
const { findDownloadTools } = require('../src/main/downloadtools');
const { detectTools } = require('../src/engine/tools');

// "Me at the zoo": the 19-second clip yt-dlp's own tests use.
const [bundledDir = path.join(__dirname, '..', 'vendor', 'bin'), url = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'] = process.argv.slice(2);

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'try-download-'));
  const found = await findDownloadTools({ bundledDir, dataDir, log: console.log });
  const { ffmpeg } = await detectTools();
  console.log(`yt-dlp ${found.ytdlpVersion} at ${found.ytdlp}; JS runtime: ${found.jsRuntime ? `${found.jsRuntime.name} at ${found.jsRuntime.path}` : 'none'}; FFmpeg: ${ffmpeg}`);
  if (!found.ytdlp) throw new Error('yt-dlp not found');
  const dl = new Downloader({ getTools: async () => ({ ...found, ffmpeg }), log: console.log });
  let failed = 0;
  for (const kind of ['mp4', 'mp3']) {
    const id = dl.add({ url, kind, outDir: path.join(dataDir, 'out') });
    const u = await new Promise((resolve) => dl.on('update', (x) => { if (x.id === id && ['done', 'failed', 'skipped', 'cancelled'].includes(x.state)) resolve(x); }));
    if (u.state === 'done') {
      console.log(`${kind}: OK, "${u.title}" -> ${u.output} (${fs.statSync(u.output).size} bytes, ${((u.finishedAt - u.startedAt) / 1000).toFixed(1)}s)`);
    } else {
      failed++;
      console.log(`${kind}: ${u.state}: ${u.error && u.error.message}\n${u.error && u.error.detail}`);
    }
  }
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
