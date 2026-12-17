// Engine behaviour: output naming, conflicts, edge cases, and a few real
// conversions that only need bundled tools.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { convert, truncateBytes } = require('../src/engine');
const { detectTools } = require('../src/engine/tools');
const { detect } = require('../src/engine/detect');
const { ConvertError } = require('../src/engine/errors');

let tools;
let dir;
const f = (name) => path.join(dir, name);

test.before(async () => {
  tools = await detectTools();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-test-'));
  const sharp = require('sharp');
  await sharp({ create: { width: 64, height: 40, channels: 4, background: { r: 200, g: 20, b: 20, alpha: 0.5 } } }).png().toFile(f('red.png'));
  fs.writeFileSync(f('people.csv'), 'name,age\nAnn,7\nBob,42\n');
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const run = (job) => convert(job, { tools });

test('converts next to the original by default and never touches the original', async () => {
  const before = fs.readFileSync(f('red.png'));
  const r = await run({ input: f('red.png'), to: 'jpg' });
  assert.equal(r.status, 'done');
  assert.equal(r.output, f('red.jpg'));
  assert.equal(detect(r.output).format, 'jpg');
  assert.deepEqual(fs.readFileSync(f('red.png')), before);
  // No scratch folders left behind.
  assert.deepEqual(fs.readdirSync(dir).filter((n) => n.startsWith('.converting')), []);
});

test('name collisions: rename, skip and overwrite', async () => {
  const out = path.join(dir, 'collide');
  const first = await run({ input: f('red.png'), to: 'webp', outDir: out });
  const second = await run({ input: f('red.png'), to: 'webp', outDir: out, conflict: 'rename' });
  assert.equal(path.basename(second.output), 'red (1).webp');
  const skipped = await run({ input: f('red.png'), to: 'webp', outDir: out, conflict: 'skip' });
  assert.equal(skipped.status, 'skipped');
  fs.writeFileSync(first.output, 'old');
  const over = await run({ input: f('red.png'), to: 'webp', outDir: out, conflict: 'overwrite' });
  assert.equal(over.output, first.output);
  assert.equal(detect(over.output).format, 'webp');
});

test('same-format conversion never overwrites the original, even with "overwrite"', async () => {
  const before = fs.readFileSync(f('red.png'));
  const r = await run({ input: f('red.png'), to: 'png', conflict: 'overwrite', options: { maxDimension: '32' } });
  assert.notEqual(r.output, f('red.png'));
  assert.deepEqual(fs.readFileSync(f('red.png')), before);
  const meta = await require('sharp')(r.output).metadata();
  assert.equal(meta.width, 32);
});

test('unicode and very long file names', async () => {
  const long = `${'長い名前'.repeat(30)} ✓ ${'x'.repeat(40)}`;
  const name = `${long.slice(0, 60)}.png`;
  fs.copyFileSync(f('red.png'), f(name));
  const r = await run({ input: f(name), to: 'gif' });
  assert.equal(r.status, 'done');
  assert.ok(Buffer.byteLength(path.basename(r.output)) <= 255);
  assert.ok(truncateBytes('é'.repeat(300), 50).length < 30);
});

test('empty, missing and corrupt inputs give friendly errors', async () => {
  fs.writeFileSync(f('empty.png'), '');
  await assert.rejects(run({ input: f('empty.png'), to: 'jpg' }), (e) => e instanceof ConvertError && /empty/.test(e.message));
  await assert.rejects(run({ input: f('nope.png'), to: 'jpg' }), (e) => e instanceof ConvertError && /could not be found/.test(e.message));
  fs.writeFileSync(f('fake.png'), 'definitely not an image');
  await assert.rejects(run({ input: f('fake.png'), to: 'jpg' }), (e) => {
    const { friendly } = require('../src/engine/errors');
    return /damaged|isn't really/.test(friendly(e).message);
  });
});

test('unsupported pair and missing tool errors', async () => {
  await assert.rejects(run({ input: f('people.csv'), to: 'mp3' }), (e) => e instanceof ConvertError && /can't be converted/.test(e.message));
  await assert.rejects(convert({ input: f('people.csv'), to: 'ods' }, { tools: {} }), (e) => e instanceof ConvertError && /LibreOffice/.test(e.message));
});

test('read-only output folder', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const ro = f('readonly');
  fs.mkdirSync(ro);
  fs.chmodSync(ro, 0o555);
  await assert.rejects(run({ input: f('red.png'), to: 'jpg', outDir: ro }), (e) => e instanceof ConvertError && /read-only|permission/.test(e.message));
  fs.chmodSync(ro, 0o755);
});

test('data: CSV -> JSON / YAML / XML / XLSX / SQLite and back', async () => {
  const json = await run({ input: f('people.csv'), to: 'json' });
  assert.deepEqual(JSON.parse(fs.readFileSync(json.output, 'utf8')), [{ name: 'Ann', age: 7 }, { name: 'Bob', age: 42 }]);
  const yaml = await run({ input: json.output, to: 'yaml' });
  assert.match(fs.readFileSync(yaml.output, 'utf8'), /name: Ann/);
  const xml = await run({ input: json.output, to: 'xml' });
  assert.match(fs.readFileSync(xml.output, 'utf8'), /<item>\s*<name>Ann<\/name>/);
  const xlsx = await run({ input: f('people.csv'), to: 'xlsx' });
  const csvBack = await run({ input: xlsx.output, to: 'csv', outDir: f('back') });
  assert.equal(fs.readFileSync(csvBack.output, 'utf8').replace(/^﻿/, ''), 'name,age\r\nAnn,7\r\nBob,42\r\n');
  const db = await run({ input: f('people.csv'), to: 'sqlite' });
  const fromDb = await run({ input: db.output, to: 'json', outDir: f('back') });
  assert.equal(JSON.parse(fs.readFileSync(fromDb.output, 'utf8'))[1].name, 'Bob');
});

test('PDF: images to PDF, merge (combine), split, and render back to PNG', async () => {
  const pdf = await run({ input: f('red.png'), to: 'pdf' });
  const merged = await run({ inputs: [f('red.png'), pdf.output, f('red.png')], to: 'pdf', outDir: f('merge') });
  assert.match(path.basename(merged.output), /combined/);
  const split = await run({ input: merged.output, to: 'split' });
  assert.equal(fs.readdirSync(split.output).length, 3);
  const pngs = await run({ input: merged.output, to: 'png' });
  assert.equal(fs.readdirSync(pngs.output).filter((n) => n.endsWith('.png')).length, 3);
  const one = await run({ input: pdf.output, to: 'jpg' });
  assert.equal(detect(one.output).format, 'jpg');
});

test('Base64 encode/decode restores identical bytes', async () => {
  const enc = await run({ input: f('red.png'), to: 'b64', outDir: f('b64') });
  assert.equal(path.basename(enc.output), 'red.b64');
  // The name has no inner extension, so decoding detects PNG from content.
  const dec = await run({ input: enc.output, to: 'decode' });
  assert.equal(path.extname(dec.output), '.png');
  assert.deepEqual(fs.readFileSync(dec.output), fs.readFileSync(f('red.png')));
});

test('archives: compress, combine, convert and extract', { skip: !require('fs').existsSync(require('7zip-bin').path7za) }, async () => {
  const zip = await run({ input: f('red.png'), to: 'zip', outDir: f('arch') });
  const both = await run({ inputs: [f('red.png'), f('people.csv')], to: '7z', outDir: f('arch') });
  const tgz = await run({ input: both.output, to: 'tgz' });
  const out = await run({ input: tgz.output, to: 'extract', outDir: f('arch-x') });
  assert.deepEqual(fs.readdirSync(out.output).sort(), ['people.csv', 'red.png']);
  assert.deepEqual(fs.readFileSync(path.join(out.output, 'red.png')), fs.readFileSync(f('red.png')));
  assert.equal(detect(zip.output).format, 'zip');
});

test('cancelling stops the conversion and leaves no output', { skip: !require('ffmpeg-static') }, async () => {
  const { execFileSync } = require('child_process');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=20:size=640x360:rate=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f('long.mp4')]);
  const controller = new AbortController();
  const p = convert({ input: f('long.mp4'), to: 'webm', outDir: f('cancel'), options: { preset: 'best' } }, {
    tools,
    signal: controller.signal,
    onProgress: (x) => { if (x > 0.01) controller.abort(); },
  });
  setTimeout(() => controller.abort(), 3000);
  await assert.rejects(p, (e) => e.name === 'CancelledError');
  assert.deepEqual(fs.readdirSync(f('cancel')), []);
});

