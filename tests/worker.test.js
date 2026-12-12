// The background worker protocol, driven through the same JobRunner the app
// uses, but with child_process.fork instead of Electron's utilityProcess.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { JobRunner } = require('../src/main/jobs');
const { detectTools } = require('../src/engine/tools');

function forkAdapter(file) {
  const child = fork(file, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return {
    on: (ev, fn) => child.on(ev, fn),
    postMessage: (m) => child.connected && child.send(m),
    kill: () => child.kill(),
  };
}

test('runs jobs in the background and reports progress and results', async () => {
  const tools = await detectTools();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-test-'));
  fs.writeFileSync(path.join(dir, 'a.csv'), 'x,y\n1,2\n');
  fs.writeFileSync(path.join(dir, 'b.csv'), 'x,y\n3,4\n');
  fs.writeFileSync(path.join(dir, 'empty.csv'), '');
  const runner = new JobRunner({ getTools: () => tools, host: async () => null, log: () => {}, fork: forkAdapter });
  const updates = [];
  runner.on('update', (u) => updates.push(u));
  const idle = new Promise((resolve) => runner.on('idle', resolve));
  runner.add([
    { id: 'a', input: path.join(dir, 'a.csv'), to: 'json' },
    { id: 'b', input: path.join(dir, 'b.csv'), to: 'xlsx' },
    { id: 'e', input: path.join(dir, 'empty.csv'), to: 'json' },
  ]);
  await idle;
  runner.dispose();
  const final = (id) => updates.filter((u) => u.id === id && u.state).pop();
  assert.equal(final('a').state, 'done');
  assert.equal(final('b').state, 'done');
  assert.equal(final('e').state, 'failed');
  assert.match(final('e').error.message, /empty/);
  assert.ok(fs.existsSync(path.join(dir, 'a.json')));
  assert.ok(updates.some((u) => u.id === 'a' && u.state === 'queued'));
  fs.rmSync(dir, { recursive: true, force: true });
});

// A pretend worker that finishes each job when told to.
function fakeWorkers() {
  const started = [];
  let killed = 0;
  let worker = null;
  const fork = () => {
    const handlers = {};
    worker = {
      on: (ev, fn) => { handlers[ev] = fn; },
      postMessage: (m) => { if (m.type === 'run') started.push(m.job.id); },
      kill: () => { killed++; },
      finish: (id) => handlers.message({ type: 'done', id, result: { status: 'done', output: `/out/${id}`, notes: [] } }),
    };
    return worker;
  };
  return { fork, started, worker: () => worker, killed: () => killed };
}

test('runs light jobs side by side but only one video at a time', () => {
  const w = fakeWorkers();
  const runner = new JobRunner({ getTools: () => ({}), host: async () => null, log: () => {}, fork: w.fork, maxParallel: 3, idleMs: -1 });
  runner.add([
    { id: 'v1', input: '/a.mov', to: 'mp4' },
    { id: 'v2', input: '/b.mov', to: 'mp4' },
    { id: 'i1', input: '/a.jpg', to: 'webp' },
    { id: 'i2', input: '/b.jpg', to: 'webp' },
    { id: 'i3', input: '/c.jpg', to: 'webp' },
  ]);
  assert.deepEqual(w.started, ['v1', 'i1', 'i2']);
  w.worker().finish('v1');
  assert.deepEqual(w.started, ['v1', 'i1', 'i2', 'v2']);
  w.worker().finish('i1');
  assert.deepEqual(w.started, ['v1', 'i1', 'i2', 'v2', 'i3']);
  runner.dispose();
});

test('stops the worker after being idle and starts a new one when needed', async () => {
  const w = fakeWorkers();
  const runner = new JobRunner({ getTools: () => ({}), host: async () => null, log: () => {}, fork: w.fork, idleMs: 20 });
  runner.add([{ id: 'a', input: '/a.csv', to: 'json' }]);
  const first = w.worker();
  first.finish('a');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(w.killed(), 1);
  runner.add([{ id: 'b', input: '/b.csv', to: 'json' }]);
  assert.notEqual(w.worker(), first);
  assert.deepEqual(w.started, ['a', 'b']);
  runner.dispose();
});
