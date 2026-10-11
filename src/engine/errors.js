// Turns low-level failures into messages a non-technical person can act on.
// Every error that reaches the UI has: message (what went wrong), hint (what
// to try) and detail (the raw technical output, for the log/Details panel).

class ConvertError extends Error {
  constructor(message, hint = '', detail = '') {
    super(message);
    this.name = 'ConvertError';
    this.hint = hint;
    this.detail = detail;
  }
}

class CancelledError extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'CancelledError';
  }
}

// [pattern in raw output, message, hint]
const PATTERNS = [
  [/ENOSPC|No space left on device/i, 'The disk is full.', 'Free up some space or choose a different output folder.'],
  [/EACCES|EPERM|EROFS|Permission denied|read-only file system/i, "The app isn't allowed to write there.", 'Choose a different output folder under "Save to", or check the folder\'s permissions.'],
  [/ENOENT|No such file or directory/i, "A file couldn't be found.", 'Check the file still exists and hasn\'t been moved or renamed.'],
  [/EBUSY|being used by another process|resource busy/i, 'The file is in use by another program.', 'Close any program that has the file open and try again.'],
  [/Wrong password|encrypted|password/i, 'This file is password-protected.', 'Remove the password in the program that made it, then try again.'],
  [/Invalid data found when processing input|moov atom not found|could not find codec parameters|Invalid NAL|Error while decoding|corrupt|truncated|unexpected end|Unexpected end|invalid (?:zip|file|header)|bad (?:file|header)|Can not open the file as archive|Unsupported image|Input buffer contains unsupported image format|cannot (?:open|load) document|no objects found|unsupported format|not a valid/i,
    "The file looks damaged, or isn't really the type its name says.", 'Try opening it in its usual program. If it opens there, re-save it and try again.'],
  [/Output file #0 does not contain any stream|does not contain any stream|Stream map .* matches no streams|Output file does not contain any stream/i,
    "The file doesn't contain the kind of content needed for this format.", 'For example, a video with no sound track can\'t be turned into audio. Pick a different format.'],
  [/height not divisible by 2|width not divisible by 2/i, "The picture size doesn't suit this format.", 'Try a different resolution in Advanced options.'],
  [/Input image exceeds pixel limit|image too large/i, 'The image is too large to process.', 'Try a smaller size under Advanced options.'],
  [/crashed \(SIG/i, 'The converter stopped unexpectedly on this file.', 'The file may be damaged or use an unusual encoding. Try a different output format.'],
  [/timed out|ETIMEDOUT/i, 'The conversion took too long and was stopped.', 'The file may be very large or complex. Try again, or try a different format.'],
  [/Out of memory|ENOMEM|allocation failed|heap out of memory/i, 'The computer ran out of memory.', 'Close other programs, or convert fewer/smaller files at once.'],
];

function friendly(err) {
  if (err instanceof ConvertError) return { message: err.message, hint: err.hint, detail: err.detail || '' };
  if (err instanceof CancelledError) return { message: 'Cancelled', hint: '', detail: '' };
  const raw = `${(err && err.message) || err}\n${(err && err.detail) || ''}`.trim();
  for (const [re, message, hint] of PATTERNS) {
    if (re.test(raw)) return { message, hint, detail: raw };
  }
  return {
    message: 'Something went wrong while converting this file.',
    hint: 'Try a different output format, or open Details to see what happened.',
    detail: (err && err.stack) || raw,
  };
}

module.exports = { ConvertError, CancelledError, friendly };
