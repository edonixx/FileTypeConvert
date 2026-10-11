// Video and audio conversions with FFmpeg.
const fs = require('fs');
const path = require('path');
const { ConvertError } = require('../errors');

// Reads duration, size and stream info from `ffmpeg -i` output. ffmpeg exits
// with an error when given no output file, so the failure is expected.
async function probe(ctx, input = ctx.input) {
  let text = '';
  try {
    await runFfmpeg(ctx, ['-hide_banner', '-nostdin', '-i', input]);
  } catch (e) {
    if (e.name === 'CancelledError' || e.crashed) throw e;
    text = e.detail || '';
  }
  const info = { duration: 0, width: 0, height: 0, hasVideo: false, hasAudio: false, raw: text };
  const d = text.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (d) info.duration = Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]);
  // Skip cover-art "video" streams (attached pictures) in audio files.
  const video = text.split('\n').find((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l));
  if (video) {
    info.hasVideo = true;
    const m = video.match(/, (\d{2,5})x(\d{2,5})/);
    if (m) { info.width = Number(m[1]); info.height = Number(m[2]); }
    // Phone videos are often stored landscape with a rotation flag.
    if (/rotation of -?90|displaymatrix: rotation of -?90/.test(text)) [info.width, info.height] = [info.height, info.width];
  }
  info.hasAudio = /Stream #.*Audio:/.test(text);
  if (/Invalid data found|could not find codec parameters|moov atom not found/i.test(text) && !info.hasVideo && !info.hasAudio) {
    const err = new Error('Invalid data found when processing input');
    err.detail = text;
    throw err;
  }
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
  vpx: { veryfast: '5', fast: '4', medium: '2', slow: '1' },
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
    case 'vp9': return ['-c:v', 'libvpx-vp9', '-crf', String(Math.min(63, crf + 9)), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', SPEED.vpx[o.speed] || '2', '-pix_fmt', 'yuv420p'];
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

async function video(ctx) {
  const o = ctx.options;
  const info = await probe(ctx);
  if (!info.hasVideo) {
    throw new ConvertError("This file doesn't contain any video.", 'Pick an audio format instead, such as MP3.');
  }
  const allowed = CONTAINER_CODECS[ctx.to];
  const codec = allowed.includes(o.videoCodec) ? o.videoCodec : allowed[0];
  const size = targetSize(info, o.resolution);
  const filters = [];
  if (size) filters.push(`scale=${size[0]}:${size[1]}:flags=lanczos`);
  if (o.fps && o.fps !== 'original') filters.push(`fps=${o.fps}`);
  const args = ['-i', ctx.input, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '0'];
  if (filters.length) args.push('-vf', filters.join(','));
  args.push(...videoCodecArgs(codec, o));
  if (info.hasAudio) {
    const ac = AUDIO_IN_VIDEO[ctx.to];
    args.push('-c:a', ac, '-b:a', ac === 'libopus' ? cap(o.audioBitrate, 256) : o.audioBitrate);
    if (ctx.to === 'flv' || ctx.to === 'wmv') args.push('-ar', '44100');
  }
  if (ctx.to === 'mp4' || ctx.to === 'mov') args.push('-movflags', '+faststart');
  args.push(ctx.output);
  await ffmpeg(ctx, args, info.duration);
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
    throw new ConvertError("This file doesn't have any sound.", 'Only files with an audio track can be converted to an audio format.');
  }
  const args = ['-i', ctx.input, '-map', '0:a:0', '-vn', '-sn', '-dn', '-map_metadata', '0', ...AUDIO_CODECS[ctx.to](o)];
  // Opus only supports 48 kHz-family rates; ffmpeg picks one automatically.
  if (o.sampleRate && o.sampleRate !== 'original' && ctx.to !== 'opus') args.push('-ar', String(o.sampleRate));
  if ((ctx.to === 'wma') && (!o.sampleRate || o.sampleRate === 'original' || Number(o.sampleRate) > 48000)) args.push('-ar', '44100');
  if (o.channels && o.channels !== 'original') args.push('-ac', String(o.channels));
  else if (ctx.to === 'wma') args.push('-ac', '2'); // wmav2 can't encode surround
  args.push(ctx.output);
  await ffmpeg(ctx, args, info.duration);
}

async function gif(ctx) {
  const o = ctx.options;
  const info = await probe(ctx);
  if (!info.hasVideo) throw new ConvertError("This file doesn't contain any video.");
  const width = Number(o.gifWidth) || 0;
  const scale = width ? `scale='min(${width},iw)':-2:flags=lanczos,` : '';
  // Two-pass palette in one filter graph: much better colours than the default.
  const vf = `fps=${Number(o.gifFps) || 12},${scale}split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
  await ffmpeg(ctx, ['-i', ctx.input, '-vf', vf, '-loop', '0', '-an', ctx.output], info.duration);
}

async function frames(ctx) {
  const info = await probe(ctx);
  if (!info.hasVideo) throw new ConvertError("This file doesn't contain any video.");
  const dir = ctx.folder(`${ctx.name} frames`);
  const every = ctx.options.framesEvery;
  const args = ['-i', ctx.input];
  if (every && every !== 'all') args.push('-vf', `fps=1/${Number(every) || 1}`);
  args.push('-fps_mode', 'passthrough', path.join(dir, 'frame-%05d.png'));
  await ffmpeg(ctx, args, info.duration);
  if (!fs.readdirSync(dir).length) throw new ConvertError('No frames could be read from this video.');
  return dir;
}

module.exports = { video, audio, gif, frames, probe, targetSize, runFfmpeg };
