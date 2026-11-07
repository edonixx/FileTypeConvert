// The conversion registry: which input formats can become which outputs,
// and which converter does the work.
//
// Each line of ROUTES is [inputs, outputs, converter, tools needed, note].
// Adding a conversion is one line here. When several lines cover the same
// pair, the first one whose tools are installed is used, so list the best
// converter first and fallbacks after it.
const { FORMATS, OPERATIONS, CATEGORIES, target } = require('./formats');
const media = require('./converters/media');
const image = require('./converters/image');
const pdf = require('./converters/pdf');
const office = require('./converters/office');
const document = require('./converters/document');
const data = require('./converters/data');
const archive = require('./converters/archive');
const subtitle = require('./converters/subtitle');
const ebook = require('./converters/ebook');
const misc = require('./converters/misc');

const ANY = '*';

const SHARP_IN = ['png', 'jpg', 'webp', 'avif', 'gif', 'tiff', 'heic', 'svg', 'raw'];
const FFMPEG_IMAGE_IN = ['bmp', 'ico']; // decoded with FFmpeg first
const IMAGE_OUT = ['png', 'jpg', 'webp', 'avif', 'gif', 'bmp', 'tiff', 'ico'];
const AUDIO_IN = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aiff', 'amr'];
const AUDIO_OUT = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus', 'wma', 'aiff'];
const VIDEO_IN = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'mpeg', 'ts', '3gp'];
const VIDEO_OUT = ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv'];
const PANDOC_IN = ['md', 'html', 'docx', 'odt', 'rtf', 'epub', 'txt', 'tex', 'rst', 'org'];
const PANDOC_OUT = ['docx', 'odt', 'rtf', 'html', 'md', 'txt', 'epub', 'tex', 'rst', 'org'];
const WORD_IN = ['docx', 'doc', 'odt', 'rtf'];
const SLIDES = ['pptx', 'ppt', 'odp'];
const SHEETS = ['xlsx', 'xls', 'ods'];
const DATA_IN = ['csv', 'tsv', 'xlsx', 'xls', 'ods', 'json', 'xml', 'yaml', 'toml', 'sqlite'];
const DATA_OUT = ['csv', 'tsv', 'xlsx', 'json', 'xml', 'yaml', 'toml', 'sqlite', 'html'];
const ARCHIVES = ['zip', '7z', 'tar', 'tgz', 'tbz2', 'txz'];
const EBOOKS = ['epub', 'mobi', 'azw3', 'fb2'];
const SUBS = ['srt', 'vtt', 'ass'];

