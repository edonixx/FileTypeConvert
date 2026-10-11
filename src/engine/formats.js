// The format catalog: every file type the app knows about.
//
// Adding a format is one line here (plus listing it in a route in
// registry.js). `exts` are the file extensions that map to the format; the
// first one is used when writing files.

const CATEGORIES = {
  image: 'Images',
  audio: 'Audio',
  video: 'Video',
  document: 'Documents',
  presentation: 'Presentations',
  data: 'Data & Spreadsheets',
  archive: 'Archives',
  ebook: 'Ebooks',
  subtitle: 'Subtitles',
  tool: 'Tools',
};

// id: [label, category, extensions, description]
const LIST = [
  // Images
  ['png', 'PNG', 'image', ['png'], 'Lossless image with transparency'],
  ['jpg', 'JPG', 'image', ['jpg', 'jpeg', 'jpe', 'jfif'], 'Photo, small file size'],
  ['webp', 'WebP', 'image', ['webp'], 'Modern web image'],
  ['avif', 'AVIF', 'image', ['avif'], 'Next-gen image, very small'],
  ['gif', 'GIF', 'image', ['gif'], 'Animated or simple image'],
  ['bmp', 'BMP', 'image', ['bmp', 'dib'], 'Uncompressed bitmap'],
  ['tiff', 'TIFF', 'image', ['tiff', 'tif'], 'High-quality print image'],
  ['ico', 'ICO', 'image', ['ico'], 'Windows icon (multiple sizes)'],
  ['heic', 'HEIC', 'image', ['heic', 'heif', 'hif'], 'iPhone photo'],
  ['svg', 'SVG', 'image', ['svg'], 'Vector drawing'],
  ['raw', 'Camera RAW', 'image', ['dng', 'cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'rw2', 'raf', 'pef', 'srw', 'x3f', 'erf', 'kdc', 'mrw', '3fr', 'rwl', 'iiq'], 'Camera raw photo'],

  // Audio
  ['mp3', 'MP3', 'audio', ['mp3'], 'Plays everywhere'],
  ['wav', 'WAV', 'audio', ['wav', 'wave'], 'Uncompressed audio'],
  ['flac', 'FLAC', 'audio', ['flac'], 'Lossless, compressed'],
  ['aac', 'AAC', 'audio', ['aac'], 'Raw AAC stream'],
  ['m4a', 'M4A', 'audio', ['m4a', 'm4b'], 'Apple / iTunes audio'],
  ['ogg', 'OGG', 'audio', ['ogg', 'oga'], 'Ogg Vorbis'],
  ['opus', 'Opus', 'audio', ['opus'], 'Efficient voice & music'],
  ['wma', 'WMA', 'audio', ['wma'], 'Windows Media Audio'],
  ['aiff', 'AIFF', 'audio', ['aiff', 'aif', 'aifc'], 'Uncompressed (Apple)'],
  ['amr', 'AMR', 'audio', ['amr'], 'Phone voice recording'],

  // Video
  ['mp4', 'MP4', 'video', ['mp4', 'm4v'], 'Plays everywhere'],
  ['mkv', 'MKV', 'video', ['mkv'], 'Flexible container'],
  ['mov', 'MOV', 'video', ['mov', 'qt'], 'QuickTime'],
  ['avi', 'AVI', 'video', ['avi'], 'Older Windows video'],
  ['webm', 'WebM', 'video', ['webm'], 'Web video'],
  ['wmv', 'WMV', 'video', ['wmv', 'asf'], 'Windows Media Video'],
  ['flv', 'FLV', 'video', ['flv'], 'Flash video'],
  ['mpeg', 'MPEG', 'video', ['mpg', 'mpeg', 'm2v', 'vob'], 'MPEG-1/2 video'],
  ['ts', 'MPEG-TS', 'video', ['ts', 'mts', 'm2ts'], 'Camcorder / broadcast'],
  ['3gp', '3GP', 'video', ['3gp', '3g2'], 'Old phone video'],

  // Documents
  ['pdf', 'PDF', 'document', ['pdf'], 'Fixed-layout document'],
  ['docx', 'DOCX', 'document', ['docx'], 'Microsoft Word'],
  ['doc', 'DOC', 'document', ['doc'], 'Word 97-2003'],
  ['odt', 'ODT', 'document', ['odt'], 'OpenDocument text'],
  ['rtf', 'RTF', 'document', ['rtf'], 'Rich text'],
  ['txt', 'TXT', 'document', ['txt', 'text', 'log'], 'Plain text'],
  ['md', 'Markdown', 'document', ['md', 'markdown', 'mdown', 'mkd'], 'Markdown'],
  ['html', 'HTML', 'document', ['html', 'htm', 'xhtml'], 'Web page'],
  ['tex', 'LaTeX', 'document', ['tex', 'latex'], 'LaTeX source'],
  ['rst', 'reStructuredText', 'document', ['rst'], 'reStructuredText'],
  ['org', 'Org', 'document', ['org'], 'Emacs Org mode'],

  // Presentations
  ['pptx', 'PPTX', 'presentation', ['pptx'], 'PowerPoint'],
  ['ppt', 'PPT', 'presentation', ['ppt', 'pps'], 'PowerPoint 97-2003'],
  ['odp', 'ODP', 'presentation', ['odp'], 'OpenDocument slides'],

  // Data & spreadsheets
  ['csv', 'CSV', 'data', ['csv'], 'Comma-separated values'],
  ['tsv', 'TSV', 'data', ['tsv', 'tab'], 'Tab-separated values'],
  ['xlsx', 'XLSX', 'data', ['xlsx', 'xlsm'], 'Microsoft Excel'],
  ['xls', 'XLS', 'data', ['xls'], 'Excel 97-2003'],
  ['ods', 'ODS', 'data', ['ods'], 'OpenDocument spreadsheet'],
  ['json', 'JSON', 'data', ['json'], 'JavaScript Object Notation'],
  ['xml', 'XML', 'data', ['xml'], 'Extensible Markup Language'],
  ['yaml', 'YAML', 'data', ['yaml', 'yml'], 'Human-friendly config'],
  ['toml', 'TOML', 'data', ['toml'], 'Config file'],
  ['sqlite', 'SQLite', 'data', ['sqlite', 'sqlite3', 'db', 'db3'], 'SQLite database'],

  // Archives (multi-part extensions are matched before single ones)
  ['zip', 'ZIP', 'archive', ['zip'], 'Most common archive'],
  ['7z', '7z', 'archive', ['7z'], 'High compression'],
  ['tar', 'TAR', 'archive', ['tar'], 'Uncompressed tarball'],
  ['tgz', 'TAR.GZ', 'archive', ['tar.gz', 'tgz'], 'Gzip tarball'],
  ['tbz2', 'TAR.BZ2', 'archive', ['tar.bz2', 'tbz2', 'tbz'], 'Bzip2 tarball'],
  ['txz', 'TAR.XZ', 'archive', ['tar.xz', 'txz'], 'XZ tarball'],

  // Ebooks
  ['epub', 'EPUB', 'ebook', ['epub'], 'Standard ebook'],
  ['mobi', 'MOBI', 'ebook', ['mobi', 'prc'], 'Older Kindle'],
  ['azw3', 'AZW3', 'ebook', ['azw3', 'azw', 'kf8'], 'Kindle'],
  ['fb2', 'FB2', 'ebook', ['fb2'], 'FictionBook'],

  // Subtitles
  ['srt', 'SRT', 'subtitle', ['srt'], 'SubRip subtitles'],
  ['vtt', 'VTT', 'subtitle', ['vtt'], 'Web subtitles'],
  ['ass', 'ASS', 'subtitle', ['ass', 'ssa'], 'Styled subtitles'],

  // Misc
  ['b64', 'Base64', 'tool', ['b64', 'base64'], 'Text-encoded file'],
];

const FORMATS = {};
for (const [id, label, category, exts, description] of LIST) {
  FORMATS[id] = { id, label, category, exts, ext: exts[0], description };
}

// Operations: targets that aren't a single file format (they make a folder,
// or decode back to the original type). Same shape as formats.
const OPERATIONS = {
  'frames': { label: 'Frames (images)', category: 'tool', description: 'Save video frames as pictures', output: 'folder' },
  'pages-png': { label: 'Pages as PNG', category: 'image', description: 'One PNG per page', output: 'folder', ext: 'png' },
  'pages-jpg': { label: 'Pages as JPG', category: 'image', description: 'One JPG per page', output: 'folder', ext: 'jpg' },
  'split': { label: 'Split pages', category: 'tool', description: 'One PDF per page', output: 'folder' },
  'extract': { label: 'Extract files', category: 'tool', description: 'Unpack into a folder', output: 'folder' },
  'decode': { label: 'Decode Base64', category: 'tool', description: 'Restore the original file', output: 'file' },
};
for (const [id, op] of Object.entries(OPERATIONS)) Object.assign(op, { id, isOperation: true });

// Extensions sorted longest-first so "tar.gz" wins over "gz".
const EXT_INDEX = Object.values(FORMATS)
  .flatMap((f) => f.exts.map((ext) => [ext, f.id]))
  .sort((a, b) => b[0].length - a[0].length);

// Returns the extension of a file name as the app sees it, including known
// multi-part extensions like "tar.gz".
function extOf(file) {
  const name = String(file).split(/[\\/]/).pop().toLowerCase();
  for (const [ext] of EXT_INDEX) {
    if (ext.includes('.') && name.endsWith(`.${ext}`)) return ext;
  }
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1) : '';
}

function formatFromExt(ext) {
  const hit = EXT_INDEX.find(([e]) => e === String(ext).toLowerCase());
  return hit ? hit[1] : null;
}

// File name without its (possibly multi-part) extension.
function baseName(file) {
  const name = String(file).split(/[\\/]/).pop();
  const ext = extOf(name);
  return ext && name.toLowerCase().endsWith(`.${ext}`) ? name.slice(0, -(ext.length + 1)) : name;
}

function target(id) {
  return FORMATS[id] || OPERATIONS[id] || null;
}

module.exports = { CATEGORIES, FORMATS, OPERATIONS, extOf, formatFromExt, baseName, target };
