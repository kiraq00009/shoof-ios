// Exports the site's strings (every language) to Shoof/strings.json for the native screens: node strings-export.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.resolve(__dirname, '../..');
const ctx = { window: {}, localStorage: { getItem: () => null, setItem() {} }, navigator: { languages: ['en'] }, document: { documentElement: {} } };
ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(root, 'public/js/i18n.js'), 'utf8'), ctx);
const ld = path.join(root, 'public/js/lang');
if (fs.existsSync(ld)) for (const f of fs.readdirSync(ld)) if (f.endsWith('.js')) vm.runInContext(fs.readFileSync(path.join(ld, f), 'utf8'), ctx);
const I = ctx.I18N, out = {};
ctx.I18N.set('en', true);
// every key known in English, read in each language (missing → English, as the site does)
const src = fs.readFileSync(path.join(root, 'public/js/i18n.js'), 'utf8');
const enBlock = src.slice(src.indexOf('L.en = {'), src.indexOf('\n  };', src.indexOf('L.en = {')));
const keys = [...new Set([...enBlock.matchAll(/(?:^|[\s,{])([a-z_][a-z0-9_]*)\s*:/g)].map(m => m[1]))];
// keys merged in later blocks («(function (X) {…})({ en: {…} })», quoted or not): the player's screen-reader names etc.
for (const m of src.matchAll(/^\s+en: \{(.*)\},?\s*$/gm)) for (const k of m[1].matchAll(/(?:^|[\s,{])["']?([a-z_][a-z0-9_]*)["']?\s*:/g)) if (!keys.includes(k[1])) keys.push(k[1]);
for (const l of I.list()) {
  I.set(l.code, true); const d = { _name: l.name, _dir: I.dir };
  for (const k of keys) { const v = I.t(k); if (v !== k) d[k] = v; }
  out[l.code] = d;
}
// keep the app-only keys (ap_*, ip_*, lv_*, xg_* …) that the site doesn't have: never wipe them
const sf = path.join(__dirname, 'Shoof', 'strings.json');
if (fs.existsSync(sf)) { const old = JSON.parse(fs.readFileSync(sf, 'utf8')); for (const l in old) { out[l] = out[l] || {}; for (const k in old[l]) if (!(k in out[l]) && !keys.includes(k)) out[l][k] = old[l][k]; } }
fs.writeFileSync(sf, JSON.stringify(out));
console.log('strings:', Object.keys(out).join(' '), 'keys:', Object.keys(out.en).length);
