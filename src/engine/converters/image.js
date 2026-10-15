// Image conversions with sharp (libvips). Formats sharp can't read are
// decoded first: HEIC with libheif (WebAssembly), BMP/ICO with FFmpeg and
// camera RAW files via their embedded full-size JPEG preview.
const fs = require('fs');
const path = require('path');
const { ConvertError } = require('../errors');

let sharpLib = null;
function sharp() {
  if (!sharpLib) {
    sharpLib = require('sharp');
    // Each file is read once, so libvips' cache only holds memory, and its
    // open-file cache can stop Windows users renaming or deleting originals.
    sharpLib.cache(false);
  }
  return sharpLib;
}

// Camera RAW files almost always embed a full-resolution JPEG preview.
// Decoding the raw sensor data itself needs a dedicated library (LibRaw),
// so we use the largest embedded JPEG instead.
function largestEmbeddedJpeg(buf) {
  let best = null;
  let i = 0;
  while ((i = buf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), i)) !== -1) {
    // Walk JPEG segments to find where this image ends (the SOS segment is
    // followed by entropy data that ends at the EOI marker FFD9).
    let p = i + 2;
    let end = -1;
    while (p + 4 <= buf.length && buf[p] === 0xff) {
      const marker = buf[p + 1];
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { p += marker === 0xff ? 1 : 2; continue; }
      const len = buf.readUInt16BE(p + 2);
      if (marker === 0xda) {
        end = buf.indexOf(Buffer.from([0xff, 0xd9]), p + 2 + len);
        break;
      }
      p += 2 + len;
    }
    if (end > i) {
      const size = end + 2 - i;
      if (!best || size > best.length) best = buf.subarray(i, end + 2);
      i = end + 2;
    } else {
      i += 3;
    }
  }
  return best;
}

async function decodeHeic(file) {
  const decode = require('heic-decode');
  const { width, height, data } = await decode({ buffer: fs.readFileSync(file) });
  return sharp()(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } });
}

// Returns a sharp instance for the input, plus whether it's animated.
async function load(ctx) {
  const { from, input, to, options } = ctx;
  const S = sharp();
  const keepAnimation = (from === 'gif' || from === 'webp') && (to === 'gif' || to === 'webp');
  switch (from) {
    case 'heic': return { img: await decodeHeic(input) };
    case 'svg': return { img: S(input, { density: Number(options.renderDpi) || 150 }) };
    case 'bmp':
    case 'ico': {
      // Decode with FFmpeg to PNG. For ICO this picks the largest icon.
      const png = path.join(ctx.work, 'decoded.png');
      await require('./media').runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-y', '-i', input, '-frames:v', '1', png]);
      return { img: S(png) };
    }
    case 'raw': {
      const jpg = largestEmbeddedJpeg(fs.readFileSync(input));
      const meta = jpg ? await S(jpg).metadata().catch(() => null) : null;
      if (meta && Math.max(meta.width, meta.height) >= 640) {
        ctx.note(`Used the ${meta.width}×${meta.height} preview embedded in the RAW file.`);
        return { img: S(jpg) };
      }
      try {
        await S(input).metadata(); // DNG and a few others are readable as TIFF
        return { img: S(input) };
      } catch {
        throw new ConvertError("This RAW file doesn't contain a full-size preview the app can use.",
          "Export it from your camera's software or a photo editor (e.g. as JPG or TIFF) first.");
      }
    }
    default:
      return { img: S(input, { animated: keepAnimation, limitInputPixels: 0x3fff * 0x3fff }), animated: keepAnimation };
  }
}

// Shared processing: orientation, resize, metadata.
function prepare(img, options, animated) {
  if (!animated) img = img.rotate(); // apply EXIF orientation
  const max = Number(options.maxDimension);
  if (max) img = img.resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
  if (options.keepMetadata) img = img.keepMetadata();
  return img;
}

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// ICO files may embed PNGs directly (supported since Windows Vista).
function writeIco(pngs, output) {
  const header = Buffer.alloc(6 + pngs.length * 16);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(size >= 256 ? 0 : size, e); // 0 means 256
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  fs.writeFileSync(output, Buffer.concat([header, ...pngs.map((p) => p.data)]));
}

