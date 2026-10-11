// Works out what a file really is: by its content (magic bytes) first, and
// by its extension when the content doesn't settle it.
const fs = require('fs');
const { FORMATS, extOf, formatFromExt } = require('./formats');

const HEAD_BYTES = 8192;

const ascii = (buf, at, str) => buf.length >= at + str.length && buf.toString('latin1', at, at + str.length) === str;
const bytes = (buf, at, arr) => buf.length >= at + arr.length && arr.every((b, i) => buf[at + i] === b);

// ISO-BMFF ("ftyp") brands tell MP4, MOV, M4A, HEIC and AVIF apart.
function ftypFormat(buf, ext) {
  if (!ascii(buf, 4, 'ftyp')) return null;
  const brand = buf.toString('latin1', 8, 12);
  if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return ext === 'avif' ? 'avif' : 'heic';
  if (/^(avif|avis)$/.test(brand)) return 'avif';
  if (brand === 'qt  ') return 'mov';
  if (/^(M4A |M4B |M4P )$/.test(brand)) return 'm4a';
  if (/^(3gp|3g2)/.test(brand)) return '3gp';
  if (brand === 'crx ') return 'raw'; // Canon CR3
  // Generic MP4 brands: trust an audio/video extension if there is one.
  const byExt = formatFromExt(ext);
  if (byExt && ['m4a', 'mov', 'mp4', '3gp'].includes(byExt)) return byExt;
  return 'mp4';
}

// Office Open XML, OpenDocument and EPUB are all ZIP files; peek at the
// entry names near the start of the archive to tell them apart.
function zipFormat(buf, ext) {
  const s = buf.toString('latin1');
  const mime = s.match(/mimetypeapplication\/([\w.+-]+)/);
  if (mime) {
    if (mime[1] === 'epub+zip') return 'epub';
    if (mime[1].endsWith('opendocument.text')) return 'odt';
    if (mime[1].endsWith('opendocument.spreadsheet')) return 'ods';
    if (mime[1].endsWith('opendocument.presentation')) return 'odp';
  }
  if (s.includes('word/')) return 'docx';
  if (s.includes('xl/')) return 'xlsx';
  if (s.includes('ppt/')) return 'pptx';
  // [Content_Types].xml first but parts later: fall back to the extension.
  const byExt = formatFromExt(ext);
  if (['docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub'].includes(byExt)) return byExt;
  return 'zip';
}

// Old binary Office files (OLE compound documents) share one signature.
function oleFormat(ext) {
  const byExt = formatFromExt(ext);
  return ['doc', 'xls', 'ppt'].includes(byExt) ? byExt : null;
}

function looksLikeText(buf) {
  if (!buf.length) return false;
  let bad = 0;
  for (const b of buf.subarray(0, 4096)) {
    if (b === 0) return false;
    if (b < 9 || (b > 13 && b < 32)) bad++;
  }
  return bad / Math.min(buf.length, 4096) < 0.02;
}

