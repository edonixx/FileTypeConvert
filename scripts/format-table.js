// Prints the supported-conversions table (Markdown) from the registry, so
// the README stays in sync with the code: `node scripts/format-table.js`.
const { FORMATS, CATEGORIES, target } = require('../src/engine/formats');
const { TABLE, targetsFor } = require('../src/engine/registry');
const { TOOL_INFO } = require('../src/engine/tools');

const ALL = { ffmpeg: 1, sevenzip: 1, pandoc: 1, soffice: 1, calibre: 1, electron: 1 };
const BUILT_IN = new Set(['ffmpeg', 'sevenzip', 'electron']);
const GENERIC = new Set(['zip', '7z', 'tgz', 'b64']); // offered for every file

const lines = [];
for (const [cat, label] of Object.entries(CATEGORIES)) {
  const rows = Object.values(FORMATS).filter((f) => f.category === cat && TABLE.has(f.id));
  if (!rows.length) continue;
  lines.push(`\n### ${label}\n`, '| From | To (no extra install) | To (needs an optional program) |', '|---|---|---|');
  for (const f of rows) {
    const free = [];
    const extra = {};
    for (const t of targetsFor(f.id, ALL)) {
      if (GENERIC.has(t.id) && cat !== 'archive') continue;
      const name = target(t.id).label.replace(' (re-encode)', '');
      // Free if any route works with only built-in tools.
      const free0 = targetsFor(f.id, { ffmpeg: 1, sevenzip: 1, electron: 1 }).find((x) => x.id === t.id);
      if (free0 && free0.available) free.push(name);
      else {
        const need = (free0 ? free0.missing : []).filter((k) => !BUILT_IN.has(k)).map((k) => TOOL_INFO[k].name).join(' + ') || '?';
        (extra[need] = extra[need] || []).push(name);
      }
    }
    const extraText = Object.entries(extra).map(([need, list]) => `${list.join(', ')} (${need})`).join('; ');
    lines.push(`| ${f.label} (${f.exts.map((e) => `.${e}`).join(' ')}) | ${free.join(', ') || '–'} | ${extraText || '–'} |`);
  }
}
console.log(lines.join('\n'));