// 24-bit uncompressed BMP, bottom-up rows padded to 4 bytes.
function writeBmp({ data, info }, output) {
  const { width, height, channels } = info;
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + rowSize * height;
  const buf = Buffer.alloc(size);
  buf.write('BM', 0, 'latin1');
  buf.writeUInt32LE(size, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(rowSize * height, 34);
  buf.writeInt32LE(2835, 38); // 72 DPI
  buf.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const row = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * channels;
      const d = row + x * 3;
      buf[d] = data[s + 2];
      buf[d + 1] = data[s + 1];
      buf[d + 2] = data[s];
    }
  }
  fs.writeFileSync(output, buf);
}

// "Smaller file" spends extra time squeezing bytes; the other presets use
// the fast settings (measured on a 12 MP photo: PNG 2.8x, JPG 6x, WebP 1.3x
// and AVIF 14x faster than the slow ones).
async function encode(img, to, options, output) {
  const q = Math.round(Number(options.imageQuality) || 85);
  const bg = options.background || '#ffffff';
  const small = options.preset === 'small';
  switch (to) {
    case 'png': return img.png(small ? { compressionLevel: 9, adaptiveFiltering: true } : { compressionLevel: 6 }).toFile(output);
    case 'jpg': return img.flatten({ background: bg }).jpeg(small ? { quality: q, mozjpeg: true } : { quality: q, optimiseCoding: true }).toFile(output);
    case 'webp': return img.webp({ quality: q, effort: small ? 5 : 4 }).toFile(output);
    case 'avif': return img.avif({ quality: Math.max(1, q - 25), effort: small ? 3 : 2 }).toFile(output);
    case 'tiff': return img.tiff({ compression: 'lzw' }).toFile(output);
    case 'gif': return img.gif({ effort: 8, dither: 0.8 }).toFile(output);
    case 'bmp': return writeBmp(await img.flatten({ background: bg }).removeAlpha().raw().toBuffer({ resolveWithObject: true }), output);
    case 'ico': {
      const src = await img.png().toBuffer();
      const { width, height } = await sharp()(src).metadata();
      const sizes = ICO_SIZES.filter((s) => s <= Math.max(width, height, 16));
      const pngs = await Promise.all(sizes.map(async (size) => ({
        size,
        data: await sharp()(src).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer(),
      })));
      return writeIco(pngs, output);
    }
    default:
      throw new ConvertError(`Can't save images as ${to.toUpperCase()}.`);
  }
}

async function convert(ctx) {
  const { img, animated } = await load(ctx);
  ctx.progress(0.3);
  await encode(prepare(img, ctx.options, animated), ctx.to, ctx.options, ctx.output);
}

const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };

// One image -> a one-page PDF. Combining several files into one PDF is done
// by the engine, which merges single-page PDFs.
async function toPdf(ctx) {
  const { PDFDocument } = require('pdf-lib');
  const { img } = await load(ctx);
  const o = ctx.options;
  const { data, info } = await prepare(img, o, false)
    .flatten({ background: o.background || '#ffffff' })
    .jpeg({ quality: Math.max(80, Number(o.imageQuality) || 85) })
    .toBuffer({ resolveWithObject: true });
  const doc = await PDFDocument.create();
  const jpg = await doc.embedJpg(data);
  // "Same as image": 96 pixels per inch, so a screenshot prints at its on-screen size.
  const imgW = (info.width * 72) / 96;
  const imgH = (info.height * 72) / 96;
  let pageW = imgW;
  let pageH = imgH;
  if (PAGE_SIZES[o.pdfPageSize]) {
    [pageW, pageH] = PAGE_SIZES[o.pdfPageSize];
    if (imgW > imgH) [pageW, pageH] = [pageH, pageW]; // landscape for wide images
  }
  const margin = PAGE_SIZES[o.pdfPageSize] ? 36 : 0;
  const scale = Math.min((pageW - margin * 2) / imgW, (pageH - margin * 2) / imgH, PAGE_SIZES[o.pdfPageSize] ? 1e9 : 1);
  const w = imgW * scale;
  const h = imgH * scale;
  doc.addPage([pageW, pageH]).drawImage(jpg, { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h });
  doc.setTitle(ctx.name);
  fs.writeFileSync(ctx.output, await doc.save());
}

module.exports = { convert, toPdf, load, encode, sharp, largestEmbeddedJpeg, writeBmp, writeIco };
