const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCsv, writeCsv, sniffDelimiter, decodeText, treeToTable, tableToTree, flatten } = require('../src/engine/converters/data');
const subtitle = require('../src/engine/converters/subtitle');

test('CSV parsing handles quotes, embedded newlines and CRLF', () => {
  const rows = parseCsv('name,note\r\n"Smith, Jo","said ""hi""\nthen left"\r\nAnn,\r\n', ',');
  assert.deepEqual(rows, [['name', 'note'], ['Smith, Jo', 'said "hi"\nthen left'], ['Ann', '']]);
});

test('CSV round-trips through the writer', () => {
  const rows = [['a', 'b'], ['x,y', 'line1\nline2'], ['"q"', ' padded ']];
  assert.deepEqual(parseCsv(writeCsv(rows, ','), ','), rows);
});

test('delimiter sniffing', () => {
  assert.equal(sniffDelimiter('a;b;c\n1;2;3\n'), ';');
  assert.equal(sniffDelimiter('a\tb\n1\t2\n'), '\t');
  assert.equal(sniffDelimiter('a,b\n1,2\n'), ',');
});

test('text decoding: UTF-8 BOM, UTF-16 and Windows-1252', () => {
  assert.equal(decodeText(Buffer.from('﻿hé', 'utf8')), 'hé');
  assert.equal(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hé', 'utf16le')])), 'hé');
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café'); // latin-1 "café"
});

test('nested JSON flattens to columns', () => {
  assert.deepEqual(flatten({ a: { b: 1, c: [1, 2] }, d: null }), { 'a.b': 1, 'a.c': '[1,2]', d: '' });
});

test('tree -> table finds the records inside a wrapper object', () => {
  const t = treeToTable({ meta: { page: 1 }, data: { items: [{ id: 1, name: 'A' }, { id: 2, extra: true }] } }, 'x');
  assert.deepEqual(t.sheets[0].rows, [['id', 'name', 'extra'], [1, 'A', ''], [2, '', true]]);
});

test('an object of arrays becomes one sheet per key', () => {
  const t = treeToTable({ people: [{ n: 1 }], pets: [{ n: 2 }] }, 'x');
  assert.deepEqual(t.sheets.map((s) => s.name), ['people', 'pets']);
});

test('table -> tree uses headers and makes duplicate/blank headers unique', () => {
  const tree = tableToTree({ sheets: [{ name: 's', rows: [['a', 'a', ''], [1, 2, 3]] }] });
  assert.deepEqual(tree, [{ a: 1, 'a (2)': 2, 'column 3': 3 }]);
});

test('subtitles: SRT -> VTT -> ASS -> SRT keeps timing and styling', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,500\nHello <i>world</i>\n\n2\n00:01:03,250 --> 00:01:04,000\nTwo\nlines\n';
  const cues = subtitle.parse(srt, 'srt');
  assert.equal(cues.length, 2);
  const vtt = subtitle.writeVtt(cues);
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:01:03\.250 --> 00:01:04\.000/);
  const ass = subtitle.writeAss(subtitle.parse(vtt, 'vtt'));
  assert.match(ass, /Dialogue: 0,0:00:01\.00,0:00:02\.50,Default,,0,0,0,,Hello \{\\i1\}world\{\\i0\}/);
  const back = subtitle.parse(ass, 'ass');
  assert.deepEqual(back.map((c) => c.text), ['Hello <i>world</i>', 'Two\nlines']);
  assert.equal(back[1].start, 63250);
});
