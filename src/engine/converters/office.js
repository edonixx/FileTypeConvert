// Conversions through LibreOffice running headless.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ConvertError } = require('../errors');

// Output filters where LibreOffice's default for the extension isn't right.
const FILTERS = {
  csv: 'csv:Text - txt - csv (StarCalc):44,34,76,1',
  txt: 'txt:Text (encoded):UTF8',
  doc: 'doc:MS Word 97',
  xls: 'xls:MS Excel 97',
  ppt: 'ppt:MS PowerPoint 97',
  html: 'html:XHTML Writer File:UTF8',
};
const CALC_HTML = 'html:XHTML Calc File:UTF8';

const TEN_MINUTES = 10 * 60 * 1000;

/**
 * Converts `input` to `ext` and returns the produced file's path (inside
 * ctx.work). `infilter` forces an import filter, e.g. PDF into Writer.
 */
async function soffice(ctx, input, ext, { infilter, calc } = {}) {
  const outDir = fs.mkdtempSync(path.join(ctx.work, 'lo-'));
  // A private profile lets this run even while LibreOffice is open, and
  // avoids first-run dialogs.
  const profile = pathToFileURL(path.join(ctx.work, 'lo-profile')).href;
  const args = [`-env:UserInstallation=${profile}`, '--headless', '--norestore', '--nolockcheck'];
  if (infilter) args.push(`--infilter=${infilter}`);
  const filter = calc && ext === 'html' ? CALC_HTML : FILTERS[ext] || ext;
  args.push('--convert-to', filter, '--outdir', outDir, input);
  await ctx.run(ctx.tools.soffice, args, { timeout: TEN_MINUTES });
  const produced = fs.readdirSync(outDir).find((f) => f.toLowerCase().endsWith(`.${ext}`));
  if (!produced) {
    throw new ConvertError("LibreOffice couldn't convert this file.", 'The file may be damaged, or use features LibreOffice doesn\'t support. Try opening and re-saving it.');
  }
  return path.join(outDir, produced);
}

async function convert(ctx) {
  const calc = ['xlsx', 'xls', 'ods', 'csv', 'tsv'].includes(ctx.from);
  const infilter = ctx.from === 'pdf' ? 'writer_pdf_import' : undefined;
  if (ctx.from === 'pdf') ctx.note('PDF to Word keeps the text but the layout may not match exactly.');
  const produced = await soffice(ctx, ctx.input, ctx.to, { infilter, calc });
  fs.renameSync(produced, ctx.output);
}

// Slides (or any office file) -> one image per page, via PDF.
async function toImages(ctx) {
  const pdf = await soffice(ctx, ctx.input, 'pdf');
  ctx.progress(0.5);
  const sub = { ...ctx, progress: (f) => ctx.progress(0.5 + f / 2) };
  return require('./pdf').toImages(sub, pdf);
}

module.exports = { convert, toImages, soffice };
