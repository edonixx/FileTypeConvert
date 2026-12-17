// The conversion engine's entry point. Validates a job, picks a converter
// from the registry, runs it in a scratch folder and moves the result into
// place. Originals are never modified: output always goes to a new file,
// and "overwrite" never replaces the input itself.
const fs = require('fs');
const path = require('path');
const { FORMATS, target, baseName } = require('./formats');
const { detectDeep } = require('./detect');
const registry = require('./registry');
const { ConvertError, CancelledError } = require('./errors');
const { TOOL_INFO } = require('./tools');
const { run } = require('./run');
const options = require('./options');

// Most file systems allow 255 bytes per name; leave room for " (12)" and
// the extension.
const MAX_BASE_BYTES = 200;

function truncateBytes(s, max) {
  if (Buffer.byteLength(s) <= max) return s;
  let out = '';
  for (const ch of s) {
    if (Buffer.byteLength(out + ch) > max - 1) break;
    out += ch;
  }
  return `${out.trimEnd()}…`;
}

function exists(p) {
  try { fs.lstatSync(p); return true; } catch { return false; }
}

// "photo.jpg" -> "photo (1).jpg" -> "photo (2).jpg" ...
function freeName(dir, name, isDir) {
  const ext = isDir ? '' : path.extname(name);
  const stem = isDir ? name : name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 1; exists(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`);
  return candidate;
}

function samePath(a, b) {
  const norm = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
}

function missingToolsError(missing) {
  const names = missing.map((t) => (TOOL_INFO[t] || { name: t }).name);
  const first = TOOL_INFO[missing.find((t) => t !== 'electron')] || null;
  return new ConvertError(
    `This conversion needs ${names.join(' and ')}, which ${names.length > 1 ? "aren't" : "isn't"} installed.`,
    first ? first.install : 'This conversion is only available in the desktop app.',
  );
}

function checkInput(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch {
    throw new ConvertError('The file could not be found.', 'It may have been moved, renamed or deleted. Remove it from the list and add it again.');
  }
  if (st.isDirectory()) throw new ConvertError('This is a folder, not a file.');
  if (st.size === 0) throw new ConvertError('This file is empty (0 bytes).', 'There is nothing to convert. Check you picked the right file.');
  try {
    fs.accessSync(file, fs.constants.R_OK);
  } catch {
    throw new ConvertError("The app isn't allowed to read this file.", 'Check the file\'s permissions, or copy it somewhere else (e.g. your Documents folder) and try again.');
  }
  return st;
}

// Creates the scratch folder inside the destination, so the final move is a
// quick rename on the same disk, and a read-only destination fails early.
function makeWorkDir(dest) {
  try {
    fs.mkdirSync(dest, { recursive: true });
    return fs.mkdtempSync(path.join(dest, '.converting-'));
  } catch (e) {
    if (/EACCES|EPERM|EROFS/.test(e.code)) {
      throw new ConvertError("Can't save to this folder: it's read-only or you don't have permission.",
        'Choose a different output folder under "Save to" (for example your Documents folder).', e.message);
    }
    if (e.code === 'ENOSPC') throw new ConvertError('The disk is full.', 'Free up some space or choose a different output folder.');
    throw e;
  }
}

function moveInto(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.cpSync(src, dest, { recursive: true });
    fs.rmSync(src, { recursive: true, force: true });
  }
}

/**
 * Places `produced` (a file or folder in the scratch folder) into `dest`
 * according to the conflict policy. Returns the final path.
 */
function place(produced, dest, conflict, inputs) {
  const isDir = fs.statSync(produced).isDirectory();
  const name = path.basename(produced);
  let final = path.join(dest, name);
  const clashesWithInput = inputs.some((i) => samePath(i, final));
  if (exists(final)) {
    // Folders are never overwritten (that could delete unrelated files),
    // and neither is the original input.
    if (conflict === 'overwrite' && !isDir && !clashesWithInput) {
      fs.rmSync(final, { force: true });
    } else {
      final = freeName(dest, name, isDir);
    }
  }
  moveInto(produced, final);
  return final;
}

function expectedName(name, to) {
  const t = target(to);
  if (t.output === 'folder') return null;
  return t.ext ? `${name}.${t.ext}` : null;
}

// Combining into an archive: any files can go in, so use the generic
// "compress" route regardless of the first file's type.
function archivePlan(info, to, tools) {
  const routes = registry.routesFor(null, to);
  const route = routes.find((r) => !r.needs.some((t) => !tools[t]));
  if (!route) throw missingToolsError(routes[0] ? routes[0].needs : ['sevenzip']);
  return { info, route };
}

/**
 * Converts one file (or, with job.inputs, combines several into one).
 *
 * job: { input | inputs, to, outDir?, options?, conflict?: 'rename'|'skip'|'overwrite' }
 * env: { tools, signal?, onProgress?, onNote?, host?, log? }
 * Returns { status: 'done'|'skipped', output, notes }.
 */
async function convert(job, env) {
  const inputs = job.inputs && job.inputs.length ? job.inputs : [job.input];
  const combine = inputs.length > 1;
  const to = job.to;
  if (!target(to)) throw new ConvertError(`Unknown output format "${to}".`);
  const conflict = job.conflict || 'rename';
  const signal = env.signal;
  const notes = [];
  const tools = env.tools || {};
  const onProgress = env.onProgress || (() => {});
  const log = env.log || (() => {});

  const infos = await Promise.all(inputs.map(async (file) => {
    checkInput(file);
    const d = await detectDeep(file, tools.ffmpeg);
    // Packing it into an archive is fine; only its content can't be read.
    if (d.unsupported && !registry.routesFor(null, to).length) throw new ConvertError(d.unsupported.message, d.unsupported.hint);
    return { file, ...d };
  }));

  const dest = job.outDir || path.dirname(inputs[0]);
  const rawName = combine ? (job.name || `${baseName(inputs[0])} (combined)`) : baseName(inputs[0]);
  const name = truncateBytes(rawName.replace(/[\\/]/g, '_') || 'file', MAX_BASE_BYTES);

  // Skip early if the output already exists and the user asked to skip.
  const expected = expectedName(name, to);
  if (conflict === 'skip' && expected && exists(path.join(dest, expected))) {
    return { status: 'skipped', output: path.join(dest, expected), notes: ['A file with this name already exists.'] };
  }

  // Check every input can be converted before doing any work.
  const plans = combine && to !== 'pdf' ? [archivePlan(infos[0], to, tools)] : infos.map((info) => {
    if (combine && info.format === to) return { info, route: null };
    if (!info.format && !registry.routesFor(null, to).length) {
      throw new ConvertError("This file type isn't supported.", 'The app couldn\'t recognise this file from its name or content.');
    }
    const { route, missing } = registry.pick(info.format, to, tools);
    if (!route) {
      if (missing.length) throw missingToolsError(missing);
      const fromLabel = info.format ? FORMATS[info.format].label : 'this type of file';
      throw new ConvertError(`${fromLabel} files can't be converted to ${target(to).label}.`, 'Pick one of the formats offered in the list.');
    }
    return { info, route };
  });

  const work = makeWorkDir(dest);
  const ctx = (info, route, step = [0, 1]) => ({
    input: info.file,
    inputs: combine && to !== 'pdf' ? inputs : undefined,
    from: info.format,
    // The input's name doesn't match its content (a ".dvr" that is an MP4):
    // the same format as output just gives it the right name.
    renamed: Boolean(info.renamed),
    to,
    name,
    work,
    output: path.join(work, `${name}.${target(to).ext || 'out'}`),
    options: options.resolve(job.options),
    tools,
    signal,
    progress: (f) => onProgress(step[0] + (step[1] - step[0]) * Math.max(0, Math.min(1, f))),
    note: (msg) => { if (!notes.includes(msg)) notes.push(msg); if (env.onNote) env.onNote(msg); },
    log,
    host: (op, args) => {
      if (!env.host) throw new ConvertError('This conversion is only available in the desktop app.');
      return env.host(op, args);
    },
    run: (bin, args, opts = {}) => {
      if (!bin) throw new ConvertError('A required program is missing.');
      log(`$ ${path.basename(bin)} ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`);
      return run(bin, args, { ...opts, signal });
    },
    folder: (folderName) => {
      const dir = path.join(work, truncateBytes(folderName.replace(/[\\/]/g, '_'), MAX_BASE_BYTES));
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    },
    checkCancelled: () => { if (signal && signal.aborted) throw new CancelledError(); },
  });

  try {
    let produced;
    if (combine && to === 'pdf') {
      // Convert each input to a one-file PDF, then merge them in order.
      const parts = [];
      for (let i = 0; i < plans.length; i++) {
        const { info, route } = plans[i];
        const step = [i / (plans.length + 1), (i + 1) / (plans.length + 1)];
        if (!route) { parts.push(info.file); continue; }
        const c = ctx(info, route, step);
        c.output = path.join(work, `part-${i}.pdf`);
        const out = (await route.run(c)) || c.output;
        parts.push(out);
      }
      produced = path.join(work, `${name}.pdf`);
      await require('./converters/pdf').merge(parts, produced, (f) => onProgress((plans.length + f) / (plans.length + 1)));
    } else {
      const { info, route } = plans[0];
      const c = ctx(info, route);
      produced = (await route.run(c)) || c.output;
    }
    if (signal && signal.aborted) throw new CancelledError();
    if (!exists(produced)) throw new ConvertError('The conversion finished but no file was produced.', 'Try a different output format.');
    const st = fs.statSync(produced);
    if (st.isFile() && st.size === 0) throw new ConvertError('The conversion produced an empty file.', 'The input may be damaged or empty inside. Try a different format.');
    const output = place(produced, dest, conflict, inputs);
    onProgress(1);
    return { status: 'done', output, notes };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { convert, freeName, truncateBytes, place };
