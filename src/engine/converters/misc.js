// Base64 encode/decode. Streams in chunks so large files don't need to fit
// in memory.
const fs = require('fs');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { ConvertError } = require('../errors');
const { FORMATS, extOf } = require('../formats');
const { detectBuffer } = require('../detect');

const LINE = 76; // MIME line length

function encoder(total, progress) {
  let carry = Buffer.alloc(0);
  let col = 0;
  let done = 0;
  const wrap = (s) => {
    let out = '';
    for (let i = 0; i < s.length;) {
      const n = Math.min(LINE - col, s.length - i);
      out += s.slice(i, i + n);
      i += n;
      col += n;
      if (col === LINE) { out += '\n'; col = 0; }
    }
    return out;
  };
  return new Transform({
    transform(chunk, _enc, cb) {
      done += chunk.length;
      const buf = Buffer.concat([carry, chunk]);
      const usable = buf.length - (buf.length % 3); // encode whole 3-byte groups only
      carry = buf.subarray(usable);
      progress(total ? done / total : 0);
      cb(null, wrap(buf.subarray(0, usable).toString('base64')));
    },
    flush(cb) {
      const tail = wrap(carry.toString('base64'));
      cb(null, col ? `${tail}\n` : tail);
    },
  });
}

function decoder(total, progress) {
  let carry = '';
  let done = 0;
  return new Transform({
    transform(chunk, _enc, cb) {
      done += chunk.length;
      // Strip whitespace and an optional "data:...;base64," prefix.
      let s = carry + chunk.toString('latin1').replace(/\s+/g, '');
      if (!done || done === chunk.length) s = s.replace(/^data:[^,]*;base64,/, '');
      if (/[^A-Za-z0-9+/=_-]/.test(s)) return cb(new ConvertError("This file isn't valid Base64 text.", 'Check it only contains Base64 characters.'));
      const usable = s.length - (s.length % 4);
      carry = s.slice(usable);
      progress(total ? done / total : 0);
      cb(null, Buffer.from(s.slice(0, usable), 'base64'));
    },
    flush(cb) {
      cb(null, carry ? Buffer.from(carry, 'base64') : Buffer.alloc(0));
    },
  });
}

async function encode(ctx) {
  const total = fs.statSync(ctx.input).size;
  await pipeline(fs.createReadStream(ctx.input), encoder(total, ctx.progress), fs.createWriteStream(ctx.output), { signal: ctx.signal });
}

// "photo.png.b64" decodes to "photo.png". With no inner extension, the
// decoded content decides it.
async function decode(ctx) {
  const total = fs.statSync(ctx.input).size;
  const tmp = `${ctx.output}.part`;
  await pipeline(fs.createReadStream(ctx.input), decoder(total, ctx.progress), fs.createWriteStream(tmp), { signal: ctx.signal });
  let name = ctx.name;
  if (!extOf(name)) {
    const fd = fs.openSync(tmp, 'r');
    const head = Buffer.alloc(8192);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const found = detectBuffer(head.subarray(0, n)).format;
    name = `${name}.${found ? FORMATS[found].ext : 'bin'}`;
  }
  const out = require('path').join(require('path').dirname(ctx.output), name);
  fs.renameSync(tmp, out);
  return out;
}

module.exports = { encode, decode };