test('a change of container copies the video instead of re-encoding it', async () => {
  const { execFileSync } = require('child_process');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f('clip.mov')]);
  const copied = await run({ input: f('clip.mov'), to: 'mkv' });
  assert.match(copied.notes.join(' '), /copied as it was/);
  const sound = await run({ input: f('clip.mov'), to: 'm4a' });
  assert.match(sound.notes.join(' '), /Sound copied/);
  // Asking for something smaller, a resize or the same format re-encodes.
  for (const job of [{ to: 'mkv', options: { preset: 'small' } }, { to: 'mkv', options: { resolution: '120' } }, { to: 'mov' }, { to: 'mkv', options: { fastCopy: false } }]) {
    const r = await run({ input: f('clip.mov'), conflict: 'rename', ...job });
    assert.ok(!r.notes.some((n) => /copied/.test(n)), JSON.stringify(job));
  }
});

test('an NVIDIA .dvr clip is treated as the MP4 it is', async () => {
  const { execFileSync } = require('child_process');
  const { describe } = require('../src/main/files');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mp4', f('Game 2026.11.07.dvr')]);
  // Raw H.264 with no container signature: only FFmpeg can tell.
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-i', f('Game 2026.11.07.dvr'), '-c', 'copy', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264', f('raw.dvr')]);
  const { items } = await describe([f('Game 2026.11.07.dvr'), f('raw.dvr')], tools);
  for (const it of items) {
    assert.equal(it.category, 'video', it.name);
    assert.equal(it.renamed, true);
    assert.equal(it.targets[0].id, it.format);
    assert.ok(!it.targets[0].label.includes('re-encode'));
  }
  // Saving as MP4 copies the video under the right name.
  const r = await run({ input: f('Game 2026.11.07.dvr'), to: 'mp4' });
  assert.equal(path.basename(r.output), 'Game 2026.11.07.mp4');
  assert.match(r.notes.join(' '), /copied as it was/);
  assert.equal((await run({ input: f('raw.dvr'), to: 'mkv' })).status, 'done');
});

