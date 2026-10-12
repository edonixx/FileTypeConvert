// Turns dropped/picked paths into queue entries: expands folders, detects
// each file's type and lists what it can be converted to.
const fs = require('fs');
const path = require('path');
const { detect } = require('../engine/detect');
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

function describe(paths, tools) {
  const { files, truncated } = expand(paths);
  const items = files.map(({ file, size }) => {
    const d = detect(file);
    const fmt = d.format ? FORMATS[d.format] : null;
    return {
      file,
      name: path.basename(file),
      dir: path.dirname(file),
      size,
      format: d.format,
      formatLabel: fmt ? fmt.label : (d.ext ? d.ext.toUpperCase() : 'Unknown'),
      category: d.category,
      mismatch: d.mismatch,
      ext: d.ext,
      targets: targetsFor(d.format, tools),
    };
  });
  return { items, truncated };
}

module.exports = { expand, describe };
