// The VB-CABLE driver must ship exactly as VB-Audio publishes it: its licence
// asks for that, and a changed byte (git rewriting line endings, say) breaks
// the driver's signature, so Windows would refuse to install it.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'build', 'vb-cable');
// From VBCABLE_Driver_Pack46.zip. Update these when updating the driver.
const SHA256 = {
  'VBCABLE_Setup_x64.exe': '734c35dfa6d98f48782a451633ceb471166ec70d60482fd89a1123d0ee3c4f41',
  'readme.txt': 'f865f3e78e37006d48e56c93f51eff4ca79acda9969854400d79bfa3db38a8d5',
  'vbMmeCable64_win10.inf': 'cecf9181b6c85842d707330efc594824a749a1d9e01db46eba0e60e72f0a66ee',
  'vbaudio_cable64_win10.cat': '5d24c17858b49ad83bb856c66c24c5c2aecdb89cbaae2f8179c15d351124fa9f',
  'vbaudio_cable64_win10.sys': '7ebcbbe7004d185f7b29613cd27fdc2dd71c1712224b767a74d2f66bdc33a7ef',
  'vbaudio_cable64arm_win10.sys': '85c217af826c2e1d478b52afc7c2248889c8478030d44e8134bd4c23b8915216',
};

test('the VB-CABLE driver package is unmodified', () => {
  for (const [name, want] of Object.entries(SHA256)) {
    const have = crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, name))).digest('hex');
    assert.equal(have, want, name);
  }
});