/* eslint-disable no-multi-spaces */
const ROUTES = [
  // Images
  [SHARP_IN,               IMAGE_OUT,          image.convert,       []],
  [FFMPEG_IMAGE_IN,        IMAGE_OUT,          image.convert,       ['ffmpeg']],
  [SHARP_IN,               ['pdf'],            image.toPdf,         []],
  [FFMPEG_IMAGE_IN,        ['pdf'],            image.toPdf,         ['ffmpeg']],
  [['gif'],                ['mp4', 'webm'],    media.video,         ['ffmpeg'], 'Animated GIF to video'],

  // Video
  [VIDEO_IN,               VIDEO_OUT,          media.video,         ['ffmpeg']],
  [VIDEO_IN,               ['gif'],            media.gif,           ['ffmpeg'], 'Animated GIF'],
  [VIDEO_IN,               AUDIO_OUT,          media.audio,         ['ffmpeg'], 'Extract the sound'],
  [VIDEO_IN,               ['frames'],         media.frames,        ['ffmpeg']],

  // Audio
  [AUDIO_IN,               AUDIO_OUT,          media.audio,         ['ffmpeg']],

  // PDF tools
  [['pdf'],                ['png', 'jpg', 'webp', 'tiff'], pdf.toImages, [], 'One image per page'],
  [['pdf'],                ['txt'],            pdf.toText,          []],
  [['pdf'],                ['pdf'],            pdf.resave,          [], 'Turn on "Combine into one file" to merge PDFs'],
  [['pdf'],                ['split'],          pdf.split,           []],
  [['pdf'],                ['docx', 'odt'],    office.convert,      ['soffice'], 'Layout may not match exactly'],
  [['pdf'],                ['epub', 'mobi', 'azw3'], ebook.convert, ['calibre'], 'Works best with simple text PDFs'],

  // Documents
  [WORD_IN,                ['pdf'],            office.convert,      ['soffice']],
  [['html', 'md', 'txt'],  ['pdf'],            document.toPdfViaBrowser, ['electron']],
  [['docx', 'odt', 'rtf', 'epub', 'tex', 'rst', 'org'], ['pdf'], document.toPdfViaBrowser, ['pandoc', 'electron'], 'Simplified layout (install LibreOffice for best results)'],
  [['html', 'md', 'txt', 'tex', 'rst', 'org', 'epub'], ['pdf'], document.toPdfViaOffice, ['pandoc', 'soffice']],
  [PANDOC_IN,              PANDOC_OUT,         document.viaPandoc,  ['pandoc']],
  [['md', 'txt'],          ['html'],           document.toHtml,     []],
  [['doc', 'docx', 'odt', 'rtf'], ['docx', 'odt', 'rtf', 'html', 'txt'], office.convert, ['soffice']], // fallback when Pandoc is missing
  [WORD_IN,                ['doc'],            office.convert,      ['soffice']],
  [['html', 'txt'],        ['docx', 'odt', 'doc'], office.convert,  ['soffice']],

  // Presentations
  [SLIDES,                 ['pdf', ...SLIDES], office.convert,      ['soffice']],
  [SLIDES,                 ['png', 'jpg'],     office.toImages,     ['soffice'], 'One image per slide'],

  // Spreadsheets & data. Spreadsheet-to-spreadsheet goes through LibreOffice
  // to keep formatting; everything else goes through the data converter.
  [SHEETS,                 [...SHEETS, 'pdf'], office.convert,      ['soffice']],
  [['csv'],                ['pdf'],            office.convert,      ['soffice']],
  [['tsv'],                ['pdf'],            data.convert,        ['soffice']],
  [['csv', 'tsv', 'xlsx', 'json', 'xml', 'yaml', 'toml', 'sqlite'], DATA_OUT, data.convert, []],
  [['xls', 'ods'],         DATA_OUT,           data.convert,        ['soffice']],
  [DATA_IN,                ['ods', 'xls'],     data.convert,        ['soffice']],

  // Ebooks
  [EBOOKS,                 [...EBOOKS, 'pdf', 'docx', 'txt'], ebook.convert, ['calibre']],
  [['docx', 'odt', 'rtf', 'html', 'txt', 'md'], ['mobi', 'azw3', 'fb2'], ebook.convert, ['calibre']],

  // Subtitles
  [SUBS,                   SUBS,               subtitle.convert,    []],

  // Archives: convert between types, extract, or compress any file.
  [ARCHIVES,               ARCHIVES,           archive.repack,      ['sevenzip']],
  [ARCHIVES,               ['extract'],        archive.extract,     ['sevenzip']],
  [[ANY],                  ['zip', '7z', 'tgz'], archive.compress,  ['sevenzip'], 'Compress'],

  // Base64
  [[ANY],                  ['b64'],            misc.encode,         [], 'Encode as text'],
  [['b64'],                ['decode'],         misc.decode,         []],
];
/* eslint-enable no-multi-spaces */

// Re-encoding to the same format is useful for media (resize, compress);
// for everything else it's a no-op, so it isn't offered.
const SAME_FORMAT_OK = new Set(['image', 'audio', 'video', 'pdf']);
// Outputs that can merge several inputs into one file.
const COMBINABLE = new Set(['pdf', 'zip', '7z', 'tgz']);

