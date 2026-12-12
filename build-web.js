// Packs the hidden data engine into Shoof/Web and the screen words into Shoof/strings.json (run before every push): node build-web.js
// The screens are native; the page below is never shown: it only runs engine.js (provider lists, search, play addresses).
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, 'Shoof', 'Web');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ['engine.js', 'ios.js', 'glue.js']) fs.copyFileSync(path.join(__dirname, 'web-extra', f), path.join(out, f));
fs.writeFileSync(path.join(out, 'engine.html'), '<!DOCTYPE html><html><head><meta charset="utf-8"><script src="/engine.js"></script><script src="/ios.js"></script><script src="/glue.js"></script></head><body></body></html>');
require('./strings-export.js');
console.log('engine packed:', fs.readdirSync(out).join(' '));
