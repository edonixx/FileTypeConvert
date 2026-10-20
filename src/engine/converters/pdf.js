// PDF tools: render pages to images and extract text (MuPDF, compiled to
// WebAssembly so nothing needs installing), split and merge (pdf-lib).
const fs = require('fs');
const path = require('path');
const { ConvertError } = require('../errors');

let mupdfPromise = null;
function mupdf() {
  // MuPDF is an ES module with top-level await, so it can't be require()d.
  if (!mupdfPromise) mupdfPromise = import('mupdf');
  return mupdfPromise;
}

const tick = () => new Promise((r) => setImmediate(r));

async function open(file) {
  const m = await mupdf();
  let doc;
  try {
    doc = m.Document.openDocument(fs.readFileSync(file), 'application/pdf');
  } catch (e) {
    const err = new Error('cannot open document: the PDF looks damaged');
    err.detail = String(e && e.message);
    throw err;
  }
  if (doc.needsPassword()) {
    throw new ConvertError('This PDF is password-protected.', 'Open it in a PDF reader, save a copy without the password, then try again.');
  }
  return { m, doc };
}

// Every page as an image. One page -> one file; several pages -> a folder.
async function toImages(ctx, input = ctx.input) {
  const { m, doc } = await open(input);
  const image = require('./image');
  const sharp = image.sharp();
  const pages = doc.countPages();
  if (!pages) throw new ConvertError('This PDF has no pages.');
  const ext = ctx.to;
  const dir = pages > 1 ? ctx.folder(`${ctx.name} pages`) : null;
  const digits = String(pages).length < 3 ? 3 : String(pages).length;
  for (let i = 0; i < pages; i++) {
    ctx.checkCancelled();
    const page = doc.loadPage(i);
    const [x0, y0, x1, y1] = page.getBounds();
    let scale = (Number(ctx.options.renderDpi) || 150) / 72;
    // Keep huge pages (posters, maps) under ~80 megapixels.
    const px = (x1 - x0) * (y1 - y0) * scale * scale;
    if (px > 80e6) scale *= Math.sqrt(80e6 / px);
    const alpha = ext === 'png' || ext === 'webp';
    const pix = page.toPixmap(m.Matrix.scale(scale, scale), m.ColorSpace.DeviceRGB, alpha, true);
    // Hand the raw pixels straight to sharp rather than PNG-encoding them
    // in MuPDF only to decode them again.
    const width = pix.getWidth();
    const height = pix.getHeight();
    const channels = pix.getNumberOfComponents(); // includes alpha
    const raw = pix.getStride() === width * channels
      ? sharp(Buffer.from(pix.getPixels()), { raw: { width, height, channels } })
      : sharp(Buffer.from(pix.asPNG()));
    pix.destroy();
    page.destroy();
    const out = dir ? path.join(dir, `${ctx.name} - page ${String(i + 1).padStart(digits, '0')}.${ext}`) : ctx.output;
    await image.encode(raw, ext, { ...ctx.options, background: '#ffffff' }, out);
    ctx.progress((i + 1) / pages);
    await tick(); // let cancel requests through between pages
  }
  doc.destroy();
  return dir || ctx.output;
}

async function toText(ctx) {
  const { doc } = await open(ctx.input);
  const pages = doc.countPages();
  const parts = [];
  for (let i = 0; i < pages; i++) {
    ctx.checkCancelled();
    const page = doc.loadPage(i);
    const st = page.toStructuredText('preserve-whitespace');
    parts.push(st.asText().replace(/\s+$/, ''));
    st.destroy();
    page.destroy();
    ctx.progress((i + 1) / pages);
    if (i % 10 === 9) await tick();
  }
  doc.destroy();
  const text = parts.join('\n\n\f');
  if (!text.replace(/\f/g, '').trim()) {
    throw new ConvertError('No text was found in this PDF.',
      "It's probably scanned pages (pictures of text). Text extraction needs a PDF with selectable text; try PDF to PNG instead, or an OCR tool.");
  }
  fs.writeFileSync(ctx.output, text);
}

async function loadPdfLib(file) {
  const { PDFDocument } = require('pdf-lib');
  try {
    return await PDFDocument.load(fs.readFileSync(file), { updateMetadata: false });
  } catch (e) {
    if (/encrypt/i.test(e.message)) {
      throw new ConvertError('This PDF is password-protected.', 'Open it in a PDF reader, save a copy without the password, then try again.');
    }
    const err = new Error('cannot open document: the PDF looks damaged');
    err.detail = e.message;
    throw err;
  }
}

async function split(ctx) {
  const { PDFDocument } = require('pdf-lib');
  const src = await loadPdfLib(ctx.input);
  const n = src.getPageCount();
  const dir = ctx.folder(`${ctx.name} pages`);
  const digits = Math.max(3, String(n).length);
  for (let i = 0; i < n; i++) {
    ctx.checkCancelled();
    const doc = await PDFDocument.create();
    const [page] = await doc.copyPages(src, [i]);
    doc.addPage(page);
    fs.writeFileSync(path.join(dir, `${ctx.name} - page ${String(i + 1).padStart(digits, '0')}.pdf`), await doc.save());
    ctx.progress((i + 1) / n);
  }
  return dir;
}

async function merge(files, output, onProgress = () => {}) {
  const { PDFDocument } = require('pdf-lib');
  const out = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const src = await loadPdfLib(files[i]);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
    onProgress((i + 1) / files.length);
  }
  fs.writeFileSync(output, await out.save());
}

// PDF -> PDF: re-save with compressed object streams. Often makes the file
// smaller and repairs minor structural problems.
async function resave(ctx) {
  const doc = await loadPdfLib(ctx.input);
  fs.writeFileSync(ctx.output, await doc.save({ useObjectStreams: true }));
}

module.exports = { toImages, toText, split, merge, resave };
