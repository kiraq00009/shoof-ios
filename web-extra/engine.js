/* Shoof engine for the iPhone app: the same API the web relay answers (/api/*),
   but the phone talks to the user's provider directly. Port of the Android Engine.kt.
   Network and storage come from the host (ShoofEngine.create({ net, store })):
     net.open(url, headers?) → Promise<{ status, type, body: async iterator of Uint8Array, cancel() }>
     store.get(key) → Promise<string|null>,  store.set(key, text) → Promise
   Plain ES2017 so it also runs in Node for testing. */
(function (root) {
  'use strict';
  var LIST_FRESH = 30 * 60 * 1000, LIST_DISK_MAX = 48 * 3600 * 1000;
  var SEP = /^\s*([#=*~_|•-]\s*){3,}/;
  var ADULT = /(adult|xxx|porn|\+ ?18|18 ?\+|للكبار|اباحي|إباحي)/i;
  var ACT = { live: 'get_live_streams', vod: 'get_vod_streams', series: 'get_series' };

  function ApiError(status, code, extra) { this.status = status; this.code = code; this.extra = extra; }
  function b64u(s) {
    var b = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(s))) : Buffer.from(s, 'utf8').toString('base64');
    return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64dec(s) {
    try { return typeof atob === 'function' ? decodeURIComponent(escape(atob(s))) : Buffer.from(s, 'base64').toString('utf8'); } catch (e) { return ''; }
  }
  function enc(s) { return encodeURIComponent(s); }
  function str(v) { return v == null ? '' : typeof v === 'object' ? '' : String(v); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function int(v) { var n = parseInt(v, 10); return isFinite(n) ? n : 0; }
  function httpUrl(u) { u = str(u); return /^https?:\/\//i.test(u) && u.length <= 2048 ? u : ''; }
  /* cache-file name for an account (not security): two seeded 53-bit hashes, no crypto.subtle needed */
  function sha(s) {
    function h53(str, seed) {
      var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
      for (var i = 0; i < str.length; i++) { var c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
    }
    s = 'shoof:' + s;
    return h53(s, 1) + h53(s, 7);
  }

  /* ───────── list logic (same rules as the web relay, server.js) ───────── */
  var yearOf = function (n, d) { var a = String(d || '').slice(0, 4); if (/^(19|20)\d\d$/.test(a)) return a; var m = String(n || '').match(/\b(19[3-9]\d|20[0-4]\d)\b/g); return m ? m[m.length - 1] : ''; };
  var Y = function (x) { return x.y !== undefined && x.y !== '' ? x.y : (x.y = yearOf(x.n)); };
  var R = function (x) { var r = x.r || 0; return r > 10 ? r / 10 : r; };
  var titleKey = function (n) { return String(n || '').replace(/^[A-Z0-9+]{1,6}\s*[-|:]\s*/i, '').replace(/[\[(].*$/, '').replace(/\b(19|20)\d\d\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase(); };
  var SORTS = {
    year: function (a, b) { return (Number(Y(b)) || 0) - (Number(Y(a)) || 0) || (b.a || 0) - (a.a || 0); },
    rating: function (a, b) { return R(b) - R(a) || (b.a || 0) - (a.a || 0); },
    name: function (a, b) { return a.n.localeCompare(b.n); },
    new: function (a, b) { return (b.a || 0) - (a.a || 0); }
  };
  var sortedCache = new WeakMap();
  function sortFilter(L, sort, yr, minr) {
    if (sort && SORTS[sort] && L.length > 1) {
      var m = sortedCache.get(L); if (!m) { m = {}; sortedCache.set(L, m); }
      L = m[sort] || (m[sort] = L.slice().sort(SORTS[sort]));
    }
    var now = new Date().getFullYear(), yf = null;
    yr = str(yr);
    if (/^\d{4}$/.test(yr)) yf = function (y) { return y === yr; };
    else if (yr === 'recent') yf = function (y) { return Number(y) >= now - 2; };
    else if (/^\d{3}0s$/.test(yr)) { var d0 = Number(yr.slice(0, 4)); yf = function (y) { return Number(y) >= d0 && Number(y) < d0 + 10; }; }
    else if (yr === 'old') yf = function (y) { return y && Number(y) < 2000; };
    var mr = Number(minr) || 0;
    if (yf || mr) L = L.filter(function (x) { return (!yf || yf(Y(x))) && (!mr || R(x) >= mr); });
    return L;
  }
  function foldText(v) {
    return String(v || '').normalize('NFKD').replace(/[̀-ًͯ-ٰٟـ]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  var FOLD = new WeakMap();
  function foldedOf(L) {
    var f = FOLD.get(L);
    if (!f) { f = L.map(function (x) { return foldText(String(x.n || '').replace(/^\s*\[?[A-Z0-9+]{1,6}(?:-[A-Z0-9+]{1,6})?\]?\s*[-|:]\s*/, '')); }); FOLD.set(L, f); }
    return f;
  }
  function near(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return false;
    var prev2 = null, prev = []; for (var j0 = 0; j0 <= b.length; j0++) prev.push(j0);
    for (var i = 1; i <= a.length; i++) {
      var cur = [i], best = i;
      for (var j = 1; j <= b.length; j++) {
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < best) best = v;
      }
      if (best > max) return false;
      prev2 = prev; prev = cur;
    }
    return prev[b.length] <= max;
  }
  function copyKey(n, type) {
    var x = String(n || '').normalize('NFKD').replace(/^\s*\[?[A-Z0-9+]{1,6}(?:-[A-Z0-9+]{1,6})?\]?\s*[-|:]\s*/, '');
    x = x.replace(/\[[^\]]*\]/g, ' ').replace(/\((?:19|20)\d\d\)/g, ' ').replace(/\((?:US|UK|GB|FR|DE|IT|ES|BE|NL|AU|CA|IN|KR|JP|TR|MX|BR|[A-Z]{2})\)/g, ' ').replace(/\s-\s(?:19|20)\d\d\b/g, ' ');
    if (type === 'live') x = x.replace(/[ᴴᴰᵁᴴᴰ◉●★☆]/g, ' ').replace(/\b(f?hd|uhd|sd|lq|hq|hevc|h265|4k|8k|raw|backup|vip|plus|\+|50fps|60fps|1080p?|720p?)\b/gi, ' ');
    return foldText(x);
  }
  var COPIES = new WeakMap();
  function copyIndex(L, type) {
    var m = COPIES.get(L);
    if (!m) { m = new Map(); L.forEach(function (x) { var k = copyKey(x.n, type); if (!k) return; var a = m.get(k); if (!a) m.set(k, a = []); a.push(x); }); COPIES.set(L, m); }
    return m;
  }
  var ADULT_T = /^\s*\[?(XXX|ADULT|18\+?|FOR ADULTS)\b|\bxxx\b/i;
  var ALIAS = [['بي ان', 'bein'], ['بين', 'bein'], ['بي إن', 'bein'], ['سبورتس', 'sports'], ['سبورت', 'sport'], ['ام بي سي', 'mbc'], ['ام بى سى', 'mbc'], ['الجزيره', 'jazeera'], ['جزيره', 'jazeera'],
    ['العربيه', 'alarabiya'], ['روتانا', 'rotana'], ['نتفلكس', 'netflix'], ['نتفليكس', 'netflix'], ['شاهد', 'shahid'], ['اوربت', 'osn'], ['او اس ان', 'osn'], ['دبي', 'dubai'], ['ابوظبي', 'abu dhabi'],
    ['ابو ظبي', 'abu dhabi'], ['الكاس', 'alkass'], ['الكأس', 'alkass'], ['اس اس سي', 'ssc'], ['ارتي', 'art'], ['سما', 'sama'], ['الشرقيه', 'alsharqiya'], ['السومريه', 'alsumaria'], ['العراقيه', 'iraqia'],
    ['كرتون', 'cartoon'], ['سبيستون', 'spacetoon'], ['ناشونال جيوغرافيك', 'national geographic'], ['ديسكفري', 'discovery'], ['اخبار', 'news'], ['افلام', 'movies'], ['دراما', 'drama']];
  function aliasTerm(term) {
    if (!/[؀-ۿ]/.test(term)) return '';
    var x = ' ' + term + ' ', hit = false;
    ALIAS.forEach(function (p) { var k = ' ' + foldText(p[0]) + ' '; if (x.indexOf(k) >= 0) { x = x.split(k).join(' ' + p[1] + ' '); hit = true; } });
    return hit ? x.trim().replace(/\s+/g, ' ') : '';
  }
  function langRank(n, lang) {
    var p = (/^\s*([A-Z]{2,4})\s*[-|:]/i.exec(n) || [])[1] || '';
    if (lang === 'ar' && /^(AR|EAR|ARB)$/i.test(p)) return 0;
    if (/^(EN|ENG|US|UK)$/i.test(p)) return 1;
    if (lang && p.toLowerCase() === lang) return 0;
    return 2;
  }
  /* the search page's filters (year, rating, language mark, 4K); null = none. They run before the cut to 60, so a filter never hides what lies further down */
  var MARKS = { ar: /^\s*[\[|(]?\s*(AR|EAR|ARB|ARAB|KSA|EG|UAE)\b/i, en: /^\s*[\[|(]?\s*(EN|ENG|US|USA|UK)\b/i, tr: /^\s*[\[|(]?\s*(TR|TUR|TURK)\b/i, fr: /^\s*[\[|(]?\s*(FR|FRA)\b/i, hi: /^\s*[\[|(]?\s*(IN|HI|HIN|IND)\b/i };
  function keeper(q, type) {
    var yr = str(q.yr), mr = type === 'live' ? 0 : Number(q.minr) || 0, mk = MARKS[str(q.mk)], hd = str(q.hd) === '1', now = new Date().getFullYear(), yf = null;
    if (type === 'live') yr = '';
    if (/^\d{4}$/.test(yr)) yf = function (y) { return y === yr; };
    else if (yr === 'recent') yf = function (y) { return Number(y) >= now - 2; };
    else if (/^\d{3}0s$/.test(yr)) { var d0 = Number(yr.slice(0, 4)); yf = function (y) { return Number(y) >= d0 && Number(y) < d0 + 10; }; }
    else if (yr === 'old') yf = function (y) { return y && Number(y) < 2000; };
    if (!yf && !mr && !mk && !hd) return null;
    return function (x) {
      return (!yf || yf(String(Y(x)))) && (!mr || R(x) >= mr) && (!hd || /\b(4K|UHD|2160p?)\b/i.test(x.n)) &&
        (!mk || mk.test(x.n) || (q.mk === 'ar' && !/^\s*[\[|(]?\s*[A-Z]{2,4}\s*[-:|]/.test(x.n) && /[\u0600-\u06ff]{3}/.test(x.n)));
    };
  }
  /* no words, only filters: the whole list through them */
  function browseList(L, q, keep, n) {
    var sort = SORTS[str(q.sort)] ? q.sort : 'new', S = sortFilter(L, sort), out = [];
    for (var i = 0; i < S.length && out.length < n; i++) if (!ADULT_T.test(S[i].n) && (!keep || keep(S[i]))) out.push([i, S[i]]);
    return out;
  }
  function resort(hits, sort) { return SORTS[str(sort)] ? hits.slice().sort(function (a, b) { return SORTS[sort](a[1], b[1]); }) : hits; }
  function searchListOne(L, term, lang, keep, max) {
    var F = foldedOf(L), words = term.split(' ').filter(Boolean), hits = [];
    var score = function (f, i) {
      var sc = f === term ? 0 : f.indexOf(term) === 0 ? 1 : (' ' + f).indexOf(' ' + term) >= 0 ? 2 : f.indexOf(term) >= 0 ? 3 : 4;
      return sc * 10 + langRank(L[i].n, lang) * 2 - Math.min(1.9, ((Number(Y(L[i])) || 1990) - 1990) / 20) + (ADULT_T.test(L[i].n) ? 100 : 0);
    };
    var extra = function (f) { return Math.min(8, Math.max(0, f.split(' ').length - words.length)); };
    for (var i = 0; i < F.length && hits.length < 4000; i++) { var f = F[i]; if (words.every(function (w) { return f.indexOf(w) >= 0; }) && (!keep || keep(L[i]))) hits.push([score(f, i), i]); }
    if (hits.length < 12) {
      var seen = new Set(hits.map(function (h) { return h[1]; })), tight = term.replace(/ /g, '');
      for (var k = 0; k < F.length && hits.length < 400; k++) {
        if (seen.has(k) || (keep && !keep(L[k]))) continue;
        var fk = F[k];
        if (fk.replace(/ /g, '').indexOf(tight) >= 0) { hits.push([40 + extra(fk) * 3 + score(fk, k) % 10, k]); continue; }
        var ws = fk.split(' ');
        var ok = words.every(function (w) { return w.length < 4 ? fk.indexOf(w) >= 0 : ws.some(function (x) { return x.indexOf(w) >= 0 || near(w, x.slice(0, w.length + 1), w.length >= 10 ? 2 : 1) || near(w, x, w.length >= 10 ? 2 : 1); }); });
        if (ok) hits.push([50 + extra(fk) * 3 + score(fk, k) % 10, k]);
      }
    }
    hits.sort(function (x, y) { return x[0] - y[0]; });
    return hits.slice(0, max || 60).map(function (h) { return [h[0], L[h[1]]]; });
  }
  function searchScored(L, term, lang, keep, max) {
    var al = aliasTerm(term);
    if (!al) return searchListOne(L, term, lang, keep, max);
    var seen = new Set();
    return searchListOne(L, term, lang, keep, max).concat(searchListOne(L, al, lang, keep, max)).sort(function (x, y) { return x[0] - y[0]; })
      .filter(function (h) { if (seen.has(h[1])) return false; seen.add(h[1]); return true; }).slice(0, max || 60);
  }
  function pickHero(L, t, n, lang) {
    var now = new Date().getFullYear(), seen = new Set(), out = [], copies = new Map(), best = new Map();
    L.slice(0, 12000).forEach(function (x) {
      var k = titleKey(x.n); if (!k) return;
      copies.set(k, (copies.get(k) || 0) + 1);
      var b = best.get(k); if (x.i && (!b || langRank(x.n, lang) < langRank(b.n, lang))) best.set(k, x);
    });
    L.slice(0, 1500).forEach(function (x) {
      if (!x.i || ADULT.test(x.n)) return;
      var key = titleKey(x.n);
      if (!key || seen.has(key)) return; seen.add(key);
      var c = copies.get(key) || 1;
      x = best.get(key) || x;
      var y = Number(Y(x)) || 0, r0 = R(x), r = r0 >= 9.8 ? 6.5 : r0;
      var fresh = y >= now ? 3 : y === now - 1 ? 2 : y >= now - 3 ? 0.5 : -2;
      out.push({ t: t, x: x, score: Math.min(r, 9.5) * 0.5 + fresh + (r0 ? 0.5 : -1) + Math.min(c - 1, 6) * 1.2 });
    });
    return out.sort(function (a, b) { return b.score - a.score; }).slice(0, n);
  }
  function heroMix(a, b) {
    var mix = [];
    while ((a.length || b.length) && mix.length < 15) { if (a.length) mix.push(a.shift()); if (a.length) mix.push(a.shift()); if (b.length) mix.push(b.shift()); }
    return mix;
  }
  function parseQuery(path) {
    var qi = path.indexOf('?'), p = qi < 0 ? path : path.slice(0, qi), q = {};
    (qi < 0 ? '' : path.slice(qi + 1)).split('&').forEach(function (kv) {
      if (!kv) return; var e = kv.indexOf('='), k = e < 0 ? kv : kv.slice(0, e), v = e < 0 ? '' : kv.slice(e + 1);
      try { q[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (x) {}
    });
    return { p: p, q: q };
  }
  function reply(fn) {
    return Promise.resolve().then(fn).then(function (v) { return { status: 200, text: JSON.stringify(v) }; }, function (e) {
      if (e instanceof ApiError) { var o = e.extra || {}; o.error = e.code; return { status: e.status, text: JSON.stringify(o) }; }
      try { console.error('engine: ' + ((e && e.stack) || e)); } catch (x) {}
      return { status: 502, text: JSON.stringify({ error: 'upstream' }) };
    });
  }

  /* Stream-scan a provider list (a big library is a 77 MB JSON array): every object two levels
     down ([{..},{..}] or {"1":{..},"2":{..}}) is cut out and parsed on its own. */
  async function scanItems(body, onObj) {
    var dec = new TextDecoder('utf-8'), depth = 0, inStr = false, esc = false, buf = '', start = -1;
    for await (var chunk of body) {
      var t = dec.decode(chunk, { stream: true });
      var base = buf.length; buf += t;
      for (var i = base; i < buf.length; i++) {
        var ch = buf.charCodeAt(i);
        if (inStr) { if (esc) esc = false; else if (ch === 92) esc = true; else if (ch === 34) inStr = false; continue; }
        if (ch === 34) inStr = true;
        else if (ch === 123 || ch === 91) { depth++; if (depth === 2 && ch === 123) start = i; }
        else if (ch === 125 || ch === 93) {
          if (depth === 2 && start >= 0 && ch === 125) { var o = null; try { o = JSON.parse(buf.slice(start, i + 1)); } catch (e) {} if (o) onObj(o); start = -1; }
          depth--;
        }
      }
      if (start >= 0) { buf = buf.slice(start); start = 0; } else buf = '';
    }
  }

  /* ───────── a playlist's own programme guide (XMLTV, .xml or .xml.gz) — same rules as the web relay's lib/xmltv.js ─────────
     gzip found by its magic bytes (DecompressionStream; without it a .gz guide is refused with xg_gz), parsed as a stream,
     only the playlist's own channels kept, caps 60 MB downloaded / 400 MB unpacked, kept 6 h (memory + store).
     The user's hour offset is applied when reading. */
  var XG_TTL = 6 * 3600e3, XG_FAIL = 10 * 60e3, XG_DOWN = 60 * 1024 * 1024, XG_RAW = 400 * 1024 * 1024, XG_PAST = 3 * 864e5, XG_AHEAD = 2 * 864e5;
  var XENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  function xUnesc(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, function (m, e) {
      if (e.charAt(0) === '#') { var n = e.charAt(1) === 'x' || e.charAt(1) === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch (x) { return ''; } }
      return XENT[e.toLowerCase()] || m;
    });
  }
  function xText(s) { return xUnesc(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/\s+/g, ' ').trim(); }
  function xAttr(tag, k) { var m = new RegExp('\\s' + k + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')', 'i').exec(tag); return m ? xUnesc(m[2] !== undefined ? m[2] : m[3]) : ''; }
  /* "20261214183000 +0300" → ms (no zone = UTC) */
  function xmlTime(v) {
    var m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-])?(\d\d)?:?(\d\d)?/.exec(String(v || '').trim());
    if (!m) return 0;
    var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    if (m[7]) t -= (m[7] === '-' ? -1 : 1) * ((+m[8] || 0) * 60 + (+m[9] || 0)) * 60000;
    return t;
  }
  /* channel names compared without country prefixes, quality words or punctuation: "AR: MBC 1 HD" = "mbc1" */
  var XQUAL = /\b(fhd|uhd|hd|sd|hevc|h265|h\.265|4k|8k|1080p?|720p?|576p?|480p?|50fps|60fps|backup|raw|vip|plus\+?)\b/gi;
  function normName(n) {
    var s = String(n || '').toLowerCase();
    s = s.replace(/^\s*[\[(|]?\s*[a-z]{2,3}\s*[\])|:\-]\s*/, '');
    s = s.replace(/\.[a-z]{2,3}$/, '');
    s = s.replace(XQUAL, ' ');
    return s.replace(/[^\p{L}\p{N}]+/gu, '');
  }
  /* which guide channels the playlist can use: its guide ids, and its channel names (null = keep everything) */
  function xgWant(L) {
    if (!L || !L.length) return null;
    var w = { ids: new Set(), idn: new Set(), names: new Set() };
    L.forEach(function (x) {
      var e = str(x.ei).trim(); if (e) { w.ids.add(e.toLowerCase()); var k = normName(e); if (k) w.idn.add(k); }
      var nk = normName(x.n); if (nk) w.names.add(nk);
    });
    return w;
  }
  function xParser(want) {
    var now = Date.now(), lo = now - XG_PAST, hi = now + XG_AHEAD;
    var g = { ch: new Map(), names: new Map(), ids: new Map(), n: 0 }, keep = new Set(), buf = '';
    function wanted(id, names) {
      if (!want) return true;
      if (want.ids.has(id.toLowerCase()) || want.idn.has(normName(id)) || want.names.has(normName(id))) return true;
      for (var i = 0; i < names.length; i++) if (want.names.has(names[i]) || want.idn.has(names[i])) return true;
      return false;
    }
    function chan(el) {
      var open = /^<channel\b[^>]*>/i.exec(el); if (!open) return;
      var id = xAttr(open[0], 'id'); if (!id) return;
      var re = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi, m, names = [];
      while ((m = re.exec(el))) { var k = normName(xText(m[1])); if (k) names.push(k); }
      if (!wanted(id, names)) return;
      keep.add(id); g.ids.set(id.toLowerCase(), id);
      names.forEach(function (k) { if (!g.names.has(k)) g.names.set(k, id); });
      var k2 = normName(id); if (k2 && !g.names.has(k2)) g.names.set(k2, id);
    }
    function prog(el) {
      var open = /^<programme\b[^>]*>/i.exec(el); if (!open) return;
      var s = xmlTime(xAttr(open[0], 'start')), e = xmlTime(xAttr(open[0], 'stop')) || 0, id = xAttr(open[0], 'channel');
      if (!id || !s || (e && e < lo) || s > hi) return;
      if (want && !keep.has(id) && !want.ids.has(id.toLowerCase())) return;
      var tm = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(el); if (!tm) return;
      var dm = /<desc\b[^>]*>([\s\S]*?)<\/desc>/i.exec(el);
      var L = g.ch.get(id); if (!L) { L = []; g.ch.set(id, L); if (!g.ids.has(id.toLowerCase())) g.ids.set(id.toLowerCase(), id); }
      L.push({ s: s, e: e, t: xText(tm[1]).slice(0, 160), d: dm ? xText(dm[1]).slice(0, 280) : '' });
      g.n++;
    }
    return {
      g: g,
      push: function (chunk) {
        buf += chunk;
        for (;;) {
          var a = buf.search(/<(channel|programme)\b/i);
          if (a < 0) { buf = buf.slice(-20); return; }
          var isCh = /^<channel/i.test(buf.slice(a, a + 9)), close = isCh ? '</channel>' : '</programme>';
          var b = buf.indexOf(close, a);
          var self = /^<[a-z]+\b[^>]*\/>/i.exec(buf.slice(a, a + 2000));
          if (self && (b < 0 || a + self[0].length <= b)) { buf = buf.slice(a + self[0].length); continue; }
          if (b < 0) { buf = buf.slice(a); if (buf.length > 4 * 1024 * 1024) buf = ''; return; }
          var el = buf.slice(a, b + close.length);
          buf = buf.slice(b + close.length);
          if (isCh) chan(el); else prog(el);
        }
      },
      end: function () {
        g.ch.forEach(function (L) {
          L.sort(function (x, y) { return x.s - y.s; });
          for (var i = 0; i < L.length; i++) if (!L[i].e || L[i].e <= L[i].s) L[i].e = L[i + 1] ? L[i + 1].s : L[i].s + 3600e3;
        });
        return g;
      }
    };
  }
  /* bytes in → unpacked bytes out; the reader runs while the writer feeds it (no backpressure dead-lock) */
  function gunzipIter(src) {
    var ds = new DecompressionStream('gzip'), w = ds.writable.getWriter(), rd = ds.readable.getReader(), err = null;
    (async function () {
      try { for (;;) { var x = await src.next(); if (x.done) break; await w.write(x.value); } await w.close(); }
      catch (e) { err = e; try { await w.abort(e); } catch (y) {} }
    })();
    return { next: function () { return rd.read().catch(function () { throw err || new ApiError(415, 'xg_badgz'); }); } };
  }
  /* programmes for one channel: by its guide id first, then by its name */
  function xgLookup(g, ids, name) {
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i]; if (!id) continue;
      if (g.ch.has(id)) return g.ch.get(id);
      var real = g.ids.get(String(id).toLowerCase()); if (real && g.ch.has(real)) return g.ch.get(real);
      var byId = g.names.get(normName(id)); if (byId && g.ch.has(byId)) return g.ch.get(byId);
    }
    var k = normName(name), hit = k && g.names.get(k);
    return hit ? g.ch.get(hit) || [] : [];
  }
  function xgPack(g, url, at) {
    var ch = []; g.ch.forEach(function (L, id) { ch.push([id, L.map(function (p) { return [p.s, p.e, p.t, p.d]; })]); });
    var names = []; g.names.forEach(function (id, k) { if (g.ch.has(id)) names.push([k, id]); });
    var ids = []; g.ids.forEach(function (id, k) { if (g.ch.has(id)) ids.push([k, id]); });
    return { v: 1, at: at, url: url, n: g.n, ch: ch, names: names, ids: ids };
  }
  function xgUnpack(o) {
    var g = { ch: new Map(), names: new Map(o.names || []), ids: new Map(o.ids || []), n: o.n || 0 };
    (o.ch || []).forEach(function (c) { g.ch.set(c[0], c[1].map(function (p) { return { s: p[0], e: p[1], t: p[2], d: p[3] }; })); });
    return g;
  }
  /* detail pages: the category, age rating and the file's own picture/sound — only what the provider states */
  function detailMeta(i, m) {
    var o = {}, v = (i && i.video && typeof i.video === 'object') ? i.video : {}, a = (i && i.audio && typeof i.audio === 'object') ? i.audio : {};
    var c = (m && m.category_id) || (i && i.category_id); if (c != null && c !== '') o.c = String(c);
    var age = str(i && (i.age || i.mpaa_rating || i.mpaa || i.certification)).trim(); if (age && age.length <= 8) o.age = age;
    var w = int(v.width), h = int(v.height), tr = str(v.color_transfer), ac = str(a.codec_name).toLowerCase(), ch = int(a.channels);
    if (w || h || tr || ac || ch) o.av = { w: w, h: h, hdr: /smpte2084|arib-std-b67/i.test(tr), ac: ac, ch: ch };
    return o;
  }
  /* a copy's picture size as the provider measured it (else its name's tag): what a quality menu shows instead of the title */
  function qualTag(av, n) {
    var w = (av && Number(av.w)) || 0, h = (av && Number(av.h)) || 0, hdr = av && av.hdr ? ' HDR' : '';
    if (w >= 3200 || h >= 1800) return '4K' + hdr;
    if (w >= 1800 || h >= 1000) return '1080p' + hdr;
    if (w >= 1200 || h >= 700) return '720p' + hdr;
    if (h >= 300) return (h >= 560 ? '576p' : '480p') + hdr;
    var N = ' ' + String(n || '').toUpperCase() + ' ';
    if (/[^A-Z0-9](4K|UHD|2160P?)[^A-Z0-9]/.test(N)) return '4K';
    if (/[^A-Z0-9](FHD|1080P?|FULL ?HD)[^A-Z0-9]/.test(N)) return '1080p';
    if (/[^A-Z0-9](HD|720P?)[^A-Z0-9]/.test(N)) return '720p';
    if (/[^A-Z0-9](SD|480P?|360P?)[^A-Z0-9]/.test(N)) return '480p';
    return '';
  }
  function withMeta(o, extra) { for (var k in extra) o[k] = extra[k]; return o; }
  function guideSrc(b) {
    var u = str(b && b.epg).trim();
    if (!u || u.length > 2000 || !/^https?:\/\/[^\s]+$/i.test(u)) return null;
    return { url: u, off: Math.max(-12, Math.min(12, Math.round(Number(b.epgOff) || 0))) };
  }

  /* The owner's arrangement (panel): section order, sections switched off, home rows. Sections go by their folded name, so it
     fits any playlist. Read from our own server at most every half hour, kept on the device; without it (or offline on a first
     run) every list stays as the provider sends it. The viewer's own order and switches are applied by the app on top. */
  var ADULT_C = /\b(adults?|xxx|porn|18\s*\+|for adults|sex)\b|\+\s*18|18\s*\+|للكبار|بالغين|اباحي|إباحي/i;
  var KIDS_C = /(kid|child|enfant|kinder|niñ|infantil|cartoon|toon|disney|pixar|dreamworks|family|famil|junior|baby|bebe|bambin|çocuk|дет|أطفال|اطفال|كرتون|رسوم|عائل|سبيستون|spacetoon|nick)/i;
  function layoutOf(host) {
    if (host.__lay) return host.__lay;
    var cur = null, key = null, at = 0, busy = null, read = false, KEY = 'owner-layout';
    function take(t) {
      var j = null; try { j = JSON.parse(t); } catch (e) {}
      if (!j || !j.cats || !j.home) return false;
      cur = j; key = {};
      ['live', 'vod', 'series'].forEach(function (ty) {
        var x = j.cats[ty] || {}, o = {}, h = {};
        (x.o || []).forEach(function (n, i) { o[foldText(n)] = i + 1; }); (x.h || []).forEach(function (n) { h[foldText(n)] = 1; });
        key[ty] = { o: o, h: h, any: (x.o || []).length + (x.h || []).length > 0, hid: (x.h || []).length > 0 };
      });
      return true;
    }
    async function ask() {
      var r = await host.net.open(host.layoutUrl || 'https://easyplayerpro.com/api/admin/layout.json', {}), d = new TextDecoder('utf-8'), t = '';
      if (r.status !== 200) { try { r.cancel(); } catch (e) {} return; }
      for await (var c of r.body) { t += d.decode(c, { stream: true }); if (t.length > 600000) { r.cancel(); return; } }
      t += d.decode();
      if (take(t)) host.store.set(KEY, t);
    }
    async function ready() {
      if (!read) { read = true; try { var s = await host.store.get(KEY); if (s && !cur) take(s); } catch (e) {} }
      if (Date.now() - at > 30 * 60000 && !busy) { at = Date.now(); busy = ask().catch(function () { at = Date.now() - 25 * 60000; }).then(function () { busy = null; }); }
      if (!cur && busy) await Promise.race([busy, new Promise(function (ok) { setTimeout(ok, 1500); })]);   // a first run waits a moment, never longer
      return cur;
    }
    /* what this device leaves out (POST /api/guard; the PC app): adult sections, all but the kids' sections, and the viewer's own switches (by id) */
    var G = { adult: false, kids: false, hid: {} };
    function shut(ty, c, raw) {
      if (G.adult && ADULT_C.test(c.name)) return true;
      if (G.kids && !KIDS_C.test(c.name)) return true;
      return !raw && !!(G.hid[ty] && G.hid[ty][c.id]);
    }
    host.__lay = {
      ready: ready,
      guard: function (b) {
        var h = {}; ['live', 'vod', 'series'].forEach(function (ty) { h[ty] = {}; ((b.hid || {})[ty] || []).forEach(function (id) { h[ty][id] = 1; }); });
        G = { adult: !!b.adult, kids: !!b.kids, hid: h };
      },
      strict: function () { return G.kids; },
      okName: function (n) { return !G.adult || !ADULT_T.test(n); },
      checks: function () { return G.adult; },
      arrange: function (ty, C, raw) {
        var K = key && key[ty];
        C = C.filter(function (c) { return !shut(ty, c, raw); });
        if (!K || !K.any) return C;
        return C.map(function (c, i) { var f = foldText(c.name); return { c: c, i: i, h: K.h[f], o: K.o[f] || 1e9 }; }).filter(function (x) { return !x.h; })
          .sort(function (a, b) { return a.o - b.o || a.i - b.i; }).map(function (x) { return x.c; });
      },
      off: function (ty, C) {
        var K = key && key[ty], o = null, hid = K && K.hid;
        C.forEach(function (c) { if ((hid && K.h[foldText(c.name)]) || shut(ty, c)) (o = o || {})[c.id] = 1; });
        return o;
      },
      home: function () { return (cur && cur.home) || { o: [], h: [] }; }
    };
    return host.__lay;
  }

  function account(host) {
    var LAY = layoutOf(host), seen = {};
    /* a joined list without the titles of the sections the owner switched off (the same array while nothing changed) */
    async function shownOf(type, L) {
      await LAY.ready();
      var C = null; try { C = await catsRaw(type); } catch (e) { return L; }
      var off = LAY.off(type, C), strict = LAY.strict(), names = LAY.checks(); if (!off && !strict && !names) return L;
      off = off || {};
      var known = {}; if (strict) C.forEach(function (c) { known[c.id] = 1; });   // kids: a title in no known section stays out too
      var tag = (strict ? 'k' : '') + (names ? 'a' : '') + Object.keys(off).join(','), m = seen[type];
      if (m && m.src === L && m.tag === tag) return m.out;
      var out = L.filter(function (x) { return !off[x.c] && (!strict || known[x.c]) && (!names || LAY.okName(x.n)); });
      seen[type] = { src: L, tag: tag, out: out };
      return out;
    }
    async function shownList(type) { return shownOf(type, await getList(type)); }
    async function shownNewest(type) { var r = await getNewest(type); return { L: await shownOf(type, r.L), partial: r.partial }; }
    var net = host.net, store = host.store;
    var kind = '', hosts = [], user = '', pass = '', goodHost = null, ck = '', account = {}, m3u = [];
    var stk = null, stIdx = {}, ua = '';   // ua: the player name this account shows the provider (empty = the app's own)   // Stalker portal: { origin, mac, token, ep } and every item seen (with its private play command)
    var lists = {}, memo = {}, gen = 0, opened = [];
    var xg = null, xgc = null, m3uUrl = '';   // the playlist's own guide { url, off } and its loaded copy

    function forget() {
      gen++;
      opened.forEach(function (r) { try { r.cancel(); } catch (e) {} }); opened = [];
      lists = {}; memo = {}; goodHost = null;
    }
    async function open(url, h) {
      var r = await net.open(url, h || (ua ? { 'User-Agent': ua } : undefined));
      opened.push(r);
      return r;
    }
    function done(r) { var k = opened.indexOf(r); if (k >= 0) opened.splice(k, 1); }
    async function getText(url) {
      if (!/^https?:\/\//i.test(url)) throw new ApiError(400, 'bad_url');
      var r = await open(url);
      try {
        if (r.status >= 400) {
          var why = 'rejected';
          if (r.status === 403 || r.status === 429 || r.status === 503) {
            try { var d0 = new TextDecoder('utf-8'), tx = ''; for await (var c0 of r.body) { tx += d0.decode(c0, { stream: true }); if (tx.length > 30000) break; } if (WAF.test(tx)) why = 'provider_blocked'; } catch (e) {}
          }
          try { r.cancel(); } catch (e) {}
          throw new ApiError(why === 'provider_blocked' ? 403 : 401, why, { why: r.status === 599 && r.err ? r.err : String(r.status) });
        }
        var dec = new TextDecoder('utf-8'), out = '';
        for await (var c of r.body) out += dec.decode(c, { stream: true });
        return out + dec.decode();
      } finally { done(r); }
    }
    var WAF = /you have been blocked|Attention Required! \| Cloudflare|cf-error-details|cf-browser-verification|Just a moment\.\.\.|DDoS protection by|ddos-guard|Sucuri WebSite Firewall|Access Denied - Sucuri|Request unsuccessful\. Incapsula/i;
    async function getJson(url) {
      var t = (await getText(url)).trim();
      if (t.charAt(0) !== '{') return {};
      try { return JSON.parse(t); } catch (e) { return {}; }
    }
    async function memoize(key, ttl, fn) {
      var m = memo[key]; if (m && m.exp > Date.now()) return m.v;
      var my = gen, v = await fn();
      if (my === gen) memo[key] = { exp: Date.now() + ttl, v: v };
      return v;
    }

    function cleanHost(h) {
      var x = str(h).trim(); if (!x) throw new ApiError(400, 'bad_url');
      if (!/^https?:\/\//i.test(x)) x = 'http://' + x;
      var u; try { u = new URL(x); } catch (e) { throw new ApiError(400, 'bad_url'); }
      var path = u.pathname.replace(/\/(player_api\.php|get\.php)?$/i, '');
      return (u.protocol + '//' + u.host + path).replace(/\/+$/, '');
    }
    function apiUrl(h, u, p, action, extra) {
      var s = h + '/player_api.php?username=' + enc(u) + '&password=' + enc(p);
      if (action) s += '&action=' + action;
      if (extra) Object.keys(extra).forEach(function (k) { s += '&' + k + '=' + enc(extra[k]); });
      return s;
    }
    function api(action, extra) { return apiUrl(hosts[0], user, pass, action, extra); }

    /* ───────── login ───────── */
    async function login(b) {
      kind = ''; m3u = []; stk = null; stIdx = {}; xg = guideSrc(b); m3uUrl = b.kind === 'm3u' ? str(b.url).trim() : '';
      ua = b.kind === 'stalker' ? '' : str(b.ua).replace(/[\r\n\x00-\x1f]/g, '').trim().slice(0, 200);
      forget();
      if (b.kind === 'stalker') {
        var r0 = await stConnect(b.portal, b.mac);
        forget(); stk = r0.st; kind = 'stalker'; hosts = []; account = r0.account;
        return { sid: 'native', kind: 'stalker', account: account };
      }
      if (b.kind === 'm3u') {
        var url = str(b.url).trim(), text;
        try { text = await getText(url); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(400, 'unreachable'); }
        if (text.indexOf('#EXT') < 0) throw new ApiError(400, 'not_m3u');
        m3u = parseM3u(text); forget(); kind = 'm3u'; hosts = [];
        account = { status: 'Active', count: m3u.length };
        return { sid: 'native', kind: 'm3u', account: account };
      }
      var given = [b.host].concat((b.alts || []).slice(0, 8)), hs = [];
      given.forEach(function (h) { if (!str(h).trim()) return; try { var c = cleanHost(h); if (hs.indexOf(c) < 0) hs.push(c); } catch (e) {} });
      if (!hs.length) throw new ApiError(400, 'bad_url');
      var u = str(b.user).trim(), pw = str(b.pass);
      if (!u || !pw) throw new ApiError(400, 'missing');
      var d = null, ok = '', jsonErr = false, whyNot = '';
      for (var k = 0; k < hs.length; k++) {
        try { d = JSON.parse(await getText(apiUrl(hs[k], u, pw))); ok = hs[k]; break; }
        catch (e) { if (e && e.code === 'provider_blocked') throw e; jsonErr = e instanceof SyntaxError; whyNot = (e && e.extra && e.extra.why) || (e && e.message ? String(e.message).slice(0, 40) : ''); }
      }
      if (!d) throw jsonErr ? new ApiError(401, 'rejected') : new ApiError(502, 'unreachable', whyNot ? { why: whyNot } : undefined);
      var ui = d.user_info; if (!ui || typeof ui !== 'object') throw new ApiError(401, 'rejected');
      if (str(ui.auth) === '0') throw new ApiError(401, 'rejected');
      var st = ui.status == null ? 'Active' : str(ui.status);
      if (st && st !== 'Active') throw new ApiError(403, 'inactive', { status: st });
      hosts = [ok].concat(hs.filter(function (h) { return h !== ok; })); user = u; pass = pw;
      ck = sha(hs.slice().sort()[0] + '\n' + u + '\n' + pw);
      forget();                 // an old request may have refilled a list while we logged in
      kind = 'xtream';
      var exp = int(ui.exp_date);
      account = {
        status: st || 'Active', exp: exp ? exp * 1000 : null, created: int(ui.created_at) ? int(ui.created_at) * 1000 : null, max: int(ui.max_connections), active: int(ui.active_cons),
        trial: str(ui.is_trial) === '1', formats: Array.isArray(ui.allowed_output_formats) ? ui.allowed_output_formats : [],
        tz: (d.server_info && str(d.server_info.timezone)) || ''
      };
      return { sid: 'native', kind: 'xtream', account: account };
    }

    /* ───────── lists ───────── */
    function readItem(o, type) {
      var id = str(type === 'series' ? o.series_id : o.stream_id), n = str(o.name);
      if (!id || !n || SEP.test(n)) return null;
      var y = type === 'live' ? '' : yearOf(n, type === 'vod' ? (o.year || o.releaseDate) : (o.releaseDate || o.release_date));
      return {
        id: id, n: n, i: httpUrl(type === 'series' ? o.cover : o.stream_icon), c: str(o.category_id),
        x: type === 'vod' ? (str(o.container_extension) || 'mp4') : '', r: num(o.rating),
        a: type === 'vod' ? int(o.added) : type === 'series' ? int(o.last_modified) : 0,
        y: y, no: int(o.num), ar: int(o.tv_archive) > 0 ? 1 : 0, ad: int(o.tv_archive_duration), rd: o.stream_type === 'radio_streams' || o.stream_type === 'radio' ? 1 : 0,
        ei: type === 'live' ? str(o.epg_channel_id).slice(0, 120) : ''
      };
    }
    async function fetchItems(url, type) {
      var r = await open(url), out = [];
      try {
        if (r.status >= 400) { r.cancel(); throw new ApiError(502, 'upstream'); }
        await scanItems(r.body, function (o) { var it = readItem(o, type); if (it) out.push(it); });
      } finally { done(r); }
      return out;
    }
    function cacheKey(type) { return ck + '-' + type; }
    async function readCache(key) {
      try {
        var t = await store.get(key); if (!t) return null;
        var o = JSON.parse(t);
        if (Date.now() - o.at >= LIST_DISK_MAX) return null;
        return { at: o.at, v: o.v.map(function (a) { return { id: a[0], n: a[1], i: a[2], c: a[3], x: a[4], r: a[5], a: a[6], y: a[7], no: a[8], ar: a[9], rd: a[10] || 0, ad: a[11] || 0, ei: a[12] || '' }; }) };
      } catch (e) { return null; }
    }
    function writeCache(key, at, L) {
      try { return store.set(key, JSON.stringify({ at: at, v: L.map(function (x) { return [x.id, x.n, x.i, x.c, x.x, x.r, x.a, x.y, x.no, x.ar, x.rd || 0, x.ad || 0, x.ei || '']; }) })); } catch (e) {}
    }
    async function entry(type) {
      var e = lists[type];
      if (!e) {
        var my = gen, key = cacheKey(type), c = await readCache(key);
        if (my !== gen) throw new ApiError(409, 'switched');
        e = lists[type] || (lists[type] = { v: null, at: 0, job: null, sorted: null });
        if (c && !e.v) { e.v = c.v; e.at = c.at; }
      }
      if (e.v && Date.now() - e.at > LIST_FRESH) fetchFull(type, e).catch(function () {});
      return e;
    }
    function fetchFull(type, e) {
      if (e.job) return e.job;
      var url = api(ACT[type]), my = gen, key = cacheKey(type);
      e.job = fetchItems(url, type).then(function (L) {
        if (my !== gen) throw new ApiError(409, 'switched');
        var at = Date.now();
        e.v = L; e.at = at; e.sorted = null; e.job = null;
        writeCache(key, at, L);
        return L;
      }, function (err) { e.job = null; throw err; });
      return e.job;
    }
    async function getList(type) {
      if (kind === 'm3u') return m3u.filter(function (x) { return x.k === type; });
      if (kind === 'stalker') return stList(type);
      var e = await entry(type);
      if (e.v) return e.v;
      try { return await fetchFull(type, e); } catch (x) { throw new ApiError(502, 'upstream'); }
    }
    async function getCatList(type, cat) {
      if (kind === 'm3u') return m3u.filter(function (x) { return x.k === type && x.c === cat; });
      if (kind === 'stalker') return type === 'live' ? (await stList('live')).filter(function (x) { return x.c === cat; }) : type === 'vod' ? stCat(cat) : [];
      var e = await entry(type);
      if (e.v) return e.v.filter(function (x) { return x.c === cat; });
      fetchFull(type, e).catch(function () {});
      return memoize('K' + type + cat, 10 * 60 * 1000, function () { return fetchItems(api(ACT[type], { category_id: cat }), type); });
    }
    function timeout(p, ms) {
      return new Promise(function (res) {
        var t = setTimeout(function () { res(false); }, ms);
        p.then(function () { clearTimeout(t); res(true); }, function () { clearTimeout(t); res(true); });
      });
    }
    async function getNewest(type) {
      if (kind === 'm3u') return { L: await getList(type), partial: false };
      if (kind === 'stalker') return { L: (await getList(type)).slice().sort(byAdded), partial: false };
      var e = await entry(type);
      if (!e.v) {
        var finished = await timeout(fetchFull(type, e), 2500);
        if (!finished) {
          var cs = (await cats(type)).slice(0, 6);
          for (var k = 0; k < cs.length; k++) {
            if (ADULT.test(cs[k].name)) continue;
            var L = await getCatList(type, cs[k].id);
            if (L.length) return { L: L.slice().sort(byAdded), partial: true };
          }
          return { L: [], partial: true };
        }
        if (!e.v) throw new ApiError(502, 'upstream');
      }
      if (!e.sorted) e.sorted = e.v.slice().sort(byAdded);
      return { L: e.sorted, partial: false };
    }
    function byAdded(a, b) { return b.a - a.a; }

    /* the categories with how many channels each holds (live only, from the whole list: one list request, never a stream) */
    async function cats(type, raw) {
      await LAY.ready();
      var C = LAY.arrange(type, await catsRaw(type), raw);
      if (type !== 'live' || kind === 'stalker') return C;
      var L = null;
      if (kind === 'm3u') L = m3u.filter(function (x) { return x.k === 'live'; });
      else {
        try { var e = await entry('live'); if (!e.v) await timeout(fetchFull('live', e), 6000); L = e.v; } catch (x) { L = null; }
      }
      if (!L) return C;
      var n = {};
      L.forEach(function (x) { n[x.c] = (n[x.c] || 0) + 1; });
      return C.map(function (c) { return n[c.id] ? { id: c.id, name: c.name, n: n[c.id] } : c; });
    }
    async function catsRaw(type) {
      if (kind === 'stalker') return type === 'series' ? [] : memoize('SC' + type, 10 * 60 * 1000, function () { return stCats(type); });
      if (kind === 'm3u') {
        var seen = [];
        m3u.forEach(function (x) { if (x.k === type && seen.indexOf(x.c) < 0) seen.push(x.c); });
        return seen.map(function (c) { return { id: c, name: c }; });
      }
      var act = { live: 'get_live_categories', vod: 'get_vod_categories', series: 'get_series_categories' }[type];
      return memoize('C' + type, 10 * 60 * 1000, async function () {
        var t = (await getText(api(act))).trim(), a = [];
        if (t.charAt(0) === '[') { try { a = JSON.parse(t); } catch (e) {} }
        return a.filter(function (c) { return c && typeof c === 'object'; }).map(function (c) { return { id: str(c.category_id), name: str(c.category_name) }; });
      });
    }

    /* ───────── output ───────── */
    function img(u) { return u ? '/img/' + b64u(u) : ''; }
    function pub(x, type) {
      var o = { id: x.id, n: x.n, i: img(x.i), c: x.c };
      if (x.rd) o.rd = 1;
      if (kind === 'm3u') return o;
      if (type === 'live') { o.no = x.no; o.ar = x.ar; o.ad = x.ad || 0; }
      else if (type === 'vod') { o.x = x.x; o.r = x.r; o.a = x.a; o.y = Y(x); }
      else { o.r = x.r; o.a = x.a; o.y = Y(x); }
      return o;
    }
    function checkType(t) { if (t !== 'live' && t !== 'vod' && t !== 'series') throw new ApiError(400, 'type'); }
    async function items(t, cat, off, lim, q) {
      checkType(t); q = q || {};
      var L, partial = false;
      if (cat) L = await getCatList(t, cat);
      else if (t !== 'live') { var r = await shownNewest(t); L = r.L; partial = r.partial; }
      else L = await shownList(t);
      L = sortFilter(L, q.sort, q.yr, q.minr);
      return { total: L.length, partial: partial, items: L.slice(off, off + lim).map(function (x) { return pub(x, t); }) };
    }
    async function search(term0, lang, q) {
      q = q || {};
      var term = foldText(term0), out = {}, any = str(q.any) === '1', max = Math.min(240, int(q.lim) || 60);
      for (var t of ['live', 'vod', 'series']) {
        var L = [], keep = keeper(q, t);
        if (q.only && q.only !== t) { out[t] = []; continue; }
        if (term.length < 2 && any) { try { out[t] = browseList(await shownList(t), q, keep, max).map(function (h) { return pub(h[1], t); }); } catch (e) { out[t] = []; } continue; }
        if (term.length >= 2) { try { L = await shownList(t); } catch (e) { L = []; } }
        out[t] = term.length >= 2 ? resort(searchScored(L, term, lang, keep, max), q.sort).map(function (h) { return pub(h[1], t); }) : [];
      }
      return out;
    }
    async function hero(lang) {
      if (kind === 'm3u') return { items: [] };
      var r = await Promise.all([shownNewest('vod').catch(function () { return { L: [] }; }), shownNewest('series').catch(function () { return { L: [] }; })]);
      var lg = str(lang).slice(0, 2).toLowerCase();
      return { items: heroMix(pickHero(r[0].L, 'vod', 9, lg), pickHero(r[1].L, 'series', 6, lg)).map(function (h) { var o = pub(h.x, h.t); o.y = Y(h.x); return { t: h.t, it: o }; }) };
    }
    /* Easy Switch: other copies of the same film (language / quality) or the same channel */
    async function alts(type0, id, lang) {
      var type = type0 === 'live' ? 'live' : 'vod', L = [];
      try { L = await getList(type); } catch (e) { L = []; }
      var me = null; for (var k = 0; k < L.length; k++) if (String(L[k].id) === String(id)) { me = L[k]; break; }
      if (!me) return { items: [] };
      var key = copyKey(me.n, type), y = type === 'vod' ? Y(me) : '';
      if (!key || key.length < 2) return { items: [] };
      var pre = function (n) { return ((/^\s*\[?([A-Z0-9+]{1,6})/i.exec(n) || [])[1] || '').toUpperCase(); }, mp = pre(me.n), cc = function (v) { return /^[A-Z]{2}$/.test(v); };
      var mp4 = function (x) { return /^(mp4|m4v)$/i.test(x.x || '') ? 1 : 0; };
      var out = (copyIndex(L, type).get(key) || []).filter(function (x) {
        return String(x.id) !== String(id) && !ADULT_T.test(x.n) && (type !== 'vod' || !y || !Y(x) || Y(x) === y) && (type !== 'live' || !(cc(mp) && cc(pre(x.n)) && pre(x.n) !== mp));
      }).sort(function (p1, p2) { return (type === 'live' ? (pre(p2.n) === mp) - (pre(p1.n) === mp) : 0) || langRank(p1.n, lang) - langRank(p2.n, lang) || mp4(p2) - mp4(p1); });
      var items = out.slice(0, 5).map(function (x) { return pub(x, type); });
      /* each film copy says its quality (the provider's measured size: one cached info call each, at most 4 s) */
      if (type === 'vod' && kind === 'xtream' && items.length) {
        var info = function (vid) { return memoize('V' + vid, 10 * 60 * 1000, function () { return getJson(api('get_vod_info', { vod_id: vid })); }); };
        var avOf = function (d) { var i = d && d.info && typeof d.info === 'object' && !Array.isArray(d.info) ? d.info : {}; return detailMeta(i, null).av; };
        var wait = function (ms, v) { return new Promise(function (r) { setTimeout(function () { r(v); }, ms); }); };
        await Promise.race([Promise.all(items.map(function (x) { return info(x.id).then(function (d) { x.q = qualTag(avOf(d), x.n); }, function () { x.q = qualTag(null, x.n); }); })), wait(4000)]);
        items.forEach(function (x) { if (x.q == null) x.q = qualTag(null, x.n); });
        var mine = await Promise.race([info(id).then(function (d) { return qualTag(avOf(d), me.n); }, function () { return ''; }), wait(1500, '')]);
        return { items: items, q: mine || qualTag(null, me.n) };
      }
      return { items: items };
    }
    /* Easy Doctor: what works on this account and what the provider refuses — one connection at a time */
    async function probe(url, ms, measure) {
      var t0 = Date.now(), r;
      try { r = await Promise.race([open(url), new Promise(function (_, bad) { setTimeout(function () { bad(new Error('timeout')); }, ms); })]); }
      catch (e) { return { ok: false, why: 'net', status: 0 }; }
      try {
        if (r.status >= 400) { r.cancel(); return { ok: false, why: 'http', status: r.status }; }
        var it = r.body[Symbol.asyncIterator](), n = 0, first = 0, head = '', t1 = Date.now(), end = t1 + (measure ? 4000 : ms);
        while (Date.now() < end) {
          var left = end - Date.now();
          var c = await Promise.race([it.next(), new Promise(function (ok) { setTimeout(function () { ok({ wait: true }); }, left); })]);
          if (c.wait || c.done) break;
          if (!first) first = Date.now() - t0;
          if (head.length < 600) head += String.fromCharCode.apply(null, Array.prototype.slice.call(c.value, 0, 600));
          n += c.value.length;
          if (!measure && n >= 65536) break;
          if (n > 40e6) break;
        }
        r.cancel();
        if (!n) return { ok: false, why: 'refused', status: 459 };
        if (n < 4096 && /FAILED TO CONNECT|max(imum)? connection|connection limit/i.test(head)) return { ok: false, why: 'busy', status: 458 };
        var secs = (Date.now() - t1) / 1000;
        return { ok: true, ms: first || Date.now() - t0, mbps: measure && secs > 0.3 ? +(n * 8 / secs / 1e6).toFixed(1) : null };
      } finally { done(r); }
    }
    async function doctor() {
      if (kind === 'stalker') {
        var o2 = { kind: 'stalker', checks: {}, account: account }, t1 = Date.now();
        try { var LL = await stList('live'); o2.checks.server = { ok: true, ms: Date.now() - t1 }; o2.checks.content = { live: LL.length, vodCats: (await cats('vod')).length }; }
        catch (e) { o2.checks.server = { ok: false }; }
        return o2;
      }
      var out = { kind: kind, checks: {} };
      if (kind === 'xtream') {
        var t0 = Date.now();
        try {
          var d = JSON.parse(await getText(api())), ui = (d && d.user_info) || {};
          var acc = { status: str(ui.status), exp: int(ui.exp_date) ? int(ui.exp_date) * 1000 : null, created: int(ui.created_at) ? int(ui.created_at) * 1000 : null, max: int(ui.max_connections), active: int(ui.active_cons), trial: str(ui.is_trial) === '1',
            formats: Array.isArray(ui.allowed_output_formats) ? ui.allowed_output_formats : [] };
          Object.keys(acc).forEach(function (k) { account[k] = acc[k]; }); out.account = acc;
          out.checks.server = { ok: true, ms: Date.now() - t0 };
        } catch (e) { out.checks.server = { ok: false, why: e && e.code === 'provider_blocked' ? 'waf' : '' }; return out; }
      }
      var sample = {};
      var spread = function (L) { return L.length ? [L[0], L[Math.floor(L.length / 3)], L[Math.floor(L.length * 2 / 3)]].filter(function (x, i, A) { return A.indexOf(x) === i; }) : []; };
      for (var type of ['live', 'vod', 'series']) {
        if (kind === 'm3u') { var Lm = m3u.filter(function (x) { return x.k === type; }); out[type] = Lm.length; sample[type] = spread(Lm); continue; }
        var e = await entry(type);
        out[type] = e.v ? e.v.length : null;
        if (e.v && e.v.length) { sample[type] = spread(e.v); continue; }
        try {
          var cs = await cats(type); out[type + 'Cats'] = cs.length; sample[type] = [];
          if (type !== 'series') for (var c of spread(cs)) { var Lc = await getCatList(type, c.id); if (Lc.length) sample[type].push(Lc[0]); }
        } catch (x) { out[type + 'Cats'] = 0; }
      }
      var tried = 0;
      for (var it of (sample.live || [])) {
        tried++;
        var pl = play('live', it.id, ''), r = await probe(pl.url, 8000, false);
        out.checks.live = r.ok ? { ok: true, ms: r.ms, dead: tried - 1 } : Object.assign(r, { tried: tried });
        if (r.ok || r.why === 'busy' || r.why === 'net') break;
      }
      tried = 0;
      for (var iv of (sample.vod || []).slice(0, 2)) {
        tried++;
        var pv = play(kind === 'm3u' ? 'vod' : 'vod', iv.id, iv.x), rv = await probe(pv.url, 8000, true);
        out.checks.vod = rv.ok ? { ok: true, ms: rv.ms, mbps: rv.mbps, dead: tried - 1 } : Object.assign(rv, { tried: tried });
        if (rv.ok || rv.why === 'busy') break;
      }
      return out;
    }

    /* ───────── details ───────── */
    function arr0(o, k) { var v = o[k]; if (Array.isArray(v)) return httpUrl(v[0]); return httpUrl(v); }
    async function vod(id) {
      if (kind === 'stalker') {
        var x = await stFind('vod', id); if (!x) throw new ApiError(404, 'not_found');
        return { id: x.id, n: x.n, x: 'mp4', plot: x.d, genre: x.g, cast: x.cast, director: x.dir, year: x.y, dur: '', r: x.r, poster: img(x.i), back: '', trailer: '' };
      }
      if (kind !== 'xtream') throw new ApiError(404, 'not_found');
      var d = await memoize('V' + id, 10 * 60 * 1000, function () { return getJson(api('get_vod_info', { vod_id: id })); });
      var i = d.info && typeof d.info === 'object' && !Array.isArray(d.info) ? d.info : {}, m = d.movie_data || {};
      return withMeta({
        id: id, n: str(m.name) || str(i.name), x: str(m.container_extension) || 'mp4',
        plot: str(i.plot) || str(i.description), genre: str(i.genre), cast: str(i.cast) || str(i.actors), director: str(i.director),
        year: (str(i.releasedate) || str(i.release_date)).slice(0, 4), dur: str(i.duration), r: num(i.rating),
        poster: img(httpUrl(str(i.movie_image) || str(i.cover_big))), back: img(arr0(i, 'backdrop_path')), trailer: str(i.youtube_trailer),
      }, detailMeta(i, m));
    }
    async function series(id) {
      if (kind !== 'xtream') throw new ApiError(404, 'not_found');
      var d = await memoize('S' + id, 10 * 60 * 1000, function () { return getJson(api('get_series_info', { series_id: id })); });
      var i = d.info && typeof d.info === 'object' && !Array.isArray(d.info) ? d.info : {}, eps = d.episodes || {};
      var keys = Array.isArray(eps) ? eps.map(function (_, k) { return String(k + 1); }) : Object.keys(eps);
      keys.sort(function (a, b) { return int(a) - int(b); });
      var seasons = [];
      keys.forEach(function (k) {
        var list = Array.isArray(eps) ? eps[int(k) - 1] : eps[k];
        if (!Array.isArray(list)) return;
        seasons.push({ n: k, eps: list.filter(function (e) { return e && typeof e === 'object'; }).map(function (e) {
          var inf = e.info && typeof e.info === 'object' && !Array.isArray(e.info) ? e.info : {};
          return { id: str(e.id), t: str(e.title), e: int(e.episode_num), x: str(e.container_extension) || 'mp4', d: str(inf.duration), i: img(httpUrl(inf.movie_image)), plot: str(inf.plot) };
        }) });
      });
      return withMeta({
        id: id, n: str(i.name), plot: str(i.plot), genre: str(i.genre), cast: str(i.cast), r: num(i.rating),
        year: (str(i.releaseDate) || str(i.release_date)).slice(0, 4), poster: img(httpUrl(i.cover)), back: img(arr0(i, 'backdrop_path')), seasons: seasons,
        trailer: str(i.youtube_trailer)
      }, detailMeta(i, null));
    }
    async function provEpg(id, past) {
      if (kind === 'stalker') return { items: await memoize('E' + id, 5 * 60 * 1000, function () { return stEpg(id).catch(function () { return []; }); }) };
      if (kind !== 'xtream') return { items: [] };
      var d = await memoize((past ? 'EP' : 'E') + id, 5 * 60 * 1000, function () { return getJson(past ? api('get_simple_data_table', { stream_id: id }) : api('get_short_epg', { stream_id: id, limit: '6' })); });
      var L = Array.isArray(d.epg_listings) ? d.epg_listings : [], now = Date.now();
      var out = L.map(function (e) {
        var s = int(e.start_timestamp) * 1000, en = int(e.stop_timestamp) * 1000;
        return s > 0 && en > 0 ? { t: b64dec(str(e.title)), d: b64dec(str(e.description)), s: s, e: en, ar: str(e.has_archive) === '1' ? 1 : 0 } : null;
      }).filter(Boolean).sort(function (a, b) { return a.s - b.s; });
      return { items: past ? out.filter(function (e) { return e.e > now - 7 * 864e5 && e.s < now + 864e5; }) : out };
    }
    /* the programme guide: the provider's first; the playlist's own XMLTV guide fills the channels it leaves empty (and every M3U channel) */
    async function epg(id, past) {
      var items = [];
      try { items = (await provEpg(id, past)).items || []; } catch (e) { items = []; }
      if (items.length || !xg) return { items: items, src: 'provider' };
      try {
        var L = await getList('live'), me = null;
        for (var i = 0; i < L.length; i++) if (String(L[i].id) === String(id)) { me = L[i]; break; }
        if (!me) return { items: [], src: 'provider' };
        var g = await xgGuide(), off = xg.off * 3600e3, now = Date.now(), arch = me.ar ? Math.max(1, int(me.ad) || 1) : 0;
        var out = xgLookup(g, [me.ei], me.n).map(function (p) { return { t: p.t, d: p.d, s: p.s + off, e: p.e + off }; })
          .filter(function (e) { return past ? e.e > now - 7 * 864e5 && e.s < now + 864e5 : e.e > now; })
          .map(function (e) { e.ar = arch && e.e <= now && e.s >= now - arch * 864e5 ? 1 : 0; return e; });   // the provider keeps this channel's past days: any past programme in them can be replayed
        return { items: past ? out : out.slice(0, 6), src: 'xmltv' };
      } catch (e) { return { items: [], src: 'provider' }; }
    }
    /* the guide's copy: one download at a time, kept 6 h in memory and in the store; a failed address waits 10 min */
    function xgGuide() {
      var src = xg; if (!src) return Promise.reject(new ApiError(404, 'xg_none'));
      var now = Date.now(), c = xgc && xgc.url === src.url ? xgc : null;
      if (c && c.p) return c.p;
      if (c && c.g && now - c.at < XG_TTL) return Promise.resolve(c.g);
      if (c && !c.ok && now - c.at < XG_FAIL) return Promise.reject(c.err);
      var e = { url: src.url, at: now, ok: false, g: c && c.g || null, p: null, err: null }, key = 'xg' + sha(src.url + '|' + (ck || m3uUrl || kind));
      xgc = e;
      e.p = (async function () {
        if (!e.g) {
          var saved = null; try { saved = JSON.parse((await store.get(key)) || 'null'); } catch (x) {}
          if (saved && saved.v === 1 && saved.url === src.url && Date.now() - saved.at < XG_TTL) return { g: xgUnpack(saved), at: saved.at };
        }
        var want = null; try { want = xgWant(await getList('live')); } catch (x) {}
        var g = await xgLoad(src.url, want), at = Date.now();
        try { var txt = JSON.stringify(xgPack(g, src.url, at)); if (txt.length < 12e6) await store.set(key, txt); } catch (x) {}
        return { g: g, at: at };
      })().then(function (r) { e.g = r.g; e.ok = true; e.at = r.at; e.err = null; e.p = null; return r.g; },
        function (err) { e.err = err; e.at = Date.now(); e.p = null; if (e.g) { e.ok = true; return e.g; } e.ok = false; throw err; });   // a failed refresh keeps the old copy
      return e.p;
    }
    async function xgLoad(url, want) {
      var r = await open(url), it = null;
      try {
        if (r.status >= 400) throw new ApiError(502, r.status === 599 ? 'unreachable' : 'xg_http', { why: String(r.status) });
        it = r.body[Symbol.asyncIterator]();
        var first = await it.next();
        if (first.done || !first.value || !first.value.length) throw new ApiError(415, 'xg_notxml');
        var c0 = first.value, down = c0.length;
        var src = { next: function () {
          if (c0) { var v = c0; c0 = null; return Promise.resolve({ done: false, value: v }); }
          return it.next().then(function (x) { if (!x.done) { down += x.value.length; if (down > XG_DOWN) throw new ApiError(413, 'xg_big'); } return x; });
        } };
        if (c0[0] === 0x1f && c0[1] === 0x8b) {
          if (typeof DecompressionStream !== 'function') throw new ApiError(415, 'xg_gz');
          src = gunzipIter(src);
        }
        var P = xParser(want), dec = new TextDecoder('utf-8'), raw = 0, saw = false;
        for (;;) {
          var x = await src.next(); if (x.done) break;
          raw += x.value.length; if (raw > XG_RAW) throw new ApiError(413, 'xg_big');
          var t = dec.decode(x.value, { stream: true });
          if (!saw && /<tv\b|<channel\b|<programme\b/i.test(t)) saw = true;
          P.push(t);
        }
        P.push(dec.decode());
        if (!saw) throw new ApiError(415, 'xg_notxml');
        return P.end();
      } catch (e) { try { r.cancel(); } catch (y) {} throw e; }
      finally { done(r); }
    }
    /* is the playlist's guide set, loaded, and how much of it matched (load=1 waits for it) */
    async function xgStatus(load) {
      if (!xg) return { set: false };
      if (load) { try { await xgGuide(); } catch (e) {} }
      var c = xgc && xgc.url === xg.url ? xgc : null, o = { set: true, off: xg.off };
      if (!c) return o;
      o.loading = !!c.p; o.ok = c.ok; o.at = c.at; o.channels = c.g ? c.g.ch.size : 0; o.programmes = c.g ? c.g.n : 0;
      o.error = c.err ? (c.err.code || c.err.message || 'generic') : '';
      return o;
    }
    /* catch-up: the start is written in the provider's own clock */
    function tzStamp(ms, tz) {
      var parts, o = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false };
      try { o.timeZone = tz || 'UTC'; parts = new Intl.DateTimeFormat('en-CA', o).formatToParts(new Date(ms)); }
      catch (e) { o.timeZone = 'UTC'; parts = new Intl.DateTimeFormat('en-CA', o).formatToParts(new Date(ms)); }
      var g = function (k) { for (var i = 0; i < parts.length; i++) if (parts[i].type === k) return parts[i].value; return '00'; };
      return g('year') + '-' + g('month') + '-' + g('day') + ':' + (g('hour') === '24' ? '00' : g('hour')) + '-' + g('minute');
    }

    /* ───────── play: direct provider URLs, preferred address first ───────── */
    function play(t, id, x0, q) {
      var urls, hls, live = t === 'live';
      if (kind === 'm3u') {
        var it = m3u[int(id)]; if (!it || String(int(id)) !== String(id)) throw new ApiError(404, 'not_found');
        urls = [it.u]; hls = /\.m3u8(\?|$)/i.test(it.u); live = it.k === 'live';
      } else {
        var kp, ext, safe = str(x0).replace(/[^a-zA-Z0-9]/g, '').slice(0, 5) || 'mp4';
        if (t === 'live') {
          var f = account.formats || [];
          kp = 'live'; ext = !f.length || f.indexOf('m3u8') >= 0 ? 'm3u8' : 'ts';
        } else if (t === 'vod') { kp = 'movie'; ext = safe; }
        else if (t === 'ep') { kp = 'series'; ext = safe; }
        else if (t === 'catch') {
          var st = Number(q && q.s), en = Math.min(Number(q && q.e), Date.now());
          if (!(st > 0) || !(en > st)) throw new ApiError(400, 'type');
          var mins = Math.max(1, Math.min(600, Math.round((en - st) / 60000)));
          kp = 'timeshift'; ext = 'ts'; id = mins + '/' + tzStamp(st, account.tz) + '/' + enc(id);
        }
        else throw new ApiError(400, 'type');
        var ordered = goodHost ? [goodHost].concat(hosts.filter(function (h) { return h !== goodHost; })) : hosts;
        urls = ordered.map(function (h) { return h + '/' + kp + '/' + enc(user) + '/' + enc(pass) + '/' + (kp === 'timeshift' ? id : enc(id)) + '.' + ext; });
        hls = ext === 'm3u8';
      }
      var m = /\.([a-z0-9]{2,5})(\?|$)/i.exec(urls[0]);
      return { url: urls[0], alts: urls, hls: hls, live: live, ext: m ? m[1].toLowerCase() : '', ua: ua };
    }
    function streamWorked(url) {
      if (hosts.length < 2) return;
      for (var k = 0; k < hosts.length; k++) if (url.indexOf(hosts[k] + '/') === 0) { goodHost = hosts[k]; return; }
    }

    function parseM3u(text) {
      var out = [], n = '', logo = '', g = '', have = false, ei = '';
      function attr(l, k) { var m = new RegExp(k + '="([^"]*)"', 'i').exec(l); return m ? m[1] : ''; }
      var lines = text.split(/\r?\n/);
      for (var k = 0; k < lines.length; k++) {
        var l = lines[k].trim(); if (!l) continue;
        if (l.indexOf('#EXTINF') === 0) {
          var comma = l.lastIndexOf(','); n = comma >= 0 ? l.slice(comma + 1).trim() : '';
          logo = attr(l, 'tvg-logo'); g = attr(l, 'group-title') || '—'; have = true; ei = (attr(l, 'tvg-id') || attr(l, 'tvg-name')).slice(0, 120); var rdio = /^true$/i.test(attr(l, 'radio'));
        } else if (l.charAt(0) !== '#' && have) {
          have = false;
          if (!n || SEP.test(n)) continue;
          var kk = rdio ? 'live' : /\/movie\//i.test(l) ? 'vod' : /\/series\//i.test(l) ? 'series' : /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(l) ? 'vod' : 'live';
          out.push({ id: String(out.length), n: n, i: httpUrl(logo), c: g, k: kk, u: l, x: '', r: 0, a: 0, y: '', no: 0, ar: 0, rd: rdio ? 1 : 0, ei: ei });
          if (out.length >= 200000) break;
        }
      }
      return out;
    }

    /* ───────── Stalker / Ministra portals (MAC accounts): same calls as lib/stalker.js on the web relay ───────── */
    var BOX_UA = 'Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3';
    function stBases(input) {
      var x = str(input).trim(); if (!x) throw new ApiError(400, 'bad_url');
      if (!/^https?:\/\//i.test(x)) x = 'http://' + x;
      var u; try { u = new URL(x); } catch (e) { throw new ApiError(400, 'bad_url'); }
      var path = u.pathname.replace(/\/(index\.html?|portal\.php|load\.php)$/i, '').replace(/\/c\/?$/i, '').replace(/\/server$/i, '').replace(/\/+$/, '');
      var rootU = u.protocol + '//' + u.host + path, out = [];
      var add = function (s) { if (out.indexOf(s) < 0) out.push(s); };
      if (/stalker_portal$/i.test(path)) add(rootU + '/server/load.php');
      add(rootU + '/portal.php'); add(rootU + '/stalker_portal/server/load.php'); add(rootU + '/server/load.php');
      return { origin: rootU, eps: out };
    }
    function stHeaders(st, auth) {
      var h = { 'User-Agent': BOX_UA, 'X-User-Agent': 'Model: MAG250; Link: WiFi', 'Cookie': 'mac=' + enc(st.mac) + '; stb_lang=en; timezone=UTC', 'Referer': st.origin + '/c/' };
      if (auth && st.token) h.Authorization = 'Bearer ' + st.token;
      return h;
    }
    async function stRaw(st, type, action, params, auth) {
      var s = st.ep + '?type=' + type + '&action=' + action + '&JsHttpRequest=1-xml';
      if (params) Object.keys(params).forEach(function (k) { if (params[k] !== '' && params[k] != null) s += '&' + k + '=' + enc(params[k]); });
      var r = await open(s, stHeaders(st, auth)), out = '';
      try {
        if (r.status >= 400) { r.cancel(); throw new ApiError(502, 'unreachable'); }
        var dec = new TextDecoder('utf-8');
        for await (var c of r.body) out += dec.decode(c, { stream: true });
        out += dec.decode();
      } finally { done(r); }
      if (/authorization failed/i.test(out.slice(0, 200))) throw new ApiError(401, 'stk_rejected');
      var j; try { j = JSON.parse(out); } catch (e) { throw new ApiError(502, 'unreachable'); }
      return j && j.js !== undefined ? j.js : j;
    }
    async function stHandshake(st) {
      var js = await stRaw(st, 'stb', 'handshake', { token: '', prehash: '' }, false);
      if (!js || !js.token) throw new ApiError(401, 'stk_rejected');
      st.token = js.token;
      try { await stRaw(st, 'stb', 'get_profile', { hd: 1, stb_type: 'MAG250', ver: 'ImageDescription: 0.2.18-r23-250; PORTAL version: 5.6.1', num_banks: 2, image_version: 218, hw_version: '1.7-BD-00' }, true); }
      catch (e) { if (e.code === 'stk_rejected') throw e; }
    }
    async function stConnect(portal, mac0) {
      var mac = str(mac0).trim().toUpperCase().replace(/-/g, ':');
      if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) throw new ApiError(400, 'bad_mac');
      var b = stBases(portal), st = { origin: b.origin, mac: mac, token: '', ep: '' }, last = null;
      for (var k = 0; k < b.eps.length; k++) {
        st.ep = b.eps[k];
        try { await stHandshake(st); break; } catch (e) { if (!last || last.code !== 'stk_rejected') last = e; st.ep = ''; }
      }
      if (!st.ep) throw last instanceof ApiError ? last : new ApiError(502, 'unreachable');
      var info = null; try { info = await stRaw(st, 'account_info', 'get_main_info', {}, true); } catch (e) {}
      var end = info && str(info.end_date), exp = end && !isNaN(Date.parse(end.replace(' ', 'T'))) ? Date.parse(end.replace(' ', 'T')) : null;
      return { st: st, account: { status: 'Active', exp: exp, max: 1, active: 0, trial: false, formats: [], tz: '' } };
    }
    async function stCall(type, action, params) {
      try { return await stRaw(stk, type, action, params, true); }
      catch (e) { if (e.code !== 'stk_rejected') throw e; await stHandshake(stk); return stRaw(stk, type, action, params, true); }
    }
    function stImg(u) { u = str(u).trim(); if (!u) return ''; if (/^https?:\/\//i.test(u)) return httpUrl(u); return httpUrl(stk.origin.replace(/\/stalker_portal$/i, '') + (u.charAt(0) === '/' ? '' : '/') + u); }
    function stArr(v) { return Array.isArray(v) ? v : []; }
    async function stCats(type) {
      var js = await stCall(type === 'live' ? 'itv' : 'vod', type === 'live' ? 'get_genres' : 'get_categories');
      return stArr(js).filter(function (g) { return g && str(g.id) !== '*'; }).map(function (g) { return { id: str(g.id), name: str(g.title || g.name) }; });
    }
    function stList(type) {
      if (type === 'series') return Promise.resolve([]);
      if (type === 'live') return memoize('SL', 10 * 60 * 1000, async function () {
        var js = await stCall('itv', 'get_all_channels');
        return stArr(js && js.data).map(function (c) {
          var x = { id: str(c.id), n: str(c.name), i: stImg(c.logo), c: str(c.tv_genre_id), x: '', r: 0, a: 0, y: '', no: int(c.number), ar: 0, cmd: str(c.cmd) };
          stIdx['live:' + x.id] = x; return x;
        }).filter(function (x) { return x.id && x.n; });
      });
      return memoize('SVall', 10 * 60 * 1000, async function () {
        var cs = await cats('vod'), out = [];
        for (var k = 0; k < cs.length && k < 8; k++) { if (ADULT.test(cs[k].name)) continue; try { out = out.concat(await stCat(cs[k].id)); } catch (e) {} }
        return out;
      });
    }
    function stCat(cat) {
      return memoize('SV' + cat, 10 * 60 * 1000, async function () {
        var out = [];
        for (var p = 1; p <= 10; p++) {
          var js = await stCall('vod', 'get_ordered_list', { category: cat, genre: '*', p: p, sortby: 'added', fav: 0 }), d = stArr(js && js.data);
          d.forEach(function (v) {
            if (int(v.is_series)) return;
            var x = { id: str(cat) + '_' + str(v.id), n: str(v.name || v.o_name), i: stImg(v.screenshot_uri || v.cover_big), c: str(cat), x: 'mp4', r: num(v.rating_imdb || v.rating_kinopoisk), a: Date.parse(str(v.added).replace(' ', 'T')) || 0,
              y: str(v.year).slice(0, 4), no: 0, ar: 0, cmd: str(v.cmd), d: str(v.description), g: str(v.genres_str), dir: str(v.director), cast: str(v.actors) };
            if (x.id && x.n) { stIdx['vod:' + x.id] = x; out.push(x); }
          });
          var total = int(js && js.total_items), per = int(js && js.max_page_items) || d.length || 14;
          if (!d.length || p * per >= total) break;
        }
        return out;
      });
    }
    async function stEpg(id) {
      var js = await stCall('itv', 'get_short_epg', { ch_id: id, size: 8 });
      return stArr(js).map(function (e) { return { t: str(e.name), d: str(e.descr), s: int(e.start_timestamp) * 1000, e: int(e.stop_timestamp) * 1000 }; }).filter(function (e) { return e.s && e.e; });
    }
    async function stFind(t, id) {
      var x = stIdx[t + ':' + id]; if (x) return x;
      if (t === 'live') { await stList('live').catch(function () { return []; }); return stIdx['live:' + id]; }
      var cat = String(id).split('_')[0];
      if (cat && cat !== String(id)) { await stCat(cat).catch(function () { return []; }); return stIdx['vod:' + id]; }
      return null;
    }
    async function stPlay(t, id) {
      if (t !== 'live' && t !== 'vod') throw new ApiError(400, 'type');
      var it = await stFind(t, id); if (!it || !it.cmd) throw new ApiError(404, 'not_found');
      var js = await stCall(t === 'live' ? 'itv' : 'vod', 'create_link', { cmd: it.cmd, series: '', forced_storage: 'undefined', disable_ad: 0, download: 0 });
      var u = str(js && js.cmd).trim().replace(/^(ffmpeg|ffrt\d?|auto)\s+/i, '');
      if (!httpUrl(u)) throw new ApiError(502, 'upstream');
      var m = /\.([a-z0-9]{2,5})(\?|$)/i.exec(u);
      return { url: u, alts: [u], hls: /\.m3u8(\?|$)/i.test(u), live: t === 'live', ext: m ? m[1].toLowerCase() : '', lazy: true };
    }

    /* the posters of the whole list, a page at a time, for our server to fetch ahead (only films and series added after
       `after`). Only when the list is already here (never asks the provider for it), and never an address that carries
       the account: its user, password or box address, a login in the link, or a playlist's own server. */
    async function posters(after, off, lim) {
      if (kind === 'stalker') return { u: [], next: -1, top: 0 };
      if (kind !== 'm3u' && !(lists.vod && lists.vod.v && lists.series && lists.series.v)) return { wait: 1 };
      var A = (await shownList('vod')).concat(await shownList('series')), out = [], seen = {}, top = 0, k;
      var own = [user, pass, enc(user), enc(pass)].filter(function (x) { return x && x.length >= 3; }), mine = '';
      if (kind === 'm3u') { var h = /^https?:\/\/([^\/?#]+)/i.exec(m3uUrl || (hosts[0] || '')); mine = h ? h[1].toLowerCase() : '-'; }
      function plain(u) {
        if (!/^https?:\/\//i.test(u) || u.length > 1000 || /\/\/[^\/?#]*@/.test(u) || /[?&](username|password|pass|token|mac|auth|key)=/i.test(u)) return false;
        if (mine && (mine === '-' || u.toLowerCase().indexOf('//' + mine) >= 0)) return false;
        return !own.some(function (x) { return u.indexOf(x) >= 0; });
      }
      for (k = 0; k < A.length; k++) if (A[k].a > top) top = A[k].a;
      for (k = off; k < A.length && out.length < lim; k++) {
        var x = A[k], u = str(x.i).trim();
        if ((after && !(x.a > after)) || !u || seen[u] || ADULT.test(x.n) || !plain(u)) continue;
        seen[u] = 1; out.push(u);
      }
      return { u: out, next: k < A.length ? k : -1, top: top };
    }

    var refAt = 0;
    async function refresh(go) {
      var T = ['live', 'vod', 'series'];
      function at() { var a = 0; T.forEach(function (ty) { var e = lists[ty]; if (e && e.at > a) a = e.at; }); return a; }
      if (!go) return { at: at(), kind: kind };
      if (kind === 'm3u') return { relogin: true };
      if (refAt && Date.now() - refAt < 60000) return { ok: true, at: at(), soon: true };
      refAt = Date.now();
      for (var k in memo) if (/^(C|K|SC|SL|SV)/.test(k)) delete memo[k];
      if (kind === 'stalker') return { ok: true, at: Date.now() };
      var r = await Promise.all(T.map(function (ty) {
        return entry(ty).then(function (e) { var old = e.at; e.at = 0; return fetchFull(ty, e).then(function () { return 1; }, function () { if (!e.at) e.at = old; return 0; }); }, function () { return 0; });
      }));
      return { ok: r.some(Boolean), at: at() };
    }
    /* ───────── entry point ───────── */
    async function route(p, method, b, q) {
      if (p === '/api/login') return login(b);
      if (!kind) throw new ApiError(401, 'no_session');
      var t = q.type || '';
      switch (p) {
        case '/api/logout': kind = ''; return { ok: true };
        case '/api/refresh': return refresh(q.go === '1');
        case '/api/cats': checkType(t); return { items: await cats(t, q.raw === '1') };
        case '/api/items': return items(t, q.cat || '', int(q.off), Math.min(300, Math.max(1, int(q.lim) || 120)), q);
        case '/api/search': return search(q.q || '', q.lang || '', q);
        case '/api/hero': return hero(q.lang || '');
        case '/api/alts': return alts(t, q.id || '', q.lang || '');
        case '/api/posters': return posters(int(q.after), Math.max(0, int(q.off)), Math.min(2000, int(q.lim) || 1000));
        case '/api/doctor': return doctor();
        case '/api/vod': return vod(q.id || '');
        case '/api/series': return series(q.id || '');
        case '/api/epg': return epg(q.id || '', q.past === '1');
        case '/api/xmltv': return xgStatus(q.load === '1');
        case '/api/chno': {   // a channel by its number, from any category (the player's number pad)
          var n = int(q.n); if (kind === 'm3u' || !(n > 0)) throw new ApiError(404, 'not_found');
          var LL = await shownList('live'), ch = null;
          for (var ci = 0; ci < LL.length; ci++) if (int(LL[ci].no) === n) { ch = LL[ci]; break; }
          if (!ch) throw new ApiError(404, 'not_found');
          return { id: ch.id, cat: ch.c, n: ch.n, i: ch.i };
        }
        case '/api/play': return kind === 'stalker' ? stPlay(t, q.id || '') : play(t, q.id || '', q.x || '', q);
        default: throw new ApiError(404, 'not_found');
      }
    }
    return {
      route: route, streamWorked: streamWorked,
      kind: function () { return kind; }, info: function () { return account; },
      getList: getList, shownList: shownList, shownNewest: shownNewest, getCatList: getCatList, cats: cats, pub: pub,
      series: series, alts: alts
    };
  }

  /* ───────── sessions: several accounts at once (profiles, Easy Merge, multi-view) ─────────
     The page sends its session id as ?__sid= (the app bridge has no headers). */
  function create(host) {
    var sessions = {}, n = 0, MAX_ACCTS = 6;
    function newSid(o) { var sid = 'n' + (++n) + '-' + Date.now().toString(36); o.seen = Date.now(); sessions[sid] = o; return sid; }
    function credKey(b) { return credKey0(b) + '\n' + str(b.epg).trim() + '\n' + str(Math.round(Number(b.epgOff) || 0)); }
    function credKey0(b) {
      if (b.kind === 'm3u') return 'm3u\n' + str(b.url).trim() + '\n' + str(b.ua).trim();
      if (b.kind === 'stalker') return 'stk\n' + str(b.portal).trim().toLowerCase() + '\n' + str(b.mac).trim().toUpperCase();
      return 'x\n' + [b.host].concat(b.alts || []).map(function (h) { return str(h).trim().toLowerCase(); }).join(' ') + '\n' + str(b.user).trim() + '\n' + str(b.pass) + '\n' + str(b.ua).trim();
    }
    function trim() {   // keep the newest few accounts in memory; a forgotten one just logs in again (401 no_session)
      var acc = Object.keys(sessions).filter(function (k) { return sessions[k].t === 'a'; }).sort(function (a, b) { return sessions[b].seen - sessions[a].seen; });
      acc.slice(MAX_ACCTS).forEach(function (k) { delete sessions[k]; });
    }
    async function login(b) {
      var key = credKey(b);
      for (var sid in sessions) {
        var s = sessions[sid];
        if (s.t === 'a' && s.key === key && Date.now() - s.at < 10 * 60 * 1000) { s.seen = Date.now(); return { sid: sid, kind: s.e.kind(), account: s.e.info() }; }
      }
      var e = account(host), r = await e.route('/api/login', 'POST', b, {});
      var sid2 = newSid({ t: 'a', e: e, key: key, at: Date.now() });
      trim();
      r.sid = sid2;
      return r;
    }
    function merge(b) {
      var ids = (Array.isArray(b.sids) ? b.sids : []).slice(0, 6).map(String), mem = ids.map(function (x) { return sessions[x]; });
      if (mem.length < 2 || mem.some(function (m) { return !m || m.t !== 'a' || m.e.kind() !== 'xtream'; })) throw new ApiError(400, 'merge_needs_xtream');
      var names = (Array.isArray(b.names) ? b.names : []).slice(0, 6).map(function (x) { return str(x).slice(0, 30); });
      var maxes = mem.map(function (m) { return Math.max(1, int(m.e.info().max) || 1); });
      var sid = newSid({ t: 'm', members: ids, names: names, memo: {} });
      var exp = null, expOf = '';
      mem.forEach(function (m, k) { var x = m.e.info().exp; if (x && (exp === null || x < exp)) { exp = x; expOf = names[k] || ''; } });
      return { sid: sid, kind: 'merge', account: { status: 'Active', merged: ids.length, max: maxes.reduce(function (a, x) { return a + x; }, 0), maxes: maxes, perAccount: true, exp: exp, expOf: expOf } };
    }

    /* Easy Merge: ids become "<account index>~<id>"; lists joined, exact duplicates (same title + year) once */
    function checkType(t) { if (t !== 'live' && t !== 'vod' && t !== 'series') throw new ApiError(400, 'type'); }
    function tagK(k, x) { var o = {}; for (var f in x) o[f] = x[f]; o.id = k + '~' + x.id; o.c = x.c != null && x.c !== '' ? k + '~' + x.c : x.c; o._k = k; return o; }
    function dupKey(x, live) { return foldText(x.n) + '|' + (live ? '' : Y(x)); }
    async function mergeRoute(s, p, b, q) {
      var mem = s.members.map(function (id) { return sessions[id]; });
      if (mem.some(function (m) { return !m; })) { throw new ApiError(401, 'no_session'); }
      mem.forEach(function (m) { m.seen = Date.now(); });
      var E = mem.map(function (m) { return m.e; });
      var split = function (v) { var m = /^(\d+)~([\s\S]*)$/.exec(str(v)); return m && E[+m[1]] ? { k: +m[1], v: m[2] } : null; };
      var pubM = function (x, t) { var o = E[x._k].pub(x, t); o.id = x.id; if (o.c !== undefined) o.c = x.c; return o; };
      var label = function (k) { return s.names[k] || String(k + 1); };
      var lang = q.lang || '', t = q.type || '';
      function mergeLists(name, lists, live) {
        var c = s.memo['M' + name];
        if (c && c.srcs.length === lists.length && c.srcs.every(function (L, i) { return L === lists[i]; })) return c.out;
        var seen = new Set(), out = [];
        lists.forEach(function (L, k) { L.forEach(function (x) { var d = dupKey(x, live); if (seen.has(d)) return; seen.add(d); out.push(tagK(k, x)); }); });
        if (!live) out.sort(function (p1, p2) { return (p2.a || 0) - (p1.a || 0); });
        s.memo['M' + name] = { srcs: lists, out: out };
        return out;
      }
      async function joined(t1, cap) {
        var rs = await Promise.all(E.map(function (e) { return (t1 === 'live' ? e.shownList(t1).then(function (L) { return { L: L }; }) : e.shownNewest(t1)).catch(function () { return { L: [], partial: true }; }); }));
        var partial = rs.some(function (r) { return r.partial; });
        if (partial) { var all = []; rs.forEach(function (r, k) { r.L.slice(0, cap).forEach(function (x) { all.push(tagK(k, x)); }); }); return { partial: true, L: all }; }
        return { partial: false, L: mergeLists(t1, rs.map(function (r) { return r.L; }), t1 === 'live') };
      }
      var fwd = function (k, path, extra) { var q2 = {}; for (var f in q) q2[f] = q[f]; for (var g in extra) q2[g] = extra[g]; return E[k].route(path, 'GET', {}, q2); };

      if (p === '/api/logout') { return { ok: true }; }
      if (p === '/api/refresh') {
        var rr = await Promise.all(E.map(function (e) { return e.route('/api/refresh', 'GET', {}, q).catch(function () { return {}; }); }));
        return { ok: rr.some(function (r) { return r.ok; }), relogin: rr.some(function (r) { return r.relogin; }), soon: rr.some(function (r) { return r.soon; }), at: Math.max.apply(null, [0].concat(rr.map(function (r) { return r.at || 0; }))) };
      }
      if (p === '/api/cats') {
        checkType(t);
        var all = await Promise.all(E.map(function (e) { return e.cats(t).catch(function () { return []; }); }));
        var outc = []; all.forEach(function (C, k) { C.forEach(function (c) { outc.push({ id: k + '~' + c.id, name: c.name + ' · ' + label(k) }); }); });
        return { items: outc };
      }
      if (p === '/api/items') {
        checkType(t);
        var off = Math.max(0, int(q.off)), lim = Math.min(300, Math.max(1, int(q.lim) || 120)), L, partial = false;
        if (q.cat) {
          var c = split(q.cat); if (!c) throw new ApiError(404, 'not_found');
          var key = 'K' + t + q.cat, src = await E[c.k].getCatList(t, c.v), mc = s.memo[key];
          L = mc && mc.src === src ? mc.out : src.map(function (x) { return tagK(c.k, x); });
          s.memo[key] = { src: src, out: L };
        } else { var jr = await joined(t, 400); L = jr.L; partial = jr.partial; }
        L = sortFilter(L, q.sort, q.yr, q.minr);
        return { total: L.length, partial: partial, items: L.slice(off, off + lim).map(function (x) { return pubM(x, t); }) };
      }
      if (p === '/api/posters') {   // one account after the other: the place is <account> × 10 million + its own place
        var po = Math.max(0, int(q.off)), pk = Math.floor(po / 1e7);
        if (pk >= E.length) return { u: [], next: -1, top: 0 };
        var pr = await fwd(pk, p, { off: String(po % 1e7) });
        if (pr.wait) return pr;
        return { u: pr.u, next: pr.next >= 0 ? pk * 1e7 + pr.next : pk + 1 < E.length ? (pk + 1) * 1e7 : -1, top: pr.top };
      }
      if (p === '/api/hero') {
        var hr = await Promise.all([joined('vod', 300), joined('series', 300)]), lg = str(lang).slice(0, 2).toLowerCase();
        return { items: heroMix(pickHero(hr[0].L, 'vod', 9, lg), pickHero(hr[1].L, 'series', 6, lg)).map(function (h) { var o = pubM(h.x, h.t); o.y = Y(h.x); return { t: h.t, it: o }; }) };
      }
      if (p === '/api/search') {
        var term = foldText(q.q), any = str(q.any) === '1' && term.length < 2, max = Math.min(240, int(q.lim) || 60);
        if (term.length < 2 && !any) return { live: [], vod: [], series: [] };
        var outs = {};
        for (var ty of ['live', 'vod', 'series']) {
          if (q.only && q.only !== ty) { outs[ty] = []; continue; }
          var keep = keeper(q, ty), srt = SORTS[str(q.sort)] ? q.sort : any ? 'new' : '';
          var per = await Promise.all(E.map(function (e) { return e.shownList(ty).catch(function () { return []; }); }));
          var hits = [], seen = new Set();
          per.forEach(function (Lk, k) { (any ? browseList(Lk, q, keep, max) : searchScored(Lk, term, lang, keep, max)).forEach(function (h) { hits.push([h[0], k, h[1]]); }); });
          hits.sort(function (x, y) { return srt ? SORTS[srt](x[2], y[2]) : x[0] - y[0]; });
          outs[ty] = [];
          for (var h of hits) { var d = dupKey(h[2], ty === 'live'); if (seen.has(d)) continue; seen.add(d); outs[ty].push(pubM(tagK(h[1], h[2]), ty)); if (outs[ty].length >= max) break; }
        }
        return outs;
      }
      if (p === '/api/alts' && t === 'ep') {   // the same episode of the same show on the other accounts
        var sh = split(q.show), se = str(q.se), ep = str(q.e), items = [];
        if (!sh) return { items: items };
        var L0 = []; try { L0 = await E[sh.k].getList('series'); } catch (x) {}
        var me = L0.filter(function (x) { return String(x.id) === sh.v; })[0]; if (!me) return { items: items };
        for (var k = 0; k < E.length && items.length < 3; k++) {
          if (k === sh.k) continue;
          var Lk = []; try { Lk = await E[k].getList('series'); } catch (x) {}
          var cand = (copyIndex(Lk, 'series').get(copyKey(me.n, 'series')) || []).filter(function (z) { return !ADULT_T.test(z.n); })
            .sort(function (p1, p2) { return langRank(p1.n, lang) - langRank(p2.n, lang); }).slice(0, 2);
          for (var cd of cand) {
            var sj = {}; try { sj = await E[k].series(String(cd.id)); } catch (x) {}
            var S = (sj.seasons || []).filter(function (x) { return String(x.n) === se; })[0], hit = S && (S.eps || []).filter(function (x) { return String(x.e) === ep; })[0];
            if (hit) { items.push({ id: k + '~' + hit.id, x: hit.x, n: cd.n + ' · ' + label(k) }); break; }
          }
        }
        return { items: items };
      }
      if (p === '/api/alts') {
        var id = split(q.id); if (!id) return { items: [] };
        var type = t === 'live' ? 'live' : 'vod', ai = [];
        var La = []; try { La = await E[id.k].getList(type); } catch (x) {}
        var mine = La.filter(function (x) { return String(x.id) === id.v; })[0];
        if (mine) {   // first: the very same title on the other accounts (the account itself may be what fails)
          var dk = dupKey(mine, type === 'live'), y0 = Y(mine);
          for (var k2 = 0; k2 < E.length; k2++) {
            if (k2 === id.k) continue;
            var Lb = []; try { Lb = await E[k2].getList(type); } catch (x) {}
            var same = (copyIndex(Lb, type).get(copyKey(mine.n, type)) || []).filter(function (z) { return !ADULT_T.test(z.n) && (type !== 'vod' || !y0 || !Y(z) || Y(z) === y0); })
              .sort(function (p1, p2) { return (dupKey(p2, type === 'live') === dk) - (dupKey(p1, type === 'live') === dk) || langRank(p1.n, lang) - langRank(p2.n, lang); });
            if (same[0]) ai.push(pubM(tagK(k2, same[0]), type));
          }
        }
        var own = await E[id.k].alts(type, id.v, lang);
        own.items.forEach(function (x) { x.id = id.k + '~' + x.id; if (x.c != null && x.c !== '') x.c = id.k + '~' + x.c; ai.push(x); });
        return { items: ai.slice(0, 5) };
      }
      if (p === '/api/vod' || p === '/api/series' || p === '/api/epg' || p === '/api/play') {
        var iv = split(q.id); if (!iv) throw new ApiError(404, 'not_found');
        var r = await fwd(iv.k, p, { id: iv.v });
        if (p === '/api/series') { (r.seasons || []).forEach(function (sx) { (sx.eps || []).forEach(function (e) { e.id = iv.k + '~' + e.id; }); }); r.id = q.id; }
        if (p === '/api/play') r.acct = iv.k;
        return r;
      }
      if (p === '/api/xmltv') return { set: false };   // each account of a merged library keeps its own guide
      if (p === '/api/doctor') {
        var parts = await Promise.all(E.map(function (e, k) {
          var cap = new Promise(function (ok) { setTimeout(function () { ok({ kind: 'xtream', checks: { server: { ok: false } } }); }, 45000); });
          return Promise.race([e.route('/api/doctor', 'GET', {}, {}), cap]).then(function (j) { var o = { name: label(k) }; for (var f in j) o[f] = j[f]; return o; }, function () { return { name: label(k), kind: 'xtream', checks: {} }; });
        }));
        return { kind: 'merge', parts: parts };
      }
      throw new ApiError(404, 'not_found');
    }

    async function route(p, method, b, q) {
      if (p === '/api/login') return login(b);
      if (p === '/api/merge') return merge(b);
      if (p === '/api/guard') { layoutOf(host).guard(b || {}); return { ok: true }; }
      if (p === '/api/layout') { var LY = layoutOf(host); await LY.ready(); return { home: LY.home() }; }
      var s = sessions[q.__sid || ''];
      if (!s) throw new ApiError(401, 'no_session');
      s.seen = Date.now();
      if (p === '/api/logout') { if (s.t === 'm') delete sessions[q.__sid]; return { ok: true }; }
      if (s.t === 'm') return mergeRoute(s, p, b, q);
      return s.e.route(p, method, b, q);
    }
    function call(path, method, body) {
      var pq = parseQuery(path), b = {};
      if (body) { try { b = JSON.parse(body); } catch (x) {} }
      return reply(function () { return route(pq.p, method || 'GET', b, pq.q); });
    }
    function streamWorked(url) { for (var sid in sessions) if (sessions[sid].t === 'a') sessions[sid].e.streamWorked(url); }
    return { call: call, streamWorked: streamWorked, b64u: b64u };
  }

  /* a provider's whole message (link, or «username: …» lines in any language) → {host, user, pass, m3u, mac}; same reader as the web page */
  function parseCreds(txt) {
    var out = {}, s = String(txt || '').replace(/\r/g, '');
    var urlRe = /(https?:\/\/[^\s"'<>]+)/ig, m, urls = [];
    while ((m = urlRe.exec(s))) urls.push(m[1].replace(/[),.;]+$/, ''));
    urls.some(function (u) {
      var q = u.match(/^(https?:\/\/[^\/?#\s]+)\/(?:get|player_api|xmltv|panel_api)\.php\?(.*)$/i);
      if (!q) return false;
      var p = {}; q[2].split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) { try { p[kv.slice(0, i).toLowerCase()] = decodeURIComponent(kv.slice(i + 1)); } catch (x) { p[kv.slice(0, i).toLowerCase()] = kv.slice(i + 1); } } });
      if (p.username && p.password) { out.host = q[1]; out.user = p.username; out.pass = p.password; out.m3u = u; return true; }
      return false;
    });
    var mac = s.match(/\b([0-9A-F]{2}[:-]){5}[0-9A-F]{2}\b/i);
    if (mac) out.mac = mac[0].toUpperCase().replace(/-/g, ':');
    var LB = {
      host: /^(?:url|host|server|server ?url|portal(?: ?url)?|dns|domain|link|adresse?|address|sunucu|servidor|servidor url|serveur|сервер|хост|ссылка|رابط(?: السيرفر| البوابة)?|السيرفر|سيرفر|الخادم|خادم|الهوست|هوست|العنوان|عنوان(?: السيرفر)?|الدومين|دومين|البوابة|بوابة|پورتال|سرور|آدرس)$/i,
      user: /^(?:user(?: ?name)?|login|usuario|nome de usu[aá]rio|usu[aá]rio|kullan[ıi]c[ıi](?: ad[ıi])?|benutzer(?:name)?|utilisateur|nom d'utilisateur|identifiant|логин|пользователь|اسم المستخدم|المستخدم|مستخدم|يوزر(?: نيم)?|اليوزر|الاسم|نام کاربری|کاربر)$/i,
      pass: /^(?:pass(?:word)?|pwd|contrase[nñ]a|senha|[şs]ifre|passwort|kennwort|mot de passe|пароль|كلمة المرور|كلمة السر|كلمه المرور|كلمه السر|الباسورد|باسورد|الباس|الرمز|رمز(?: الدخول)?|رمز عبور|پسورد)$/i,
      mac: /^(?:mac(?: ?address)?|mac ?adresi|عنوان الماك|الماك|ماك)$/i
    };
    s.split('\n').forEach(function (line) {
      var t = line.replace(/^[^0-9A-Za-z\u00C0-\u024F\u0600-\u06FF\u0400-\u04FF]+/, '').trim();
      var mm = t.match(/^(.{2,30}?)\s*(?:[:=：➜➡→>|»\-–—]+\s*)+(.+)$/);
      if (!mm) return;
      var lab = mm[1].replace(/[^0-9A-Za-z\u00C0-\u024F\u0600-\u06FF\u0400-\u04FF' ]/g, '').trim(), val = mm[2].trim().replace(/^[`"'«]+|[`"'»]+$/g, '');
      if (!val) return;
      for (var k in LB) if (LB[k].test(lab)) {
        if (k === 'host' && !out.host) out.host = val.split(/\s/)[0];
        else if (k === 'user' && !out.user) out.user = val.split(/\s/)[0];
        else if (k === 'pass' && !out.pass) out.pass = val.split(/\s/)[0];
        else if (k === 'mac' && !out.mac) out.mac = val.toUpperCase().replace(/-/g, ':');
        break;
      }
    });
    if (!out.host && urls.length) out.host = urls[0];
    if (out.host) {
      if (!/^https?:\/\//i.test(out.host)) out.host = 'http://' + out.host;
      if (!out.mac) out.host = out.host.replace(/\/(?:get|player_api|xmltv)\.php.*$/i, '').replace(/\/+$/, '');
    }
    if (out.mac && !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(out.mac)) delete out.mac;
    return out;
  }
  var api = { create: create, b64u: b64u, parseCreds: parseCreds };
  if (typeof window !== 'undefined') window.__shoofParse = function (t) { return JSON.stringify(parseCreds(t)); };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ShoofEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
