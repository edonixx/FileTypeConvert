// Runs conversion jobs in a background worker process, a few at a time,
// and reports their progress. If the worker dies, it's restarted and the
// jobs that were running are marked as failed.
const path = require('path');
const { EventEmitter } = require('events');

const WORKER = path.join(__dirname, '..', 'engine', 'worker.js');
const MAX_PARALLEL = 2;

class JobRunner extends EventEmitter {
  /**
   * @param {object} o
   * @param {() => object} o.getTools current tool paths
   * @param {(op: string, args: object) => Promise<any>} o.host main-process helpers
   * @param {(...a: any[]) => void} o.log
   * @param {(file: string) => any} [o.fork] process factory (tests)
   */
  constructor({ getTools, host, log, fork }) {
    super();
    this.getTools = getTools;
    this.host = host;
    this.log = log;
    this.fork = fork || ((file) => require('electron').utilityProcess.fork(file, [], { serviceName: 'Converter', stdio: 'pipe' }));
    this.worker = null;
    this.pending = [];
    this.running = new Set();
  }

  ensureWorker() {
    if (this.worker) return this.worker;
    const w = this.fork(WORKER);
    this.worker = w;
    w.on('message', (msg) => this.onMessage(msg));
    w.on('exit', (code) => {
      if (this.worker !== w) return;
      this.worker = null;
      this.log(`converter process exited (${code})`);
      for (const id of this.running) {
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
    while (this.running.size < MAX_PARALLEL && this.pending.length) {
      const job = this.pending.shift();
      this.running.add(job.id);
      this.log(`start ${job.id}: ${(job.inputs || [job.input]).join(', ')} -> ${job.to}`);
      this.emit('update', { id: job.id, state: 'converting', progress: 0 });
      this.ensureWorker().postMessage({ type: 'run', job });
    }
    if (!this.running.size && !this.pending.length) this.emit('idle');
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
    for (const id of this.running) {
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
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      for (const id of this.running) w.postMessage({ type: 'cancel', id });
      setTimeout(() => w.kill(), 500);
    }
  }
}

module.exports = { JobRunner, WORKER };
