// Runs conversion jobs in a background worker process, a few at a time,
// and reports their progress. If the worker dies, it's restarted and the
// jobs that were running are marked as failed. When there's nothing to do
// for a while the worker is shut down to give its memory back.
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { target, extOf, formatFromExt, FORMATS } = require('../engine/formats');

const WORKER = path.join(__dirname, '..', 'engine', 'worker.js');
const CPUS = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
// One job per core, leaving a core free so the computer stays responsive.
const MAX_PARALLEL = Math.max(1, Math.min(4, CPUS - 1));
const IDLE_MS = 45000;

// Video encoders (and LibreOffice) already use every core and a lot of
// memory, so only one of those runs at a time; light jobs fill the rest.
function isHeavy(job) {
  const to = target(job.to);
  const fromId = formatFromExt(extOf(job.input || (job.inputs || [])[0] || ''));
  const from = fromId ? FORMATS[fromId] : null;
  return Boolean((to && (to.category === 'video' || to.id === 'frames'))
    || (from && from.category === 'video')
    || (from && to && to.id === 'pdf' && (['document', 'presentation'].includes(from.category) || ['xlsx', 'xls', 'ods', 'csv'].includes(from.id))));
}

class JobRunner extends EventEmitter {
  /**
   * @param {object} o
   * @param {() => object} o.getTools current tool paths
   * @param {(op: string, args: object) => Promise<any>} o.host main-process helpers
   * @param {(...a: any[]) => void} o.log
   * @param {(file: string) => any} [o.fork] process factory (tests)
   * @param {number} [o.maxParallel]
   * @param {number} [o.idleMs] shut the worker down after this long idle
   */
  constructor({ getTools, host, log, fork, maxParallel = MAX_PARALLEL, idleMs = IDLE_MS }) {
    super();
    this.getTools = getTools;
    this.host = host;
    this.log = log;
    this.fork = fork || ((file) => require('electron').utilityProcess.fork(file, [], { serviceName: 'Converter', stdio: 'pipe' }));
    this.worker = null;
    this.pending = [];
    this.running = new Map(); // id -> job
    this.maxParallel = maxParallel;
    this.idleMs = idleMs;
    this.idleTimer = null;
  }

  ensureWorker() {
    clearTimeout(this.idleTimer);
    if (this.worker) return this.worker;
    const w = this.fork(WORKER);
    this.worker = w;
    w.on('message', (msg) => this.onMessage(msg));
    w.on('exit', (code) => {
      if (this.worker !== w) return;
      this.worker = null;
      this.log(`converter process exited (${code})`);
      for (const id of this.running.keys()) {
        this.emit('update', {
          id,
          state: 'failed',
          error: { message: 'The converter stopped unexpectedly.', hint: 'Try again. If it keeps happening, the file may be damaged.', detail: `worker exit code ${code}` },
        });
      }
      this.running.clear();
      this.pump();
    });
    if (w.stdout) w.stdout.on('data', (d) => this.log(`worker: ${String(d).trim()}`));
    if (w.stderr) w.stderr.on('data', (d) => this.log(`worker: ${String(d).trim()}`));
    w.postMessage({ type: 'init', tools: this.getTools() });
    return w;
  }

  // Re-send tool paths after "Check again" finds newly installed programs.
  refreshTools() {
    if (this.worker) this.worker.postMessage({ type: 'init', tools: this.getTools() });
  }

  add(jobs) {
    for (const job of jobs) {
      this.pending.push(job);
      this.emit('update', { id: job.id, state: 'queued' });
    }
    this.pump();
  }

  pump() {
    let heavy = [...this.running.values()].filter(isHeavy).length;
    for (let i = 0; i < this.pending.length && this.running.size < this.maxParallel;) {
      const job = this.pending[i];
      if (isHeavy(job)) {
        if (heavy) { i++; continue; } // wait for the other big job; light ones may go first
        heavy++;
      }
      this.pending.splice(i, 1);
      this.running.set(job.id, job);
      this.log(`start ${job.id}: ${(job.inputs || [job.input]).join(', ')} -> ${job.to}`);
      this.emit('update', { id: job.id, state: 'converting', progress: 0 });
      this.ensureWorker().postMessage({ type: 'run', job });
    }
    if (!this.running.size && !this.pending.length) {
      clearTimeout(this.idleTimer);
      if (this.worker && this.idleMs >= 0) this.idleTimer = setTimeout(() => this.release(), this.idleMs);
      this.emit('idle');
    }
  }

  // Stops an idle worker; the next job starts a fresh one.
  release() {
    if (!this.worker || this.busy) return;
    const w = this.worker;
    this.worker = null;
    this.log('converter process stopped while idle');
    w.kill();
  }

  cancel(ids) {
    const all = !ids;
    const set = new Set(ids || []);
    this.pending = this.pending.filter((job) => {
      if (all || set.has(job.id)) {
        this.emit('update', { id: job.id, state: 'cancelled' });
        return false;
      }
      return true;
    });
    for (const id of this.running.keys()) {
      if ((all || set.has(id)) && this.worker) this.worker.postMessage({ type: 'cancel', id });
    }
    this.pump();
  }

  async onMessage(msg) {
    switch (msg.type) {
      case 'progress': this.emit('update', { id: msg.id, state: 'converting', progress: msg.progress }); break;
      case 'note': this.emit('update', { id: msg.id, note: msg.note }); break;
      case 'log': this.log(msg.line); break;
      case 'done':
        this.running.delete(msg.id);
        this.log(`done ${msg.id}: ${msg.result.status} ${msg.result.output}`);
        this.emit('update', { id: msg.id, state: msg.result.status, output: msg.result.output, notes: msg.result.notes, progress: 1 });
        this.pump();
        break;
      case 'failed':
        this.running.delete(msg.id);
        this.log(`${msg.cancelled ? 'cancelled' : 'failed'} ${msg.id}: ${msg.error.message}${msg.error.detail ? `\n${msg.error.detail}` : ''}`);
        this.emit('update', { id: msg.id, state: msg.cancelled ? 'cancelled' : 'failed', error: msg.error });
        this.pump();
        break;
      case 'host': {
        const reply = (r) => this.worker && this.worker.postMessage({ type: 'host-result', reqId: msg.reqId, ...r });
        try {
          reply({ ok: true, value: await this.host(msg.op, msg.args) });
        } catch (e) {
          reply({ ok: false, error: e.message, detail: e.stack });
        }
        break;
      }
      default: break;
    }
  }

  get busy() {
    return this.running.size > 0 || this.pending.length > 0;
  }

  dispose() {
    clearTimeout(this.idleTimer);
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      for (const id of this.running.keys()) w.postMessage({ type: 'cancel', id });
      setTimeout(() => w.kill(), 500);
    }
  }
}

module.exports = { JobRunner, WORKER, MAX_PARALLEL, isHeavy };
