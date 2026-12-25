# File Converter

A desktop app for converting files from one format to another: images, audio,
video, documents, PDFs, spreadsheets and data, slides, ebooks, archives and
subtitles. Everything runs on your computer and nothing is uploaded.

Built with Electron. Most conversions work straight after installing; a few
need a free extra program (see [Optional programs](#optional-programs)).

![File Converter with three files converted](docs/screenshots/done.png)

## Installing on Windows

1. Download **File-Converter-Setup-x.y.z.exe** from the repository's
   [Releases](../../releases) page.
2. Double-click it. It installs for your Windows account only, adds **File Converter** to the Start
   menu and the desktop, and opens the app.
   It also installs the [VB-CABLE](https://www.vb-cable.com) virtual audio driver if you don't have
   it yet. Windows asks for administrator permission for that part; if you say no, File Converter is
   still installed, without the driver. Restart the computer to finish setting the driver up.
3. The installer isn't code-signed yet, so Windows SmartScreen may say it "protected your PC".
   Click **More info → Run anyway**.

Prefer not to install anything? Download **File-Converter-x.y.z-portable.exe** instead and just run
it. The portable version doesn't include VB-CABLE.

### Uninstalling

Use **Settings → Apps → File Converter → Uninstall**. It asks whether to remove everything:

- **Yes** also deletes your history and settings, and removes VB-CABLE. Windows asks for administrator
  permission for the driver; restart the computer afterwards to finish.
- **No** keeps them, in case you reinstall or use VB-CABLE with other programs. VB-CABLE has its own
  entry in **Settings → Apps** if you want to remove it later.

Files you converted or downloaded are kept either way.

## Installing on macOS

Needs macOS 12 Monterey or newer.

1. From the [Releases](../../releases) page, download the .dmg for your Mac:
   - **File-Converter-x.y.z-Apple-Silicon.dmg** for Macs with an M1 chip or newer (most Macs from
     late 2020 on),
   - **File-Converter-x.y.z-Intel.dmg** for Macs with an Intel processor.

   Not sure? Open the Apple menu → **About This Mac**: it says **Chip: Apple M…** or
   **Processor: …Intel…**.
2. Open the .dmg and drag **File Converter** onto the **Applications** folder.
3. The app isn't signed with an Apple Developer ID yet, so the first time you open it macOS says it
   "could not verify" File Converter. Click **Done** (not Move to Trash), then open
   **System Settings → Privacy & Security**, scroll down to the message about File Converter, click
   **Open Anyway**, and confirm with your password. After that it opens normally.
   (On macOS 14 and older you can instead Control-click the app in Applications and choose **Open**.)

The Mac app includes FFmpeg, 7-Zip, yt-dlp and Deno, like the Windows one. VB-CABLE is Windows-only.
To add files you can also drop them on the app's Dock icon, or Control-click a file in Finder and
choose **Open With → File Converter**.

### Uninstalling on macOS

Drag **File Converter** from Applications to the Trash. To also remove your history and settings,
delete the folder `~/Library/Application Support/File Converter` (in Finder: **Go → Go to Folder…**).

## Using it

1. **Add files.** Drag files or whole folders into the window, or use **Add files** / **Add folder**.
2. **Choose a format.** Pick one format for everything with **Convert all files to**, or click the
   format next to a file to choose for just that file. Only formats that work for each file are
   listed, grouped by kind, with a search box.
3. **Convert.** Choose where to save (next to the originals, or a folder you pick) and what to do if a
   file with the same name exists (keep both, skip, or replace), then press **Convert**.

### Download from a YouTube link

Press **From a link** (or Ctrl+D), or just paste a YouTube link into the window (Ctrl+V). Choose
**MP4 video** or **MP3 audio** and a quality, then **Download**. You can queue several links; each
shows its progress and can be cancelled, and finished files can be opened, shown in their folder, or
sent to the list to convert to something else. Downloads go to your Downloads folder unless you pick
another, and appear in **History** with a **Download again** button.

MP4s prefer H.264 video and AAC sound so they play everywhere; MP3s get the video's title, channel
and thumbnail as their tags and cover art. Other sites that [yt-dlp](https://github.com/yt-dlp/yt-dlp)
supports work too. Single videos only: a playlist link is refused with a hint.

**Signing in.** YouTube sometimes asks "Sign in to confirm you're not a bot", and age-restricted or
members-only videos need an account. When that happens, the app uses the YouTube sign-in from a
browser on your computer: it tries each one it finds (Firefox first), and stops at the first that
works. yt-dlp reads the browser's cookies locally and only sends them to YouTube. **Use sign-in from**
in the download window can pick one browser to always use, or turn this off. On Windows, Firefox is
the most reliable choice. Chrome, Edge and other Chromium browsers lock their cookies while they're
open, and newer versions encrypt them in a way yt-dlp often can't read. The error message says which
problem it hit and what to do.

Only download videos you made yourself or have permission to use. The app says so in the download
window.

The Windows and Mac apps ship [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [Deno](https://deno.com) (the
JavaScript runtime yt-dlp needs for YouTube). YouTube changes often and old versions of yt-dlp stop
working, so the app runs yt-dlp from a copy in its data folder that can update itself: when a download
fails for an unknown reason, it updates yt-dlp and tries once more, and **Update the downloader** in
the download window does it on demand. On Linux, install `yt-dlp` and `deno` (or Node.js 22+)
yourself.

### Features

- Batch queue showing each file's name, detected type, size, chosen format and live status
  (Waiting, Converting with %, Done, Failed, Skipped, Cancelled), with per-file and overall progress
  and a time estimate.
- File types are detected from their **content** (magic bytes) as well as their extension, so a PNG
  saved as `.jpg` is still handled correctly (and flagged in the list).
- Quality presets (**Smaller file / Balanced / Best quality**) plus an **Advanced options** section:
  image quality and size, keep/strip photo metadata, background colour, PDF page size, PDF/SVG render
  DPI, audio bitrate/sample rate/channels, video codec/resolution/CRF/frame rate/speed, GIF settings,
  frame extraction interval, CSV separator and Excel-friendly encoding, JSON formatting, paper size
  and archive compression level. Only options relevant to the files in the list are shown.
- **Combine into one file**: merge several PDFs, or images/documents, into a single PDF, or
  several files into one ZIP / 7z / TAR.GZ.
- Conversions run in a background process: the window never freezes, and **Cancel** stops work
  immediately and cleans up partial files.
- Clear error messages that say what went wrong and what to try; technical details and a log
  file are one click away (**Why?** next to the file, or the **Details** button).
- Light and dark themes (follows the system by default), remembered settings (output folder, theme,
  quality, last format per file type, window size), a desktop notification when a long batch finishes,
  keyboard shortcuts, tooltips and screen-reader labels.
- **History** (clock button, or Ctrl+H): every conversion is remembered on your computer, with
  search, a filter for failed ones, **Open** / **Show** for the result, **Convert again**, and
  **Clear history**. Files you've converted before are marked **Converted before** in the list, even
  if they were renamed or moved, with a **Show** button for the earlier result. Turn it off with
  **Keep a history** in the History window.
- **Fast and light**: changing only the container (e.g. MOV → MP4, MKV → MP4, or the sound of an
  MP4 → M4A) copies the streams instead of re-encoding (about 150× faster here, no quality loss);
  H.264/H.265 use the graphics card when one works (NVIDIA, Intel, AMD, Apple), falling back to the
  processor; several files convert at once (one per core, leaving one free, but only one video at a
  time); conversions run at below-normal priority so the computer stays responsive; and the
  converter process quits after 45 seconds idle to give its memory back.
- Originals are never modified or deleted. Output is written to a scratch folder first and only moved
  into place when complete; "Replace" never replaces the source file itself.

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Ctrl+O / Ctrl+Shift+O | Add files / add folder |
| Ctrl+F | Choose format for all files |
| Ctrl+Enter | Convert |
| Ctrl+D, or Ctrl+V outside a text box | Download from a YouTube link |
| Ctrl+. | Cancel all |
| Ctrl+A, ↑/↓, Enter, Delete | Select files, move through the list, pick a file's format, remove from list |
| Ctrl+Shift+L | Toggle light/dark |
| Ctrl+H | History of past conversions (⌘Y on macOS) |
| Ctrl+L | Details and log |
| Ctrl+ + / Ctrl+ − | Bigger / smaller text |
| F1 | Help and the full list of supported formats |

On macOS use ⌘ instead of Ctrl (⌘↩ to convert, ⌫ to remove files from the list, ⌘? for help).
The app's own Help → Keyboard shortcuts list shows the Mac keys on a Mac.

## Supported conversions

Generated from the code with `node scripts/format-table.js`. Every file, including unrecognised
ones, can also be compressed to ZIP / 7z / TAR.GZ or Base64-encoded. Images, audio and video can
also be "converted" to their own format to resize or compress them; a PDF can be re-saved to
shrink it.

### Images

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| PNG (.png) | JPG, WebP, AVIF, GIF, BMP, TIFF, ICO, PNG, PDF | – |
| JPG (.jpg .jpeg .jpe .jfif) | PNG, WebP, AVIF, GIF, BMP, TIFF, ICO, JPG, PDF | – |
| WebP (.webp) | PNG, JPG, AVIF, GIF, BMP, TIFF, ICO, WebP, PDF | – |
| AVIF (.avif) | PNG, JPG, WebP, GIF, BMP, TIFF, ICO, AVIF, PDF | – |
| GIF (.gif) | PNG, JPG, WebP, AVIF, BMP, TIFF, ICO, GIF, MP4, WebM, PDF | – |
| BMP (.bmp .dib) | PNG, JPG, WebP, AVIF, GIF, TIFF, ICO, BMP, PDF | – |
| TIFF (.tiff .tif) | PNG, JPG, WebP, AVIF, GIF, BMP, ICO, TIFF, PDF | – |
| ICO (.ico) | PNG, JPG, WebP, AVIF, GIF, BMP, TIFF, ICO, PDF | – |
| HEIC (.heic .heif .hif) | PNG, JPG, WebP, AVIF, GIF, BMP, TIFF, ICO, PDF | – |
| SVG (.svg) | PNG, JPG, WebP, AVIF, GIF, BMP, TIFF, ICO, PDF | – |
| Camera RAW (.dng .cr2 .cr3 .nef .nrw .arw .srf .sr2 .orf .rw2 .raf .pef .srw .x3f .erf .kdc .mrw .3fr .rwl .iiq) | PNG, JPG, WebP, AVIF, GIF, BMP, TIFF, ICO, PDF | – |

### Audio

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| MP3 (.mp3) | WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, MP3 | – |
| WAV (.wav .wave) | MP3, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, WAV | – |
| FLAC (.flac) | MP3, WAV, AAC, M4A, OGG, Opus, WMA, AIFF, FLAC | – |
| AAC (.aac) | MP3, WAV, FLAC, M4A, OGG, Opus, WMA, AIFF, AAC | – |
| M4A (.m4a .m4b) | MP3, WAV, FLAC, AAC, OGG, Opus, WMA, AIFF, M4A | – |
| OGG (.ogg .oga) | MP3, WAV, FLAC, AAC, M4A, Opus, WMA, AIFF, OGG | – |
| Opus (.opus) | MP3, WAV, FLAC, AAC, M4A, OGG, WMA, AIFF, Opus | – |
| WMA (.wma) | MP3, WAV, FLAC, AAC, M4A, OGG, Opus, AIFF, WMA | – |
| AIFF (.aiff .aif .aifc) | MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF | – |
| AMR (.amr) | MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF | – |

### Video

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| MP4 (.mp4 .m4v) | MKV, MOV, AVI, WebM, WMV, FLV, MP4, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| MKV (.mkv) | MP4, MOV, AVI, WebM, WMV, FLV, MKV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| MOV (.mov .qt) | MP4, MKV, AVI, WebM, WMV, FLV, MOV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| AVI (.avi) | MP4, MKV, MOV, WebM, WMV, FLV, AVI, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| WebM (.webm) | MP4, MKV, MOV, AVI, WMV, FLV, WebM, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| WMV (.wmv .asf) | MP4, MKV, MOV, AVI, WebM, FLV, WMV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| FLV (.flv) | MP4, MKV, MOV, AVI, WebM, WMV, FLV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| MPEG (.mpg .mpeg .m2v .vob) | MP4, MKV, MOV, AVI, WebM, WMV, FLV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| MPEG-TS (.ts .mts .m2ts) | MP4, MKV, MOV, AVI, WebM, WMV, FLV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |
| 3GP (.3gp .3g2) | MP4, MKV, MOV, AVI, WebM, WMV, FLV, GIF, MP3, WAV, FLAC, AAC, M4A, OGG, Opus, WMA, AIFF, Frames (images) | – |

### Documents

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| PDF (.pdf) | TXT, PDF, PNG, JPG, WebP, TIFF, Split pages | DOCX, ODT (LibreOffice); EPUB, MOBI, AZW3 (Calibre) |
| DOCX (.docx) | – | PDF, DOC (LibreOffice); ODT, RTF, TXT, Markdown, HTML, LaTeX, reStructuredText, Org, EPUB (Pandoc); MOBI, AZW3, FB2 (Calibre) |
| DOC (.doc) | – | PDF, DOCX, ODT, RTF, TXT, HTML (LibreOffice) |
| ODT (.odt) | – | PDF, DOC (LibreOffice); DOCX, RTF, TXT, Markdown, HTML, LaTeX, reStructuredText, Org, EPUB (Pandoc); MOBI, AZW3, FB2 (Calibre) |
| RTF (.rtf) | – | PDF, DOC (LibreOffice); DOCX, ODT, TXT, Markdown, HTML, LaTeX, reStructuredText, Org, EPUB (Pandoc); MOBI, AZW3, FB2 (Calibre) |
| TXT (.txt .text .log) | PDF, HTML | DOCX, ODT, RTF, Markdown, LaTeX, reStructuredText, Org, EPUB (Pandoc); DOC (LibreOffice); MOBI, AZW3, FB2 (Calibre) |
| Markdown (.md .markdown .mdown .mkd) | PDF, HTML | DOCX, ODT, RTF, TXT, LaTeX, reStructuredText, Org, EPUB (Pandoc); MOBI, AZW3, FB2 (Calibre) |
| HTML (.html .htm .xhtml) | PDF | DOCX, ODT, RTF, TXT, Markdown, LaTeX, reStructuredText, Org, EPUB (Pandoc); DOC (LibreOffice); MOBI, AZW3, FB2 (Calibre) |
| LaTeX (.tex .latex) | – | PDF, DOCX, ODT, RTF, TXT, Markdown, HTML, reStructuredText, Org, EPUB (Pandoc) |
| reStructuredText (.rst) | – | PDF, DOCX, ODT, RTF, TXT, Markdown, HTML, LaTeX, Org, EPUB (Pandoc) |
| Org (.org) | – | PDF, DOCX, ODT, RTF, TXT, Markdown, HTML, LaTeX, reStructuredText, EPUB (Pandoc) |

### Presentations

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| PPTX (.pptx) | – | PPT, ODP, PNG, JPG, PDF (LibreOffice) |
| PPT (.ppt .pps) | – | PPTX, ODP, PNG, JPG, PDF (LibreOffice) |
| ODP (.odp) | – | PPTX, PPT, PNG, JPG, PDF (LibreOffice) |

### Data & Spreadsheets

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| CSV (.csv) | TSV, XLSX, JSON, XML, YAML, TOML, SQLite, HTML | XLS, ODS, PDF (LibreOffice) |
| TSV (.tsv .tab) | CSV, XLSX, JSON, XML, YAML, TOML, SQLite, HTML | XLS, ODS, PDF (LibreOffice) |
| XLSX (.xlsx .xlsm) | CSV, TSV, JSON, XML, YAML, TOML, SQLite, HTML | XLS, ODS, PDF (LibreOffice) |
| XLS (.xls) | – | CSV, TSV, XLSX, ODS, JSON, XML, YAML, TOML, SQLite, PDF, HTML (LibreOffice) |
| ODS (.ods) | – | CSV, TSV, XLSX, XLS, JSON, XML, YAML, TOML, SQLite, PDF, HTML (LibreOffice) |
| JSON (.json) | CSV, TSV, XLSX, XML, YAML, TOML, SQLite, HTML | XLS, ODS (LibreOffice) |
| XML (.xml) | CSV, TSV, XLSX, JSON, YAML, TOML, SQLite, HTML | XLS, ODS (LibreOffice) |
| YAML (.yaml .yml) | CSV, TSV, XLSX, JSON, XML, TOML, SQLite, HTML | XLS, ODS (LibreOffice) |
| TOML (.toml) | CSV, TSV, XLSX, JSON, XML, YAML, SQLite, HTML | XLS, ODS (LibreOffice) |
| SQLite (.sqlite .sqlite3 .db .db3) | CSV, TSV, XLSX, JSON, XML, YAML, TOML, HTML | XLS, ODS (LibreOffice) |

### Archives

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| ZIP (.zip) | 7z, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, Base64, Extract files | – |
| 7z (.7z) | ZIP, TAR, TAR.GZ, TAR.BZ2, TAR.XZ, Base64, Extract files | – |
| TAR (.tar) | ZIP, 7z, TAR.GZ, TAR.BZ2, TAR.XZ, Base64, Extract files | – |
| TAR.GZ (.tar.gz .tgz) | ZIP, 7z, TAR, TAR.BZ2, TAR.XZ, Base64, Extract files | – |
| TAR.BZ2 (.tar.bz2 .tbz2 .tbz) | ZIP, 7z, TAR, TAR.GZ, TAR.XZ, Base64, Extract files | – |
| TAR.XZ (.tar.xz .txz) | ZIP, 7z, TAR, TAR.GZ, TAR.BZ2, Base64, Extract files | – |

### Ebooks

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| EPUB (.epub) | – | MOBI, AZW3, FB2 (Calibre); PDF, DOCX, ODT, RTF, TXT, Markdown, HTML, LaTeX, reStructuredText, Org (Pandoc) |
| MOBI (.mobi .prc) | – | EPUB, AZW3, FB2, PDF, DOCX, TXT (Calibre) |
| AZW3 (.azw3 .azw .kf8) | – | EPUB, MOBI, FB2, PDF, DOCX, TXT (Calibre) |
| FB2 (.fb2) | – | EPUB, MOBI, AZW3, PDF, DOCX, TXT (Calibre) |

### Subtitles

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| SRT (.srt) | VTT, ASS | – |
| VTT (.vtt) | SRT, ASS | – |
| ASS (.ass .ssa) | SRT, VTT | – |

### Tools

| From | To (no extra install) | To (needs an optional program) |
|---|---|---|
| Base64 (.b64 .base64) | Decode Base64 | – |

Notes:

- **Camera RAW** files are converted from the full-size JPEG preview the camera embeds in them
  (which is what most photo viewers show). Decoding the raw sensor data itself isn't supported.
- **M4P** songs (Apple Music and the old iTunes Store) are copy-protected, so they can't be converted.
  The app says so as soon as you add one.
- **HEIC** can be read but not written (no free HEIC encoder is available); use AVIF for a modern
  small format.
- **PDF to Word/ODT** keeps the text, but complex layouts won't match exactly.
- **PDF to text** needs selectable text; scanned PDFs (pictures of pages) produce a clear
  "no text found" message rather than an empty file.
- **Markdown, HTML and text to PDF** use the app's built-in browser engine, so they need nothing
  extra. Word/ODT/RTF to PDF use LibreOffice for the best fidelity, or fall back to Pandoc plus the
  built-in engine if only Pandoc is installed.

## Optional programs

FFmpeg (audio and video) and 7-Zip (archives) are bundled. Everything else for
images, PDFs, data and Markdown is built in. These free programs unlock the remaining formats; the
app detects them at startup, greys out only the conversions that need a missing one, and explains
how to install it (**Help → Extra programs**, then **Check again**, no restart needed):

| Program | Unlocks | Install |
|---|---|---|
| [LibreOffice](https://www.libreoffice.org/download/download/) | PDF output from Word/ODT/RTF, old .doc/.xls/.ppt, slides (PPTX/ODP) to PDF/images, XLS/ODS, PDF to Word | Windows/macOS installer; Linux: `libreoffice` package |
| [Pandoc](https://pandoc.org/installing.html) | Word ⇄ Markdown/HTML/RTF/ODT/ePub/LaTeX and other text-document conversions | Windows/macOS installer or `brew install pandoc`; Linux: `pandoc` package |
| [Calibre](https://calibre-ebook.com/download) | Kindle formats (MOBI, AZW3) and FB2 | Installer from calibre-ebook.com |

If the bundled FFmpeg crashes on a particular file and an FFmpeg is installed on the system, the app
retries with the system one automatically.

## Development

Requires Node.js 22 or newer.

```sh
npm install
npm start            # run the app
npm test             # unit tests (registry, detection, data, engine edge cases, worker)
npm run smoke        # end-to-end: generates samples and runs every available conversion
npm run smoke image  # ...only for one category or format
npm run bench        # times a fixed set of conversions (bench -- --list for names)
npm run try-download # a real YouTube download, MP4 and MP3, with yt-dlp from vendor/bin or the system
```

### Building installers

The installers are built by GitHub Actions (`.github/workflows/installers.yml`) for every pull
request: the Windows installer on a Windows machine, and the two Mac .dmg files on an Apple Silicon
Mac and an Intel Mac. Each Mac build is installed from its .dmg and then converts a set of sample
files through the app's window (`scripts/app-check.js`); screenshots are kept as the run's
**Screenshots-macOS-…** artifacts. Download the installers from the run's **File-Converter-Windows**,
**File-Converter-macOS-Apple-Silicon** and **File-Converter-macOS-Intel** artifacts. To publish a
release, set `version` in `package.json`, then push a matching tag
(`git tag v1.0.0 && git push origin v1.0.0`); once every build has passed, all the installers are
attached to one GitHub Release.

To build locally:

```sh
npm run dist:win     # Windows one-click installer + portable .exe — run on Windows
npm run dist:mac     # macOS .dmg for the Mac you're on — run on a Mac
npm run dist:linux   # Linux AppImage and .deb
```

For YouTube downloads in a local build, put yt-dlp and Deno in `vendor/bin/` first: `yt-dlp.exe`
and `deno.exe` on Windows, `yt-dlp` (renamed from `yt-dlp_macos`) and `deno` on a Mac (the workflow
shows where to get them). They're packaged into the app's resources `bin` folder.

The VB-CABLE driver package is in `build/vb-cable/`, unmodified, and `build/installer.nsh` installs it.
To update it, replace the folder's contents with the new package from
[vb-cable.com](https://www.vb-cable.com) and update the checksums in `tests/vbcable.test.js`.

Output goes to `dist/`. Each platform's installer must be built on that platform (bundled FFmpeg,
7-Zip and sharp are platform-specific, and a Mac build is for the kind of Mac it's built on). The
installers are not code-signed yet (the Mac app has an ad-hoc signature), so Windows SmartScreen and
macOS Gatekeeper will warn on first launch.

### Project layout

```
src/
  engine/              conversion engine (no Electron dependency, testable with plain Node)
    formats.js         the format catalog: id, label, category, extensions
    registry.js        the routing table: which inputs go to which outputs, and how
    detect.js          file-type detection from content (magic bytes) and extension
    index.js           runs one job: validation, scratch folder, collision handling
    options.js         quality presets and Advanced options (the UI is generated from this)
    tools.js           finds FFmpeg, 7-Zip, Pandoc, LibreOffice, Calibre, yt-dlp
    errors.js          turns raw failures into friendly messages
    run.js             runs external programs with cancel/timeout support
    worker.js          background process that runs conversions
    converters/        media, image, pdf, document, office, data, archive, ebook, subtitle, misc
  main/                Electron main process: window, menus, settings, log, job runner, history,
                       download.js / downloadtools.js (YouTube links through yt-dlp)
renderer/              the interface (plain HTML/CSS/JS, no build step)
scripts/               smoke test, benchmark and README table generator
tests/                 unit tests (node --test)
```

### Adding a format

1. Add one line to `LIST` in `src/engine/formats.js` (id, label, category, extensions).
2. Add the id to a route in `ROUTES` in `src/engine/registry.js`, or add a new route line:
   `[inputs, outputs, converterFunction, toolsNeeded, note]`.
3. If content detection is possible, add a signature in `src/engine/detect.js`.

When several routes cover the same pair, the first one whose tools are installed is used, so put the
best converter first and fallbacks after it.

## Licence

File Converter's own code is released under the [MIT licence](LICENSE).

The packaged app also bundles third-party software under its own licences, including FFmpeg (GPL
build, via `ffmpeg-static`), 7-Zip (LGPL, via `7zip-bin`), MuPDF (AGPL-3.0, via `mupdf`), sharp and
libvips (Apache-2.0 / LGPL-3.0), and on Windows and macOS yt-dlp (Unlicense) and Deno (MIT). Because MuPDF is
AGPL-3.0 and FFmpeg is GPL, the installers as a whole are distributed under the terms of those
licences: the complete source code for every release is this repository at the matching tag, and
the sources of the bundled components are available from their projects.

The Windows installer also carries [VB-CABLE](https://www.vb-cable.com), a separate program by
VB-Audio (© Vincent Burel), which is not covered by the licences above. VB-CABLE is donationware, all
participations are welcome. It's included unmodified under
[VB-Audio's distribution terms](https://vb-audio.com/Services/licensing.htm), which require buying
licences to distribute it inside companies and other organisations.

## Contributing

Bug reports and pull requests are welcome. Please run `npm test` (and `npm run smoke` if you touched
a converter) before opening a pull request.
