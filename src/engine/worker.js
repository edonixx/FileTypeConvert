// Background process that runs conversions, so heavy work never blocks the
// window. Started by the main process with Electron's utilityProcess (or
// child_process.fork in tests). Protocol, one message object each way:
//
//   in:  {type:'init', tools}  {type:'run', job}  {type:'cancel', id}
//        {type:'host-result', reqId, ok, error}
//   out: {type:'progress', id, progress}  {type:'note', id, note}
//        {type:'done', id, result}  {type:'failed', id, error, cancelled}
//        {type:'log', line}  {type:'host', reqId, op, args}
const os = require('os');
const { convert } = require('./index');
const { friendly } = require('./errors');

const port = process.parentPort; // set when running under Electron
const send = (msg) => (port ? port.postMessage(msg) : process.send(msg));
const onMessage = (fn) => (port ? port.on('message', (e) => fn(e.data)) : process.on('message', fn));

// Below-normal priority, inherited by FFmpeg and the other helpers, so a
// big conversion never makes the rest of the computer sluggish. It still
// gets the whole processor when nothing else wants it.
try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}

let tools = {};
const running = new Map(); // job id -> AbortController
const hostCalls = new Map(); // reqId -> {resolve, reject}
let nextReq = 1;

// Asks the main process to do something only it can (e.g. print to PDF
// with Chromium).
function host(op, args) {
  const reqId = nextReq++;
  return new Promise((resolve, reject) => {
    hostCalls.set(reqId, { resolve, reject });
    send({ type: 'host', reqId, op, args });
  });
}

async function runJob(job) {
  const controller = new AbortController();
  running.set(job.id, controller);
  let last = 0;
  try {
    const result = await convert(job, {
      tools,
      signal: controller.signal,
      host: tools.electron ? host : null,
      onProgress(p) {
        // Throttle: only report visible changes.
        if (p === 1 || p - last >= 0.005) {
          last = p;
          send({ type: 'progress', id: job.id, progress: p });
        }
      },
      onNote: (note) => send({ type: 'note', id: job.id, note }),
      log: (line) => send({ type: 'log', line: `[${job.id}] ${line}` }),
    });
    send({ type: 'done', id: job.id, result });
  } catch (e) {
    const cancelled = controller.signal.aborted || e.name === 'CancelledError';
    send({ type: 'failed', id: job.id, cancelled, error: cancelled ? { message: 'Cancelled', hint: '', detail: '' } : friendly(e) });
  } finally {
    running.delete(job.id);
  }
}

onMessage((msg) => {
  switch (msg.type) {
    case 'init': tools = msg.tools || {}; break;
    case 'run': runJob(msg.job); break;
    case 'cancel': {
      const c = running.get(msg.id);
      if (c) c.abort();
      break;
    }
    case 'host-result': {
      const call = hostCalls.get(msg.reqId);
      if (!call) break;
      hostCalls.delete(msg.reqId);
      if (msg.ok) call.resolve(msg.value);
      else call.reject(Object.assign(new Error(msg.error || 'Host operation failed'), { detail: msg.detail || '' }));
      break;
    }
    default: break;
  }
});

process.on('uncaughtException', (e) => send({ type: 'log', line: `worker error: ${e.stack || e}` }));
process.on('unhandledRejection', (e) => send({ type: 'log', line: `worker rejection: ${(e && e.stack) || e}` }));
