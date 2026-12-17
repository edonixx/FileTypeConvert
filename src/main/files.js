// Turns dropped/picked paths into queue entries: expands folders, detects
// each file's type and lists what it can be converted to.
const fs = require('fs');
const path = require('path');
const { detect, detectDeep } = require('../engine/detect');
const { targetsFor } = require('../engine/registry');
const { FORMATS } = require('../engine/formats');

const MAX_FILES = 5000;
const SKIP_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

// Walks folders (breadth-first so shallow files come first), skipping hidden
// files and our own scratch folders.
function expand(paths) {
  const files = [];
  const queue = [...paths];
  let truncated = false;
  while (queue.length) {
    const p = queue.shift();
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      let entries = [];
      try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch { continue; }
      entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const e of entries) {
        if (e.name.startsWith('.') || SKIP_NAMES.has(e.name)) continue;
        queue.push(path.join(p, e.name));
      }
    } else if (st.isFile()) {
      if (files.length >= MAX_FILES) { truncated = true; break; }
      files.push({ file: p, size: st.size });
    }
  }
  return { files, truncated };
}

// Unrecognised files get a look from FFmpeg; a few at a time, so a folder
// of odd files doesn't start hundreds of processes.
const PROBES_AT_ONCE = 4;

function limiter(max) {
  let active = 0;
  const waiting = [];
  const next = () => { if (active < max && waiting.length) { active++; waiting.shift()(); } };
  return (fn) => new Promise((resolve, reject) => {
    waiting.push(() => fn().then(resolve, reject).finally(() => { active--; next(); }));
    next();
  });
}

async function describe(paths, tools) {
  const { files, truncated } = expand(paths);
  const limit = limiter(PROBES_AT_ONCE);
  const items = await Promise.all(files.map(async ({ file, size }) => {
    let d = detect(file);
    if (!d.format && size && tools.ffmpeg) d = await limit(() => detectDeep(file, tools.ffmpeg));
    const fmt = d.format ? FORMATS[d.format] : null;
    return {
      file,
      name: path.basename(file),
      dir: path.dirname(file),
      size,
      format: d.format,
      formatLabel: d.unsupported && d.ext ? d.ext.toUpperCase() : fmt ? fmt.label : (d.ext ? d.ext.toUpperCase() : 'Unknown'),
      category: d.category,
      mismatch: d.mismatch,
      renamed: d.renamed,
      ext: d.ext,
      unsupported: d.unsupported,
      targets: d.unsupported ? [] : targetsFor(d.format, tools, { renamed: d.renamed }),
    };
  }));
  return { items, truncated };
}

module.exports = { expand, describe };
