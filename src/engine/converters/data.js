// Spreadsheet and structured-data conversions.
//
// Everything is read into one of two shapes and written back out from it:
//  - a table: { sheets: [{ name, rows: [[cell, ...], ...] }] } (first row = headers)
//  - a tree: any JSON-like value
// Converting between the two is where the interesting logic lives
// (treeToTable / tableToTree).
const fs = require('fs');
const path = require('path');
const { ConvertError } = require('../errors');
const office = require('./office');

const MAX_BYTES = 300 * 1024 * 1024;

const TABLE_FORMATS = ['csv', 'tsv', 'xlsx', 'xls', 'ods', 'sqlite'];
const TREE_FORMATS = ['json', 'yaml', 'toml', 'xml'];

// ---------- text decoding ----------

// Spreadsheet exports are often not UTF-8 (Excel's "Unicode Text" is
// UTF-16, older CSV exports are Windows-1252).
function decodeText(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf.subarray(2));
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function readText(file) {
  return decodeText(fs.readFileSync(file));
}

// ---------- CSV ----------

// Picks the delimiter that splits the first lines most consistently.
function sniffDelimiter(text) {
  const lines = text.split(/\r?\n/).filter(Boolean).slice(0, 10);
  let best = ',';
  let bestScore = 0;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const min = Math.min(...counts);
    if (min > 0 && min >= bestScore && counts.every((c) => c === counts[0])) {
      if (min > bestScore) { best = d; bestScore = min; }
    }
  }
  if (!bestScore) {
    const first = lines[0] || '';
    for (const d of [',', ';', '\t', '|']) if (first.split(d).length - 1 > bestScore) { best = d; bestScore = first.split(d).length - 1; }
  }
  return best;
}

// RFC 4180 parser: quoted fields, escaped quotes, newlines inside quotes.
function parseCsv(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function csvCell(v, delimiter) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /["\r\n]/.test(s) || s.includes(delimiter) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(rows, delimiter) {
  return rows.map((r) => r.map((v) => csvCell(v, delimiter)).join(delimiter)).join('\r\n') + '\r\n';
}

const NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?([eE][+-]?\d+)?$/;
function typed(v) {
  if (typeof v !== 'string') return v;
  if (NUMBER.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  return v;
}

// ---------- reading ----------

function cellValue(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.replace('.000Z', 'Z');
  }
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result); // formula
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return cellValue(v.text); // hyperlink
    if (v.error) return v.error;
    return JSON.stringify(v);
  }
  return v;
}

async function readXlsx(file) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.readFile(file);
  } catch (e) {
    const err = new Error('invalid file: not a readable Excel workbook');
    err.detail = e.message;
    throw err;
  }
  const sheets = [];
  wb.eachSheet((ws) => {
    const rows = [];
    const width = ws.actualColumnCount ? ws.columnCount : 0;
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells = [];
      for (let c = 1; c <= width; c++) cells.push(cellValue(row.getCell(c).value));
      rows[n - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = new Array(width).fill('');
    // Trim trailing empty rows.
    while (rows.length && rows[rows.length - 1].every((v) => v === '')) rows.pop();
    sheets.push({ name: ws.name, rows });
  });
  return { sheets };
}

async function sqlJs() {
  const initSqlJs = require('sql.js');
  const dir = path.dirname(require.resolve('sql.js'));
  return initSqlJs({ locateFile: (f) => path.join(dir, f).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1') });
}

async function readSqlite(file) {
  const SQL = await sqlJs();
  let db;
  try {
    db = new SQL.Database(fs.readFileSync(file));
    const tables = db.exec("SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
    const names = tables.length ? tables[0].values.map((v) => v[0]) : [];
    const sheets = names.map((name) => {
      const res = db.exec(`SELECT * FROM "${name.replace(/"/g, '""')}"`);
      const columns = res.length ? res[0].columns : [];
      const values = res.length ? res[0].values : [];
      const rows = values.map((r) => r.map((v) => (v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v === null ? '' : v)));
      return { name, rows: [columns, ...rows] };
    });
    if (!sheets.length) throw new ConvertError('This database has no tables.');
    return { sheets };
  } catch (e) {
    if (e instanceof ConvertError) throw e;
    const err = new Error('not a valid SQLite database');
    err.detail = e.message;
    throw err;
  } finally {
    if (db) db.close();
  }
}

async function readTable(ctx, file, from) {
  const o = ctx.options;
  switch (from) {
    case 'csv':
    case 'tsv': {
      const text = readText(file);
      const delimiter = from === 'tsv' ? '\t' : sniffDelimiter(text);
      let rows = parseCsv(text, delimiter);
      if (o.detectTypes) rows = rows.map((r, i) => (i === 0 ? r : r.map(typed)));
      return { sheets: [{ name: ctx.name, rows }] };
    }
    case 'xlsx': return readXlsx(file);
    case 'xls':
    case 'ods': return readXlsx(await office.soffice(ctx, file, 'xlsx'));
    case 'sqlite': return readSqlite(file);
    default: throw new ConvertError(`Can't read ${from} as a table.`);
  }
}

function stripXmlDecl(v) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of Object.keys(v)) if (k.startsWith('?')) delete v[k];
  }
  return v;
}

