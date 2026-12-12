// The conversion history: recording, searching, matching files by content.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { History } = require('../src/main/history');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-test-'));
  const f = (name, data) => { const p = path.join(dir, name); if (data !== undefined) fs.writeFileSync(p, data); return p; };
  return { dir, f, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('records conversions and lists them newest first, with search and status filter', async () => {
  const { dir, f, done } = setup();
  const h = new History(path.join(dir, 'data'));
  await h.add({ inputs: [f('holiday.mov', 'movie')], from: 'mov', fromLabel: 'MOV', to: 'mp4', toLabel: 'MP4', status: 'done', output: f('holiday.mp4', 'mp4'), startedAt: 1000, finishedAt: 4000 });
  await h.add({ inputs: [f('report.docx', 'doc')], from: 'docx', fromLabel: 'Word', to: 'pdf', toLabel: 'PDF', status: 'failed', error: 'LibreOffice is missing' });
  const all = h.list();
  assert.equal(all.total, 2);
  assert.deepEqual(all.entries.map((e) => e.toLabel), ['PDF', 'MP4']);
  assert.equal(all.entries[1].took, 3000);
  assert.equal(all.entries[1].outputExists, true);
  assert.equal(all.entries[1].outputSize, 3);
  assert.deepEqual(h.list({ query: 'HOLIDAY mp4' }).entries.map((e) => e.inputs[0].name), ['holiday.mov']);
  assert.equal(h.list({ query: 'nothing-like-this' }).matched, 0);
  assert.deepEqual(h.list({ status: 'failed' }).entries.map((e) => e.error), ['LibreOffice is missing']);
  done();
});

test('survives a restart and an unreadable file', async () => {
  const { dir, f, done } = setup();
  const data = path.join(dir, 'data');
  const a = new History(data);
  await a.add({ inputs: [f('a.png', 'png')], to: 'jpg', status: 'done', output: f('a.jpg', 'jpg') });
  a.save();
  assert.equal(new History(data).list().total, 1);
  fs.writeFileSync(path.join(data, 'history.json'), '{ not json');
  assert.equal(new History(data).list().total, 0);
  done();
});

test('finds earlier conversions of the same file even after it is renamed', async () => {
  const { dir, f, done } = setup();
  const h = new History(path.join(dir, 'data'));
  const big = Buffer.alloc(300 * 1024, 7);
  big.write('unique-start', 0);
  const input = f('clip.mov', big);
  await h.add({ inputs: [input], to: 'mp4', toLabel: 'MP4', status: 'done', output: f('clip.mp4', 'x') });
  await h.add({ inputs: [input], to: 'gif', toLabel: 'GIF', status: 'failed' }); // failures don't count
  await h.add({ inputs: [input], to: 'mp4', toLabel: 'MP4', status: 'done', output: f('clip (1).mp4', 'y'), finishedAt: Date.now() + 10 });
  const renamed = f('renamed.mov');
  fs.copyFileSync(input, renamed);
  const other = f('other.mov', Buffer.alloc(300 * 1024, 7)); // same size, different content
  const m = await h.matches([renamed, other, f('missing.mov')]);
  assert.deepEqual(Object.keys(m), [renamed]);
  assert.equal(m[renamed].length, 1, 'only the latest conversion per format');
  assert.equal(m[renamed][0].output, f('clip (1).mp4'));
  assert.equal(m[renamed][0].outputExists, true);
  fs.rmSync(f('clip (1).mp4'));
  assert.equal((await h.matches([renamed]))[renamed][0].outputExists, false);
  done();
});

test('remove, clear and the size limit', async () => {
  const { dir, f, done } = setup();
  const h = new History(path.join(dir, 'data'), { limit: 3 });
  for (let i = 0; i < 5; i++) await h.add({ inputs: [f(`${i}.txt`, String(i))], to: 'pdf', status: 'done' });
  const { entries } = h.list();
  assert.deepEqual(entries.map((e) => e.inputs[0].name), ['4.txt', '3.txt', '2.txt']);
  h.remove([entries[0].id]);
  assert.equal(h.list().total, 2);
  h.clear();
  assert.equal(new History(path.join(dir, 'data')).list().total, 0);
  done();
});
