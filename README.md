# File Converter

A desktop app (Electron) for converting files between formats. Drag files in,
pick a format for each (or "Convert all to"), and click Convert. Output goes
next to the original file unless you choose a different folder.

## What it converts

| Kind | From | To | Engine |
|---|---|---|---|
| Video | mp4, mov, mkv, webm, avi, flv, wmv, m4v, mpg, 3gp, ts | mp4, mov, mkv, webm, avi, gif, or audio only (mp3, wav, flac, m4a, ogg, opus) | ffmpeg (bundled) |
| Audio | mp3, wav, flac, m4a, aac, ogg, opus, wma, aiff | mp3, wav, flac, m4a, ogg, opus | ffmpeg (bundled) |
| Images | png, jpg, webp, avif, tiff, gif, bmp, ico, svg | png, jpg, webp, avif, tiff, gif, bmp, ico, pdf | sharp (bundled) |
| Documents | md, html, docx, odt, rtf, epub, txt, tex, rst, org | docx, odt, rtf, html, md, txt, epub, pdf | Pandoc, LibreOffice for PDF |
| Office | doc, xls/xlsx/ods/csv, ppt/pptx/odp | Word, spreadsheet or slide formats, pdf, html | LibreOffice |
| PDF | pdf | png, jpg (first page) | LibreOffice |

Video, audio and image conversion work out of the box. Document conversion
needs two free programs installed on your computer; the app shows a notice
if either is missing:

- Pandoc: https://pandoc.org/installing.html
- LibreOffice: https://www.libreoffice.org/download/

## Running it

Requires Node.js 18 or newer.

```sh
npm install
npm start          # open the app
npm test           # generate sample files and run every conversion
npm run dist       # build an installer for your OS into dist/
```

## Layout

- `main.js`, `preload.js`: Electron window and the bridge to the UI
- `renderer/`: the drag-and-drop interface
- `src/formats.js`: which formats go to which
- `src/convert.js`: the conversion engines
- `src/tools.js`: finds ffmpeg, Pandoc and LibreOffice
