// Which formats each category accepts as input, and what it can produce.
const path = require('path');

const VIDEO_OUT = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'gif'];
const AUDIO_OUT = ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'opus'];
const IMAGE_OUT = ['png', 'jpg', 'webp', 'avif', 'tiff', 'gif', 'bmp', 'ico', 'pdf'];
const PANDOC_OUT = ['docx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub'];

const CATEGORIES = {
  video: {
    inputs: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'flv', 'wmv', 'm4v', 'mpg', 'mpeg', '3gp', 'ts'],
    outputs: [...VIDEO_OUT, ...AUDIO_OUT],
  },
  audio: {
    inputs: ['mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'wma', 'aiff', 'aif', 'alac'],
    outputs: AUDIO_OUT,
  },
  image: {
    inputs: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'tif', 'tiff', 'gif', 'bmp', 'ico', 'svg'],
    outputs: IMAGE_OUT,
  },
  // Text-based documents pandoc reads natively.
  document: {
    inputs: ['md', 'markdown', 'html', 'htm', 'docx', 'odt', 'rtf', 'epub', 'txt', 'tex', 'rst', 'org'],
    outputs: [...PANDOC_OUT, 'pdf'],
  },
  // Office files that need LibreOffice.
  office: {
    inputs: ['doc', 'xls', 'xlsx', 'ods', 'csv', 'ppt', 'pptx', 'odp'],
    outputs: null, // depends on the specific input, see officeTargets()
  },
  pdf: {
    inputs: ['pdf'],
    outputs: ['png', 'jpg'], // first page only, via LibreOffice
  },
};

function officeTargets(ext) {
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return ['xlsx', 'ods', 'csv', 'pdf', 'html'];
  if (['ppt', 'pptx', 'odp'].includes(ext)) return ['pptx', 'odp', 'pdf'];
  return ['docx', 'odt', 'rtf', 'pdf', 'html', 'txt']; // doc
}

function extOf(file) {
  return path.extname(file).slice(1).toLowerCase();
}

function categoryOf(file) {
  const ext = extOf(file);
  for (const [name, cat] of Object.entries(CATEGORIES)) {
    if (cat.inputs.includes(ext)) return name;
  }
  return null;
}

function targetsFor(file) {
  const ext = extOf(file);
  const cat = categoryOf(file);
  if (!cat) return [];
  const outs = cat === 'office' ? officeTargets(ext) : CATEGORIES[cat].outputs;
  const same = ext === 'jpeg' ? 'jpg' : ext === 'tif' ? 'tiff' : ext === 'markdown' ? 'md' : ext;
  return outs.filter((o) => o !== same);
}

module.exports = { CATEGORIES, extOf, categoryOf, targetsFor };