// Detects from the leading bytes. Returns a format id or null.
function sniff(buf, ext = '') {
  if (bytes(buf, 0, [0x89, 0x50, 0x4e, 0x47])) return 'png';
  if (bytes(buf, 0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (ascii(buf, 0, 'GIF8')) return 'gif';
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WEBP')) return 'webp';
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WAVE')) return 'wav';
  if (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'AVI ')) return 'avi';
  if (ascii(buf, 0, 'BM') && buf.length > 14 && buf.readUInt32LE(2) > 0 && [12, 40, 52, 56, 108, 124].includes(buf.readUInt32LE(14))) return 'bmp';
  if (bytes(buf, 0, [0x00, 0x00, 0x01, 0x00]) && formatFromExt(ext) === 'ico') return 'ico';
  if (bytes(buf, 0, [0x49, 0x49, 0x2a, 0x00]) || bytes(buf, 0, [0x4d, 0x4d, 0x00, 0x2a])) {
    return formatFromExt(ext) === 'raw' ? 'raw' : 'tiff'; // DNG, NEF, CR2 etc. are TIFF-based
  }
  if (ascii(buf, 0, 'FUJIFILMCCD-RAW') || ascii(buf, 0, 'IIRO') || ascii(buf, 0, 'IIU\0')) return 'raw';
  const ftyp = ftypFormat(buf, ext);
  if (ftyp) return ftyp;
  if (ascii(buf, 0, '%PDF-')) return 'pdf';
  if (bytes(buf, 0, [0x50, 0x4b, 0x03, 0x04]) || bytes(buf, 0, [0x50, 0x4b, 0x05, 0x06])) return zipFormat(buf, ext);
  if (bytes(buf, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (bytes(buf, 0, [0x1f, 0x8b])) return 'tgz';
  if (ascii(buf, 0, 'BZh')) return 'tbz2';
  if (bytes(buf, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00])) return 'txz';
  if (ascii(buf, 257, 'ustar')) return 'tar';
  if (bytes(buf, 0, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return oleFormat(ext);
  if (ascii(buf, 0, 'SQLite format 3\0')) return 'sqlite';
  if (ascii(buf, 0, 'ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && ((buf[1] >> 1) & 3) === 1)) return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) return 'aac'; // ADTS
  if (ascii(buf, 0, 'fLaC')) return 'flac';
  if (ascii(buf, 0, 'OggS')) return ascii(buf, 28, 'OpusHead') ? 'opus' : 'ogg';
  if (ascii(buf, 0, 'FORM') && (ascii(buf, 8, 'AIFF') || ascii(buf, 8, 'AIFC'))) return 'aiff';
  if (ascii(buf, 0, '#!AMR')) return 'amr';
  if (bytes(buf, 0, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11])) return formatFromExt(ext) === 'wma' ? 'wma' : 'wmv';
  if (bytes(buf, 0, [0x1a, 0x45, 0xdf, 0xa3])) return buf.toString('latin1', 0, 64).includes('webm') ? 'webm' : 'mkv';
  if (ascii(buf, 0, 'FLV')) return 'flv';
  if (bytes(buf, 0, [0x00, 0x00, 0x01, 0xba]) || bytes(buf, 0, [0x00, 0x00, 0x01, 0xb3])) return 'mpeg';
  if (buf[0] === 0x47 && buf.length > 376 && buf[188] === 0x47 && buf[376] === 0x47) return 'ts';
  if (ascii(buf, 60, 'BOOKMOBI')) return formatFromExt(ext) === 'azw3' ? 'azw3' : 'mobi';
  if (ascii(buf, 0, '{\\rtf')) return 'rtf';
  return null;
}

// Text formats can't be told apart reliably by content, so trust the
// extension, but confirm it at least looks like text.
const TEXT_FORMATS = new Set(['txt', 'md', 'html', 'tex', 'rst', 'org', 'csv', 'tsv', 'json', 'xml', 'yaml', 'toml', 'svg', 'srt', 'vtt', 'ass', 'b64', 'fb2']);

function sniffText(buf, ext) {
  const byExt = formatFromExt(ext);
  if (!looksLikeText(buf)) return null;
  if (byExt && TEXT_FORMATS.has(byExt)) return byExt;
  const s = buf.toString('utf8', 0, Math.min(buf.length, 2048)).replace(/^\uFEFF/, '').trimStart();
  if (/^<svg[\s>]/i.test(s) || (/^<\?xml/i.test(s) && /<svg[\s>]/i.test(s))) return 'svg';
  if (/^<!doctype html|^<html[\s>]/i.test(s)) return 'html';
  if (/^<\?xml/i.test(s)) return 'xml';
  if (/^WEBVTT/.test(s)) return 'vtt';
  if (/^\[Script Info\]/i.test(s)) return 'ass';
  if (/^\d+\r?\n\d\d:\d\d:\d\d,\d{3} --> /.test(s)) return 'srt';
  if (/^[[{]/.test(s)) { try { JSON.parse(buf.toString('utf8')); return 'json'; } catch {} }
  return byExt === null && !ext ? 'txt' : null;
}

// Synchronous detection from a buffer (used by tests and by detect()).
function detectBuffer(buf, name = '') {
  const ext = extOf(name);
  const byExt = formatFromExt(ext);
  let id = sniff(buf, ext);
  // A ".ts" file that isn't an MPEG transport stream is TypeScript source.
  if (!id && byExt === 'ts') id = looksLikeText(buf) ? 'txt' : null;
  else if (!id && byExt && byExt !== 'ts') id = TEXT_FORMATS.has(byExt) ? sniffText(buf, ext) : null;
  if (!id && !byExt) id = sniffText(buf, ext);
  // Content says nothing (e.g. a raw camera file with an odd header): fall
  // back to the extension.
  const by = id ? 'content' : byExt ? 'extension' : null;
  id = id || byExt;
  return {
    format: id,
    category: id ? FORMATS[id].category : null,
    by,
    ext,
    // e.g. a PNG that was saved with a .jpg name
    mismatch: Boolean(id && byExt && byExt !== id && !(byExt === 'raw' && id === 'tiff')),
  };
}

function detect(file) {
  let fd;
  const buf = Buffer.alloc(HEAD_BYTES);
  let n = 0;
  try {
    fd = fs.openSync(file, 'r');
    n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
  } catch {
    // Unreadable: decide by extension only, conversion will report the error.
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return detectBuffer(buf.subarray(0, n), file);
}

module.exports = { detect, detectBuffer, sniff };
