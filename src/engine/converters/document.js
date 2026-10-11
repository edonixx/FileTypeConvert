// Document conversions: Pandoc for text formats, a Markdown renderer and
// the app's built-in Chromium (via the host) for PDF output.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { ConvertError } = require('../errors');
const office = require('./office');

const PANDOC_READ = {
  md: 'markdown', html: 'html', docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub',
  tex: 'latex', rst: 'rst', org: 'org',
};
const PANDOC_WRITE = {
  md: 'gfm', html: 'html', txt: 'plain', docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub', tex: 'latex', rst: 'rst', org: 'org',
};

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Clean, readable defaults for generated HTML and PDFs.
const STYLE = `
body{font:16px/1.6 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1d1d1f;max-width:46em;margin:2em auto;padding:0 1em}
h1,h2,h3{line-height:1.25}h1{font-size:2em}h2{font-size:1.5em;border-bottom:1px solid #ddd;padding-bottom:.2em}
code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.9em;background:#f4f4f6;border-radius:4px}
code{padding:.1em .3em}pre{padding:.8em 1em;overflow:auto;white-space:pre-wrap}pre code{padding:0;background:none}
table{border-collapse:collapse;margin:1em 0}th,td{border:1px solid #ccc;padding:.35em .7em;text-align:left}th{background:#f4f4f6}
blockquote{margin:1em 0;padding:0 1em;color:#555;border-left:4px solid #ddd}img{max-width:100%}
@media print{body{margin:0;max-width:none}a{color:inherit}}
`;

function page(title, body, baseDir) {
  const base = baseDir ? `<base href="${escapeHtml(pathToFileURL(baseDir + path.sep).href)}">` : '';
  return `<!doctype html><html><head><meta charset="utf-8">${base}<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body>\n${body}\n</body></html>\n`;
}

// Plain text -> HTML: paragraphs split on blank lines, single newlines kept.
function textToHtmlBody(text) {
  return text.replace(/^﻿/, '').split(/\r?\n\s*\r?\n/)
    .map((p) => `<p>${escapeHtml(p).replace(/\r?\n/g, '<br>\n')}</p>`).join('\n');
}

async function pandoc(ctx, input, output, from, to) {
  if (!ctx.tools.pandoc) throw new ConvertError('Pandoc is needed for this conversion.');
  let src = input;
  let reader = PANDOC_READ[from];
  if (from === 'txt') {
    // Pandoc has no plain-text reader; going through HTML stops characters
    // like * and # being read as formatting.
    src = path.join(ctx.work, 'text.html');
    fs.writeFileSync(src, page(ctx.name, textToHtmlBody(fs.readFileSync(input, 'utf8'))));
    reader = 'html';
  }
  const args = ['-f', reader, '-t', PANDOC_WRITE[to], '-o', output];
  if (['html', 'rtf', 'epub', 'tex', 'odt', 'docx'].includes(to)) args.push('--standalone');
  if (to === 'html') args.push('--embed-resources', '--metadata', `pagetitle=${ctx.name}`, '--css', writeCss(ctx));
  if (to === 'epub') args.push('--metadata', `title=${ctx.name}`);
  if (to === 'txt') args.push('--wrap=none');
  args.push(src);
  await ctx.run(ctx.tools.pandoc, args, { cwd: path.dirname(input), timeout: 5 * 60 * 1000 });
}

function writeCss(ctx) {
  const css = path.join(ctx.work, 'style.css');
  if (!fs.existsSync(css)) fs.writeFileSync(css, STYLE);
  return css;
}

async function viaPandoc(ctx) {
  await pandoc(ctx, ctx.input, ctx.output, ctx.from, ctx.to);
}

async function markdownToHtml(input) {
  const { marked } = require('marked');
  return marked.parse(fs.readFileSync(input, 'utf8').replace(/^﻿/, ''), { gfm: true });
}

// Markdown or text -> HTML without Pandoc.
async function toHtml(ctx) {
  const text = fs.readFileSync(ctx.input, 'utf8');
  const body = ctx.from === 'md' ? await markdownToHtml(ctx.input) : textToHtmlBody(text);
  fs.writeFileSync(ctx.output, page(ctx.name, body));
}

// Builds an HTML file for printing to PDF, keeping relative images working.
async function printableHtml(ctx) {
  const dir = path.dirname(ctx.input);
  if (ctx.from === 'html') return ctx.input;
  let body;
  if (ctx.from === 'md' && !ctx.tools.pandoc) body = await markdownToHtml(ctx.input);
  else if (ctx.from === 'txt') body = textToHtmlBody(fs.readFileSync(ctx.input, 'utf8'));
  else {
    const frag = path.join(ctx.work, 'body.html');
    await ctx.run(ctx.tools.pandoc, ['-f', PANDOC_READ[ctx.from], '-t', 'html', '--extract-media', path.join(ctx.work, 'media'), '-o', frag, ctx.input], { cwd: dir });
    body = fs.readFileSync(frag, 'utf8');
  }
  const html = path.join(ctx.work, 'print.html');
  fs.writeFileSync(html, page(ctx.name, body, dir));
  return html;
}

// HTML / Markdown / text (and, with Pandoc, other documents) -> PDF using
// the app's built-in browser engine.
async function toPdfViaBrowser(ctx) {
  const html = await printableHtml(ctx);
  ctx.progress(0.4);
  await ctx.host('printToPdf', { html, output: ctx.output, pageSize: ctx.options.paperSize || 'A4' });
}

// Fallback for PDF output without the built-in browser (e.g. the command
// line): Pandoc -> DOCX -> LibreOffice -> PDF.
async function toPdfViaOffice(ctx) {
  let src = ctx.input;
  if (!['docx', 'odt', 'rtf', 'doc', 'html'].includes(ctx.from)) {
    src = path.join(ctx.work, `${ctx.name}.docx`);
    await pandoc(ctx, ctx.input, src, ctx.from, 'docx');
  }
  const produced = await office.soffice(ctx, src, 'pdf');
  fs.renameSync(produced, ctx.output);
}

module.exports = { viaPandoc, toHtml, toPdfViaBrowser, toPdfViaOffice, page, textToHtmlBody, STYLE };
