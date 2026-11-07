// The main interface: file queue, format choice, options and progress.
(() => {
  const { $, $$, h, icon, fillIcons, bytes, duration, plural, ago, toast, announce } = window.U;
  const api = window.api;

  // ---------- state ----------
  let meta = null; // static info from the main process (formats, options, tools)
  let settings = null;
  const items = []; // one per file in the list
  const byId = new Map();
  let nextId = 1;
  let lastClicked = null; // for shift-click range selection
  let batch = null; // the conversion run in progress (or just finished)
  const jobMembers = new Map(); // job id -> item ids (several when combining)

  const FINISHED = new Set(['done', 'failed', 'skipped', 'cancelled']);
  const isBusy = (it) => it.status === 'queued' || it.status === 'converting';

  // ---------- startup ----------
  async function init() {
    fillIcons();
    window.U.initTooltips();
    meta = await api.init();
    settings = meta.settings;
    applyThemeButton(settings.theme);
    renderPreset();
    renderAdvanced();
    renderOutput();
    renderToolsNote();
    renderHelp();
    $('#advanced').open = Boolean(settings.advancedOpen);
    refresh();
    bindEvents();
  }

  // ---------- adding files ----------
  async function addPaths(paths) {
    if (!paths || !paths.length) return;
    const { items: found, truncated } = await api.describe(paths);
    const known = new Set(items.map((i) => i.file));
    let added = 0;
    let dupes = 0;
    const fresh = [];
    for (const info of found) {
      if (known.has(info.file)) { dupes++; continue; }
      known.add(info.file);
      const remembered = settings.lastTargets[info.format || '*'];
      const target = info.targets.find((t) => t.id === remembered && t.available) ? remembered : null;
      const it = { ...info, id: nextId++, target, status: 'idle', progress: 0, selected: false };
      items.push(it);
      byId.set(it.id, it);
      fresh.push(it);
      added++;
    }
    hideDone();
    refresh();
    loadPrevious(fresh);
    const unknown = found.filter((f) => !f.format).length;
    if (added) announce(`Added ${plural(added, 'file')}.`);
    if (truncated) toast('Only the first 5,000 files were added.', { kind: 'warn' });
    if (dupes && !added) toast(dupes === 1 ? 'That file is already in the list.' : 'Those files are already in the list.');
    if (unknown) toast(`${plural(unknown, 'file')} ${unknown === 1 ? 'is' : 'are'} of a type the app doesn't recognise. ${unknown === 1 ? 'It' : 'They'} can only be compressed or Base64-encoded.`, { kind: 'warn', timeout: 8000 });
    if (!found.length) toast('No files were found there.', { kind: 'warn' });
    return fresh;
  }

  // ---------- "already converted" hints from the history ----------
  async function loadPrevious(list = items) {
    if (!list.length) return;
    const found = await api.history.matches(list.map((it) => it.file));
    for (const it of list) {
      it.previous = (found[it.file] || []).filter((p) => p.outputExists);
      if (it.el) updateRow(it);
    }
  }

  // The earlier conversion of this file to its chosen format, if its result
  // is still there.
  const previousFor = (it) => (it.target && it.previous ? it.previous.find((p) => p.to === it.target) : null);

  function removeItems(list) {
    const removable = list.filter((it) => !isBusy(it));
    for (const it of removable) {
      items.splice(items.indexOf(it), 1);
      byId.delete(it.id);
    }
    if (removable.length < list.length) toast("Files that are converting right now can't be removed. Cancel them first.");
    refresh();
  }

  // ---------- format choice ----------
  const categoryLabel = (c) => (meta.categories[c] || c);
  const toolNames = (keys) => keys.map((k) => (meta.tools.find((t) => t.key === k) || { name: k }).name).join(' + ');

  function decorate(t) {
    return { ...t, categoryLabel: categoryLabel(t.category), missingNames: toolNames(t.missing || []) };
  }

  function setTarget(it, target) {
    if (isBusy(it)) return;
    it.target = target;
    if (FINISHED.has(it.status)) { it.status = 'idle'; it.error = null; it.output = null; it.notes = null; it.progress = 0; }
  }

  function remember(format, target) {
    settings.lastTargets = { ...settings.lastTargets, [format || '*']: target };
    api.setSettings({ lastTargets: settings.lastTargets });
  }

  function openItemPicker(it, anchor) {
    window.Picker.open({
      anchor,
      current: it.target,
      options: it.targets.map(decorate),
      footer: `${it.formatLabel} file${it.mismatch ? ' (its name says otherwise; detected from its content)'
        : it.renamed ? ` named .${it.ext} (detected from its content). Pick ${it.formatLabel} to save it with the right name.` : ''}`,
      onPick: (id) => {
        setTarget(it, id);
        remember(it.format, id);
        hideDone();
        refresh();
      },
      onUnavailable: showToolsFor,
    });
  }

  // "Convert all to": formats that work for at least one file, with counts.
  function allOptions() {
    const pool = items.filter((it) => !isBusy(it));
    const map = new Map();
    for (const it of pool) {
      for (const t of it.targets) {
        const o = map.get(t.id) || { ...decorate(t), count: 0, total: pool.length, available: false };
        if (t.available) { o.count++; o.available = true; o.missing = []; o.missingNames = ''; }
        // Notes like "One image per slide" only make sense for one kind of file.
        o.note = '';
        map.set(t.id, o);
      }
    }
    const order = Object.keys(meta.categories);
    return [...map.values()]
      .filter((o) => o.id !== 'decode' || o.count)
      .sort((a, b) => (order.indexOf(a.category) - order.indexOf(b.category)))
      .map((o) => (o.label.endsWith('(re-encode)') ? { ...o, label: o.label.replace(' (re-encode)', '') } : o));
  }

  // The format shared by every file that has one (files without a format
  // yet don't count), so the button can say e.g. "PDF · 5 of 8 files".
  function commonTarget() {
    const pool = items.filter((it) => !isBusy(it) && it.target);
    const set = new Set(pool.map((it) => it.target));
    return set.size === 1 ? [...set][0] : null;
  }

  function openAllPicker() {
    if (!items.length) return;
    const anchor = $('#all-format');
    window.Picker.open({
      anchor,
      current: commonTarget(),
      options: allOptions(),
      footer: 'Applies to every file that can be converted to the chosen format.',
      onPick: (id) => {
        let applied = 0;
        const formats = new Set();
        for (const it of items) {
          if (isBusy(it)) continue;
          const t = it.targets.find((x) => x.id === id);
          if (t && t.available) { setTarget(it, id); applied++; formats.add(it.format); }
        }
        for (const f of formats) remember(f, id);
        const skipped = items.filter((it) => !isBusy(it)).length - applied;
        const label = (allOptions().find((o) => o.id === id) || { label: id }).label;
        if (skipped) toast(`${label} set for ${plural(applied, 'file')}. ${plural(skipped, 'file')} can't be converted to ${label}; pick a format for ${skipped === 1 ? 'it' : 'them'} in the list.`, { kind: 'warn', timeout: 8000 });
        hideDone();
        refresh();
      },
      onUnavailable: showToolsFor,
    });
  }

  // ---------- rendering the list ----------
  const STATUS_TEXT = {
    queued: 'Waiting…', converting: 'Converting', done: 'Done', failed: 'Failed', skipped: 'Skipped', cancelled: 'Cancelled',
  };

  function targetLabel(it) {
    const t = it.targets.find((x) => x.id === it.target);
    return t ? t.label.replace(' (re-encode)', '') : null;
  }

  function rowFor(it) {
    if (it.el) return it.el;
    const fmtBtn = h('button.format-btn', { type: 'button', 'aria-haspopup': 'listbox', 'aria-label': `Output format for ${it.name}` });
    fmtBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!isBusy(it)) openItemPicker(it, fmtBtn); });
    const removeBtn = h('button.icon-btn.small.row-remove', { type: 'button', 'aria-label': `Remove ${it.name} from the list`, 'data-tip': 'Remove from list (the file itself is not deleted)' }, icon('x'));
    removeBtn.addEventListener('click', (e) => { e.stopPropagation(); removeItems([it]); });
    const actionBtn = h('button.btn.small.row-action', { type: 'button' });
    actionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.status === 'done' || it.status === 'skipped') api.reveal(it.output);
      else if (it.status === 'failed') showDetails(it);
      else if (previousFor(it)) api.reveal(previousFor(it).output);
    });
    const el = h('div.qrow', { role: 'row', tabindex: '-1', dataset: { id: it.id } },
      h('span.c-name', { role: 'cell' },
        icon(it.category || 'file', `kind kind-${it.category || 'file'}`),
        h('span.name-text', {}, h('span.fname', { text: it.name, title: it.file }), h('span.fdir', { text: it.dir, title: it.dir }))),
      h('span.c-type', { role: 'cell' }, h('span.type-badge', { text: it.formatLabel, title: it.mismatch || it.renamed ? `Named .${it.ext} but the content is ${it.formatLabel}` : '' }),
        it.mismatch ? icon('alert', 'warn-ico') : null),
      h('span.c-size', { role: 'cell', text: bytes(it.size) }),
      h('span.c-target', { role: 'cell' }, fmtBtn),
      h('span.c-status', { role: 'cell' }, h('span.status-line', {}, h('span.status-ico'), h('span.status-text')), h('span.bar.small', {}, h('span'))),
      h('span.c-actions', { role: 'cell' }, actionBtn, removeBtn));
    el.addEventListener('click', (e) => onRowClick(it, e));
    it.el = el;
    it.parts = {
      fmtBtn, actionBtn, removeBtn,
      statusIco: el.querySelector('.status-ico'),
      statusText: el.querySelector('.status-text'),
      bar: el.querySelector('.c-status .bar'),
      barFill: el.querySelector('.c-status .bar > span'),
    };
    return el;
  }

  function updateRow(it) {
    const p = it.parts;
    const busy = isBusy(it);
    it.el.classList.toggle('selected', it.selected);
    it.el.setAttribute('aria-selected', String(it.selected));
    it.el.dataset.status = it.status;
    const label = targetLabel(it);
    p.fmtBtn.textContent = '';
    p.fmtBtn.append(h('span.fmt-text', { text: label || 'Choose…' }), icon('chevron'));
    p.fmtBtn.classList.toggle('empty', !label);
    p.fmtBtn.disabled = busy;

    let text = STATUS_TEXT[it.status] || '';
    let ico = '';
    const prev = it.status === 'idle' ? previousFor(it) : null;
    if (it.status === 'idle') {
      text = label ? 'Ready' : 'Choose a format';
      if (prev) { text = 'Converted before'; ico = 'history'; }
      else if (!label && it.previous && it.previous.length) text = `Choose a format · done before as ${it.previous[0].toLabel}`;
    }
    if (it.status === 'converting') {
      const pct = Math.round((it.progress || 0) * 100);
      text = `Converting ${pct}%`;
      const eta = itemEta(it);
      if (eta) text += ` · ${eta} left`;
    }
    if (it.status === 'done') { ico = 'check'; if (it.notes && it.notes.length) text = `Done · ${it.notes[0]}`; }
    if (it.status === 'failed') { ico = 'alert'; text = it.error ? it.error.message : 'Failed'; }
    if (it.status === 'skipped') text = 'Skipped (already exists)';
    p.statusText.textContent = text;
    p.statusText.title = it.status === 'failed' && it.error ? `${it.error.message} ${it.error.hint || ''}`
      : prev ? `Already converted to ${prev.toLabel} ${ago(prev.time)}: ${prev.output}` : text;
    p.statusIco.textContent = '';
    if (ico) p.statusIco.append(icon(ico, ico === 'history' ? 'prev' : ''));
    p.bar.hidden = !(busy || it.status === 'done');
    p.bar.classList.toggle('indeterminate', it.status === 'converting' && !it.progress);
    p.barFill.style.width = `${Math.round((it.status === 'done' ? 1 : it.progress || 0) * 100)}%`;

    p.actionBtn.hidden = !(prev || (['done', 'failed', 'skipped'].includes(it.status) && (it.output || it.error)));
    p.actionBtn.textContent = it.status === 'failed' ? 'Why?' : 'Show';
    p.actionBtn.dataset.tip = it.status === 'failed' ? 'What went wrong and what to try'
      : prev ? `Show the ${prev.toLabel} made ${ago(prev.time)}. Press Convert to make it again.` : 'Show the converted file in its folder';
    p.removeBtn.disabled = busy;
  }

  function itemEta(it) {
    if (!it.startedAt || !it.progress || it.progress < 0.03) return '';
    const elapsed = Date.now() - it.startedAt;
    if (elapsed < 2000) return '';
    return duration((elapsed * (1 - it.progress)) / it.progress);
  }

  function renderRows() {
    const box = $('#rows');
    const want = items.map(rowFor);
    // Re-append in order only if something changed (keeps focus stable).
    if (box.children.length !== want.length || want.some((el, i) => box.children[i] !== el)) box.replaceChildren(...want);
    items.forEach(updateRow);
    // Roving tab stop: Tab reaches the list once (on the last-used row),
    // then arrow keys move between rows.
    const current = byId.get(lastClicked) || items[0];
    for (const it of items) it.el.tabIndex = it === current ? 0 : -1;
    $('#queue').setAttribute('aria-rowcount', String(items.length + 1));
  }

  // ---------- selection & keyboard in the list ----------
  function onRowClick(it, e) {
    if (e.shiftKey && lastClicked && byId.has(lastClicked)) {
      const a = items.indexOf(byId.get(lastClicked));
      const b = items.indexOf(it);
      items.forEach((x, i) => { x.selected = i >= Math.min(a, b) && i <= Math.max(a, b); });
    } else if (e.ctrlKey || e.metaKey) {
      it.selected = !it.selected;
      lastClicked = it.id;
    } else {
      const only = it.selected && items.filter((x) => x.selected).length === 1;
      items.forEach((x) => { x.selected = false; });
      it.selected = !only;
      lastClicked = it.id;
    }
    it.el.focus();
    items.forEach(updateRow);
  }

  function onListKey(e) {
    const row = e.target.closest('.qrow[data-id]');
    if (!row || e.target !== row) return;
    const it = byId.get(Number(row.dataset.id));
    const idx = items.indexOf(it);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = items[idx + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) {
        if (!e.shiftKey) items.forEach((x) => { x.selected = false; });
        next.selected = true;
        lastClicked = next.id;
        for (const x of items) x.el.tabIndex = x === next ? 0 : -1;
        next.el.focus();
        items.forEach(updateRow);
      }
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const sel = items.filter((x) => x.selected);
      removeItems(sel.length ? sel : [it]);
      const next = items[Math.min(idx, items.length - 1)];
      if (next) next.el.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!isBusy(it)) openItemPicker(it, it.parts.fmtBtn);
    }
  }

  // ---------- overall UI state ----------
  function convertible() {
    return items.filter((it) => it.target && ['idle', 'failed', 'cancelled'].includes(it.status)
      && (it.targets.find((t) => t.id === it.target) || {}).available);
  }

  // When combining, every eligible file must go to the same combinable format.
  function combinePlan() {
    const ready = convertible();
    if (ready.length < 2) return null;
    const target = ready[0].target;
    if (!ready.every((it) => it.target === target)) return null;
    const t = ready[0].targets.find((x) => x.id === target);
    if (!t || !t.combinable) return null;
    return { target, label: t.label, items: ready };
  }

  function refresh() {
    const has = items.length > 0;
    $('#empty').hidden = has;
    $('#queue-wrap').hidden = !has;
    $('#clear-btn').hidden = !has;
    renderRows();

    const running = items.some(isBusy);
    const ready = convertible();
    const needFormat = items.filter((it) => !it.target && !isBusy(it) && !FINISHED.has(it.status)).length;

    // Summary under the list.
    const total = items.reduce((s, it) => s + (it.size || 0), 0);
    const doneCount = items.filter((it) => it.status === 'done').length;
    $('#summary').textContent = has
      ? `${plural(items.length, 'file')} · ${bytes(total)}${doneCount ? ` · ${doneCount} converted` : ''}${needFormat ? ` · ${needFormat} still need${needFormat === 1 ? 's' : ''} a format` : ''}`
      : '';

    // Step 2 button.
    const allBtn = $('#all-format');
    allBtn.disabled = !has || (running && !items.some((it) => !isBusy(it)));
    const common = commonTarget();
    const commonLabel = common ? (allOptions().find((o) => o.id === common) || {}).label : null;
    const open = items.filter((it) => !isBusy(it));
    const withCommon = open.filter((it) => it.target === common).length;
    allBtn.querySelector('.fmt-text').textContent = !has ? 'Add files first'
      : commonLabel ? (withCommon < open.length ? `${commonLabel} · ${withCommon} of ${plural(open.length, 'file')}` : commonLabel)
        : items.some((it) => it.target) ? 'Mixed (set per file)' : 'Choose format…';
    allBtn.classList.toggle('empty', has && !commonLabel);
    allBtn.classList.toggle('attention', has && !items.some((it) => it.target));
    $('#all-hint').textContent = !has ? 'Only formats that work for your files are shown.'
      : needFormat ? `Pick a format above, or click "Choose…" next to a file to pick for just that file.`
        : 'You can still change the format of any file in the list.';

    // Combine option.
    const plan = combinePlan();
    $('#combine-wrap').hidden = !plan;
    if (plan) {
      const kind = plan.target === 'pdf' ? 'PDF' : `${plan.label} archive`;
      $('#combine-label').textContent = `Combine all ${plan.items.length} files into one ${kind}`;
    }

    // Advanced groups depend on what's in the list.
    updateAdvancedVisibility();

    // Step 3 button.
    const btn = $('#convert-btn');
    const combining = plan && $('#combine').checked;
    btn.disabled = running || !ready.length;
    btn.textContent = running ? 'Converting…'
      : combining ? `Combine into one ${plan.target === 'pdf' ? 'PDF' : 'file'}`
        : ready.length > 1 ? `Convert ${ready.length} files` : 'Convert';
    btn.classList.toggle('attention', !running && ready.length > 0);

    updateProgress();
  }

  // ---------- conversion ----------
  function outDir() {
    return settings.outputMode === 'custom' ? settings.outputDir : '';
  }

  function jobOptions() {
    return { preset: settings.preset, ...settings.advanced };
  }

  async function startConversion() {
    if (items.some(isBusy)) return;
    const ready = convertible();
    if (!ready.length) {
      if (items.length) {
        toast('Choose a format first.', { kind: 'warn' });
        openAllPicker();
      }
      return;
    }
    if (settings.outputMode === 'custom' && !settings.outputDir) {
      const dir = await api.pickOutput();
      if (!dir) return;
      settings = await api.setSettings({ outputDir: dir });
      renderOutput();
    }
    window.Picker.close(false);
    hideDone();
    const plan = combinePlan();
    const jobs = [];
    jobMembers.clear();
    if (plan && $('#combine').checked) {
      const id = `c${nextId++}`;
      jobMembers.set(id, plan.items.map((it) => it.id));
      jobs.push({ id, inputs: plan.items.map((it) => it.file), to: plan.target, outDir: outDir(), options: jobOptions(), conflict: settings.conflict });
    } else {
      for (const it of ready) {
        const id = `j${it.id}`;
        jobMembers.set(id, [it.id]);
        jobs.push({ id, input: it.file, to: it.target, outDir: outDir(), options: jobOptions(), conflict: settings.conflict });
      }
    }
    const again = ready.filter((it) => previousFor(it)).length;
    if (again) {
      toast(`${again === ready.length && again === 1 ? 'This file was' : `${plural(again, 'file')} ${again === 1 ? 'was' : 'were'}`} already converted to the same format before. Converting again.`,
        { timeout: 6000, action: { label: 'Open History', run: () => openHistory() } });
    }
    const members = ready;
    for (const it of members) {
      Object.assign(it, { status: 'queued', progress: 0, error: null, output: null, notes: null, startedAt: null });
    }
    batch = { ids: new Set(members.map((it) => it.id)), startedAt: Date.now(), combined: jobs.length === 1 && jobs[0].inputs };
    refresh();
    announce(`Converting ${plural(members.length, 'file')}.`);
    await api.start(jobs);
  }

  function onJobUpdate(u) {
    const ids = jobMembers.get(u.id) || [];
    for (const itemId of ids) {
      const it = byId.get(itemId);
      if (!it) continue;
      if (u.state) {
        if (u.state === 'converting' && it.status !== 'converting') it.startedAt = Date.now();
        it.status = u.state === 'done' ? 'done' : u.state;
      }
      if (u.progress !== undefined) it.progress = u.progress;
      if (u.output) it.output = u.output;
      if (u.error) it.error = u.error;
      if (u.notes) it.notes = u.notes;
      if (u.note) it.notes = [...(it.notes || []), u.note];
      if (it.el) updateRow(it);
    }
    if (u.state && u.state !== 'converting') refresh();
    else updateProgress();
  }

  // Overall progress, weighted by file size so one big video doesn't look
  // the same as a tiny image.
  function updateProgress() {
    const box = $('#progress-box');
    if (!batch) { box.hidden = true; api.setProgress(-1); return; }
    const members = [...batch.ids].map((id) => byId.get(id)).filter(Boolean);
    const running = members.some(isBusy);
    if (!running) {
      box.hidden = true;
      api.setProgress(-1);
      if (!batch.finished) finishBatch(members);
      return;
    }
    box.hidden = false;
    const weight = (it) => Math.max(it.size || 0, 512 * 1024);
    const total = members.reduce((s, it) => s + weight(it), 0);
    const done = members.reduce((s, it) => s + weight(it) * (FINISHED.has(it.status) ? 1 : it.progress || 0), 0);
    const f = total ? done / total : 0;
    $('#progress-box .bar > span').style.width = `${Math.round(f * 100)}%`;
    $('#progress-box .bar').setAttribute('aria-valuenow', String(Math.round(f * 100)));
    const finished = members.filter((it) => FINISHED.has(it.status)).length;
    $('#progress-text').textContent = batch.combined ? `Combining ${members.length} files… ${Math.round(f * 100)}%`
      : `${finished} of ${plural(members.length, 'file')} done · ${Math.round(f * 100)}%`;
    const elapsed = Date.now() - batch.startedAt;
    $('#eta').textContent = f > 0.02 && elapsed > 2500 ? `About ${duration((elapsed * (1 - f)) / f)} left` : '';
    api.setProgress(f);
  }

  function finishBatch(members) {
    batch.finished = true;
    const done = members.filter((it) => it.status === 'done');
    const failed = members.filter((it) => it.status === 'failed');
    const skipped = members.filter((it) => it.status === 'skipped');
    const cancelled = members.filter((it) => it.status === 'cancelled');
    const outputs = [...new Set(done.map((it) => it.output))];
    batch.outputs = outputs;
    const box = $('#done-box');
    const took = duration(Date.now() - batch.startedAt);
    if (!done.length && !skipped.length) {
      box.hidden = true;
      if (failed.length) toast(failed.length === 1 ? `Couldn't convert ${failed[0].name}: ${failed[0].error.message}` : `${failed.length} files couldn't be converted. Click "Why?" next to each one to see what to try.`, { kind: 'error', timeout: 9000 });
      else if (cancelled.length) toast('Conversion cancelled. Files already finished were kept.');
    } else {
      box.hidden = false;
      box.classList.toggle('has-errors', failed.length > 0);
      $('#done-title').textContent = failed.length ? `Finished with ${plural(failed.length, 'problem')}`
        : batch.combined ? 'Combined into one file' : `All done: ${plural(outputs.length, 'file')} converted`;
      const parts = [];
      if (batch.combined && outputs[0]) parts.push(outputs[0].split(/[\\/]/).pop());
      else if (done.length) parts.push(`${done.length} converted`);
      if (failed.length) parts.push(`${failed.length} failed`);
      if (skipped.length) parts.push(`${skipped.length} skipped`);
      if (cancelled.length) parts.push(`${cancelled.length} cancelled`);
      parts.push(`in ${took}`);
      $('#done-sub').textContent = parts.join(' · ');
      $('#open-output').hidden = !(outputs.length || skipped.length);
      box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    const summary = failed.length ? `${done.length} converted, ${failed.length} failed.` : `${plural(outputs.length, 'file')} converted.`;
    announce(summary);
    if (done.length || failed.length) api.notify({ title: failed.length ? 'Conversion finished with problems' : 'Conversion complete', body: summary });
  }

  function hideDone() {
    $('#done-box').hidden = true;
    if (batch && batch.finished) batch = null;
  }

  function openOutput() {
    if (settings.outputMode === 'custom' && settings.outputDir) { api.open(settings.outputDir); return; }
    const first = (batch && batch.outputs && batch.outputs[0]) || (items.find((it) => it.output) || {}).output;
    if (first) api.reveal(first);
  }

  // ---------- step 2: preset and advanced ----------
  function renderPreset() {
    for (const b of $$('#preset button')) {
      const on = b.dataset.preset === settings.preset;
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    $('#preset-note').hidden = !Object.keys(settings.advanced || {}).length;
  }

  async function setPreset(p) {
    settings = await api.setSettings({ preset: p, advanced: {} });
    renderPreset();
    renderAdvanced();
  }

  function effectiveOptions() {
    return { ...meta.presets[settings.preset].values, ...settings.advanced };
  }

  function renderAdvanced() {
    const box = $('#adv-fields');
    box.textContent = '';
    const values = effectiveOptions();
    const groups = {};
    for (const f of meta.fields) (groups[f.group] = groups[f.group] || []).push(f);
    for (const [group, fields] of Object.entries(groups)) {
      const section = h('fieldset.adv-group', { dataset: { group } }, h('legend', { text: meta.groupLabels[group] || group }));
      for (const f of fields) section.append(fieldControl(f, values[f.key]));
      box.append(section);
    }
    updateAdvancedVisibility();
  }

  function fieldControl(f, value) {
    const id = `opt-${f.key}`;
    const onChange = async (v) => {
      settings = await api.setSettings({ advanced: { ...settings.advanced, [f.key]: v } });
      renderPreset();
    };
    const label = h('label.field-label', { for: id, text: f.label });
    let control;
    if (f.type === 'select') {
      control = h('select.select', { id });
      for (const c of f.choices) control.append(h('option', { value: String(c.value), text: c.label }));
      control.value = String(value);
      control.addEventListener('change', () => {
        const c = f.choices.find((x) => String(x.value) === control.value);
        onChange(c ? c.value : control.value);
      });
    } else if (f.type === 'range') {
      const out = h('output.range-val', { for: id, text: String(value) });
      const input = h('input', { id, type: 'range', min: f.min, max: f.max, step: f.step, value });
      input.addEventListener('input', () => { out.textContent = input.value; });
      input.addEventListener('change', () => onChange(Number(input.value)));
      control = h('div.range', {}, input, out);
      if (f.invert) control.append(h('span.range-legend', {}, h('span', { text: 'better' }), h('span', { text: 'smaller' })));
    } else if (f.type === 'checkbox') {
      const input = h('input', { id, type: 'checkbox' });
      input.checked = Boolean(value);
      input.addEventListener('change', () => onChange(input.checked));
      return h('label.check', { 'data-tip': f.tip }, input, ` ${f.label}`);
    } else if (f.type === 'color') {
      control = h('input.color', { id, type: 'color', value: value || '#ffffff' });
      control.addEventListener('change', () => onChange(control.value));
    }
    return h('div.field', { 'data-tip': f.tip }, label, control);
  }

  // Show only option groups relevant to the files in the list.
  function updateAdvancedVisibility() {
    const relevant = new Set();
    for (const it of items) {
      const t = it.targets.find((x) => x.id === it.target);
      const cats = [it.category, t && t.category];
      if (cats.includes('image')) relevant.add('image');
      if (cats.includes('audio') || it.category === 'video') relevant.add('audio');
      if (cats.includes('video') || (t && t.id === 'gif' && it.category === 'video')) relevant.add('video');
      if (it.category === 'video') relevant.add('video');
      if (it.format === 'pdf' || it.format === 'svg' || ['presentation'].includes(it.category)) relevant.add('pdf');
      if (cats.includes('data')) relevant.add('data');
      if (t && t.id === 'pdf' && ['document', 'data'].includes(it.category)) relevant.add('document');
      if (t && t.category === 'archive') relevant.add('archive');
      if (t && t.id === 'pdf' && it.category === 'image') relevant.add('image');
    }
    for (const g of $$('#adv-fields .adv-group')) g.hidden = items.length > 0 && !relevant.has(g.dataset.group);
    const anyShown = $$('#adv-fields .adv-group').some((g) => !g.hidden);
    let empty = $('#adv-empty');
    if (!anyShown) {
      if (!empty) $('#adv-fields').append(h('p.hint', { id: 'adv-empty', text: 'No options for the formats you picked.' }));
    } else if (empty) empty.remove();
  }

  // ---------- step 3: output ----------
  function renderOutput() {
    for (const r of $$('input[name="out-mode"]')) r.checked = r.value === settings.outputMode;
    const custom = settings.outputMode === 'custom';
    $('#out-dir-row').hidden = !custom;
    $('#out-dir').textContent = settings.outputDir || 'No folder chosen yet';
    $('#out-dir').title = settings.outputDir || '';
    $('#conflict').value = settings.conflict;
  }

  async function chooseOutputDir() {
    const dir = await api.pickOutput();
    if (dir) settings = await api.setSettings({ outputDir: dir, outputMode: 'custom' });
    else if (!settings.outputDir) settings = await api.setSettings({ outputMode: 'source' });
    renderOutput();
  }

  // ---------- theme ----------
  const THEME_ORDER = ['system', 'light', 'dark'];
  const THEME_TEXT = { system: 'match system', light: 'light', dark: 'dark' };
  function applyThemeButton(theme) {
    // An explicit choice wins over the system setting (see styles.css).
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    const btn = $('#theme-btn');
    btn.querySelector('[data-icon], .ico').innerHTML = window.ICONS[`theme-${theme}`];
    btn.dataset.tip = `Theme: ${THEME_TEXT[theme]}. Click to change (Ctrl+Shift+L)`;
    btn.setAttribute('aria-label', `Theme: ${THEME_TEXT[theme]}. Change theme`);
  }
  async function cycleTheme() {
    const next = THEME_ORDER[(THEME_ORDER.indexOf(settings.theme) + 1) % THEME_ORDER.length];
    settings = await api.setSettings({ theme: next });
    applyThemeButton(next);
    toast(`Theme: ${THEME_TEXT[next]}`, { timeout: 2000 });
  }

  // ---------- dialogs ----------
  function openDialog(id) {
    const d = $(id);
    if (!d.open) d.showModal();
    return d;
  }

  async function showDetails(it) {
    const d = openDialog('#details-dialog');
    const card = $('#details-file');
    card.hidden = !it || !it.error;
    if (it && it.error) {
      $('#details-file-name').textContent = it.name;
      $('#details-message').textContent = it.error.message;
      $('#details-hint').textContent = it.error.hint || '';
      $('#details-raw').textContent = it.error.detail || 'No technical details.';
      card.querySelector('details').open = false;
    }
    const log = await api.readLog();
    $('#log-view').textContent = log || 'Nothing logged yet.';
    $('#log-view').scrollTop = $('#log-view').scrollHeight;
    d.querySelector('[data-close]').focus();
  }

  function renderToolsNote() {
    const missing = meta.tools.filter((t) => !t.installed && t.key !== 'ffmpeg' && t.key !== 'sevenzip');
    const note = $('#tools-note');
    note.hidden = !missing.length;
    note.textContent = '';
    if (missing.length) note.append(icon('info'), ` Some formats need free extra programs (${missing.map((t) => t.name).join(', ')})`);
    // Built-in tools missing means a broken install: say so loudly.
    const broken = meta.tools.filter((t) => !t.installed && (t.key === 'ffmpeg' || t.key === 'sevenzip'));
    if (broken.length) toast(`${broken.map((t) => t.name).join(' and ')} could not be started, so ${broken.map((t) => t.purpose).join(' and ')} won't work. Reinstalling the app should fix this.`, { kind: 'error', timeout: 0 });
  }

  function renderTools() {
    const list = $('#tools-list');
    list.textContent = '';
    for (const t of meta.tools) {
      list.append(h(`li.tool.${t.installed ? 'ok' : 'missing'}`, {},
        icon(t.installed ? 'check-circle' : 'alert'),
        h('div.tool-main', {},
          h('strong', { text: t.name }), h('span.badge', { text: t.installed ? 'Installed' : 'Not installed' }),
          h('div.muted', { text: `Used for ${t.purpose}.` }),
          t.installed ? null : h('div.tool-install', { text: t.install })),
        !t.installed && t.url ? h('button.btn.small', { type: 'button', onclick: () => api.openExternal(t.url) }, 'Download', icon('external')) : null));
    }
  }

  function showToolsFor(opt) {
    renderTools();
    openDialog('#tools-dialog');
    if (opt) toast(`${opt.label} needs ${opt.missingNames}. Install it, then click "Check again".`, { kind: 'warn', timeout: 7000 });
  }

  async function recheckTools() {
    const btn = $('#recheck');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    const res = await api.recheckTools();
    meta.tools = res.tools;
    meta.formats = res.formats;
    // Re-describe files so newly possible formats show up.
    if (items.length) {
      const { items: fresh } = await api.describe(items.map((i) => i.file));
      const map = new Map(fresh.map((f) => [f.file, f]));
      for (const it of items) if (map.has(it.file)) it.targets = map.get(it.file).targets;
    }
    renderTools();
    renderToolsNote();
    renderHelp();
    refresh();
    btn.disabled = false;
    btn.textContent = 'Check again';
    const missing = meta.tools.filter((t) => !t.installed).length;
    toast(missing ? `${plural(missing, 'program')} still not found.` : 'Everything is installed.', { kind: missing ? 'info' : 'success' });
  }

  const SHORTCUTS = [
    ['Ctrl+O', 'Add files'], ['Ctrl+Shift+O', 'Add folder'], ['Ctrl+F', 'Choose format for all files'],
    ['Ctrl+Enter', 'Convert'], ['Ctrl+.', 'Cancel all'], ['Ctrl+A', 'Select all files in the list'],
    ['↑ / ↓', 'Move through the list'], ['Enter (on a file)', 'Choose that file\'s format'], ['Delete', 'Remove selected files from the list'],
    ['Ctrl+Shift+L', 'Switch light/dark theme'], ['Ctrl+H', 'History of past conversions'], ['Ctrl+L', 'Details and log'], ['Ctrl + / Ctrl −', 'Make text bigger / smaller'], ['F1', 'Help'],
  ];

  function renderHelp() {
    const mac = meta.platform === 'darwin';
    $('#keys-body').replaceChildren(...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', { text: mac ? k.replace(/Ctrl/g, '⌘') : k })), h('td', { text: v }))));
    $('#about-version').textContent = `version ${meta.version}`;
    $('#about-log').textContent = `Log file: ${meta.logFile}`;
    const matrix = $('#format-matrix');
    matrix.textContent = '';
    for (const [cat, formats] of Object.entries(meta.formats)) {
      const table = h('table.matrix', {}, h('thead', {}, h('tr', {}, h('th', { text: 'From' }), h('th', { text: 'To' }))));
      const body = h('tbody');
      for (const f of formats) {
        body.append(h('tr', {},
          h('th', { scope: 'row', title: f.exts.map((e) => `.${e}`).join(' ') }, f.label),
          h('td', {}, ...f.targets.map((t) => h(`span.chip${t.available ? '' : '.off'}`, { text: t.label.replace(' (re-encode)', ''), title: t.available ? '' : `Needs ${toolNames(t.missing)}` })))));
      }
      table.append(body);
      matrix.append(h('section.matrix-group', {}, h('h3', {}, icon(cat), categoryLabel(cat)), table));
    }
  }

  function switchTab(name) {
    for (const t of $$('#help-dialog [role="tab"]')) t.setAttribute('aria-selected', String(t.dataset.tab === name));
    for (const p of $$('#help-dialog [data-panel]')) p.hidden = p.dataset.panel !== name;
  }

  // ---------- history window ----------
  const HISTORY_PAGE = 100;
  let historyShown = HISTORY_PAGE;
  let historyClearArmed = false;

  async function openHistory() {
    historyShown = HISTORY_PAGE;
    $('#history-keep').checked = settings.keepHistory !== false;
    disarmClear();
    openDialog('#history-dialog');
    await renderHistory();
    $('#history-q').focus();
  }

  async function renderHistory() {
    const res = await api.history.list({ query: $('#history-q').value, status: $('#history-status').value, limit: historyShown });
    const list = $('#history-list');
    const filtered = $('#history-q').value.trim() || $('#history-status').value !== 'all';
    $('#history-count').textContent = !res.total ? ''
      : filtered ? `${plural(res.matched, 'match', 'matches')} out of ${plural(res.total, 'conversion')}`
        : `${plural(res.total, 'conversion')}, newest first`;
    $('#history-more').hidden = res.matched <= res.entries.length;
    $('#history-clear').disabled = !res.total;
    if (!res.entries.length) {
      list.replaceChildren(h('li.history-empty', {}, icon('history', 'big'),
        h('p', { text: res.total ? 'Nothing matches your search.' : 'No conversions yet. Files you convert will be listed here, so you can see what you have already done.' })));
      return;
    }
    list.replaceChildren(...res.entries.map(historyRow));
  }

  function historyRow(e) {
    const names = e.inputs.map((x) => x.name);
    const name = names.length > 1 ? `${names[0]} + ${plural(names.length - 1, 'more file', 'more files')}` : names[0];
    const status = { done: ['Converted', 'ok'], failed: ['Failed', 'bad'], skipped: ['Skipped', ''] }[e.status] || [e.status, ''];
    const sizes = e.inputs[0].size != null && e.outputSize != null ? ` · ${bytes(e.inputs.reduce((t, x) => t + (x.size || 0), 0))} → ${bytes(e.outputSize)}` : '';
    const btn = (label, tip, run, cls = '') => h(`button.btn.small${cls}`, { type: 'button', 'data-tip': tip, onclick: run }, label);
    const actions = [];
    if (e.status === 'done' && e.outputExists) {
      actions.push(btn('Open', 'Open the converted file', () => api.open(e.output)));
      actions.push(btn('Show', 'Show the converted file in its folder', () => api.reveal(e.output)));
    }
    actions.push(btn('Convert again', 'Add the original back to the list with the same format', () => convertAgain(e)));
    const remove = h('button.icon-btn.small', { type: 'button', 'aria-label': `Remove ${name} from the history`, 'data-tip': 'Remove from history (no files are deleted)' }, icon('x'));
    remove.addEventListener('click', async () => { await api.history.remove([e.id]); renderHistory(); });
    const sub = e.status === 'failed' ? h('span.hist-sub.err', { text: `${e.fromLabel} → ${e.toLabel} · ${e.error || 'Failed'}` })
      : h('span.hist-sub', { text: `${e.fromLabel} → ${e.toLabel}${sizes}${e.took ? ` · took ${duration(e.took)}` : ''}${e.status === 'done' && !e.outputExists ? ' · converted file was moved or deleted' : ''}` });
    return h(`li.hist-row.${e.status}`, {},
      icon(e.category || 'file', `kind kind-${e.category || 'file'}`),
      h('div.hist-main', {},
        h('span.hist-name', { text: name, title: e.inputs.map((x) => x.path).join('\n') }),
        sub,
        e.output && e.status === 'done' ? h('span.hist-sub', { text: e.output, title: e.output }) : null),
      h('span.badge', { class: `badge ${status[1]}`, text: status[0] }),
      h('span.hist-when', { text: ago(e.time), title: new Date(e.time).toLocaleString() }),
      h('div.hist-actions', {}, ...actions, remove));
  }

  async function convertAgain(e) {
    const paths = e.inputs.map((x) => x.path);
    const before = new Set(items.map((it) => it.file));
    await addPaths(paths);
    const targets = items.filter((it) => paths.includes(it.file) && !isBusy(it));
    if (!targets.length) {
      toast(`The original ${e.inputs.length > 1 ? 'files are' : 'file is'} no longer there. It may have been moved or deleted.`, { kind: 'warn', timeout: 7000 });
      return;
    }
    for (const it of targets) {
      const t = it.targets.find((x) => x.id === e.to);
      if (t && t.available) setTarget(it, e.to);
    }
    if (e.inputs.length > 1) $('#combine').checked = true;
    $('#history-dialog').close();
    hideDone();
    refresh();
    const already = targets.filter((it) => before.has(it.file)).length;
    toast(`${already === targets.length ? 'Already in the list' : 'Added to the list'} with ${e.toLabel} chosen. Press Convert when ready.`, { kind: 'success', timeout: 4000 });
  }

  function disarmClear() {
    historyClearArmed = false;
    $('#history-clear').textContent = 'Clear history';
  }

  async function clearHistory() {
    if (!historyClearArmed) {
      historyClearArmed = true;
      $('#history-clear').textContent = 'Click again to clear';
      setTimeout(disarmClear, 4000);
      return;
    }
    disarmClear();
    await api.history.clear();
    for (const it of items) { it.previous = []; }
    refresh();
    renderHistory();
    toast('History cleared. Your files were not touched.', { kind: 'success', timeout: 3000 });
  }

  // ---------- events ----------
  function bindEvents() {
    $('#add-files').addEventListener('click', async () => addPaths(await api.pickFiles()));
    $('#add-folder').addEventListener('click', async () => addPaths(await api.pickFolder()));
    const dropTarget = $('#drop-target');
    dropTarget.addEventListener('click', async () => addPaths(await api.pickFiles()));
    dropTarget.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addPaths(await api.pickFiles()); }
    });
    $('#clear-btn').addEventListener('click', () => { removeItems([...items]); hideDone(); });
    $('#rows').addEventListener('keydown', onListKey);
    $('#all-format').addEventListener('click', openAllPicker);
    $('#combine').addEventListener('change', refresh);
    $('#convert-btn').addEventListener('click', startConversion);
    $('#cancel-btn').addEventListener('click', () => api.cancel());
    $('#open-output').addEventListener('click', openOutput);
    $('#reset-adv').addEventListener('click', () => setPreset(settings.preset));
    $('#advanced').addEventListener('toggle', () => api.setSettings({ advancedOpen: $('#advanced').open }));

    // Segmented control: arrow keys move between options like radio buttons.
    for (const b of $$('#preset button')) b.addEventListener('click', () => setPreset(b.dataset.preset));
    $('#preset').addEventListener('keydown', (e) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const btns = $$('#preset button');
      const i = btns.findIndex((b) => b.dataset.preset === settings.preset);
      const next = btns[(i + (e.key === 'ArrowRight' ? 1 : -1) + btns.length) % btns.length];
      setPreset(next.dataset.preset).then(() => next.focus());
    });

    for (const r of $$('input[name="out-mode"]')) {
      r.addEventListener('change', async () => {
        if (r.value === 'custom' && !settings.outputDir) { await chooseOutputDir(); return; }
        settings = await api.setSettings({ outputMode: r.value });
        renderOutput();
      });
    }
    $('#out-dir-btn').addEventListener('click', chooseOutputDir);
    $('#conflict').addEventListener('change', async (e) => {
      settings = await api.setSettings({ conflict: e.target.value });
      if (e.target.value === 'overwrite') toast('Existing converted files with the same name will be replaced. Your original files are never replaced.', { timeout: 6000 });
    });

    $('#theme-btn').addEventListener('click', cycleTheme);
    $('#help-btn').addEventListener('click', () => { switchTab('how'); openDialog('#help-dialog'); });
    $('#details-btn').addEventListener('click', () => showDetails(null));
    $('#history-btn').addEventListener('click', openHistory);
    let searchTimer = null;
    $('#history-q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { historyShown = HISTORY_PAGE; renderHistory(); }, 150); });
    $('#history-status').addEventListener('change', () => { historyShown = HISTORY_PAGE; renderHistory(); });
    $('#history-more').addEventListener('click', () => { historyShown += HISTORY_PAGE; renderHistory(); });
    $('#history-clear').addEventListener('click', clearHistory);
    $('#history-keep').addEventListener('change', async (e) => {
      settings = await api.setSettings({ keepHistory: e.target.checked });
      toast(e.target.checked ? 'New conversions will be added to the history.' : 'New conversions won\'t be recorded. Past ones stay until you clear them.', { timeout: 4000 });
    });
    $('#tools-note').addEventListener('click', () => showToolsFor(null));
    $('#recheck').addEventListener('click', recheckTools);
    $('#open-log').addEventListener('click', () => api.openLog());
    $('#copy-log').addEventListener('click', async () => {
      const card = $('#details-file');
      const text = `${card.hidden ? '' : `${$('#details-file-name').textContent}\n${$('#details-message').textContent}\n${$('#details-raw').textContent}\n\n`}${$('#log-view').textContent}`;
      await navigator.clipboard.writeText(text);
      toast('Copied to the clipboard.', { kind: 'success', timeout: 2000 });
    });
    for (const t of $$('#help-dialog [role="tab"]')) t.addEventListener('click', () => switchTab(t.dataset.tab));
    $('#help-dialog').addEventListener('click', (e) => { if (e.target.closest('[data-open-tools]')) { $('#help-dialog').close(); showToolsFor(null); } });
    for (const d of $$('dialog')) {
      d.addEventListener('click', (e) => {
        if (e.target.closest('[data-close]') || e.target === d) d.close();
      });
    }

    // Drag and drop anywhere in the window.
    let depth = 0;
    const overlay = $('#drag-overlay');
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
    window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      depth = 0;
      overlay.hidden = true;
      const paths = [...(e.dataTransfer ? e.dataTransfer.files : [])].map((f) => api.pathForFile(f)).filter(Boolean);
      addPaths(paths);
    });

    // Menu commands and shortcuts.
    api.onMenu((action) => {
      const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      switch (action) {
        case 'add-files': $('#add-files').click(); break;
        case 'add-folder': $('#add-folder').click(); break;
        case 'convert': startConversion(); break;
        case 'cancel': api.cancel(); break;
        case 'clear': $('#clear-btn').click(); break;
        case 'clear-done': removeItems(items.filter((it) => it.status === 'done' || it.status === 'skipped')); break;
        case 'select-all':
          if (typing) { document.activeElement.select && document.activeElement.select(); break; }
          items.forEach((it) => { it.selected = true; });
          items.forEach(updateRow);
          break;
        case 'pick-format': openAllPicker(); break;
        case 'details': showDetails(null); break;
        case 'history': openHistory(); break;
        case 'help': switchTab('how'); openDialog('#help-dialog'); break;
        case 'tools': showToolsFor(null); break;
        default: break;
      }
    });
    api.onTheme((t) => { settings.theme = t; applyThemeButton(t); });
    api.onAddPaths(addPaths);
    api.onJobUpdate(onJobUpdate);
    api.onHistoryChanged(() => {
      if ($('#history-dialog').open) renderHistory();
    });
    // Tick ETAs once a second while converting.
    setInterval(() => {
      if (!items.some((it) => it.status === 'converting')) return;
      items.filter((it) => it.status === 'converting').forEach(updateRow);
      updateProgress();
    }, 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
