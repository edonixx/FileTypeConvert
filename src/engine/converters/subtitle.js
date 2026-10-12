// Subtitle conversions between SRT, WebVTT and ASS/SSA. These formats are
// simple text, so they're handled directly rather than through FFmpeg.
const fs = require('fs');
const { decodeText } = require('./data');
const { ConvertError } = require('../errors');

// Cues are { start, end, text } with times in milliseconds and text using
// "\n" for line breaks and <i>/<b>/<u> for styling.

function parseTime(s) {
  const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  const ms = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + ms;
}

function parseSrtOrVtt(text) {
  const cues = [];
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i === -1) continue; // header, NOTE, STYLE or index-only block
    const [a, b] = lines[i].split('-->');
    const start = parseTime(a);
    const end = parseTime(b.trim().split(/\s+/)[0]);
    if (start === null || end === null) continue;
    const body = lines.slice(i + 1).join('\n')
      .replace(/<(\/?)([ibu])(?:\.[^>]*)?>/gi, '<$1$2>') // keep basic styling, drop VTT classes
      .replace(/<(?!\/?[ibu]>)[^>]+>/gi, '') // drop other tags (voice, timestamps, font)
      .trim();
    cues.push({ start, end, text: body });
  }
  return cues;
}

function parseAss(text) {
  const cues = [];
  let format = null;
  let inEvents = false;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\[.*\]$/.test(line.trim())) { inEvents = /^\[events\]$/i.test(line.trim()); continue; }
    if (!inEvents) continue;
    if (/^format:/i.test(line)) { format = line.slice(7).split(',').map((s) => s.trim().toLowerCase()); continue; }
    if (!/^dialogue:/i.test(line) || !format) continue;
    // The last field (Text) may itself contain commas.
    const parts = line.slice(9).split(',');
    const fields = [...parts.slice(0, format.length - 1), parts.slice(format.length - 1).join(',')];
    const get = (k) => (fields[format.indexOf(k)] || '').trim();
    const raw = fields[format.length - 1] || '';
    const textOut = raw
      .replace(/\\N/gi, '\n')
      .replace(/\{\\i1\}/g, '<i>').replace(/\{\\i0?\}/g, '</i>')
      .replace(/\{\\b1\}/g, '<b>').replace(/\{\\b0?\}/g, '</b>')
      .replace(/\{\\u1\}/g, '<u>').replace(/\{\\u0?\}/g, '</u>')
      .replace(/\{[^}]*\}/g, '')
      .trim();
    const start = parseTime(get('start'));
    const end = parseTime(get('end'));
    if (start !== null && end !== null) cues.push({ start, end, text: textOut });
  }
  return cues.sort((a, b) => a.start - b.start);
}

const pad = (n, w = 2) => String(n).padStart(w, '0');
function fmt(ms, sep) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}
function fmtAss(ms) {
  const cs = Math.round(ms / 10);
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}

function writeSrt(cues) {
  return cues.map((c, i) => `${i + 1}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${c.text}\n`).join('\n');
}

function writeVtt(cues) {
  return `WEBVTT\n\n${cues.map((c) => `${fmt(c.start, '.')} --> ${fmt(c.end, '.')}\n${c.text}\n`).join('\n')}`;
}

function writeAss(cues) {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,64,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const body = cues.map((c) => {
    const t = c.text
      .replace(/<i>/gi, '{\\i1}').replace(/<\/i>/gi, '{\\i0}')
      .replace(/<b>/gi, '{\\b1}').replace(/<\/b>/gi, '{\\b0}')
      .replace(/<u>/gi, '{\\u1}').replace(/<\/u>/gi, '{\\u0}')
      .replace(/\n/g, '\\N');
    return `Dialogue: 0,${fmtAss(c.start)},${fmtAss(c.end)},Default,,0,0,0,,${t}`;
  });
  return `${head}${body.join('\n')}\n`;
}

function parse(text, from) {
  return from === 'ass' ? parseAss(text) : parseSrtOrVtt(text);
}

async function convert(ctx) {
  const cues = parse(decodeText(fs.readFileSync(ctx.input)), ctx.from);
  if (!cues.length) {
    throw new ConvertError('No subtitles were found in this file.', `Check that it really is a ${ctx.from.toUpperCase()} subtitle file.`);
  }
  const out = { srt: writeSrt, vtt: writeVtt, ass: writeAss }[ctx.to](cues);
  fs.writeFileSync(ctx.output, out);
}

module.exports = { convert, parse, writeSrt, writeVtt, writeAss };