function readTree(ctx, file, from) {
  const text = readText(file);
  try {
    switch (from) {
      case 'json': return JSON.parse(text);
      case 'yaml': return require('yaml').parse(text);
      case 'toml': return require('smol-toml').parse(text);
      case 'xml': {
        const { XMLParser, XMLValidator } = require('fast-xml-parser');
        const valid = XMLValidator.validate(text);
        if (valid !== true) throw new Error(`${valid.err.msg} (line ${valid.err.line})`);
        return stripXmlDecl(new XMLParser({
          ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: Boolean(ctx.options.detectTypes),
          parseAttributeValue: false, trimValues: true, processEntities: true,
        }).parse(text));
      }
      default: throw new Error(`unknown format ${from}`);
    }
  } catch (e) {
    throw new ConvertError(`This ${from.toUpperCase()} file has a formatting mistake, so it can't be read.`,
      'Open it in a text editor and fix the problem shown in Details, then try again.', e.message);
  }
}

// ---------- shape conversion ----------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);

// {a: {b: 1}} -> {"a.b": 1}. Arrays become JSON text so nothing is lost.
function flatten(v, prefix = '', out = {}) {
  if (isPlainObject(v)) {
    const keys = Object.keys(v);
    if (!keys.length && prefix) out[prefix] = '';
    for (const k of keys) flatten(v[k], prefix ? `${prefix}.${k}` : k, out);
  } else if (Array.isArray(v)) {
    out[prefix || 'value'] = JSON.stringify(v);
  } else if (v instanceof Date) {
    out[prefix || 'value'] = v.toISOString();
  } else {
    out[prefix || 'value'] = v === null || v === undefined ? '' : v;
  }
  return out;
}

function recordsToRows(records) {
  const flat = records.map((r) => flatten(isPlainObject(r) ? r : { value: r }));
  const header = [];
  const seen = new Set();
  for (const f of flat) for (const k of Object.keys(f)) if (!seen.has(k)) { seen.add(k); header.push(k); }
  return [header, ...flat.map((f) => header.map((k) => (k in f ? f[k] : '')))];
}

// Finds the most table-like part of a tree: the largest array of objects
// within the first few levels (e.g. {"data": {"items": [...]}}).
function findRecords(v, depth = 0) {
  if (Array.isArray(v)) return v;
  if (!isPlainObject(v) || depth > 3) return null;
  let best = null;
  for (const child of Object.values(v)) {
    const found = findRecords(child, depth + 1);
    if (found && found.some(isPlainObject) && (!best || found.length > best.length)) best = found;
  }
  return best;
}

function treeToTable(v, name) {
  // {"Sheet1": [...], "Sheet2": [...]}: one sheet per key.
  if (isPlainObject(v)) {
    const entries = Object.entries(v);
    if (entries.length > 1 && entries.every(([, x]) => Array.isArray(x))) {
      return { sheets: entries.map(([k, x]) => ({ name: k, rows: recordsToRows(x) })) };
    }
  }
  const records = findRecords(v) || [v];
  return { sheets: [{ name, rows: recordsToRows(records) }] };
}

function uniqueHeaders(header) {
  const used = new Map();
  return header.map((h, i) => {
    let key = String(h === '' || h === null || h === undefined ? `column ${i + 1}` : h).trim() || `column ${i + 1}`;
    const n = used.get(key) || 0;
    used.set(key, n + 1);
    if (n) key = `${key} (${n + 1})`;
    return key;
  });
}

