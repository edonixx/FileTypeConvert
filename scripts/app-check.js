// Starts the real app (from source, or an installed copy), converts a set of
// sample files through its window the way a person would, checks every
// output, and takes screenshots. Used by CI to check the packaged macOS app.
//
//   node scripts/app-check.js                                   # from source
//   node scripts/app-check.js "/Applications/File Converter.app/Contents/MacOS/File Converter"
//
// Options: --screens <dir> (where screenshots go, default scripts/out/screens)
//          --expect <tools> (comma-separated tools that must be found, e.g. ffmpeg,sevenzip,ytdlp,deno)
// Needs Playwright: `npm i --no-save playwright-core`.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { findOnSystem } = require('../src/engine/tools');

let electron;
try { ({ _electron: electron } = require('playwright-core')); } catch { ({ _electron: electron } = require('playwright')); }

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const screens = path.resolve(opt('--screens', path.join(__dirname, 'out', 'screens')));
const expect = opt('--expect', '').split(',').filter(Boolean);
const executable = args[0];

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-check-'));
const IN = path.join(WORK, 'Sample files');

// [input name, target format id, check of the output's first bytes]
const CASES = [
  ['photo.png', 'jpg', (b) => b[0] === 0xff && b[1] === 0xd8],
  ['iphone.heic', 'png', (b) => b.subarray(1, 4).toString() === 'PNG'],
  ['song.wav', 'mp3', (b) => b.subarray(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)],
  ['clip.mp4', 'gif', (b) => b.subarray(0, 3).toString() === 'GIF'],
  ['notes.md', 'pdf', (b) => b.subarray(0, 4).toString() === '%PDF'],
  ['report.pdf', 'png', (b) => b.subarray(1, 4).toString() === 'PNG'],
  ['people.csv', 'xlsx', (b) => b.subarray(0, 2).toString() === 'PK'],
  ['data.json', 'yaml', (b) => b.toString().includes('name: Ann')],
  ['movie.srt', 'vtt', (b) => b.toString().startsWith('WEBVTT')],
];
// Only when the optional programs are installed: [needs, input, target, check]
const zip = (b) => b.subarray(0, 2).toString() === 'PK';
const OPTIONAL = [
  [['pandoc'], 'essay.md', 'docx', zip],
  [['pandoc', 'soffice'], 'letter.docx', 'pdf', (b) => b.subarray(0, 4).toString() === '%PDF'],
  [['pandoc', 'calibre'], 'book.epub', 'mobi', (b) => b.subarray(60, 68).toString() === 'BOOKMOBI'],
];

async function makeSamples(cases) {
  fs.mkdirSync(IN, { recursive: true });
  const f = (n) => path.join(IN, n);
  const sharp = require('sharp');
  const ffmpeg = require('ffmpeg-static');
  const ff = (...a) => execFileSync(ffmpeg, ['-v', 'error', '-y', ...a]);
  await sharp({ create: { width: 640, height: 400, channels: 3, background: '#3a7bd5' } }).png().toFile(f('photo.png'));
  fs.copyFileSync(path.join(ROOT, 'tests', 'fixtures', 'sample.heic'), f('iphone.heic'));
  ff('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', f('song.wav'));
  ff('-f', 'lavfi', '-i', 'testsrc=duration=1:size=320x240:rate=10', '-pix_fmt', 'yuv420p', f('clip.mp4'));
  fs.writeFileSync(f('notes.md'), '# Notes — ünïcødé\n\nSome **bold** text.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 300]);
  page.drawText('Hello from a PDF', { x: 40, y: 150, size: 24, font: await pdf.embedFont(StandardFonts.Helvetica) });
  fs.writeFileSync(f('report.pdf'), await pdf.save());
  fs.writeFileSync(f('people.csv'), 'name,age,city\n"Smith, Jo",42,Paris\nZoë,7,Oslo\n');
  fs.writeFileSync(f('data.json'), JSON.stringify({ users: [{ id: 1, name: 'Ann' }] }));
  fs.writeFileSync(f('movie.srt'), '1\n00:00:01,000 --> 00:00:02,500\nHello world\n');
  fs.copyFileSync(f('notes.md'), f('essay.md'));
  const pandoc = findOnSystem(['pandoc']);
  if (pandoc && cases.some(([n]) => n === 'letter.docx')) execFileSync(pandoc, [f('notes.md'), '-o', f('letter.docx')]);
  if (pandoc && cases.some(([n]) => n === 'book.epub')) execFileSync(pandoc, [f('notes.md'), '-o', f('book.epub'), '--metadata', 'title=Book']);
}

const shot = async (page, name) => {
  fs.mkdirSync(screens, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(screens, `${name}.png`) });
};

