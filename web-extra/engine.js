/* Shoof engine for the iPhone app: the same API the web relay answers (/api/*),
   but the phone talks to the user's provider directly. Port of the Android Engine.kt.
   Network and storage come from the host (ShoofEngine.create({ net, store })):
     net.open(url)  → Promise<{ status, type, body: async iterator of Uint8Array, cancel() }>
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

  function create(host) {
    var net = host.net, store = host.store;
    var kind = '', hosts = [], user = '', pass = '', goodHost = null, ck = '', account = {}, m3u = [];
    var lists = {}, memo = {}, gen = 0, opened = [];

    function forget() {
      gen++;
      opened.forEach(function (r) { try { r.cancel(); } catch (e) {} }); opened = [];
      lists = {}; memo = {}; goodHost = null;
    }
    async function open(url) {
      var r = await net.open(url);
      opened.push(r);
      return r;
    }
    function done(r) { var k = opened.indexOf(r); if (k >= 0) opened.splice(k, 1); }
    async function getText(url) {
      if (!/^https?:\/\//i.test(url)) throw new ApiError(400, 'bad_url');
      var r = await open(url);
      try {
        if (r.status >= 400) { r.cancel(); throw new ApiError(401, 'rejected'); }
        var dec = new TextDecoder('utf-8'), out = '';
        for await (var c of r.body) out += dec.decode(c, { stream: true });
        return out + dec.decode();
      } finally { done(r); }
    }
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
      kind = ''; m3u = [];
      forget();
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
      var d = null, ok = '', jsonErr = false;
      for (var k = 0; k < hs.length; k++) {
        try { d = JSON.parse(await getText(apiUrl(hs[k], u, pw))); ok = hs[k]; break; }
        catch (e) { jsonErr = e instanceof SyntaxError; }
      }
      if (!d) throw jsonErr ? new ApiError(401, 'rejected') : new ApiError(502, 'unreachable');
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
        status: st || 'Active', exp: exp ? exp * 1000 : null, max: int(ui.max_connections), active: int(ui.active_cons),
        trial: str(ui.is_trial) === '1', formats: Array.isArray(ui.allowed_output_formats) ? ui.allowed_output_formats : [],
        tz: (d.server_info && str(d.server_info.timezone)) || ''
      };
      return { sid: 'native', kind: 'xtream', account: account };
    }

    /* ───────── lists ───────── */
    function readItem(o, type) {
      var id = str(type === 'series' ? o.series_id : o.stream_id), n = str(o.name);
      if (!id || !n || SEP.test(n)) return null;
      var y = str(o.releaseDate || o.release_date).slice(0, 4);
      return {
        id: id, n: n, i: httpUrl(type === 'series' ? o.cover : o.stream_icon), c: str(o.category_id),
        x: type === 'vod' ? (str(o.container_extension) || 'mp4') : '', r: num(o.rating),
        a: type === 'vod' ? int(o.added) : type === 'series' ? int(o.last_modified) : 0,
        y: type === 'series' ? y : '', no: int(o.num), ar: int(o.tv_archive) > 0 ? 1 : 0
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
        return { at: o.at, v: o.v.map(function (a) { return { id: a[0], n: a[1], i: a[2], c: a[3], x: a[4], r: a[5], a: a[6], y: a[7], no: a[8], ar: a[9] }; }) };
      } catch (e) { return null; }
    }
    function writeCache(key, at, L) {
      try { return store.set(key, JSON.stringify({ at: at, v: L.map(function (x) { return [x.id, x.n, x.i, x.c, x.x, x.r, x.a, x.y, x.no, x.ar]; }) })); } catch (e) {}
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
      var e = await entry(type);
      if (e.v) return e.v;
      try { return await fetchFull(type, e); } catch (x) { throw new ApiError(502, 'upstream'); }
    }
    async function getCatList(type, cat) {
      if (kind === 'm3u') return m3u.filter(function (x) { return x.k === type && x.c === cat; });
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

    async function cats(type) {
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
      if (kind === 'm3u') return o;
      if (type === 'live') { o.no = x.no; o.ar = x.ar; }
      else if (type === 'vod') { o.x = x.x; o.r = x.r; o.a = x.a; }
      else { o.r = x.r; o.a = x.a; o.y = x.y; }
      return o;
    }
    function checkType(t) { if (t !== 'live' && t !== 'vod' && t !== 'series') throw new ApiError(400, 'type'); }
    async function items(t, cat, off, lim) {
      checkType(t);
      var L, partial = false;
      if (cat) L = await getCatList(t, cat);
      else if (t !== 'live') { var r = await getNewest(t); L = r.L; partial = r.partial; }
      else L = await getList(t);
      return { total: L.length, partial: partial, items: L.slice(off, off + lim).map(function (x) { return pub(x, t); }) };
    }
    async function search(term0) {
      var term = str(term0).toLowerCase().trim(), out = {};
      for (var t of ['live', 'vod', 'series']) {
        var a = [];
        if (term.length >= 2) {
          var L; try { L = await getList(t); } catch (e) { L = []; }
          for (var k = 0; k < L.length && a.length < 60; k++) if (L[k].n.toLowerCase().indexOf(term) >= 0) a.push(pub(L[k], t));
        }
        out[t] = a;
      }
      return out;
    }

    /* ───────── details ───────── */
    function arr0(o, k) { var v = o[k]; if (Array.isArray(v)) return httpUrl(v[0]); return httpUrl(v); }
    async function vod(id) {
      if (kind !== 'xtream') throw new ApiError(404, 'not_found');
      var d = await memoize('V' + id, 10 * 60 * 1000, function () { return getJson(api('get_vod_info', { vod_id: id })); });
      var i = d.info && typeof d.info === 'object' && !Array.isArray(d.info) ? d.info : {}, m = d.movie_data || {};
      return {
        id: id, n: str(m.name) || str(i.name), x: str(m.container_extension) || 'mp4',
        plot: str(i.plot) || str(i.description), genre: str(i.genre), cast: str(i.cast) || str(i.actors), director: str(i.director),
        year: (str(i.releasedate) || str(i.release_date)).slice(0, 4), dur: str(i.duration), r: num(i.rating),
        poster: img(httpUrl(str(i.movie_image) || str(i.cover_big))), back: img(arr0(i, 'backdrop_path')), trailer: str(i.youtube_trailer)
      };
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
      return {
        id: id, n: str(i.name), plot: str(i.plot), genre: str(i.genre), cast: str(i.cast), r: num(i.rating),
        year: (str(i.releaseDate) || str(i.release_date)).slice(0, 4), poster: img(httpUrl(i.cover)), back: img(arr0(i, 'backdrop_path')), seasons: seasons
      };
    }
    async function epg(id) {
      if (kind !== 'xtream') return { items: [] };
      var d = await memoize('E' + id, 5 * 60 * 1000, function () { return getJson(api('get_short_epg', { stream_id: id, limit: '6' })); });
      var L = Array.isArray(d.epg_listings) ? d.epg_listings : [];
      return { items: L.map(function (e) {
        var s = int(e.start_timestamp) * 1000, en = int(e.stop_timestamp) * 1000;
        return s > 0 && en > 0 ? { t: b64dec(str(e.title)), d: b64dec(str(e.description)), s: s, e: en } : null;
      }).filter(Boolean) };
    }

    /* ───────── play: direct provider URLs, preferred address first ───────── */
    function play(t, id, x0) {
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
        else throw new ApiError(400, 'type');
        var ordered = goodHost ? [goodHost].concat(hosts.filter(function (h) { return h !== goodHost; })) : hosts;
        urls = ordered.map(function (h) { return h + '/' + kp + '/' + enc(user) + '/' + enc(pass) + '/' + enc(id) + '.' + ext; });
        hls = ext === 'm3u8';
      }
      var m = /\.([a-z0-9]{2,5})(\?|$)/i.exec(urls[0]);
      return { url: urls[0], alts: urls, hls: hls, live: live, ext: m ? m[1].toLowerCase() : '' };
    }
    function streamWorked(url) {
      if (hosts.length < 2) return;
      for (var k = 0; k < hosts.length; k++) if (url.indexOf(hosts[k] + '/') === 0) { goodHost = hosts[k]; return; }
    }

    function parseM3u(text) {
      var out = [], n = '', logo = '', g = '', have = false;
      function attr(l, k) { var m = new RegExp(k + '="([^"]*)"', 'i').exec(l); return m ? m[1] : ''; }
      var lines = text.split(/\r?\n/);
      for (var k = 0; k < lines.length; k++) {
        var l = lines[k].trim(); if (!l) continue;
        if (l.indexOf('#EXTINF') === 0) {
          var comma = l.lastIndexOf(','); n = comma >= 0 ? l.slice(comma + 1).trim() : '';
          logo = attr(l, 'tvg-logo'); g = attr(l, 'group-title') || '—'; have = true;
        } else if (l.charAt(0) !== '#' && have) {
          have = false;
          if (!n || SEP.test(n)) continue;
          var kk = /\/movie\//i.test(l) ? 'vod' : /\/series\//i.test(l) ? 'series' : /\.(mp4|mkv|avi|mov|webm)(\?|$)/i.test(l) ? 'vod' : 'live';
          out.push({ id: String(out.length), n: n, i: httpUrl(logo), c: g, k: kk, u: l, x: '', r: 0, a: 0, y: '', no: 0, ar: 0 });
          if (out.length >= 200000) break;
        }
      }
      return out;
    }

    /* ───────── entry point ───────── */
    async function route(p, method, b, q) {
      if (p === '/api/login') return login(b);
      if (!kind) throw new ApiError(401, 'no_session');
      var t = q.type || '';
      switch (p) {
        case '/api/logout': kind = ''; return { ok: true };
        case '/api/cats': checkType(t); return { items: await cats(t) };
        case '/api/items': return items(t, q.cat || '', int(q.off), Math.min(300, Math.max(1, int(q.lim) || 120)));
        case '/api/search': return search(q.q || '');
        case '/api/vod': return vod(q.id || '');
        case '/api/series': return series(q.id || '');
        case '/api/epg': return epg(q.id || '');
        case '/api/play': return play(t, q.id || '', q.x || '');
        default: throw new ApiError(404, 'not_found');
      }
    }
    async function call(path, method, body) {
      var qi = path.indexOf('?'), p = qi < 0 ? path : path.slice(0, qi), q = {};
      (qi < 0 ? '' : path.slice(qi + 1)).split('&').forEach(function (kv) {
        if (!kv) return; var e = kv.indexOf('='), k = e < 0 ? kv : kv.slice(0, e), v = e < 0 ? '' : kv.slice(e + 1);
        try { q[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (x) {}
      });
      try {
        var b = {}; if (body) { try { b = JSON.parse(body); } catch (x) {} }
        return { status: 200, text: JSON.stringify(await route(p, method || 'GET', b, q)) };
      } catch (e) {
        if (e instanceof ApiError) { var o = e.extra || {}; o.error = e.code; return { status: e.status, text: JSON.stringify(o) }; }
        return { status: 502, text: JSON.stringify({ error: 'upstream' }) };
      }
    }
    return { call: call, streamWorked: streamWorked, b64u: b64u };
  }

  var api = { create: create, b64u: b64u };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ShoofEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
