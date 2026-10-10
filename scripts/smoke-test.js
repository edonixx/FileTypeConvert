// Generates a sample file of each kind, then tries every conversion the app
// offers for it. Run with `npm test`.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { convert } = require('../src/convert');
const { targetsFor } = require('../src/formats');
const { getTools } = require('../src/tools');

const OUT = path.join(__dirname, 'out');

async function makeSamples() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const { ffmpeg } = getTools();
  const sharp = require('sharp');
  const f = (name) => path.join(OUT, name);

  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', f('video.mp4')]);
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', f('audio.wav')]);
  await sharp({ create: { width: 200, height: 120, channels: 4, background: { r: 30, g: 120, b: 220, alpha: 0.8 } } })
    .png().toFile(f('image.png'));
  execFileSync(ffmpeg, ['-v', 'error', '-i', f('image.png'), '-pix_fmt', 'bgr24', f('image.bmp')]);
  fs.writeFileSync(f('doc.md'), '# Sample\n\nSome **bold** and *italic* text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  fs.writeFileSync(f('sheet.csv'), 'name,qty\napples,3\npears,5\n');
  return ['video.mp4', 'audio.wav', 'image.png', 'image.bmp', 'doc.md', 'sheet.csv'].map(f);
}

(async () => {
  console.log('Tools:', getTools());
  const samples = await makeSamples();
  const queue = [...samples];
  let failed = 0;
  for (let i = 0; i < queue.length; i++) {
    const input = queue[i];
    for (const target of targetsFor(input)) {
      const label = `${path.basename(input)} -> ${target}`.padEnd(24);
      try {
        const out = await convert(input, target, { outDir: path.join(OUT, 'results') });
        const size = fs.statSync(out).size;
        if (!size) throw new Error('empty output');
        console.log(`ok    ${label} ${size} bytes`);
        // Feed a couple of produced files back in so second-hop inputs get covered too.
        if (['docx', 'pdf'].includes(target) && input.endsWith('doc.md')) queue.push(out);
      } catch (e) {
        failed++;
        console.log(`FAIL  ${label} ${e.message.split('\n').slice(-2).join(' ')}`);
      }
    }
  }
  console.log(failed ? `\n${failed} conversion(s) failed` : '\nAll conversions passed');
  process.exit(failed ? 1 : 0);
})();