(async () => {
  const have = { pandoc: findOnSystem(['pandoc']), soffice: findOnSystem(['soffice', 'libreoffice']), calibre: findOnSystem(['ebook-convert']) };
  for (const [needs, ...c] of OPTIONAL) if (needs.every((t) => have[t])) CASES.push(c);
  await makeSamples(CASES);
  const app = await electron.launch({
    executablePath: executable || require('electron'),
    args: executable ? [] : [ROOT],
    env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
    timeout: 90000,
  });
  const failures = [];
  try {
    const page = await app.firstWindow({ timeout: 90000 });
    await page.waitForSelector('#drop-target', { timeout: 60000 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await page.setViewportSize({ width: 1180, height: 760 }).catch(() => {});

    const info = await app.evaluate(({ app: a }) => ({ version: a.getVersion(), packaged: a.isPackaged, arch: process.arch, platform: process.platform }));
    console.log('App:', info);

    // The downloader tools are found in the background; "Check again" waits for them.
    const { tools } = await page.evaluate(() => window.api.recheckTools());
    console.log('Tools:', tools.map((t) => `${t.key}=${t.installed ? 'yes' : 'no'}`).join(' '));
    for (const key of expect) {
      if (!tools.find((t) => t.key === key && t.installed)) failures.push(`${key} wasn't found`);
    }
    await shot(page, '1-empty');

    // Save next to the originals, then add the files as Finder's "Open With" would.
    await page.click('label:has(input[name="out-mode"][value="source"])');
    await app.evaluate(({ BrowserWindow }, files) => { BrowserWindow.getAllWindows()[0].webContents.send('add-paths', files); },
      CASES.map(([name]) => path.join(IN, name)));
    await page.waitForFunction((n) => document.querySelectorAll('#rows .qrow').length === n, CASES.length, { timeout: 30000 });

    for (const [name, to] of CASES) {
      await page.click(`#rows .qrow .format-btn[aria-label="Output format for ${name}"]`);
      await page.waitForSelector('#picker:not([hidden])');
      const opt = page.locator(`#picker #opt-${to}`);
      if (!(await opt.count()) || (await opt.getAttribute('aria-disabled')) === 'true') {
        failures.push(`${name}: ${to} isn't offered`);
        await page.keyboard.press('Escape');
        continue;
      }
      if (name === 'photo.png') await shot(page, '2-picker');
      await opt.click();
    }
    await shot(page, '3-files');

    await page.click('#convert-btn');
    await page.waitForFunction(() => [...document.querySelectorAll('#rows .qrow')]
      .every((r) => ['done', 'failed', 'skipped', 'cancelled'].includes(r.dataset.status)), null, { timeout: 180000 });
    await shot(page, '4-done');

    const statuses = await page.$$eval('#rows .qrow', (rows) => rows.map((r) => ({ text: r.innerText.replace(/\s+/g, ' '), status: r.dataset.status })));
    for (const [name, to] of CASES) {
      const s = statuses.find((r) => r.text.includes(name));
      if (!s || s.status !== 'done') failures.push(`${name} -> ${to}: ${s ? `${s.status}: ${s.text}` : 'not in the list'}`);
    }
    const made = fs.readdirSync(IN).filter((n) => !CASES.some(([c]) => c === n));
    for (const [name, to, check] of CASES) {
      const base = path.parse(name).name;
      const out = made.find((n) => path.parse(n).name.startsWith(base) && path.extname(n).toLowerCase() === `.${to === 'jpg' ? 'jpg' : to}`);
      if (!out) { failures.push(`${name} -> ${to}: no output file (have: ${made.join(', ')})`); continue; }
      const buf = fs.readFileSync(path.join(IN, out));
      if (!buf.length || !check(buf)) failures.push(`${name} -> ${to}: ${out} doesn't look like a ${to} file`);
      else console.log(`ok   ${name} -> ${out} (${buf.length} bytes)`);
    }

    // The keyboard shortcuts list, and the dark theme.
    await page.click('#help-btn');
    await page.click('[data-tab="keys"]').catch(() => {});
    await shot(page, '5-shortcuts');
    const keys = await page.$eval('#keys-body', (el) => el.innerText);
    if (info.platform === 'darwin' && (keys.includes('Ctrl') || !keys.includes('⌘'))) failures.push('Shortcuts list still shows Ctrl on a Mac');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await shot(page, '6-done-dark');
  } catch (e) {
    failures.push(`check crashed: ${e.stack || e.message}`);
    try { await shot(await app.firstWindow(), 'crash'); } catch {}
  } finally {
    await app.close().catch(() => {});
  }

  fs.rmSync(WORK, { recursive: true, force: true });
  if (failures.length) {
    console.error(`\n${failures.length} problem(s):\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`\nAll ${CASES.length} conversions worked. Screenshots in ${screens}`);
})();
