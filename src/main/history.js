// A record of past conversions, kept as JSON in the app's data folder, so
// people can see what they've already converted, open it again, or redo it.
//
// Files are recognised by a fingerprint of their size and first and last
// 64 KB, so a file that was renamed or moved still matches, without reading
// whole videos to hash them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIMIT = 5000; // oldest entries are dropped beyond this
const CHUNK = 64 * 1024;

async function fingerprint(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const hash = crypto.createHash('sha1').update(String(size));
    const head = Buffer.alloc(Math.min(CHUNK, size));
    await fh.read(head, 0, head.length, 0);
    hash.update(head);
    if (size > CHUNK) {
      const tail = Buffer.alloc(Math.min(CHUNK, size - CHUNK));
      await fh.read(tail, 0, tail.length, size - tail.length);
      hash.update(tail);
    }
    return hash.digest('hex').slice(0, 20);
  } finally {
    await fh.close();
  }
}

const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };

class History {
  constructor(dir, { limit = LIMIT } = {}) {
    this.file = path.join(dir, 'history.json');
    this.limit = limit;
    this.entries = null; // oldest first; loaded on first use
    this.prints = new Map(); // "path|size|mtime" -> fingerprint
    this.timer = null;
  }

  load() {
    if (this.entries) return this.entries;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.entries = Array.isArray(data.entries) ? data.entries.filter((e) => e && e.id && Array.isArray(e.inputs)) : [];
    } catch {
      this.entries = []; // missing or unreadable: start empty
    }
    return this.entries;
  }

  // Cached by path, size and modification time, so unchanged files are
  // only read once per session.
  async fingerprintOf(file) {
    try {
      const st = await fs.promises.stat(file);
      if (!st.isFile()) return null;
      const key = `${file}|${st.size}|${st.mtimeMs}`;
      if (!this.prints.has(key)) this.prints.set(key, await fingerprint(file));
      return this.prints.get(key);
    } catch {
      return null;
    }
  }

  /**
   * Records a finished job.
   * @param {object} e { inputs: string[], from, fromLabel, category, to, toLabel, status, output?, error?, notes?, startedAt?, finishedAt? }
   *   or, for a download, { link: { url, title, quality }, ...the same } instead of inputs
   */
  async add(e) {
    // Downloads have a web link instead of an input file.
    const inputs = e.link ? [{ path: e.link.url, name: e.link.title || e.link.url, size: null, fp: null }] : await Promise.all(e.inputs.map(async (file) => {
      let size = null;
      try { size = fs.statSync(file).size; } catch {}
      return { path: file, name: path.basename(file), size, fp: await this.fingerprintOf(file) };
    }));
    let outputSize = null;
    if (e.output) try { const st = fs.statSync(e.output); outputSize = st.isFile() ? st.size : null; } catch {}
    const entry = {
      id: crypto.randomUUID(),
      time: e.finishedAt || Date.now(),
      took: e.startedAt ? Math.max(0, (e.finishedAt || Date.now()) - e.startedAt) : null,
      status: e.status,
      inputs,
      from: e.from || null,
      fromLabel: e.fromLabel || '',
      category: e.category || null,
      to: e.to,
      toLabel: e.toLabel || e.to,
      output: e.output || null,
      outputSize,
      error: e.error || null,
      notes: e.notes && e.notes.length ? e.notes : undefined,
      source: e.link ? 'link' : undefined,
      quality: e.link && e.link.quality ? String(e.link.quality) : undefined,
    };
    const list = this.load();
    list.push(entry);
    if (list.length > this.limit) list.splice(0, list.length - this.limit);
    this.saveSoon();
    return entry;
  }

  // Newest first. `query` matches file names, paths and format names.
  list({ query = '', status = 'all', offset = 0, limit = 100 } = {}) {
    const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    const all = this.load();
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i];
      if (status !== 'all' && e.status !== status) continue;
      if (words.length) {
        const hay = `${e.inputs.map((x) => x.path).join(' ')} ${e.output || ''} ${e.fromLabel} ${e.toLabel} ${e.from || ''} ${e.to}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) continue;
      }
      matches.push(e);
    }
    const page = matches.slice(offset, offset + limit).map((e) => ({ ...e, outputExists: Boolean(e.output) && exists(e.output) }));
    return { total: all.length, matched: matches.length, entries: page };
  }

  /**
   * Earlier successful conversions of these files (by content), newest
   * first, for the "already converted" hints.
   * @returns {Promise<Record<string, Array<{id, to, toLabel, time, output, outputExists}>>>}
   */
  async matches(files) {
    const done = this.load().filter((e) => e.status === 'done' && e.inputs.length === 1);
    const out = {};
    if (!done.length) return out;
    const byPrint = new Map();
    for (let i = done.length - 1; i >= 0; i--) {
      const fp = done[i].inputs[0].fp;
      if (!fp) continue;
      if (!byPrint.has(fp)) byPrint.set(fp, []);
      byPrint.get(fp).push(done[i]);
    }
    for (const file of files) {
      const fp = await this.fingerprintOf(file);
      const hits = fp ? byPrint.get(fp) : null;
      if (!hits) continue;
      const seen = new Set();
      out[file] = [];
      for (const e of hits) {
        if (seen.has(e.to)) continue; // only the latest per target format
        seen.add(e.to);
        out[file].push({ id: e.id, to: e.to, toLabel: e.toLabel, time: e.time, output: e.output, outputExists: Boolean(e.output) && exists(e.output) });
      }
    }
    return out;
  }

  get(id) {
    return this.load().find((e) => e.id === id) || null;
  }

  remove(ids) {
    const set = new Set(ids);
    this.entries = this.load().filter((e) => !set.has(e.id));
    this.saveSoon();
  }

  clear() {
    this.entries = [];
    this.save();
  }

  saveSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 500);
  }

  // Write to a temp file then rename, so a crash can't leave half a file.
  save() {
    clearTimeout(this.timer);
    if (!this.entries) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: this.entries }));
      fs.renameSync(tmp, this.file);
    } catch {
      // Not fatal: the history just won't persist this time.
    }
  }
}

module.exports = { History, fingerprint };
