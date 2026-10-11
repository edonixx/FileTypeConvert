// Appends to a log file in the app's data folder and keeps recent lines in
// memory for the Details panel. Rotates at 2 MB, keeping one old file.
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 2 * 1024 * 1024;
const KEEP_LINES = 1000;

class Logger {
  constructor(dir) {
    this.file = path.join(dir, 'file-converter.log');
    this.lines = [];
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (fs.existsSync(this.file) && fs.statSync(this.file).size > MAX_BYTES) {
        fs.renameSync(this.file, `${this.file}.1`);
      }
    } catch {}
  }

  log(...parts) {
    const line = `${new Date().toISOString()} ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}`;
    this.lines.push(line);
    if (this.lines.length > KEEP_LINES) this.lines.splice(0, this.lines.length - KEEP_LINES);
    try { fs.appendFileSync(this.file, `${line}\n`); } catch {}
  }

  recent() {
    return this.lines.join('\n');
  }
}

module.exports = { Logger };