test('hardware encoders are only used when they actually work', async () => {
  const media = require('../src/engine/converters/media');
  const ctx = { tools };
  // With no graphics card nothing is found; with one, the encoder that's picked must really encode.
  const enc = await media.hardwareEncoder(ctx, 'h264', 'linux');
  if (enc) {
    require('child_process').execFileSync(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
      ...media.hardwareArgs(enc, 'h264', 23), '-f', 'null', '-']);
  }
  assert.equal(await media.hardwareEncoder(ctx, 'vp9', 'win32'), null);
  assert.deepEqual(media.hardwareArgs('h264_nvenc', 'h264', 23).slice(0, 2), ['-c:v', 'h264_nvenc']);
  assert.ok(media.hardwareArgs('hevc_qsv', 'h265', 23).includes('nv12'));
});

test('videos with many tracks are still seen as videos', async () => {
  // 40 titled subtitle tracks push FFmpeg's file report well past 8 KB.
  const { execFileSync } = require('child_process');
  const subs = [];
  for (let i = 0; i < 40; i++) {
    fs.writeFileSync(f(`s${i}.srt`), '1\n00:00:00,000 --> 00:00:01,000\nhi\n');
    subs.push('-i', f(`s${i}.srt`));
  }
  const maps = subs.flatMap((_, i) => (i % 2 ? [] : ['-map', String(i / 2 + 1), `-metadata:s:s:${i / 2}`, `title=Subtitle track ${i / 2} with a long descriptive name`]));
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10',
    ...subs, '-map', '0', ...maps, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:s', 'srt', f('tracks.mkv')]);
  const media = require('../src/engine/converters/media');
  const info = await media.probe({ input: f('tracks.mkv'), tools, run: require('../src/engine/run').run, log() {} });
  assert.equal(info.hasVideo, true);
  assert.equal(info.width, 320);
  assert.ok(info.duration > 0.5);
  const r = await run({ input: f('tracks.mkv'), to: 'mp4' });
  assert.equal(r.status, 'done');
});

test('a video FFmpeg cannot open is not reported as "no video"', async () => {
  const media = require('../src/engine/converters/media');
  const fake = (detail) => ({
    input: 'x.mp4',
    tools: { ffmpeg: 'ffmpeg' },
    log() {},
    run: async () => { throw Object.assign(new Error('ffmpeg failed (exit 1)'), { detail }); },
  });
  await assert.rejects(media.probe(fake('[in#0 @ 0] Error opening input: Permission denied\nError opening input file x.mp4.')),
    (e) => e instanceof ConvertError && /allowed/.test(e.message));
  await assert.rejects(media.probe(fake('Error opening input file x.mp4.\nError opening input files: Invalid argument')),
    (e) => e instanceof ConvertError && /couldn't read/.test(e.message) && /Invalid argument/.test(e.detail));
});

test('copy-protected M4P songs are reported as not supported', async () => {
  const { describe } = require('../src/main/files');
  const { execFileSync } = require('child_process');
  execFileSync(tools.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'aac', '-f', 'ipod', f('plain.m4a')]);
  const plain = fs.readFileSync(f('plain.m4a'));
  // What marks a protected song: the codec name "drms" in place of "mp4a".
  const locked = Buffer.from(plain);
  locked.write('drms', plain.indexOf('stsd') + 16, 'latin1');
  fs.writeFileSync(f('locked.m4p'), locked);
  fs.writeFileSync(f('misnamed.m4p'), plain); // an ordinary song under the wrong name
  const { items } = await describe([f('locked.m4p'), f('misnamed.m4p'), f('plain.m4a')], tools);
  const by = Object.fromEntries(items.map((it) => [it.name, it]));
  assert.match(by['locked.m4p'].unsupported.message, /M4P isn't supported/);
  assert.equal(by['locked.m4p'].formatLabel, 'M4P');
  assert.deepEqual(by['locked.m4p'].targets, []);
  for (const name of ['misnamed.m4p', 'plain.m4a']) {
    assert.equal(by[name].unsupported, null, name);
    assert.equal((await run({ input: f(name), to: 'mp3' })).status, 'done', name);
  }
  await assert.rejects(run({ input: f('locked.m4p'), to: 'mp3' }), /M4P isn't supported/);
});
