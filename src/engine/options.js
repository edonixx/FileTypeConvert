// Quality presets and the "Advanced" options shown in the UI.
// The UI renders FIELDS directly, so adding an option here makes it appear.

const PRESETS = {
  small: {
    label: 'Smaller file',
    values: {
      imageQuality: 70, maxDimension: '1920', audioBitrate: '128k', crf: 28, resolution: '1080',
      speed: 'fast', gifFps: 10, gifWidth: 360, renderDpi: 100, compression: 'max', hwEncode: 'off',
    },
  },
  balanced: {
    label: 'Balanced',
    values: {
      imageQuality: 85, maxDimension: 'original', audioBitrate: '192k', crf: 23, resolution: 'original',
      speed: 'fast', gifFps: 12, gifWidth: 480, renderDpi: 150, compression: 'normal', hwEncode: 'auto',
    },
  },
  best: {
    label: 'Best quality',
    values: {
      imageQuality: 95, maxDimension: 'original', audioBitrate: '320k', crf: 18, resolution: 'original',
      speed: 'slow', gifFps: 15, gifWidth: 640, renderDpi: 300, compression: 'normal', hwEncode: 'off',
    },
  },
};

const sel = (pairs) => pairs.map(([value, label]) => ({ value, label }));

// group: which kind of conversion the field affects; the UI only shows
// groups relevant to the files in the queue.
const FIELDS = [
  // Images
  { key: 'imageQuality', group: 'image', label: 'Image quality', type: 'range', min: 10, max: 100, step: 1,
    tip: 'Higher looks better but makes bigger files. Applies to JPG, WebP and AVIF.' },
  { key: 'maxDimension', group: 'image', label: 'Resize (longest side)', type: 'select',
    choices: sel([['original', 'Keep original size'], ['3840', '3840 px (4K)'], ['2560', '2560 px'], ['1920', '1920 px (Full HD)'], ['1280', '1280 px'], ['1024', '1024 px'], ['800', '800 px'], ['512', '512 px'], ['256', '256 px']]),
    tip: 'Shrinks large images. Smaller images are never enlarged.' },
  { key: 'keepMetadata', group: 'image', label: 'Keep photo info (EXIF, location)', type: 'checkbox', default: false,
    tip: 'Off by default for privacy: camera details and GPS location are removed.' },
  { key: 'background', group: 'image', label: 'Background for transparent areas', type: 'color', default: '#ffffff',
    tip: 'Used when the output format has no transparency (JPG, BMP, PDF).' },
  { key: 'pdfPageSize', group: 'image', label: 'PDF page size (images to PDF)', type: 'select', default: 'image',
    choices: sel([['image', 'Same as image'], ['a4', 'A4'], ['letter', 'US Letter']]) },
  { key: 'renderDpi', group: 'pdf', label: 'Resolution for PDF/SVG to image', type: 'select',
    choices: sel([[72, '72 DPI (screen)'], [100, '100 DPI'], [150, '150 DPI'], [200, '200 DPI'], [300, '300 DPI (print)'], [600, '600 DPI']]),
    tip: 'Higher DPI makes sharper, bigger images.' },

  // Audio
  { key: 'audioBitrate', group: 'audio', label: 'Audio bitrate', type: 'select',
    choices: sel([['96k', '96 kbps (voice)'], ['128k', '128 kbps'], ['160k', '160 kbps'], ['192k', '192 kbps'], ['256k', '256 kbps'], ['320k', '320 kbps (best)']]),
    tip: 'Ignored for lossless formats (WAV, FLAC, AIFF).' },
  { key: 'sampleRate', group: 'audio', label: 'Sample rate', type: 'select', default: 'original',
    choices: sel([['original', 'Keep original'], ['22050', '22.05 kHz'], ['44100', '44.1 kHz (CD)'], ['48000', '48 kHz'], ['96000', '96 kHz']]) },
  { key: 'channels', group: 'audio', label: 'Channels', type: 'select', default: 'original',
    choices: sel([['original', 'Keep original'], ['2', 'Stereo'], ['1', 'Mono']]) },

  // Video
  { key: 'videoCodec', group: 'video', label: 'Video codec', type: 'select', default: 'auto',
    choices: sel([['auto', 'Automatic (best for format)'], ['h264', 'H.264 (most compatible)'], ['h265', 'H.265 / HEVC (smaller)'], ['vp9', 'VP9'], ['av1', 'AV1 (smallest, slow)']]),
    tip: 'Only codecs the chosen format supports are used; otherwise Automatic is used.' },
  { key: 'resolution', group: 'video', label: 'Resolution', type: 'select',
    choices: sel([['original', 'Keep original'], ['2160', '2160p (4K)'], ['1440', '1440p'], ['1080', '1080p (Full HD)'], ['720', '720p (HD)'], ['480', '480p'], ['360', '360p']]),
    tip: 'Videos are never enlarged.' },
  { key: 'crf', group: 'video', label: 'Video quality (CRF)', type: 'range', min: 14, max: 40, step: 1, invert: true,
    tip: 'Lower number = better quality and bigger file. 18 is near-lossless, 23 is a good default, 28 is small.' },
  { key: 'fps', group: 'video', label: 'Frame rate', type: 'select', default: 'original',
    choices: sel([['original', 'Keep original'], ['60', '60 fps'], ['30', '30 fps'], ['25', '25 fps'], ['24', '24 fps'], ['15', '15 fps']]) },
  { key: 'speed', group: 'video', label: 'Encoding speed', type: 'select',
    choices: sel([['veryfast', 'Fastest (bigger file)'], ['fast', 'Fast'], ['medium', 'Normal'], ['slow', 'Slow (smaller file)']]) },
  { key: 'fastCopy', group: 'video', label: 'Copy video and sound as-is when possible', type: 'checkbox', default: true,
    tip: 'When only the file type changes (e.g. MOV to MP4), copy the streams instead of re-encoding: much faster, no quality loss. Not used with "Smaller file".' },
  { key: 'hwEncode', group: 'video', label: 'Use the graphics card', type: 'select',
    choices: sel([['auto', 'When available (faster)'], ['off', 'Never (processor only)']]),
    tip: 'H.264/H.265 encoding on the graphics card is several times faster and leaves the processor free, at a slightly bigger file. Falls back to the processor automatically.' },
  { key: 'gifFps', group: 'video', label: 'GIF frame rate', type: 'range', min: 5, max: 30, step: 1 },
  { key: 'gifWidth', group: 'video', label: 'GIF width (px)', type: 'select',
    choices: sel([[240, '240'], [360, '360'], [480, '480'], [640, '640'], [800, '800'], [0, 'Keep original']]) },
  { key: 'framesEvery', group: 'video', label: 'Extract frames: one every', type: 'select', default: '1',
    choices: sel([['0.1', '0.1 second'], ['0.5', '0.5 seconds'], ['1', '1 second'], ['5', '5 seconds'], ['10', '10 seconds'], ['all', 'Every frame']]) },

  // Data
  { key: 'csvDelimiter', group: 'data', label: 'CSV separator (output)', type: 'select', default: ',',
    choices: sel([[',', 'Comma ,'], [';', 'Semicolon ;'], ['|', 'Pipe |']]) },
  { key: 'csvBom', group: 'data', label: 'Excel-friendly CSV (UTF-8 BOM)', type: 'checkbox', default: true,
    tip: 'Makes Excel show accented and non-English characters correctly.' },
  { key: 'detectTypes', group: 'data', label: 'Detect numbers and true/false', type: 'checkbox', default: true,
    tip: 'When reading CSV, turn "42" into a number and "true" into a boolean.' },
  { key: 'jsonIndent', group: 'data', label: 'JSON formatting', type: 'select', default: '2',
    choices: sel([['2', 'Pretty (2 spaces)'], ['4', 'Pretty (4 spaces)'], ['0', 'Compact (one line)']]) },
  { key: 'allSheets', group: 'data', label: 'All sheets to separate files', type: 'checkbox', default: false,
    tip: 'For CSV/TSV output from a workbook with several sheets. Off = first sheet only.' },

  // Documents
  { key: 'paperSize', group: 'document', label: 'Paper size (to PDF)', type: 'select', default: 'A4',
    choices: sel([['A4', 'A4'], ['Letter', 'US Letter']]) },

  // Archives
  { key: 'compression', group: 'archive', label: 'Compression', type: 'select',
    choices: sel([['store', 'None (fastest)'], ['fast', 'Fast'], ['normal', 'Normal'], ['max', 'Maximum (slowest)']]) },
];

const GROUP_LABELS = {
  image: 'Images', pdf: 'PDF', audio: 'Audio', video: 'Video', data: 'Data', document: 'Documents', archive: 'Archives',
};

function defaults(preset = 'balanced') {
  const out = {};
  for (const f of FIELDS) if ('default' in f) out[f.key] = f.default;
  return { ...out, ...(PRESETS[preset] || PRESETS.balanced).values };
}

// Fills gaps in user options from the preset.
function resolve(options = {}) {
  const base = defaults(options.preset);
  const out = { ...base };
  for (const [k, v] of Object.entries(options)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
}

module.exports = { PRESETS, FIELDS, GROUP_LABELS, defaults, resolve };