function sheetToRecords(rows) {
  if (!rows.length) return [];
  const header = uniqueHeaders(rows[0]);
  return rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] === undefined ? '' : r[i]])));
}

function tableToTree(table) {
  if (table.sheets.length === 1) return sheetToRecords(table.sheets[0].rows);
  return Object.fromEntries(table.sheets.map((s) => [s.name, sheetToRecords(s.rows)]));
}

// ---------- writing ----------

// TOML has no null and needs a table at the top.
function tomlSafe(v) {
  if (Array.isArray(v)) return v.filter((x) => x !== null && x !== undefined).map(tomlSafe);
  if (isPlainObject(v)) {
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined).map(([k, x]) => [k, tomlSafe(x)]));
  }
  return v;
}

// XML element names can't contain spaces or start with a digit.
function xmlName(k) {
  if (k.startsWith('@') || k === '#text') return k;
  let n = String(k).replace(/[^\w.-]/g, '_');
  if (!/^[A-Za-z_]/.test(n)) n = `_${n}`;
  return n;
}

function xmlSafe(v) {
  if (Array.isArray(v)) return v.map(xmlSafe);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [xmlName(k), xmlSafe(x)]));
  return v === null || v === undefined ? '' : v;
}

function writeTree(v, to, o) {
  switch (to) {
    case 'json': {
      const indent = Number(o.jsonIndent);
      return JSON.stringify(v, null, Number.isFinite(indent) ? indent : 2) + '\n';
    }
    case 'yaml': return require('yaml').stringify(v, { lineWidth: 0 });
    case 'toml': {
      let t = tomlSafe(v);
      if (!isPlainObject(t)) t = { items: Array.isArray(t) ? t : [t] };
      return require('smol-toml').stringify(t) + '\n';
    }
    case 'xml': {
      const { XMLBuilder } = require('fast-xml-parser');
      let root = xmlSafe(v);
      if (Array.isArray(root)) root = { root: { item: root } };
      else if (!isPlainObject(root)) root = { root: { value: root } };
      else if (Object.keys(root).filter((k) => !k.startsWith('@')).length !== 1) root = { root };
      const body = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@', format: true, indentBy: '  ', suppressEmptyNode: false }).build(root);
      return `<?xml version="1.0" encoding="UTF-8"?>\n${body}`;
    }
    default: throw new ConvertError(`Can't write ${to}.`);
  }
}

