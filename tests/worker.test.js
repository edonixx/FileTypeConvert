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
