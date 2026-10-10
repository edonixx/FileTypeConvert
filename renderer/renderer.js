const api = window.converter;
const $ = (id) => document.getElementById(id);

const rows = []; // { id, file, el, select, state }
let outDir = null;
let busy = false;
let nextId = 1;

async function addFiles(paths) {
  const known = new Set(rows.map((r) => r.file));
  const infos = await api.describe(paths.filter((p) => p && !known.has(p)));
  for (const info of infos) {
    const el = $('row').content.firstElementChild.cloneNode(true);
    const row = { id: nextId++, file: info.file, el, select: el.querySelector('.target'), state: 'idle' };
    el.querySelector('.name').textContent = info.name;
    el.querySelector('.name').title = info.file;
    el.querySelector('.badge').textContent = info.category || 'unknown';
    if (info.targets.length) {
      for (const t of info.targets) row.select.add(new Option(t.toUpperCase(), t));
    } else {
      row.select.hidden = true;
      setStatus(row, 'failed', 'Unsupported type');
    }
    el.querySelector('.remove').onclick = () => {
      if (row.state === 'busy') return;
      rows.splice(rows.indexOf(row), 1);
      el.remove();
      refresh();
    };
    el.querySelector('.show').onclick = () => api.reveal(row.output);
    row.select.onchange = () => { if (row.state !== 'busy') setStatus(row, 'idle', ''); };
    rows.push(row);
    $('list').append(el);
  }
  refresh();
}

function setStatus(row, state, msg, title = '') {
  row.state = state;
  row.el.className = `row ${state}`;
  const m = row.el.querySelector('.msg');
  m.textContent = msg;
  m.title = title;
  row.el.querySelector('.bar > span').style.width = '0';
}

function refresh() {
  document.body.classList.toggle('has-files', rows.length > 0);
  $('list-wrap').hidden = rows.length === 0;
  const pending = rows.filter((r) => r.state === 'idle' && !r.select.hidden);
  $('go').disabled = busy || pending.length === 0;
  $('go').textContent = busy ? 'Converting…' : pending.length > 1 ? `Convert ${pending.length} files` : 'Convert';

  // "Convert all to" offers formats that at least one file can become.
  const all = $('all-target');
  const current = all.value;
  const formats = [...new Set(rows.flatMap((r) => [...r.select.options].map((o) => o.value)))].sort();
  all.length = 1;
  for (const f of formats) all.add(new Option(f.toUpperCase(), f));
  all.value = formats.includes(current) ? current : '';
}

$('all-target').onchange = (e) => {
  const t = e.target.value;
  if (!t) return;
  for (const r of rows) {
    if (r.state !== 'busy' && [...r.select.options].some((o) => o.value === t)) {
      r.select.value = t;
      setStatus(r, 'idle', '');
    }
  }
  refresh();
};

$('clear').onclick = () => {
  for (const r of rows.filter((r) => r.state !== 'busy')) {
    r.el.remove();
    rows.splice(rows.indexOf(r), 1);
  }
  refresh();
};

api.onProgress(({ id, progress }) => {
  const row = rows.find((r) => r.id === id);
  if (!row || row.state !== 'busy') return;
  row.el.classList.remove('indeterminate');
  row.el.querySelector('.bar > span').style.width = `${Math.round(progress * 100)}%`;
  row.el.querySelector('.msg').textContent = `${Math.round(progress * 100)}%`;
});

$('go').onclick = async () => {
  busy = true;
  refresh();
  for (const row of rows.filter((r) => r.state === 'idle' && !r.select.hidden)) {
    if (!rows.includes(row)) continue;
    setStatus(row, 'busy', 'Converting…');
    row.el.classList.add('indeterminate');
    const res = await api.convert({ id: row.id, file: row.file, target: row.select.value, outDir });
    if (res.ok) {
      row.output = res.output;
      setStatus(row, 'done', 'Done');
    } else {
      setStatus(row, 'failed', 'Failed (hover for details)', res.error);
    }
  }
  busy = false;
  refresh();
};

// ----- choosing files -----
const drop = $('drop');
drop.onclick = async () => addFiles(await api.pickFiles());
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') drop.click(); };
document.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) drop.classList.remove('over'); });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  addFiles([...e.dataTransfer.files].map((f) => api.pathForFile(f)));
});

// ----- output folder -----
$('dest-pick').onclick = async () => {
  const dir = await api.pickFolder();
  if (!dir) return;
  outDir = dir;
  $('dest-label').textContent = dir;
  $('dest-label').title = dir;
  $('dest-reset').hidden = false;
};
$('dest-reset').onclick = () => {
  outDir = null;
  $('dest-label').textContent = 'same folder as each file';
  $('dest-reset').hidden = true;
};

// ----- missing tools -----
api.tools().then((t) => {
  const missing = [];
  if (!t.pandoc) missing.push('Pandoc (for Markdown, HTML, Word, ePub…)');
  if (!t.soffice) missing.push('LibreOffice (for PDF output, spreadsheets and slides)');
  if (missing.length) {
    $('warning').hidden = false;
    $('warning').textContent = `Document conversions need ${missing.join(' and ')}. Install them, then restart the app. Video, audio and image conversion work without them.`;
  }
});
