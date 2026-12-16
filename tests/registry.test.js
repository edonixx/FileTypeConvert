const test = require('node:test');
const assert = require('node:assert/strict');
const { FORMATS, OPERATIONS, extOf, baseName, formatFromExt } = require('../src/engine/formats');
const registry = require('../src/engine/registry');

const ALL_TOOLS = { ffmpeg: '/x', sevenzip: '/x', pandoc: '/x', soffice: '/x', calibre: '/x', electron: true };
const NO_TOOLS = {};
const ids = (from, tools = ALL_TOOLS) => registry.targetsFor(from, tools).map((t) => t.id);

test('every route refers to known formats and has a converter function', () => {
  for (const [inputs, outputs, run] of registry.ROUTES) {
    for (const f of inputs) assert.ok(f === registry.ANY || FORMATS[f], `unknown input ${f}`);
    for (const t of outputs) assert.ok(FORMATS[t] || OPERATIONS[t], `unknown output ${t}`);
    assert.equal(typeof run, 'function');
  }
});

test('every format can be converted to something', () => {
  for (const id of Object.keys(FORMATS)) assert.ok(ids(id).length > 0, `${id} has no targets`);
});

test('extensions map to formats, including multi-part ones', () => {
  assert.equal(extOf('Photo.JPEG'), 'jpeg');
  assert.equal(formatFromExt('jpeg'), 'jpg');
  assert.equal(extOf('backup.tar.gz'), 'tar.gz');
  assert.equal(formatFromExt(extOf('backup.tar.gz')), 'tgz');
  assert.equal(baseName('/x/backup.tar.gz'), 'backup');
  assert.equal(baseName('C:\\x\\report.final.docx'), 'report.final');
  assert.equal(extOf('README'), '');
  assert.equal(extOf('.bashrc'), '');
});

test('image targets', () => {
  const t = ids('png');
  for (const want of ['jpg', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'ico', 'pdf']) assert.ok(t.includes(want), want);
  assert.ok(t.includes('png'), 'same-format re-encode is offered for images');
  assert.ok(ids('heic').includes('jpg'));
  assert.ok(ids('svg').includes('png'));
});

test('video offers video, gif, audio extraction and frames', () => {
  const t = ids('mkv');
  for (const want of ['mp4', 'webm', 'mov', 'avi', 'wmv', 'flv', 'gif', 'mp3', 'wav', 'frames']) assert.ok(t.includes(want), want);
  // The file's own category is listed first.
  assert.equal(registry.targetsFor('mkv', ALL_TOOLS)[0].category, 'video');
});

test('documents, PDF tools and data', () => {
  assert.ok(ids('docx').includes('pdf'));
  assert.ok(ids('md').includes('html'));
  assert.ok(ids('pdf').includes('png'));
  assert.ok(ids('pdf').includes('txt'));
  assert.ok(ids('pdf').includes('split'));
  for (const want of ['json', 'xlsx', 'xml', 'yaml', 'toml', 'tsv']) assert.ok(ids('csv').includes(want), want);
  assert.ok(ids('sqlite').includes('csv'));
  assert.ok(ids('pptx').includes('pdf'));
});

test('same-format conversion is not offered for documents and data', () => {
  assert.ok(!ids('docx').includes('docx'));
  assert.ok(!ids('csv').includes('csv'));
  assert.ok(!ids('srt').includes('srt'));
});

test('unknown files can still be compressed or encoded', () => {
  assert.deepEqual(ids(null).sort(), ['7z', 'b64', 'tgz', 'zip']);
});

test('archives convert between types and extract, but are not re-compressed by the generic route', () => {
  const t = ids('zip');
  for (const want of ['7z', 'tar', 'tgz', 'tbz2', 'txz', 'extract']) assert.ok(t.includes(want), want);
  assert.ok(!t.includes('zip'));
});

test('missing tools disable only the affected conversions, and say which tool', () => {
  const t = registry.targetsFor('docx', NO_TOOLS);
  const pdf = t.find((x) => x.id === 'pdf');
  assert.equal(pdf.available, false);
  assert.ok(pdf.missing.length > 0);
  // Images need nothing external.
  assert.ok(registry.targetsFor('png', NO_TOOLS).find((x) => x.id === 'jpg').available);
  // Markdown to PDF works with only the built-in browser.
  assert.ok(registry.targetsFor('md', { electron: true }).find((x) => x.id === 'pdf').available);
});

test('pick() prefers the first available route and falls back', () => {
  const both = registry.pick('docx', 'pdf', ALL_TOOLS);
  assert.deepEqual(both.route.needs, ['soffice']);
  const fallback = registry.pick('docx', 'pdf', { pandoc: '/x', electron: true });
  assert.deepEqual(fallback.route.needs, ['pandoc', 'electron']);
  const none = registry.pick('docx', 'pdf', NO_TOOLS);
  assert.equal(none.route, null);
  assert.deepEqual(none.missing, ['soffice']);
});

test('a misnamed video offers its own format first, as a plain copy', () => {
  const { targetsFor } = require('../src/engine/registry');
  const normal = targetsFor('mp4', ALL_TOOLS);
  assert.ok(normal.find((t) => t.id === 'mp4').label.includes('re-encode'));
  const renamed = targetsFor('mp4', ALL_TOOLS, { renamed: true });
  assert.equal(renamed[0].id, 'mp4');
  assert.equal(renamed[0].label, 'MP4');
});
