// End-to-end check of the conversion engine. Generates a sample of each kind
// of file, converts it to every format the app offers for it, and feeds each
// new output format back in as an input so (almost) every format gets
// tested both ways. Conversions whose tools aren't installed are skipped.
//
//   npm run smoke            # everything
//   npm run smoke -- image   # only inputs whose category/format matches
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { convert } = require('../src/engine');
const { detect } = require('../src/engine/detect');
const { targetsFor } = require('../src/engine/registry');
const { detectTools } = require('../src/engine/tools');
const { FORMATS } = require('../src/engine/formats');

const OUT = path.join(__dirname, 'out');
const filter = process.argv[2];

async function makeSamples(tools) {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'samples'), { recursive: true });
  const f = (name) => path.join(OUT, 'samples', name);
  const sharp = require('sharp');
  const ff = (...args) => execFileSync(tools.ffmpeg, ['-v', 'error', '-y', ...args]);

  ff('-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f('video.mp4'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', f('audio.wav'));
  ff('-f', 'lavfi', '-i', 'testsrc=duration=1:size=160x120:rate=10', f('animation.gif'));
  await sharp({ create: { width: 200, height: 120, channels: 4, background: { r: 30, g: 120, b: 220, alpha: 0.8 } } }).png().toFile(f('image.png'));
  fs.writeFileSync(f('drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#0a7"/><circle cx="50" cy="40" r="30" fill="#fd0"/></svg>');
  // A fake camera RAW: TIFF header followed by an embedded full-size JPEG.
  const jpg = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#c84' } }).jpeg({ quality: 100 }).toBuffer();
  fs.writeFileSync(f('camera.nef'), Buffer.concat([Buffer.from([0x4d, 0x4d, 0x00, 0x2a]), Buffer.alloc(500), jpg, Buffer.alloc(100)]));
  fs.writeFileSync(f('notes.md'), '# Sample — ünïcødé\n\nSome **bold** and *italic* text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- one\n- two\n');
  fs.writeFileSync(f('page.html'), '<!doctype html><html><head><title>Page</title></head><body><h1>Hello</h1><p>A <b>web</b> page.</p></body></html>');
  fs.writeFileSync(f('plain.txt'), 'Line one\nLine two with * and # characters\n\nSecond paragraph.\n');
  fs.writeFileSync(f('people.csv'), 'name,age,city\n"Smith, Jo",42,Paris\nAnn,7,"New\nYork"\nZoë,,Oslo\n');
  fs.writeFileSync(f('data.json'), JSON.stringify({ users: [{ id: 1, name: 'Ann', tags: ['a', 'b'], address: { city: 'Oslo' } }, { id: 2, name: 'Bob', active: true }] }, null, 2));
  fs.writeFileSync(f('config.yaml'), 'server:\n  host: localhost\n  port: 8080\nfeatures: [a, b]\n');
  fs.writeFileSync(f('settings.toml'), 'title = "Example"\n[owner]\nname = "Tom"\n[[items]]\nid = 1\n[[items]]\nid = 2\n');
  fs.writeFileSync(f('catalog.xml'), '<?xml version="1.0"?><catalog><book id="1"><title>A</title><price>9.5</price></book><book id="2"><title>B</title><price>12</price></book></catalog>');
  // FFmpeg reads AMR by itself, but writing it needs libopencore, which the
  // Apple Silicon FFmpeg build doesn't have: then use a ready-made sample.
  try {
    ff('-f', 'lavfi', '-i', 'sine=frequency=300:duration=2', '-ar', '8000', '-ac', '1', '-c:a', 'libopencore_amrnb', f('voice.amr'));
  } catch {
    fs.copyFileSync(path.join(__dirname, '..', 'tests', 'fixtures', 'voice.amr'), f('voice.amr'));
  }
  ff('-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'mpeg2video', '-c:a', 'mp2', '-shortest', f('old.mpg'));
  ff('-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=25', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', f('camcorder.ts'));
  ff('-f', 'lavfi', '-i', 'testsrc=duration=1:size=176x144:rate=15', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:v', 'libx264', '-c:a', 'aac', '-ar', '16000', '-shortest', f('phone.3gp'));
  fs.copyFileSync(path.join(__dirname, '..', 'tests', 'fixtures', 'sample.heic'), f('iphone.heic'));
  fs.copyFileSync(path.join(__dirname, '..', 'tests', 'fixtures', 'slides.pptx'), f('slides.pptx'));
  fs.writeFileSync(f('movie.srt'), '1\n00:00:01,000 --> 00:00:02,500\nHello <i>world</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond line\nwith a break\n');
  return fs.readdirSync(path.join(OUT, 'samples')).map(f);
}

(async () => {
  const tools = await detectTools();
  console.log('Tools:', Object.fromEntries(Object.entries(tools).map(([k, v]) => [k, Boolean(v)])));
  const queue = await makeSamples(tools);
  const tested = new Set(queue.map((q) => detect(q).format));
  let failed = 0;
  let passed = 0;
  let skipped = 0;
  for (let i = 0; i < queue.length; i++) {
    const input = queue[i];
    const from = detect(input).format;
    if (filter && !(from === filter || FORMATS[from].category === filter)) continue;
    const outDir = path.join(OUT, 'results', from);
    for (const t of targetsFor(from, tools)) {
      const label = `${from} -> ${t.id}`.padEnd(20);
      if (!t.available) { skipped++; continue; }
      const started = Date.now();
      try {
        const res = await convert({ input, to: t.id, outDir, conflict: 'rename' }, { tools });
        const st = fs.statSync(res.output);
        const size = st.isDirectory() ? `${fs.readdirSync(res.output).length} files` : `${st.size} bytes`;
        console.log(`ok    ${label} ${size.padEnd(14)} ${Date.now() - started}ms${res.notes.length ? `  (${res.notes[0]})` : ''}`);
        passed++;
        // Feed new formats back in so they get tested as inputs too.
        if (st.isFile()) {
          const fmt = detect(res.output).format;
          if (fmt && !tested.has(fmt)) { tested.add(fmt); queue.push(res.output); }
        }
      } catch (e) {
        // Expected: e.g. "extract audio" from a sample video that has no sound.
        if (/doesn't have any sound|No text was found/.test(e.message)) {
          console.log(`n/a   ${label} ${e.message}`);
          continue;
        }
        failed++;
        const msg = `${e.message} ${(e.detail || '').split('\n').slice(-3).join(' ')}`;
        console.log(`FAIL  ${label} ${msg.slice(0, 300)}`);
      }
    }
  }
  const untested = Object.keys(FORMATS).filter((f) => !tested.has(f));
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped (tool not installed)`);
  if (untested.length) console.log(`Formats not tested as input: ${untested.join(', ')}`);
  process.exit(failed ? 1 : 0);
})();
