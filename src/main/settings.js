// User settings, saved as JSON in the app's data folder so they survive
// restarts (last output folder, theme, quality preset, chosen formats...).
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'system', // 'system' | 'light' | 'dark'
  outputMode: 'source', // 'source' (next to each file) | 'custom'
  outputDir: '',
  conflict: 'rename', // 'rename' | 'skip' | 'overwrite'
  preset: 'balanced',
  advanced: {}, // option overrides on top of the preset
  advancedOpen: false,
  lastTargets: {}, // input format -> last chosen output
  notify: true,
  keepHistory: true, // remember finished conversions (History window)
  downloadDir: '', // where links are downloaded to ('' = the Downloads folder)
  downloadKind: 'mp4', // 'mp4' | 'mp3'
  downloadVideoQuality: '1080',
  downloadAudioQuality: '192',
  downloadBrowser: 'auto', // whose YouTube sign-in to use: 'auto' (when asked), 'none', or a browser
  windowBounds: null,
};

const ENUMS = {
  theme: ['system', 'light', 'dark'],
  outputMode: ['source', 'custom'],
  conflict: ['rename', 'skip', 'overwrite'],
  preset: ['small', 'balanced', 'best'],
  downloadKind: ['mp4', 'mp3'],
  downloadVideoQuality: ['best', '2160', '1440', '1080', '720', '480'],
  downloadAudioQuality: ['320', '192', '128'],
  downloadBrowser: ['auto', 'none', 'firefox', 'chrome', 'edge', 'brave', 'opera', 'vivaldi', 'chromium', 'safari'],
};

class Settings {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    this.data = { ...DEFAULTS };
    try {
      this.data = this.sanitize({ ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.file, 'utf8')) });
    } catch {
      // Missing or unreadable: start with defaults.
    }
    this.timer = null;
  }

  sanitize(d) {
    for (const [k, allowed] of Object.entries(ENUMS)) if (!allowed.includes(d[k])) d[k] = DEFAULTS[k];
    for (const k of ['advanced', 'lastTargets']) if (!d[k] || typeof d[k] !== 'object' || Array.isArray(d[k])) d[k] = {};
    if (typeof d.outputDir !== 'string') d.outputDir = '';
    if (typeof d.downloadDir !== 'string') d.downloadDir = '';
    return d;
  }

  get(key) {
    return key ? this.data[key] : { ...this.data };
  }

  set(patch) {
    this.data = this.sanitize({ ...this.data, ...patch });
    this.saveSoon();
    return this.get();
  }

  saveSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 300);
  }

  // Write to a temp file then rename, so a crash can't leave half a file.
  save() {
    clearTimeout(this.timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch {
      // Not fatal: settings just won't persist this time.
    }
  }
}

module.exports = { Settings, DEFAULTS };
