const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { detect, detectBuffer } = require('../src/engine/detect');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

test('content beats a wrong extension', () => {
  const r = detectBuffer(PNG, 'holiday.jpg');
  assert.equal(r.format, 'png');
  assert.equal(r.by, 'content');
  assert.equal(r.mismatch, true);
  assert.equal(detectBuffer(JPG, 'photo.jpeg').mismatch, false);
});

test('common binary signatures', () => {
  const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`), Buffer.alloc(8)]);
  assert.equal(detectBuffer(ftyp('heic'), 'x').format, 'heic');
  assert.equal(detectBuffer(ftyp('avif'), 'x').format, 'avif');
  assert.equal(detectBuffer(ftyp('qt  '), 'x').format, 'mov');
  assert.equal(detectBuffer(ftyp('M4A '), 'x').format, 'm4a');
  assert.equal(detectBuffer(ftyp('isom'), 'clip.mp4').format, 'mp4');
  assert.equal(detectBuffer(Buffer.from('%PDF-1.7\n'), 'a.bin').format, 'pdf');
  assert.equal(detectBuffer(Buffer.from('SQLite format 3\0'), 'data.db').format, 'sqlite');
  assert.equal(detectBuffer(Buffer.from('fLaC\0\0'), 'x').format, 'flac');
  assert.equal(detectBuffer(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]), 'x').format, '7z');
  assert.equal(detectBuffer(Buffer.from('ID3\x04\0\0'), 'song').format, 'mp3');
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]);
  assert.equal(detectBuffer(wav, 'x').format, 'wav');
});

test('ZIP-based office files and ebooks are told apart', () => {
  const zip = (names) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(26), Buffer.from(names)]);
  assert.equal(detectBuffer(zip('[Content_Types].xml word/document.xml'), 'a.zip').format, 'docx');
  assert.equal(detectBuffer(zip('[Content_Types].xml xl/workbook.xml'), 'a').format, 'xlsx');
  assert.equal(detectBuffer(zip('mimetypeapplication/epub+zip'), 'a').format, 'epub');
  assert.equal(detectBuffer(zip('mimetypeapplication/vnd.oasis.opendocument.text'), 'a').format, 'odt');
  assert.equal(detectBuffer(zip('photos/1.jpg'), 'a.zip').format, 'zip');
});

test('text formats use the extension, or sniff when there is none', () => {
  assert.equal(detectBuffer(Buffer.from('a,b\n1,2\n'), 'x.csv').format, 'csv');
  assert.equal(detectBuffer(Buffer.from('{"a": 1}'), 'noext').format, 'json');
  assert.equal(detectBuffer(Buffer.from('<?xml version="1.0"?><svg xmlns="x"></svg>'), 'noext').format, 'svg');
  assert.equal(detectBuffer(Buffer.from('WEBVTT\n\n'), 'noext').format, 'vtt');
  assert.equal(detectBuffer(Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHi\n'), 'noext').format, 'srt');
});

test('a TypeScript .ts file is not mistaken for video', () => {
  assert.equal(detectBuffer(Buffer.from('export const x: number = 1;\n'), 'index.ts').format, 'txt');
  const ts = Buffer.alloc(400);
  ts[0] = 0x47; ts[188] = 0x47; ts[376] = 0x47;
  assert.equal(detectBuffer(ts, 'clip.ts').format, 'ts');
});

test('unknown binary files and empty files', () => {
  assert.equal(detectBuffer(Buffer.from([1, 2, 3, 0, 5]), 'mystery.xyz').format, null);
  assert.equal(detectBuffer(Buffer.alloc(0), 'empty.png').format, 'png'); // by extension; the engine rejects empty files
});

test('detect() reads from disk, including unicode names', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'detect-'));
  const file = path.join(dir, 'фото 照片 ✓.jpg');
  fs.writeFileSync(file, PNG);
  assert.equal(detect(file).format, 'png');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('MP4 data under an unknown name (NVIDIA .dvr clips)', () => {
  const box = (type, body = Buffer.alloc(8)) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length, 0);
    head.write(type, 4, 'latin1');
    return Buffer.concat([head, body]);
  };
  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2avc1mp41'));
  // ftyp first: MP4, flagged as misnamed but not as a wrong known type.
  let r = detectBuffer(Buffer.concat([ftyp, box('mdat')]), 'Game 2026.11.07.dvr');
  assert.equal(r.format, 'mp4');
  assert.equal(r.renamed, true);
  assert.equal(r.mismatch, false);
  // A "free" box before ftyp, and no ftyp at all (moov/mdat first).
  assert.equal(detectBuffer(Buffer.concat([box('free'), ftyp]), 'a.dvr').format, 'mp4');
  assert.equal(detectBuffer(Buffer.concat([box('moov'), box('mdat')]), 'a.dvr').format, 'mp4');
  assert.equal(detectBuffer(Buffer.concat([box('mdat', Buffer.alloc(64))]), 'a.dvr').format, 'mp4');
  assert.equal(detectBuffer(Buffer.concat([box('wide'), box('mdat')]), 'a.dvr').format, 'mov');
  // A real .mp4 isn't "renamed".
  assert.equal(detectBuffer(Buffer.concat([ftyp, box('mdat')]), 'clip.mp4').renamed, false);
  // One stray box name in random data isn't enough.
  assert.equal(detectBuffer(Buffer.concat([box('free'), Buffer.from('nothing here at all')]), 'a.dvr').format, null);
});

test('FFmpeg report names the container when signatures don\'t', () => {
  const { formatFromFfmpeg } = require('../src/engine/detect');
  const rep = (names, streams) => `Input #0, ${names}, from 'x.dvr':\n  Duration: 00:00:02.00\n${streams.map((s) => `  Stream #0:0: ${s}`).join('\n')}\n`;
  assert.equal(formatFromFfmpeg(rep('mov,mp4,m4a,3gp,3g2,mj2', ['Video: h264', 'Audio: aac'])), 'mp4');
  assert.equal(formatFromFfmpeg(rep('mov,mp4,m4a,3gp,3g2,mj2', ['Audio: aac'])), 'm4a');
  assert.equal(formatFromFfmpeg(rep('h264', ['Video: h264'])), 'mp4');
  assert.equal(formatFromFfmpeg(rep('matroska,webm', ['Video: h264'])), 'mkv');
  assert.equal(formatFromFfmpeg(rep('mpegts', ['Video: h264'])), 'ts');
  assert.equal(formatFromFfmpeg(rep('mp3', ['Audio: mp3'])), 'mp3');
  assert.equal(formatFromFfmpeg("x.dvr: Invalid data found when processing input\n"), null);
});

test('copy-protected files are flagged from their content', () => {
  const song = (brand, codec) => Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from(`ftyp${brand}\0\0\0\0`, 'latin1'),
    Buffer.from([0, 0, 0, 40]), Buffer.from(`moov\0\0\0\x20stsd${'\0'.repeat(12)}${codec}\0\0\0\0`, 'latin1')]);
  assert.ok(detectBuffer(song('M4P ', 'drms'), 'a.m4p').unsupported);
  assert.ok(detectBuffer(song('M4A ', 'drms'), 'renamed.m4a').unsupported);
  assert.ok(detectBuffer(song('M4V ', 'drmi'), 'film.m4v').unsupported);
  assert.equal(detectBuffer(song('M4A ', 'mp4a'), 'a.m4p').unsupported, null);
  assert.equal(detectBuffer(song('M4A ', 'mp4a'), 'a.m4a').unsupported, null);
  assert.equal(detectBuffer(Buffer.from('ID3\x03\0\0\0\0\0\0'), 'a.m4p').unsupported, null);
});
