// Archives with the bundled 7-Zip: extract, convert between archive types,
// and compress files.
const fs = require('fs');
const path = require('path');
const { ConvertError } = require('../errors');

const LEVEL = { store: '0', fast: '1', normal: '5', max: '9' };
// Compressed tarballs are made in two steps: tar, then compress the tar.
const OUTER = { tgz: 'gzip', tbz2: 'bzip2', txz: 'xz' };
// 7-Zip prompts for a password on encrypted archives; giving it a dummy one
// makes it fail straight away instead of waiting for input.
const NO_PASSWORD = '-pno-password-given';

function sevenZip(ctx, args, { cwd, from = 0, to = 1 } = {}) {
  return ctx.run(ctx.tools.sevenzip, [...args, '-bsp1', '-bso0', '-bse1', '-y'], {
    cwd,
    onStdout(s) {
      const m = [...s.matchAll(/(\d+)%/g)].pop();
      if (m) ctx.progress(from + (to - from) * (Number(m[1]) / 100));
    },
  });
}

// Removes anything that would land outside `root` (symlinks pointing out of
// the folder), so a malicious archive can't write elsewhere.
function contain(root) {
  const real = fs.realpathSync(root);
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) {
        let target = '';
        try { target = fs.realpathSync(p); } catch {}
        if (!target.startsWith(real + path.sep)) fs.rmSync(p, { force: true });
      } else if (e.isDirectory()) walk(p);
    }
  };
  walk(root);
}

async function extractTo(ctx, input, from, dir, span = [0, 1]) {
  const [a, b] = span;
  try {
    if (OUTER[from]) {
      // .tar.gz -> .tar -> files
      const stage = fs.mkdtempSync(path.join(ctx.work, 'stage-'));
      await sevenZip(ctx, ['x', input, `-o${stage}`, NO_PASSWORD], { from: a, to: a + (b - a) / 2 });
      const inner = fs.readdirSync(stage);
      const tar = inner.find((f) => f.toLowerCase().endsWith('.tar')) || (inner.length === 1 ? inner[0] : null);
      if (tar && isTar(path.join(stage, tar))) {
        await sevenZip(ctx, ['x', path.join(stage, tar), `-o${dir}`], { from: a + (b - a) / 2, to: b });
      } else {
        // A plain .gz/.bz2/.xz of a single file.
        for (const f of inner) fs.renameSync(path.join(stage, f), path.join(dir, f));
      }
    } else {
      await sevenZip(ctx, ['x', input, `-o${dir}`, NO_PASSWORD], { from: a, to: b });
    }
  } catch (e) {
    if (/Wrong password|encrypted/i.test(e.detail || '')) {
      throw new ConvertError('This archive is password-protected.', 'Extract it with the password in another program first.', e.detail);
    }
    throw e;
  }
  contain(dir);
}

function isTar(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(262);
    fs.readSync(fd, buf, 0, 262, 0);
    fs.closeSync(fd);
    return buf.toString('latin1', 257, 262) === 'ustar' || file.toLowerCase().endsWith('.tar');
  } catch {
    return false;
  }
}

// Packs `items` (absolute paths) into ctx.output as ctx.to.
async function pack(ctx, items, { cwd, span = [0, 1] } = {}) {
  const level = `-mx=${LEVEL[ctx.options.compression] || '5'}`;
  const [a, b] = span;
  if (OUTER[ctx.to]) {
    const tar = path.join(ctx.work, `${ctx.name}.tar`);
    await sevenZip(ctx, ['a', '-ttar', tar, ...items], { cwd, from: a, to: a + (b - a) / 2 });
    await sevenZip(ctx, ['a', `-t${OUTER[ctx.to]}`, level, ctx.output, tar], { from: a + (b - a) / 2, to: b });
    fs.rmSync(tar, { force: true });
    return;
  }
  const type = { zip: 'zip', '7z': '7z', tar: 'tar' }[ctx.to];
  const args = ['a', `-t${type}`, ctx.output, ...items];
  if (type !== 'tar') args.splice(2, 0, level);
  if (type === 'zip') args.splice(2, 0, '-mcu=on'); // UTF-8 file names
  await sevenZip(ctx, args, { cwd, from: a, to: b });
}

// Archive -> folder.
async function extract(ctx) {
  const dir = ctx.folder(ctx.name);
  await extractTo(ctx, ctx.input, ctx.from, dir);
  if (!fs.readdirSync(dir).length) ctx.note('The archive is empty.');
  return dir;
}

// Archive -> another archive type.
async function repack(ctx) {
  const dir = fs.mkdtempSync(path.join(ctx.work, 'x-'));
  await extractTo(ctx, ctx.input, ctx.from, dir, [0, 0.5]);
  const items = fs.readdirSync(dir);
  if (!items.length) throw new ConvertError('The archive is empty.');
  await pack(ctx, items, { cwd: dir, span: [0.5, 1] });
}

// Any file (or several, when combining) -> archive.
async function compress(ctx) {
  const inputs = ctx.inputs || [ctx.input];
  // Put files in a staging folder so the archive holds bare names, and so
  // two files with the same name from different folders don't collide.
  const stage = fs.mkdtempSync(path.join(ctx.work, 'pack-'));
  const names = [];
  const used = new Set();
  for (const file of inputs) {
    let name = path.basename(file);
    const ext = path.extname(name);
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${path.basename(file, ext)} (${i})${ext}`;
    used.add(name.toLowerCase());
    const dest = path.join(stage, name);
    try { fs.linkSync(file, dest); } catch { fs.copyFileSync(file, dest); }
    names.push(name);
  }
  await pack(ctx, names, { cwd: stage });
}

module.exports = { extract, repack, compress };
