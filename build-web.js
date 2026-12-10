// Packs the site + app glue into Shoof/Web (run before every push): node build-web.js
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '../..'), out = path.join(__dirname, 'Shoof', 'Web');
fs.rmSync(out, { recursive: true, force: true });
function copy(src, dst) {
  for (const f of fs.readdirSync(src)) {
    if (f === '_lab') continue;
    const s = path.join(src, f), d = path.join(dst, f);
    if (fs.statSync(s).isDirectory()) { fs.mkdirSync(d, { recursive: true }); copy(s, d); } else fs.copyFileSync(s, d);
  }
}
fs.mkdirSync(out, { recursive: true });
copy(path.join(root, 'public'), out);
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
copy(path.join(root, 'apps/android/web-extra/fonts'), path.join(out, 'fonts'));
fs.copyFileSync(path.join(root, 'apps/android/web-extra/native.js'), path.join(out, 'native.js'));
for (const f of ['engine.js', 'ios.js', 'ios-test.js']) fs.copyFileSync(path.join(__dirname, 'web-extra', f), path.join(out, f));
const ix = path.join(out, 'index.html');
let html = fs.readFileSync(ix, 'utf8').split('\n').filter(l => !/fonts\.(googleapis|gstatic)\.com/.test(l)).join('\n');
html = html.replace('</head>', '<link rel="stylesheet" href="/fonts/fonts.css"><script src="/engine.js"></script><script src="/ios.js"></script><script src="/native.js"></script></head>');
fs.writeFileSync(ix, html);
console.log('web packed:', fs.readdirSync(out).join(' '));