function sheetName(name, used) {
  let n = String(name || 'Sheet').replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${n.slice(0, 27)} (${i})`;
  used.add(n.toLowerCase());
  return n;
}

async function writeXlsx(table, output) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'File Converter';
  const used = new Set();
  for (const s of table.sheets) {
    const ws = wb.addWorksheet(sheetName(s.name, used), { views: [{ state: 'frozen', ySplit: 1 }] });
    for (const r of s.rows) ws.addRow(r.map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)));
    if (s.rows.length) ws.getRow(1).font = { bold: true };
    // Rough auto-fit: widest cell in the first 500 rows, capped.
    const widths = [];
    for (const r of s.rows.slice(0, 500)) r.forEach((v, i) => { widths[i] = Math.max(widths[i] || 8, Math.min(60, String(v ?? '').length + 2)); });
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  }
  await wb.xlsx.writeFile(output);
}

async function writeSqlite(table, output) {
  const SQL = await sqlJs();
  const db = new SQL.Database();
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  const used = new Set();
  db.run('BEGIN');
  for (const s of table.sheets) {
    const [header = [], ...rows] = s.rows;
    const cols = uniqueHeaders(header);
    if (!cols.length) continue;
    // Column type: INTEGER/REAL if every non-empty value is numeric.
    const types = cols.map((_, i) => {
      const vals = rows.map((r) => r[i]).filter((v) => v !== '' && v !== null && v !== undefined);
      if (vals.length && vals.every((v) => Number.isInteger(v))) return 'INTEGER';
      if (vals.length && vals.every((v) => typeof v === 'number')) return 'REAL';
      return 'TEXT';
    });
    const name = sheetName(s.name, used);
    db.run(`CREATE TABLE ${q(name)} (${cols.map((c, i) => `${q(c)} ${types[i]}`).join(', ')})`);
    const stmt = db.prepare(`INSERT INTO ${q(name)} VALUES (${cols.map(() => '?').join(', ')})`);
    for (const r of rows) {
      stmt.run(cols.map((_, i) => {
        const v = r[i];
        if (v === '' || v === undefined) return null;
        if (typeof v === 'boolean') return v ? 1 : 0;
        return typeof v === 'object' && v !== null ? JSON.stringify(v) : v;
      }));
    }
    stmt.free();
  }
  db.run('COMMIT');
  fs.writeFileSync(output, Buffer.from(db.export()));
  db.close();
}

function htmlTable(table, title) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sections = table.sheets.map((s) => {
    const [header = [], ...rows] = s.rows;
    return `${table.sheets.length > 1 ? `<h2>${esc(s.name)}</h2>` : ''}<table><thead><tr>${header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>\n<tbody>\n${
      rows.map((r) => `<tr>${header.map((_, i) => `<td>${esc(typeof r[i] === 'object' && r[i] !== null ? JSON.stringify(r[i]) : r[i])}</td>`).join('')}</tr>`).join('\n')}\n</tbody></table>`;
  });
  return require('./document').page(title, sections.join('\n'));
}

async function writeTable(ctx, table, to) {
  const o = ctx.options;
  switch (to) {
    case 'csv':
    case 'tsv': {
      const delimiter = to === 'tsv' ? '\t' : o.csvDelimiter || ',';
      const bom = to === 'csv' && o.csvBom ? '﻿' : '';
      const sheets = o.allSheets ? table.sheets : table.sheets.slice(0, 1);
      if (sheets.length > 1) {
        const dir = ctx.folder(`${ctx.name} sheets`);
        const used = new Set();
        for (const s of sheets) fs.writeFileSync(path.join(dir, `${sheetName(s.name, used)}.${to}`), bom + writeCsv(s.rows, delimiter));
        return dir;
      }
      if (table.sheets.length > 1) ctx.note(`Only the first sheet ("${table.sheets[0].name}") was saved. Turn on "All sheets to separate files" in Advanced to get every sheet.`);
      fs.writeFileSync(ctx.output, bom + writeCsv(sheets[0] ? sheets[0].rows : [], delimiter));
      return ctx.output;
    }
    case 'xlsx': await writeXlsx(table, ctx.output); return ctx.output;
    case 'sqlite': await writeSqlite(table, ctx.output); return ctx.output;
    case 'html': fs.writeFileSync(ctx.output, htmlTable(table, ctx.name)); return ctx.output;
    case 'ods':
    case 'xls':
    case 'pdf': {
      const xlsx = path.join(ctx.work, `${ctx.name}.xlsx`);
      await writeXlsx(table, xlsx);
      fs.renameSync(await office.soffice(ctx, xlsx, to), ctx.output);
      return ctx.output;
    }
    default: throw new ConvertError(`Can't write ${to}.`);
  }
}

async function convert(ctx) {
  if (fs.statSync(ctx.input).size > MAX_BYTES) {
    throw new ConvertError('This file is too big to convert as data (over 300 MB).', 'Split it into smaller files and try again.');
  }
  const fromTree = TREE_FORMATS.includes(ctx.from);
  const toTree = TREE_FORMATS.includes(ctx.to);
  if (fromTree && toTree) {
    fs.writeFileSync(ctx.output, writeTree(readTree(ctx, ctx.input, ctx.from), ctx.to, ctx.options));
    return ctx.output;
  }
  if (fromTree) {
    return writeTable(ctx, treeToTable(readTree(ctx, ctx.input, ctx.from), ctx.name), ctx.to);
  }
  const table = await readTable(ctx, ctx.input, ctx.from);
  ctx.progress(0.5);
  if (toTree) {
    fs.writeFileSync(ctx.output, writeTree(tableToTree(table), ctx.to, ctx.options));
    return ctx.output;
  }
  return writeTable(ctx, table, ctx.to);
}

module.exports = {
  convert, parseCsv, writeCsv, sniffDelimiter, decodeText, treeToTable, tableToTree, flatten,
  TABLE_FORMATS, TREE_FORMATS,
};
