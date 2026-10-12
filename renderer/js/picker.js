// The output-format picker: a searchable, grouped list that pops up under a
// format button. Fully keyboard operable (type to filter, arrows, Enter, Esc).
window.Picker = (() => {
  const { $, h, icon } = window.U;

  // Extra words people search for.
  const SYNONYMS = {
    jpg: 'jpeg photo picture', png: 'transparent screenshot', webp: 'web', heic: 'iphone apple', gif: 'animated animation',
    ico: 'icon favicon', docx: 'word microsoft', doc: 'word microsoft old', xlsx: 'excel microsoft spreadsheet', xls: 'excel old',
    pptx: 'powerpoint slides microsoft', ppt: 'powerpoint old', odp: 'impress libreoffice slides', ods: 'calc libreoffice spreadsheet',
    odt: 'writer libreoffice', pdf: 'acrobat print', txt: 'text plain', md: 'markdown', mp3: 'music song', m4a: 'itunes apple aac',
    wav: 'uncompressed', mp4: 'h264 movie', mkv: 'matroska', mov: 'quicktime apple', azw3: 'kindle amazon', mobi: 'kindle amazon',
    epub: 'ebook book', csv: 'excel comma table', tsv: 'tab table', json: 'api', yaml: 'yml config', zip: 'compress', '7z': 'compress 7zip',
    tgz: 'tar gzip compress', b64: 'base64 encode', decode: 'base64', frames: 'images screenshots stills', split: 'pages separate',
    extract: 'unzip unpack decompress', srt: 'subtitles captions', vtt: 'webvtt subtitles captions', ass: 'ssa subtitles',
    sqlite: 'database db sql',
  };

  let state = null;

  const el = () => $('#picker');
  const input = () => $('#picker-input');

  function matches(opt, q) {
    if (!q) return true;
    const hay = `${opt.id} ${opt.label} ${opt.description || ''} ${opt.categoryLabel} ${opt.note || ''} ${SYNONYMS[opt.id] || ''} ${(opt.exts || []).join(' ')}`.toLowerCase();
    return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }

  function render() {
    const list = $('#picker-list');
    list.textContent = '';
    const q = input().value.trim();
    const shown = state.options.filter((o) => matches(o, q));
    state.visible = shown;
    if (!shown.length) {
      list.append(h('div.picker-empty', { text: `No formats match "${q}".` }));
    }
    let lastCat = null;
    shown.forEach((o, i) => {
      if (o.category !== lastCat) {
        lastCat = o.category;
        list.append(h('div.picker-group', { role: 'presentation' }, icon(o.category === 'tool' ? 'tool' : o.category), o.categoryLabel));
      }
      const badge = !o.available
        ? h('span.badge.warn', { text: `Needs ${o.missingNames}` })
        : o.count !== undefined && o.count < o.total ? h('span.badge', { text: `${o.count} of ${o.total} files` })
          : o.folder ? h('span.badge', { text: 'Folder' }) : null;
      const row = h('div.picker-opt', {
        role: 'option',
        id: `opt-${o.id}`,
        'aria-selected': String(o.id === state.current),
        'aria-disabled': String(!o.available),
        dataset: { index: i },
        onclick: () => pick(i),
        onpointermove: () => setActive(i, false),
      },
      h('span.opt-check', {}, o.id === state.current ? icon('check') : null),
      h('span.opt-main', {}, h('span.opt-label', { text: o.label }), h('span.opt-desc', { text: o.note || o.description || '' })),
      badge);
      list.append(row);
    });
    const firstOk = shown.findIndex((o) => o.available);
    const cur = shown.findIndex((o) => o.id === state.current);
    setActive(q ? firstOk : (cur >= 0 ? cur : firstOk), true);
    $('#picker-foot').textContent = state.footer || '';
  }

  function setActive(i, scroll) {
    state.active = i;
    for (const r of $('#picker-list').querySelectorAll('.picker-opt')) r.classList.toggle('active', Number(r.dataset.index) === i);
    const row = $(`#picker-list .picker-opt[data-index="${i}"]`);
    if (row) {
      input().setAttribute('aria-activedescendant', row.id);
      if (scroll) row.scrollIntoView({ block: 'nearest' });
    } else input().removeAttribute('aria-activedescendant');
  }

  function move(delta) {
    const n = state.visible.length;
    if (!n) return;
    let i = state.active;
    for (let k = 0; k < n; k++) {
      i = (i + delta + n) % n;
      if (state.visible[i].available) break;
    }
    setActive(i, true);
  }

  function pick(i) {
    const o = state.visible[i];
    if (!o) return;
    if (!o.available) {
      if (state.onUnavailable) state.onUnavailable(o);
      return;
    }
    const { onPick } = state;
    close();
    onPick(o.id);
  }

  function position(anchor) {
    const p = el();
    const r = anchor.getBoundingClientRect();
    const width = Math.max(300, Math.min(380, window.innerWidth - 16));
    p.style.width = `${width}px`;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const maxH = Math.max(220, Math.min(440, Math.max(below, above)));
    p.style.maxHeight = `${maxH}px`;
    const height = Math.min(maxH, p.scrollHeight);
    const top = below >= Math.min(height, 300) || below >= above ? r.bottom + 6 : r.top - 6 - height;
    p.style.top = `${Math.max(8, top)}px`;
    p.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, r.left))}px`;
  }

  function onDocPointer(e) {
    if (state && !el().contains(e.target) && !state.anchor.contains(e.target)) close();
  }

  function onKey(e) {
    if (!state) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(state.active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') { close(); }
  }

  /**
   * @param {object} o
   * @param {HTMLElement} o.anchor
   * @param {object[]} o.options targets ({id,label,category,available,...})
   * @param {string} [o.current] selected id
   * @param {(id: string) => void} o.onPick
   * @param {(opt: object) => void} [o.onUnavailable]
   * @param {string} [o.footer]
   */
  function open(o) {
    if (state && state.anchor === o.anchor) { close(); return; }
    close(false);
    state = { ...o, active: -1, visible: [] };
    o.anchor.setAttribute('aria-expanded', 'true');
    el().hidden = false;
    input().value = '';
    render();
    position(o.anchor);
    input().focus();
    document.addEventListener('pointerdown', onDocPointer, true);
    window.addEventListener('resize', close);
  }

  function close(restoreFocus = true) {
    if (!state) return;
    const { anchor } = state;
    anchor.setAttribute('aria-expanded', 'false');
    state = null;
    el().hidden = true;
    document.removeEventListener('pointerdown', onDocPointer, true);
    window.removeEventListener('resize', close);
    if (restoreFocus && document.contains(anchor)) anchor.focus();
  }

  document.addEventListener('DOMContentLoaded', () => {
    input().addEventListener('input', () => { if (state) { render(); position(state.anchor); } });
    input().addEventListener('keydown', onKey);
  });

  return { open, close, isOpen: () => Boolean(state) };
})();
