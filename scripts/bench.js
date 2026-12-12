// Times a fixed set of conversions so speed changes can be compared.
//
//   node scripts/bench.js            # every scenario
//   node scripts/bench.js remux-mkv  # one scenario by name
//   node scripts/bench.js --list
//
// Sample files are generated once into scripts/out/bench and reused.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, fork } = require('child_process');
const { convert } = require('../src/engine');
const { detectTools } = require('../src/engine/tools');
const { JobRunner } = require('../src/main/jobs');

const DIR = path.join(__dirname, 'out', 'bench');
const S = (name) => path.join(DIR, 'samples', name);

async function makeSamples(tools) {
  fs.mkdirSync(path.join(DIR, 'samples'), { recursive: true });
  const ff = (out, ...args) => { if (!fs.existsSync(S(out))) execFileSync(tools.ffmpeg, ['-v', 'error', '-y', ...args, S(out)]); };
  ff('clip.mov', '-f', 'lavfi', '-i', 'testsrc2=duration=20:size=1920x1080:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest');
  ff('song.wav', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=180', '-ac', '2');
  // A busy, noisy picture compresses like a real photo; flat colour would
  // flatter every format.
  ff('photo.jpg', '-f', 'lavfi', '-i', 'testsrc2=size=4000x3000:duration=1,noise=alls=24:allf=u', '-frames:v', '1', '-q:v', '3');
  const sharp = require('sharp');
  fs.mkdirSync(S('batch'), { recursive: true });
  for (let i = 0; i < 24; i++) {
    const f = path.join(S('batch'), `p${i}.jpg`);
    if (!fs.existsSync(f)) await sharp(S('photo.jpg')).resize(2000).modulate({ hue: i * 15 }).toFile(f);
  }
}

const one = (input, to, options) => async (tools, out) => convert({ input: S(input), to, outDir: out, conflict: 'overwrite', options }, { tools });

const SCENARIOS = {
  'remux-mp4': one('clip.mov', 'mp4'),
  'remux-mkv': one('clip.mov', 'mkv'),
  'extract-m4a': one('clip.mov', 'm4a'),
  'video-720': one('clip.mov', 'mkv', { resolution: '720' }),
  'video-webm': one('clip.mov', 'webm'),
  'video-small': one('clip.mov', 'mp4', { preset: 'small' }),
  'wav-mp3': one('song.wav', 'mp3'),
  'jpg-png': one('photo.jpg', 'png'),
  'jpg-webp': one('photo.jpg', 'webp'),
  'jpg-avif': one('photo.jpg', 'avif'),
  'jpg-jpg-small': one('photo.jpg', 'jpg', { preset: 'small' }),
  // 24 photos through the same background runner the app uses.
  'batch-24-webp': async (tools, out) => {
    const fk = (file) => {
      const child = fork(file, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      return { on: (ev, fn) => child.on(ev, fn), postMessage: (m) => child.connected && child.send(m), kill: () => child.kill() };
    };
    const runner = new JobRunner({ getTools: () => tools, host: async () => null, log: () => {}, fork: fk });
    const idle = new Promise((resolve) => runner.on('idle', resolve));
    const failed = [];
    runner.on('update', (u) => { if (u.state === 'failed') failed.push(u); });
    runner.add(fs.readdirSync(S('batch')).map((f, i) => ({ id: `b${i}`, input: path.join(S('batch'), f), to: 'webp', outDir: out, conflict: 'overwrite' })));
    await idle;
    runner.dispose();
    if (failed.length) throw new Error(`${failed.length} failed: ${failed[0].error.message}`);
    return { output: out };
  },
};

function size(p) {
  const st = fs.statSync(p);
  if (!st.isDirectory()) return st.size;
  return fs.readdirSync(p).reduce((s, f) => s + size(path.join(p, f)), 0);
}

(async () => {
  if (process.argv.includes('--list')) { console.log(Object.keys(SCENARIOS).join('\n')); return; }
  const pick = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  const tools = await detectTools();
  await makeSamples(tools);
  console.log(`${os.cpus().length} CPUs, ${(os.totalmem() / 2 ** 30).toFixed(1)} GB RAM`);
  for (const [name, fn] of Object.entries(SCENARIOS)) {
    if (pick.length && !pick.includes(name)) continue;
    const out = path.join(DIR, 'results', name);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const t = Date.now();
    try {
      const res = await fn(tools, out);
      console.log(`${name.padEnd(16)} ${String(Date.now() - t).padStart(6)} ms  ${(size(res.output) / 1e6).toFixed(2).padStart(7)} MB${res.notes && res.notes.length ? `  (${res.notes.join('; ')})` : ''}`);
    } catch (e) {
      console.log(`${name.padEnd(16)} FAILED ${e.message}`);
    }
  }
})();
