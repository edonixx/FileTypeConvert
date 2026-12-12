// Stands in for yt-dlp in tests: prints the same progress lines and makes a
// real media file with FFmpeg. The link decides what happens:
//   .../private  -> fails like a private video
//   .../broken   -> fails with an unknown error until "--update" has run
//   .../slow     -> keeps "downloading" until it is stopped
//   .../needs-signin -> asks to sign in; works with Firefox's cookies, while
//                    Chrome's are "locked" and Edge's can't be decrypted
//   .../signed-out -> asks to sign in, whichever browser is used
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const marker = process.env.FAKE_YTDLP_STATE;

if (args.includes('--update')) {
  if (marker) fs.writeFileSync(marker, 'updated');
  console.log('Updated yt-dlp to stable@2099.01.01');
  process.exit(0);
}
if (args.includes('--version')) { console.log('2026.01.01'); process.exit(0); }

const url = args[args.length - 1];
const dir = opt('--paths');
const ffmpeg = opt('--ffmpeg-location');
const audio = args.includes('--write-thumbnail');

if (url.endsWith('/private')) {
  console.error('ERROR: [youtube] abc123: Private video. Sign in if you\'ve been granted access to this video');
  process.exit(1);
}
const browser = opt('--cookies-from-browser');
const BOT = "ERROR: [youtube] abc123: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser or --cookies for the authentication.";
if (url.endsWith('/needs-signin') || url.endsWith('/signed-out')) {
  if (browser === 'chrome') { console.error('ERROR: Could not copy Chrome cookie database. See  https://github.com/yt-dlp/yt-dlp/issues/7271  for more info'); process.exit(1); }
  if (browser === 'edge') { console.error('ERROR: Failed to decrypt with DPAPI. See  https://github.com/yt-dlp/yt-dlp/issues/10927  for more info'); process.exit(1); }
  if (!browser || url.endsWith('/signed-out')) { console.error(BOT); process.exit(1); }
}
if (url.endsWith('/broken') && !(marker && fs.existsSync(marker))) {
  console.error('ERROR: [youtube] abc123: Something new and strange happened');
  process.exit(1);
}

const title = 'Test: a "video"/clip';
const formatId = audio ? '140' : '137+140';
console.log(`FCINFO ${JSON.stringify({ id: 'abc123', title, uploader: 'Test Channel', duration: 2, format_id: formatId })}`);

const stages = formatId.split('+').length;
for (let s = 0; s < stages; s++) {
  for (const done of [0, 500, 1000]) console.log(`FCPROG downloading ${done} 1000 NA 250000.5 ${done === 1000 ? 0 : 3}`);
  console.log('FCPROG finished 1000 1000 NA NA NA');
}

if (url.endsWith('/slow')) {
  console.log('FCPROG downloading 10 1000 NA 100 99');
  setInterval(() => {}, 1000);
} else {
  const safe = title.replace(/["/:]/g, '_');
  const out = path.join(dir, `${safe}.${audio ? 'm4a' : 'mp4'}`);
  const src = audio ? ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac']
    : ['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'];
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...src, out]);
  if (audio) execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1', path.join(dir, `${safe}.jpg`)]);
  if (!audio) console.log('FCPP Merger started');
  console.log(`FCFILE ${out}`);
}
