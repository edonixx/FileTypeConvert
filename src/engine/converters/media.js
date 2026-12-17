// Video and audio conversions with FFmpeg.
const fs = require('fs');
const path = require('path');
const { ConvertError, friendly } = require('../errors');
const { PRESETS } = require('../options');
const { run } = require('../run');

// Reads duration, size and stream info from `ffmpeg -i` output. ffmpeg exits
// with an error when given no output file, so the failure is expected.
// The whole report is kept: files with many tracks or a lot of metadata
// print well over the few KB that error messages keep.
async function probe(ctx, input = ctx.input) {
  let text = '';
  let failure = null;
  try {
    await runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-i', input], {
      onStderr(s) { if (text.length < 4e6) text += s; },
    });
  } catch (e) {
    if (e.name === 'CancelledError' || e.crashed || e instanceof ConvertError) throw e;
    failure = e;
    if (!text) text = e.detail || '';
  }
  // If the bundled FFmpeg crashed and the system one was tried, only the
  // last report counts.
  const at = text.lastIndexOf('Input #0');
  const report = at >= 0 ? text.slice(at) : '';
  const info = { duration: 0, width: 0, height: 0, hasVideo: false, hasAudio: false, videoCodec: '', audioCodec: '', raw: text };
  if (!report) {
    // FFmpeg couldn't open the file at all: say why, rather than "no video".
    if (/Invalid data found|could not find codec parameters|moov atom not found/i.test(text)) {
      const err = new Error('Invalid data found when processing input');
      err.detail = text;
      throw err;
    }
    const why = friendly(Object.assign(new Error((failure && failure.message) || 'FFmpeg gave no report'), { detail: text }));
    if (why.message.startsWith('Something went wrong')) {
      throw new ConvertError("The app couldn't read this file.",
        "Make sure it has finished downloading or copying and isn't open in another program, then try again.", text);
    }
    throw new ConvertError(why.message, why.hint, why.detail);
  }
  const lines = report.split(/\r?\n/);
  const d = report.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (d) info.duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  // Skip cover-art "video" streams (attached pictures) in audio files.
  const vi = lines.findIndex((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
  if (vi >= 0) {
    const video = lines[vi];
    info.hasVideo = true;
    info.videoCodec = (video.match(/Video: (\w+)/) || [])[1] || '';
    const m = video.match(/, (\d{2,5})x(\d{2,5})/);
    if (m) { info.width = Number(m[1]); info.height = Number(m[2]); }
    // Phone videos are often stored landscape with a rotation flag. Only
    // this stream's own metadata counts.
    const next = lines.findIndex((l, i) => i > vi && /Stream #/.test(l));
    const block = lines.slice(vi, next < 0 ? undefined : next).join('\n');
    if (/rotation of -?90|rotate\s*:\s*-?(90|270)\b/.test(block)) [info.width, info.height] = [info.height, info.width];
  }
  const audioLine = lines.find((l) => /Stream #.*Audio:/.test(l));
  info.hasAudio = Boolean(audioLine);
  if (audioLine) info.audioCodec = (audioLine.match(/Audio: (\w+)/) || [])[1] || '';
  return info;
}

const seconds = (h, m, s) => Number(h) * 3600 + Number(m) * 60 + Number(s);

// Runs FFmpeg; if the bundled build crashes on a file and a system FFmpeg
// is installed, tries that instead.
async function runFfmpeg(ctx, args, opts) {
  try {
    return await ctx.run(ctx.tools.ffmpeg, args, opts);
  } catch (e) {
    if (!e.crashed || !ctx.tools.ffmpegAlt) throw e;
    ctx.log('Bundled FFmpeg crashed; retrying with the system FFmpeg.');
    return ctx.run(ctx.tools.ffmpegAlt, args, opts);
  }
}

async function ffmpeg(ctx, args, duration) {
  await runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-y', ...args], {
    onStderr(s) {
      const all = [...s.matchAll(/time=(-?\d+):(\d+):([\d.]+)/g)];
      const t = all[all.length - 1];
      if (t && duration) ctx.progress(Math.max(0, Math.min(0.99, seconds(t[1], t[2], t[3]) / duration)));
    },
  });
}

// Target size that fits within `resolution` (applied to the short side, so
// "1080p" works for portrait videos too), never upscaling, always even.
function targetSize(info, resolution) {
  let { width: w, height: h } = info;
  if (!w || !h) return null;
  const limit = Number(resolution);
  if (limit && Math.min(w, h) > limit) {
    const f = limit / Math.min(w, h);
    w *= f;
    h *= f;
  }
  const even = (n) => Math.max(2, Math.round(n / 2) * 2);
  return [even(w), even(h)];
}

const SPEED = {
  x26x: { veryfast: 'veryfast', fast: 'fast', medium: 'medium', slow: 'slow' },
  // libvpx's -cpu-used 5 measured slower than 4 here, so 4 is the fastest used.
  vpx: { veryfast: '4', fast: '4', medium: '3', slow: '2' },
  aom: { veryfast: '8', fast: '7', medium: '6', slow: '4' },
};

// Which video codecs each container accepts; the first is the default.
const CONTAINER_CODECS = {
  mp4: ['h264', 'h265', 'av1', 'vp9'],
  mov: ['h264', 'h265'],
  mkv: ['h264', 'h265', 'vp9', 'av1'],
  webm: ['vp9', 'av1'],
  avi: ['mpeg4', 'h264'],
  flv: ['h264'],
  wmv: ['wmv2'],
};

function videoCodecArgs(codec, o) {
  const crf = Number(o.crf);
  switch (codec) {
    case 'h264': return ['-c:v', 'libx264', '-crf', String(crf), '-preset', SPEED.x26x[o.speed] || 'medium', '-pix_fmt', 'yuv420p'];
    // x265's CRF scale is ~5 higher than x264's for the same quality.
    case 'h265': return ['-c:v', 'libx265', '-crf', String(Math.min(51, crf + 5)), '-preset', SPEED.x26x[o.speed] || 'medium', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'];
    case 'vp9': return ['-c:v', 'libvpx-vp9', '-crf', String(Math.min(63, crf + 9)), '-b:v', '0', '-row-mt', '1', '-tile-columns', '2', '-deadline', 'good', '-cpu-used', SPEED.vpx[o.speed] || '4', '-pix_fmt', 'yuv420p'];
    case 'av1': return ['-c:v', 'libaom-av1', '-crf', String(Math.min(63, crf + 9)), '-b:v', '0', '-row-mt', '1', '-cpu-used', SPEED.aom[o.speed] || '6', '-pix_fmt', 'yuv420p'];
    // Older codecs use a 2 (best) .. 31 quantiser instead of CRF.
    case 'mpeg4': return ['-c:v', 'mpeg4', '-q:v', String(Math.max(2, Math.min(31, Math.round((crf - 14) / 3) + 2))), '-tag:v', 'XVID'];
    case 'wmv2': return ['-c:v', 'wmv2', '-q:v', String(Math.max(2, Math.min(31, Math.round((crf - 14) / 3) + 2)))];
    default: throw new ConvertError(`Unknown video codec ${codec}.`);
  }
}

const AUDIO_IN_VIDEO = {
  mp4: 'aac', mov: 'aac', mkv: 'aac', flv: 'aac', webm: 'libopus', avi: 'libmp3lame', wmv: 'wmav2',
};

// Codecs each container can hold as they are. When only the container
// changes, the streams are copied instead of re-encoded: seconds instead of
// minutes, and no quality loss. Names are as FFmpeg reports them.
const COPY_VIDEO = {
  mp4: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4'],
  mov: ['h264', 'hevc', 'mpeg4', 'prores', 'mjpeg'],
  mkv: ['h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg4', 'mpeg2video', 'mjpeg', 'prores', 'theora'],
  webm: ['vp8', 'vp9', 'av1'],
  avi: ['mpeg4', 'mjpeg'],
  flv: ['h264'],
  wmv: ['wmv1', 'wmv2'],
};
const COPY_AUDIO = {
  mp4: ['aac', 'mp3', 'ac3', 'eac3', 'alac'],
  mov: ['aac', 'mp3', 'alac', 'pcm_s16le', 'pcm_s16be', 'pcm_s24le'],
  mkv: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'vorbis', 'flac', 'alac', 'mp2', 'dts', 'pcm_s16le'],
  webm: ['opus', 'vorbis'],
  avi: ['mp3', 'ac3', 'mp2', 'pcm_s16le'],
  flv: ['aac', 'mp3'],
  wmv: ['wmav1', 'wmav2'],
  // Audio-only outputs.
  mp3: ['mp3'], aac: ['aac'], m4a: ['aac', 'alac'], ogg: ['vorbis'], opus: ['opus'],
  flac: ['flac'], wav: ['pcm_s16le'], aiff: ['pcm_s16be'], wma: ['wmav2'],
};
const OPTION_CODEC = { h264: 'h264', hevc: 'h265', vp9: 'vp9', av1: 'av1', mpeg4: 'mpeg4', wmv2: 'wmv2' };

// Copying is skipped when the user asked for something only a re-encode
// gives: same format (that's how you compress), the "Smaller file" preset,
// or a quality setting changed from the preset's.
function copyAllowed(ctx, settings) {
  const o = ctx.options;
  if (o.fastCopy === false || (ctx.from === ctx.to && !ctx.renamed) || o.preset === 'small') return false;
  const preset = (PRESETS[o.preset] || PRESETS.balanced).values;
  return settings.every((k) => !(k in preset) || String(o[k]) === String(preset[k]));
}

// The FFmpeg build's encoder list, read once per FFmpeg.
const encoderLists = new Map();
function encoders(bin) {
  if (!encoderLists.has(bin)) {
    let out = '';
    encoderLists.set(bin, run(bin, ['-hide_banner', '-nostdin', '-encoders'], { timeout: 15000, onStdout: (d) => { out += d; } })
      .then(() => out, () => { encoderLists.delete(bin); return ''; }));
  }
  return encoderLists.get(bin);
}

// Graphics-card encoders, best first. Listed ones may still not work (no
// such card, old driver), so each is tried once on a tiny clip.
const HARDWARE = {
  h264: { win32: ['h264_nvenc', 'h264_qsv', 'h264_amf'], darwin: ['h264_videotoolbox'], linux: ['h264_nvenc', 'h264_qsv'] },
  h265: { win32: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf'], darwin: ['hevc_videotoolbox'], linux: ['hevc_nvenc', 'hevc_qsv'] },
};
const hardwareWorks = new Map(); // encoder -> Promise<boolean>

const hwPixFmt = (enc) => (enc.endsWith('_qsv') ? 'nv12' : 'yuv420p');

async function hardwareEncoder(ctx, codec, platform = process.platform) {
  const bin = ctx.tools.ffmpeg;
  const candidates = (HARDWARE[codec] || {})[platform] || [];
  if (!bin || !candidates.length) return null;
  const list = await encoders(bin);
  for (const enc of candidates) {
    if (!new RegExp(`\\s${enc}\\s`).test(list)) continue;
    if (!hardwareWorks.has(enc)) {
      hardwareWorks.set(enc, run(bin, ['-hide_banner', '-nostdin', '-f', 'lavfi', '-i', 'color=black:s=256x256:r=10:d=0.5',
        '-pix_fmt', hwPixFmt(enc), '-c:v', enc, '-f', 'null', '-'], { timeout: 15000 }).then(() => true, () => false));
    }
    if (await hardwareWorks.get(enc)) return enc;
  }
  return null;
}

// Constant-quality settings for each graphics-card encoder, roughly
// matching the software encoder's CRF.
function hardwareArgs(enc, codec, crf) {
  const args = ['-c:v', enc];
  if (enc.endsWith('_nvenc')) args.push('-preset', 'p4', '-rc', 'vbr', '-cq', String(Math.min(51, crf + (codec === 'h265' ? 3 : 1))), '-b:v', '0');
  else if (enc.endsWith('_qsv')) args.push('-global_quality', String(crf + 1));
  else if (enc.endsWith('_amf')) args.push('-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2));
  else if (enc.endsWith('_videotoolbox')) args.push('-q:v', String(Math.max(1, Math.min(100, 106 - 2 * crf))));
  args.push('-pix_fmt', hwPixFmt(enc));
  if (codec === 'h265') args.push('-tag:v', 'hvc1');
  return args;
}

const isCancel = (e) => e.name === 'CancelledError';

async function video(ctx) {
  const o = ctx.options;
  const info = await probe(ctx);
  if (!info.hasVideo) {
    throw new ConvertError("This file doesn't contain any video.", 'Pick an audio format instead, such as MP3.', info.raw);
  }
  const allowed = CONTAINER_CODECS[ctx.to];
  const codec = allowed.includes(o.videoCodec) ? o.videoCodec : allowed[0];
  const size = targetSize(info, o.resolution);
  const resized = Boolean(size) && (size[0] !== info.width || size[1] !== info.height);
  const keepFps = !o.fps || o.fps === 'original';
  const head = ['-i', ctx.input, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '0'];
  const tail = [];
  const copyAudio = info.hasAudio && (COPY_AUDIO[ctx.to] || []).includes(info.audioCodec) && copyAllowed(ctx, ['audioBitrate']);
  if (copyAudio) tail.push('-c:a', 'copy');
  else if (info.hasAudio) {
    const ac = AUDIO_IN_VIDEO[ctx.to];
    tail.push('-c:a', ac, '-b:a', ac === 'libopus' ? cap(o.audioBitrate, 256) : o.audioBitrate);
    if (ctx.to === 'flv' || ctx.to === 'wmv') tail.push('-ar', '44100');
  }
  if (ctx.to === 'mp4' || ctx.to === 'mov') tail.push('-movflags', '+faststart');
  tail.push(ctx.output);

  // 1. Only the container changes: copy the video as it is.
  const sameCodec = !o.videoCodec || o.videoCodec === 'auto' || OPTION_CODEC[info.videoCodec] === o.videoCodec;
  if (!resized && keepFps && sameCodec && (COPY_VIDEO[ctx.to] || []).includes(info.videoCodec) && copyAllowed(ctx, ['crf'])) {
    const tag = info.videoCodec === 'hevc' && (ctx.to === 'mp4' || ctx.to === 'mov') ? ['-tag:v', 'hvc1'] : [];
    try {
      await ffmpeg(ctx, [...head, '-c:v', 'copy', ...tag, ...tail], info.duration);
      ctx.note('Video copied as it was: no quality lost.');
      return;
    } catch (e) {
      if (isCancel(e)) throw e;
      ctx.log(`Copying the video didn't work (${e.message}); re-encoding instead.`);
    }
  }

  const filters = [];
  if (resized) filters.push(`scale=${size[0]}:${size[1]}:flags=lanczos`);
  if (!keepFps) filters.push(`fps=${o.fps}`);
  const vf = filters.length ? ['-vf', filters.join(',')] : [];

  // 2. The graphics card, when there is one that works.
  const hw = (codec === 'h264' || codec === 'h265') && o.hwEncode === 'auto' ? await hardwareEncoder(ctx, codec) : null;
  if (hw) {
    try {
      await ffmpeg(ctx, [...head, ...vf, ...hardwareArgs(hw, codec, Number(o.crf)), ...tail], info.duration);
      ctx.log(`Encoded with ${hw}.`);
      return;
    } catch (e) {
      if (isCancel(e)) throw e;
      hardwareWorks.set(hw, Promise.resolve(false));
      ctx.log(`${hw} failed (${e.message}); using the processor instead.`);
    }
  }

  // 3. The processor.
  await ffmpeg(ctx, [...head, ...vf, ...videoCodecArgs(codec, o), ...tail], info.duration);
}

function cap(bitrate, maxK) {
  return `${Math.min(parseInt(bitrate, 10) || 192, maxK)}k`;
}

const VORBIS_Q = { '96k': 2, '128k': 4, '160k': 5, '192k': 6, '256k': 8, '320k': 9 };

const AUDIO_CODECS = {
  mp3: (o) => ['-c:a', 'libmp3lame', '-b:a', o.audioBitrate],
  wav: () => ['-c:a', 'pcm_s16le'],
  flac: () => ['-c:a', 'flac', '-compression_level', '8'],
  aac: (o) => ['-c:a', 'aac', '-b:a', o.audioBitrate],
  m4a: (o) => ['-c:a', 'aac', '-b:a', o.audioBitrate],
  // Vorbis rejects high bitrates at low sample rates, so use its quality scale.
  ogg: (o) => ['-c:a', 'libvorbis', '-q:a', String(VORBIS_Q[o.audioBitrate] || 6)],
  opus: (o) => ['-c:a', 'libopus', '-b:a', cap(o.audioBitrate, 256)],
  wma: (o) => ['-c:a', 'wmav2', '-b:a', cap(o.audioBitrate, 192)],
  aiff: () => ['-c:a', 'pcm_s16be'],
};

// Audio-to-audio, and "extract audio" from a video.
async function audio(ctx) {
  const o = ctx.options;
  const info = await probe(ctx);
  if (!info.hasAudio) {
    throw new ConvertError("This file doesn't have any sound.", 'Only files with an audio track can be converted to an audio format.', info.raw);
  }
  const head = ['-i', ctx.input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '0'];
  const keepRate = !o.sampleRate || o.sampleRate === 'original';
  const keepChannels = !o.channels || o.channels === 'original';
  // The sound is already in the target codec (e.g. the AAC track of an MP4
  // going to M4A): copy it out instead of re-encoding.
  if (keepRate && keepChannels && (COPY_AUDIO[ctx.to] || []).includes(info.audioCodec) && copyAllowed(ctx, ['audioBitrate'])) {
    try {
      await ffmpeg(ctx, [...head, '-c:a', 'copy', ctx.output], info.duration);
      ctx.note('Sound copied as it was: no quality lost.');
      return;
    } catch (e) {
      if (isCancel(e)) throw e;
      ctx.log(`Copying the sound didn't work (${e.message}); re-encoding instead.`);
    }
  }
  const args = [...head, ...AUDIO_CODECS[ctx.to](o)];
  // Opus only supports 48 kHz-family rates; ffmpeg picks one automatically.
  if (!keepRate && ctx.to !== 'opus') args.push('-ar', String(o.sampleRate));
  if ((ctx.to === 'wma') && (keepRate || Number(o.sampleRate) > 48000)) args.push('-ar', '44100');
  if (!keepChannels) args.push('-ac', String(o.channels));
  else if (ctx.to === 'wma') args.push('-ac', '2'); // wmav2 can't encode surround
  args.push(ctx.output);
  await ffmpeg(ctx, args, info.duration);
}

async function gif(ctx) {
  const o = ctx.options;
  const info = await probe(ctx);
  if (!info.hasVideo) throw new ConvertError("This file doesn't contain any video.", '', info.raw);
  const width = Number(o.gifWidth) || 0;
  const scale = width ? `scale='min(${width},iw)':-2:flags=lanczos,` : '';
  // Two-pass palette in one filter graph: much better colours than the default.
  const vf = `fps=${Number(o.gifFps) || 12},${scale}split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
  await ffmpeg(ctx, ['-i', ctx.input, '-vf', vf, '-loop', '0', '-an', ctx.output], info.duration);
}

async function frames(ctx) {
  const info = await probe(ctx);
  if (!info.hasVideo) throw new ConvertError("This file doesn't contain any video.", '', info.raw);
  const dir = ctx.folder(`${ctx.name} frames`);
  const every = ctx.options.framesEvery;
  const args = ['-i', ctx.input];
  if (every && every !== 'all') args.push('-vf', `fps=1/${Number(every) || 1}`);
  args.push('-fps_mode', 'passthrough', path.join(dir, 'frame-%05d.png'));
  await ffmpeg(ctx, args, info.duration);
  if (!fs.readdirSync(dir).length) throw new ConvertError('No frames could be read from this video.');
  return dir;
}

module.exports = { video, audio, gif, frames, probe, targetSize, runFfmpeg, hardwareEncoder, hardwareArgs, copyAllowed };