// from -> to -> [route, ...] in priority order
const TABLE = new Map();
for (const [inputs, outputs, run, needs, note] of ROUTES) {
  for (const from of inputs) {
    if (!TABLE.has(from)) TABLE.set(from, new Map());
    for (const to of outputs) {
      if (!target(to)) throw new Error(`registry: unknown output format "${to}"`);
      if (from !== ANY && !FORMATS[from]) throw new Error(`registry: unknown input format "${from}"`);
      const m = TABLE.get(from);
      if (!m.has(to)) m.set(to, []);
      m.get(to).push({ from, to, run, needs, note: note || '' });
    }
  }
}

function missingTools(route, tools) {
  return route.needs.filter((t) => !tools[t]);
}

// Routes that apply to any file. Archives aren't offered "compress".
function genericRoutes(from, to) {
  const routes = TABLE.get(ANY).get(to) || [];
  return ARCHIVES.includes(from) ? routes.filter((r) => r.run !== archive.compress) : routes;
}

// All routes for a pair, most preferred first.
function routesFor(from, to) {
  const specific = (from && TABLE.get(from) && TABLE.get(from).get(to)) || [];
  return [...specific, ...genericRoutes(from, to)];
}

/** The route to use, or null plus the tools that would enable it. */
function pick(from, to, tools) {
  const routes = routesFor(from, to);
  const ok = routes.find((r) => !missingTools(r, tools).length);
  if (ok) return { route: ok, missing: [] };
  // Report the tools for the route that needs the fewest extra installs.
  const best = routes.map((r) => missingTools(r, tools)).sort((a, b) => a.length - b.length)[0];
  return { route: null, missing: best || [] };
}

const CATEGORY_ORDER = Object.keys(CATEGORIES);
const FORMAT_ORDER = [...Object.keys(FORMATS), ...Object.keys(OPERATIONS)];

/**
 * Everything a file of format `from` can become. Unavailable targets are
 * included with the tools they need, so the UI can explain why.
 */
function targetsFor(from, tools, { renamed = false } = {}) {
  const ids = new Set();
  if (from && TABLE.has(from)) for (const to of TABLE.get(from).keys()) ids.add(to);
  for (const to of TABLE.get(ANY).keys()) if (genericRoutes(from, to).length) ids.add(to);
  const category = from && FORMATS[from] ? FORMATS[from].category : null;
  if (!SAME_FORMAT_OK.has(category) && !SAME_FORMAT_OK.has(from)) ids.delete(from);
  const out = [];
  for (const to of ids) {
    const t = target(to);
    const { route, missing } = pick(from, to, tools);
    const note = (route || routesFor(from, to)[0]).note;
    out.push({
      id: to,
      // Same format under a wrong name (".dvr" holding MP4): saving as MP4
      // is a quick copy with the right name, not a re-encode.
      label: to === from && !renamed ? `${t.label} (re-encode)` : t.label,
      category: t.category,
      description: t.description,
      exts: t.exts || [],
      folder: t.output === 'folder',
      available: Boolean(route),
      missing,
      note,
      combinable: COMBINABLE.has(to),
    });
  }
  // The file's own kind comes first (a video lists video formats before
  // "extract audio"), then the usual category order.
  const rank = (c) => (c === category ? -1 : CATEGORY_ORDER.indexOf(c));
  return out.sort((a, b) => (rank(a.category) - rank(b.category))
    || (renamed ? (b.id === from) - (a.id === from) : (a.id === from) - (b.id === from)) // own format first if misnamed, else "re-encode" last
    || (FORMAT_ORDER.indexOf(a.id) - FORMAT_ORDER.indexOf(b.id)));
}

// Every (input, output) pair, for the docs and the Help dialog.
function allConversions() {
  const out = [];
  for (const [from, m] of TABLE) for (const [to, routes] of m) out.push({ from, to, needs: routes.map((r) => r.needs) });
  return out;
}

module.exports = { ROUTES, TABLE, pick, targetsFor, routesFor, allConversions, COMBINABLE, ANY, SAME_FORMAT_OK };
