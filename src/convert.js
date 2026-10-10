// Converts one file to another format. Picks the engine from the input's
// category: ffmpeg for video/audio, sharp for images, pandoc and LibreOffice
// for documents.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const { categoryOf, extOf, targetsFor } = require('./formats');
const { getTools } = require('./tools');

function run(bin, args, { onStderr, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, cwd });
    let err = '';
    child.stderr.on('data', (d) => {
      const s = d.toString();
      err = (err + s).slice(-4000);
      if (onStderr) onStderr(s);
    });
    child.stdout.on('data', () => {});
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${path.basename(bin)} failed (exit ${code}):\n${err.trim()}`)));
  });
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fileconv-'));
}

// "photo.png" -> "photo.jpg", or "photo (1).jpg" if that already exists.
function outputPath(input, target, outDir) {
  const dir = outDir || path.dirname(input);
  const base = path.basename(input, path.extname(input));
  let candidate = path.join(dir, `${base}.${target}`);
  for (let i = 1; fs.existsSync(candidate); i++) {
    candidate = path.join(dir, `${base} (${i}).${target}`);
  }
  return candidate;
}

function need(tool, name, hint) {
  const t = getTools()[tool];
  if (!t) throw new Error(`${name} is not installed. ${hint}`);
  return t;
}

// ---------- video & audio (ffmpeg) ----------

const AUDIO_ARGS = {
  mp3: ['-c:a', 'libmp3lame', '-q:a', '2'],
  wav: ['-c:a', 'pcm_s16le'],
  flac: ['-c:a', 'flac'],
  m4a: ['-c:a', 'aac', '-b:a', '192k'],
  ogg: ['-c:a', 'libvorbis', '-q:a', '5'],
  opus: ['-c:a', 'libopus', '-b:a', '128k'],
};

const VIDEO_ARGS = {
  mp4: ['-c:v', 'libx264', '-crf', '23', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'],
  mov: ['-c:v', 'libx264', '-crf', '23', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k'],
  mkv: ['-c:v', 'libx264', '-crf', '23', '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k'],
  webm: ['-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k'],
  avi: ['-c:v', 'mpeg4', '-q:v', '4', '-c:a', 'libmp3lame', '-q:a', '3'],
  gif: ['-vf', 'fps=12,scale=480:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', '-loop', '0', '-an'],
};

function toSeconds(h, m, s) {
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

async function ffmpegConvert(input, output, target, onProgress) {
  const ffmpeg = need('ffmpeg', 'ffmpeg', 'Reinstall the app.');
  const codec = VIDEO_ARGS[target] || ['-vn', ...AUDIO_ARGS[target]];
  let duration = 0;
  await run(ffmpeg, ['-hide_banner', '-y', '-i', input, ...codec, output], {
    onStderr(s) {
      const d = s.match(/Duration: (\d+):(\d+):([\d.]+)/);
      if (d) duration = toSeconds(d[1], d[2], d[3]);
      const t = s.match(/time=(\d+):(\d+):([\d.]+)/);
      if (t && duration) onProgress(Math.min(1, toSeconds(t[1], t[2], t[3]) / duration));
    },
  });
}

// ---------- images (sharp, with ffmpeg / hand-rolled writers for the rest) ----------

const SHARP_IN = ['png', 'jpg', 'jpeg', 'webp', 'avif', 'tif', 'tiff', 'gif', 'svg'];

// ICO files may embed a PNG directly (supported since Windows Vista).
function writeIco(png, size, output) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count
  header.writeUInt8(size >= 256 ? 0 : size, 6);
  header.writeUInt8(size >= 256 ? 0 : size, 7);
  header.writeUInt16LE(1, 10); // colour planes
  header.writeUInt16LE(32, 12); // bits per pixel
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18); // data offset
  fs.writeFileSync(output, Buffer.concat([header, png]));
}

async function imageConvert(input, output, target) {
  const sharp = require('sharp');
  const ext = extOf(input);
  let source = input;
  let work = null;

  // sharp can't read BMP or ICO, so decode those to PNG with ffmpeg first.
  if (!SHARP_IN.includes(ext)) {
    work = tmpDir();
    source = path.join(work, 'decoded.png');
    await run(need('ffmpeg', 'ffmpeg', 'Reinstall the app.'), ['-hide_banner', '-y', '-i', input, '-frames:v', '1', source]);
  }
  try {
    const img = sharp(source, { animated: ext === 'gif' && target === 'webp' });
    switch (target) {
      case 'png': await img.png().toFile(output); break;
      case 'jpg': await img.flatten({ background: '#ffffff' }).jpeg({ quality: 90, mozjpeg: true }).toFile(output); break;
      case 'webp': await img.webp({ quality: 85 }).toFile(output); break;
      case 'avif': await img.avif({ quality: 60 }).toFile(output); break;
      case 'tiff': await img.tiff({ compression: 'lzw' }).toFile(output); break;
      case 'gif': await img.gif().toFile(output); break;
      case 'ico': {
        const png = await img.resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        writeIco(png, 256, output);
        break;
      }
      case 'bmp': {
        work = work || tmpDir();
        const png = path.join(work, 'for-bmp.png');
        await img.png().toFile(png);
        await run(need('ffmpeg', 'ffmpeg', 'Reinstall the app.'), ['-hide_banner', '-y', '-i', png, '-pix_fmt', 'bgr24', output]);
        break;
      }
      case 'pdf': {
        const { PDFDocument } = require('pdf-lib');
        const { data, info } = await img.flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });
        const doc = await PDFDocument.create();
        const jpg = await doc.embedJpg(data);
        doc.addPage([info.width, info.height]).drawImage(jpg, { x: 0, y: 0, width: info.width, height: info.height });
        fs.writeFileSync(output, await doc.save());
        break;
      }
      default: throw new Error(`Can't write images as .${target}`);
    }
  } finally {
    if (work) fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------- documents (pandoc + LibreOffice) ----------

const PANDOC_READ = {
  md: 'markdown', markdown: 'markdown', txt: 'markdown', html: 'html', htm: 'html',
  docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub', tex: 'latex', rst: 'rst', org: 'org',
};
const PANDOC_WRITE = {
  md: 'gfm', html: 'html', txt: 'plain', docx: 'docx', odt: 'odt', rtf: 'rtf', epub: 'epub',
};
const SOFFICE_FILTER = {
  csv: 'csv:Text - txt - csv (StarCalc):44,34,76',
  txt: 'txt:Text',
};

const PANDOC_HINT = 'Install it from https://pandoc.org/installing.html and restart the app.';
const SOFFICE_HINT = 'Install LibreOffice from https://www.libreoffice.org and restart the app.';

async function pandocConvert(input, output, target) {
  const pandoc = need('pandoc', 'Pandoc', PANDOC_HINT);
  const args = ['-f', PANDOC_READ[extOf(input)], '-t', PANDOC_WRITE[target], '-o', output, input];
  if (['html', 'rtf', 'epub'].includes(target)) args.unshift('--standalone');
  if (target === 'html') args.unshift('--embed-resources');
  if (['html', 'epub'].includes(target)) args.unshift('--metadata', `pagetitle=${path.basename(input)}`);
  if (target === 'epub') args.unshift('--metadata', `title=${path.basename(input, path.extname(input))}`);
  await run(pandoc, args, { cwd: path.dirname(input) });
}

async function sofficeConvert(input, output, target, extraArgs = []) {
  const soffice = need('soffice', 'LibreOffice', SOFFICE_HINT);
  const work = tmpDir();
  try {
    // A private profile lets this run even while LibreOffice is open.
    const profile = pathToFileURL(path.join(work, 'profile')).href;
    await run(soffice, [`-env:UserInstallation=${profile}`, '--headless', ...extraArgs,
      '--convert-to', SOFFICE_FILTER[target] || target, '--outdir', work, input]);
    const produced = path.join(work, `${path.basename(input, path.extname(input))}.${target}`);
    if (!fs.existsSync(produced)) throw new Error('LibreOffice did not produce an output file.');
    fs.copyFileSync(produced, output);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function documentConvert(input, output, target) {
  if (target !== 'pdf') return pandocConvert(input, output, target);
  // PDF: LibreOffice reads docx/odt/rtf/html directly; other formats go via docx.
  if (['docx', 'odt', 'rtf'].includes(extOf(input))) return sofficeConvert(input, output, 'pdf');
  const work = tmpDir();
  try {
    const docx = path.join(work, `${path.basename(input, path.extname(input))}.docx`);
    await pandocConvert(input, docx, 'docx');
    await sofficeConvert(docx, output, 'pdf');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------- entry point ----------

async function convert(input, target, { outDir, onProgress = () => {} } = {}) {
  if (!fs.existsSync(input)) throw new Error('File not found.');
  if (!targetsFor(input).includes(target)) {
    throw new Error(`Can't convert .${extOf(input)} to .${target}.`);
  }
  if (outDir) fs.mkdirSync(outDir, { recursive: true });
  const output = outputPath(input, target, outDir);
  try {
    switch (categoryOf(input)) {
      case 'video':
      case 'audio': await ffmpegConvert(input, output, target, onProgress); break;
      case 'image': await imageConvert(input, output, target); break;
      case 'document': await documentConvert(input, output, target); break;
      case 'office': await sofficeConvert(input, output, target); break;
      case 'pdf': await sofficeConvert(input, output, target); break;
    }
  } catch (e) {
    fs.rmSync(output, { force: true });
    throw e;
  }
  onProgress(1);
  return output;
}

module.exports = { convert };
