/* ═══════════════════════════════════════════════════════════════════════
   Shoof — app shell (router, views, storage, TV navigation).
   Syntax baseline: Chromium 79 (no ?. ?? replaceChildren replaceAll).
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var t = I18N.t;
  var VERSION = '1.0.0';

  /* ───────── tiny DOM helpers ───────── */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function icon(n, cls) { return '<svg' + (cls ? ' class="' + cls + '"' : '') + '><use href="#i-' + n + '"/></svg>'; }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }
  function hue(s) { var h = 0; s = String(s || ''); for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360; return h; }
  function initials(s) { var w = String(s || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/); return ((w[0] || '')[0] || '') + ((w[1] || '')[0] || ''); }
  function debounce(fn, ms) { var to; return function () { var a = arguments, self = this; clearTimeout(to); to = setTimeout(function () { fn.apply(self, a); }, ms); }; }
  function mmss(sec) { sec = Math.floor(sec); var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), x = sec % 60; return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + x).slice(-2); }
  function fmtTime(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function fmtDate(ms) { try { return new Date(ms).toLocaleDateString(I18N.lang, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return new Date(ms).toDateString(); } }

  /* ───────── storage ───────── */
  var LS = {
    get: function (k, d) { try { var v = JSON.parse(localStorage.getItem('shoof:' + k)); return v == null || (d != null && typeof v !== typeof d) || (Array.isArray(d) && !Array.isArray(v)) ? d : v; } catch (e) { return d; } },   // damaged values fall back
    set: function (k, v) { try { localStorage.setItem('shoof:' + k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('shoof:' + k); } catch (e) {} }
  };
  /* Saved accounts (with their passwords) are kept encrypted: AES-GCM with a key the browser
     creates and will not hand out (non-extractable), kept in IndexedDB. Browsers without Web
     Crypto (plain-http pages on old TVs) keep the old plain format; the apps use Keychain/Keystore. */
  var Vault = (function () {
    var ok = !!(window.crypto && window.crypto.subtle && window.indexedDB && window.TextEncoder), keyP = null, chain = Promise.resolve();
    function idb(mode, fn) {
      return new Promise(function (res, rej) {
        var r = indexedDB.open('shoof', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('k'); };
        r.onerror = function () { rej(r.error); };
        r.onsuccess = function () {
          var db = r.result, tx = db.transaction('k', mode), q = fn(tx.objectStore('k'));
          tx.oncomplete = function () { db.close(); res(q ? q.result : undefined); };
          tx.onerror = tx.onabort = function () { db.close(); rej(tx.error); };
        };
      });
    }
    function key() {
      return keyP || (keyP = idb('readonly', function (st) { return st.get('pls'); }).then(function (k) {
        if (k) return k;
        return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']).then(function (nk) {
          return idb('readwrite', function (st) { st.put(nk, 'pls'); }).then(function () { return nk; });
        });
      }).catch(function (e) { keyP = null; throw e; }));   // try again next time
    }
    function b64(u) { var s = ''; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }
    function unb64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    function raw() { try { return JSON.parse(localStorage.getItem('shoof:pls')); } catch (e) { return null; } }
    return {
      on: ok,
      load: function () {
        var r = raw();
        if (Array.isArray(r)) return Promise.resolve({ list: r, plain: true });   // old format, or no Web Crypto here
        if (!r || !r.ct || !ok) return Promise.resolve({ list: [], plain: false });
        return key().then(function (k) {
          return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.iv) }, k, unb64(r.ct));
        }).then(function (buf) {
          var list = JSON.parse(new TextDecoder().decode(buf));
          return { list: Array.isArray(list) ? list : [], plain: false };
        }).catch(function () { return { list: [], plain: false, lost: true }; });
      },
      save: function (getList) {
        if (!ok) { LS.set('pls', getList()); return Promise.resolve(); }
        chain = chain.then(function () {
          var iv = crypto.getRandomValues(new Uint8Array(12));
          return key().then(function (k) {
            return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, new TextEncoder().encode(JSON.stringify(getList())));
          }).then(function (ct) { LS.set('pls', { v: 1, iv: b64(iv), ct: b64(new Uint8Array(ct)) }); });
        }).catch(function () { LS.set('pls', getList()); });   // no key store here (private window…): keep the accounts rather than lose them
        return chain;
      }
    };
  })();
  /* inside the apps the accounts go to the phone's own secure store (iOS Keychain); what an older
     version kept in the page is moved there once, then removed from the page */
  var NV = window.ShoofNative && window.ShoofNative.vault;
  if (NV) Vault = (function (web) {
    return {
      on: true,
      load: function () {
        return NV.get().then(function (txt) {
          var list = null; try { list = JSON.parse(txt); } catch (e) {}
          if (Array.isArray(list)) { if (list.length && LS.get('pls', null) != null) LS.del('pls'); return { list: list, plain: false }; }   // the phone's vault holds them: no copy stays in the page
          return web.load().then(function (g) { return { list: g.list, plain: g.list.length > 0, lost: g.lost }; });
        });
      },
      save: function (getList) {
        return NV.set(JSON.stringify(getList())).then(function (ok) { if (ok) LS.del('pls'); else return web.save(getList); });
      }
    };
  })(Vault);
  function savePls() { return Vault.save(function () { return S.pls; }); }
  var S = {
    pls: [],                         // [{id,name,kind,host,user,pass,url}] — filled from the Vault before the first render
    cur: LS.get('cur', null),
    sid: null, account: null, kind: null,
    set: Object.assign({ autoNext: true, rememberVol: true, lockAdult: true, pin: '', calm: false, tv: null, mode: 'std' }, LS.get('set', {})),
    unlocked: {},
    cache: {}
  };
  function saveSet() { LS.set('set', S.set); }
  var STARTS = ['home', 'live', 'movies', 'series', 'mylist', 'guide'];
  function startHash() { var s = S.set.start; return '#/' + (STARTS.indexOf(s) > 0 ? s : 'home'); }
  function curPl() { for (var i = 0; i < S.pls.length; i++) if (S.pls[i].id === S.cur) return S.pls[i]; return S.pls[0] || null; }
  function data() { var pl = curPl(); var k = 'd:' + (pl ? pl.id : 'x'); var d = LS.get(k, null) || { fav: {}, cont: {}, recent: [] }; d._k = k; return d; }
  function saveData(d) { var k = d._k; delete d._k; LS.set(k, d); d._k = k; }

  /* ───────── toast ───────── */
  var toastT;
  function toast(msg) { var el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(function () { el.classList.remove('on'); }, 2600); }

  /* ───────── API (auto re-login when the relay forgot us) ───────── */
  function rawApi(path, opt) {
    opt = opt || {};
    var headers = { 'Content-Type': 'application/json' };
    if (S.sid) headers['X-Shoof-Session'] = S.sid;
    return fetch(path, { method: opt.method || 'GET', headers: headers, body: opt.body ? JSON.stringify(opt.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j._status = r.status; return j; }); });
  }
  var loggingIn = null;
  function login(pl) {
    if (pl.kind === 'merge') {
      var parts = (pl.members || []).map(function (id) { var m = null; S.pls.forEach(function (x) { if (x.id === id) m = x; }); return m; }).filter(function (m) { return m && m.kind === 'xtream'; });
      if (parts.length < 2) { var e0 = new Error('merge_needs_xtream'); e0.code = 'merge_needs_xtream'; return Promise.reject(e0); }
      return Promise.all(parts.map(function (m) { return login(m); })).then(function (js) {
        return rawApi('/api/merge', { method: 'POST', body: { sids: js.map(function (j) { return j.sid; }), names: parts.map(function (m) { return m.name; }) } });
      }).then(function (j) {
        if (j._status !== 200 || !j.sid) { var e = new Error(j.error || 'generic'); e.code = j.error || 'generic'; throw e; }
        return j;
      });
    }
    var body = pl.kind === 'm3u' ? { kind: 'm3u', url: pl.url, ua: pl.ua || '' } : pl.kind === 'stalker' ? { kind: 'stalker', portal: pl.host, mac: pl.mac } : { kind: 'xtream', host: pl.host, alts: pl.alts || [], user: pl.user, pass: pl.pass, ua: pl.ua || '' };
    return rawApi('/api/login', { method: 'POST', body: body }).then(function (j) {
      if (j._status !== 200 || !j.sid) { var e = new Error(j.error || 'generic'); e.code = j.error || 'generic'; e.extra = j; throw e; }
      return j;
    });
  }
  function ensureSession() {
    if (S.sid) return Promise.resolve();
    var pl = curPl(); if (!pl) return Promise.reject(new Error('no_playlist'));
    if (!loggingIn) loggingIn = login(pl).then(function (j) { S.sid = j.sid; S.account = j.account; S.kind = j.kind; S.cache = {}; loggingIn = null; },
      function (e) { loggingIn = null; throw e; });
    return loggingIn;
  }
  function api(path) {
    return ensureSession().then(function () { return rawApi(path); }).then(function (j) {
      if (j._status === 401 && j.error === 'no_session') { S.sid = null; return ensureSession().then(function () { return rawApi(path); }); }
      return j;
    });
  }
  function cachedApi(path, ttl) {
    var c = S.cache[path];
    if (c && c.exp > Date.now()) return c.p;
    var p = api(path).then(function (j) { if (j._status !== 200) delete S.cache[path]; return j; });
    S.cache[path] = { p: p, exp: Date.now() + (ttl || 300000) };
    return p;
  }

  /* ───────── parental lock ───────── */
  var ADULT = /(adult|xxx|porn|\+ ?18|18 ?\+|for adults|للكبار|اباحي|إباحي|erot|sexy)/i;
  var KIDS = /(kid|child|enfant|kinder|niñ|infantil|cartoon|toon|disney|pixar|dreamworks|family|famil|junior|baby|bebe|أطفال|اطفال|كرتون|رسوم|عائل|سبيستون|spacetoon|nick|cbeebies|boomerang)/i;
  function isKids() { var p = curPl(); return !!(p && p.kids); }
  /* "updated 12 min ago" */
  function ago(ms) {
    var m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return t('ago_now'); if (m < 60) return t('ago_m', { n: m });
    var h = Math.round(m / 60); if (h < 36) return t('ago_h', { n: h });
    return t('ago_d', { n: Math.round(h / 24) });
  }
  function rfShow() {
    api('/api/refresh').then(function (j) {
      var el = $('#rfsub'); if (!el) return;
      el.textContent = (j.at ? t('rf_at', { t: ago(j.at) }) + ' · ' : '') + t('rf_auto');
    }, function () {});
  }
  /* fetch the provider's lists again now: new films, new episodes, renamed categories */
  function refreshList(btn) {
    if (btn.disabled) return;
    btn.disabled = true; btn.classList.add('busy');
    var lbl = $('span', btn), was = lbl.textContent; lbl.textContent = t('rf_busy');
    function done(msg) { btn.disabled = false; btn.classList.remove('busy'); lbl.textContent = was; if (msg) toast(msg); }
    api('/api/refresh?go=1').then(function (j) {
      if (j.relogin) {   // a list file: read it again from its address
        S.sid = null; S.cache = {};
        return ensureSession().then(function () { done(t('rf_done')); render(); });
      }
      S.cache = {};
      if (j._status && j._status >= 400 || !j.ok) return done(t('rf_fail'));
      done(j.soon ? t('rf_soon') : t('rf_done')); rfShow();
    }, function () { done(t('rf_fail')); });
  }
  var visitMoved = {};
  function lastVisit() {
    var d = data(), now = Date.now(), v = d.visit, k = d._k;
    if (!v || !v.cur) { d.visit = { prev: now, cur: now }; saveData(d); visitMoved[k] = 1; return now; }   // first time: nothing is "new" yet
    if (!visitMoved[k]) { visitMoved[k] = 1; if (now - v.cur > 3600e3) { d.visit = { prev: v.cur, cur: now }; saveData(d); } }
    return d.visit.prev;
  }
  function addedMs(a) { a = Number(a) || 0; return a > 0 && a < 1e12 ? a * 1000 : a; }
  /* an account's fingerprint for matching the same account on two devices: a hash, not the account itself */
  function plHash(p) {
    var s = p.kind === 'm3u' ? 'm|' + String(p.url || '').trim() : p.kind === 'stalker' ? 's|' + String(p.portal || '').trim().toLowerCase() + '|' + String(p.mac || '').toUpperCase() : 'x|' + String(p.host || '').trim().toLowerCase().replace(/\/+$/, '') + '|' + String(p.user || '');
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; }
    return (h1.toString(36) + h2.toString(36)).slice(0, 16);
  }
  /* the TV this phone is driving (set by the remote page), and sending it something to play */
  function tvCode() { try { return sessionStorage.getItem('shoof:tv') || ''; } catch (e) { return ''; } }
  function tvSend(it) {
    var pl = curPl(), id = String(it.id), m = /^(\d+)~([\s\S]*)$/.exec(id);
    if (pl && pl.kind === 'merge' && m) { var mid = (pl.members || [])[+m[1]]; pl = S.pls.filter(function (x) { return x.id === mid; })[0]; id = m[2]; }
    if (!pl || pl.kind === 'merge') return;
    Pair.post('/api/pair/send', { code: tvCode(), m: { k: 'play', h: plHash(pl), t: it.type, id: id, x: it.x || '', n: it.title || '' } }).then(function () { toast(t('tv_sent')); }, function (e) {
      if (e && (e.code === 'pair_gone' || e.status === 404)) { try { sessionStorage.removeItem('shoof:tv'); } catch (x) {} toast(t('tv_gone')); } else toast(t('pr_net'));
    });
  }
  /* on the TV: play what the phone sent, on the same account (switching to it if it is saved here) */
  function tvPlay(msg) {
    if (isKids()) { toast(t('tv_kids')); return; }
    var target = S.pls.filter(function (p) { return p.kind !== 'merge' && plHash(p) === msg.h; })[0];
    if (!target) { toast(t('tv_noacc')); return; }
    var cur = curPl(), id = msg.id;
    function run() {
      if (msg.t === 'series') return go('#/show/' + encodeURIComponent(id));
      playItem(msg.t === 'live' ? { type: 'live', id: id, title: msg.n } : { type: 'vod', id: id, x: msg.x, title: msg.n });
    }
    if (cur && cur.id === target.id) return run();
    var k = cur && cur.kind === 'merge' ? (cur.members || []).indexOf(target.id) : -1;
    if (k >= 0) { id = k + '~' + id; return run(); }
    switchTo(target.id);
    ensureSession().then(function () { setTimeout(run, 300); }, function () { toast(t('pr_net')); });
  }
  function canSave() { return !window.ShoofNative && !!window.fetch; }
  function canOff() { return canSave() && !!window.ShoofOff; }
  var DIRECT_X = /^(mp4|m4v|mov|webm)$/i;
  function offPlay(id) {
    ShoofOff.get(id).then(function (m) {
      if (!m || !m.done) return;
      playItem({ type: 'vod', id: 'off', title: m.title, sub: m.sub || '', poster: m.poster, offId: id, offPos: m.pos && m.dur && m.pos / m.dur < .95 ? m.pos : 0,
        offApi: function (q) { return /^\/api\/play/.test(q) ? ShoofOff.source(id).then(function (s) { return { url: s.url, hls: s.hls }; }, function () { return {}; }) : Promise.resolve({}); } });
    });
  }
  /* po: {type:'vod'|'ep', id, x, title, sub, poster} */
  function offSave(po) {
    if (!canOff()) return;
    var id = (po.type === 'ep' ? 'ep:' : 'vod:') + po.id + '@' + S.cur, rx = !!po.x && !DIRECT_X.test(po.x);
    ShoofOff.persist();
    var getUrl = function () {
      return api('/api/play?type=' + (po.type === 'ep' ? 'ep' : 'vod') + '&id=' + encodeURIComponent(po.id) + (po.x ? '&x=' + encodeURIComponent(po.x) : '') + (rx ? '&remux=1' : '')).then(function (j) {
        if (j.hls) return { error: 'hls' };
        return { url: j.url, remux: !!j.remux, error: j.error || (j._status === 458 ? 'line_busy' : '') };
      });
    };
    toast(t('off_start'));
    ShoofOff.download({ id: id, kind: po.type === 'ep' ? 'ep' : 'vod', title: po.title, sub: po.sub || '', poster: po.poster || '', ext: (po.x || 'mp4').toLowerCase(), pl: S.cur }, getUrl).then(function (r) {
      if (r === 'done') toast(t('off_done', { n: po.title }));
    }, function (e) {
      var m = String(e && e.message || e);
      toast(m === 'hls' ? t('off_hls') : m === 'line_busy' ? t('p_busy') : t('off_err'));
      if (m === 'hls') ShoofOff.remove(id);
    });
  }
  function offId(type, id) { return (type === 'ep' ? 'ep:' : 'vod:') + id + '@' + S.cur; }
  /* the download button: inside the app (offline) or as a file */
  function dlChoose(po) {
    if (!canOff()) { dlItem(po); return; }
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box dlc"><h3>' + esc(t('dl_btn')) + '</h3>' +
      '<button class="dlc-o fx" data-in>' + icon('dl') + '<span><b>' + esc(t('off_in')) + '</b><small>' + esc(t('off_in_s')) + '</small></span></button>' +
      '<button class="dlc-o fx" data-file>' + icon('file') + '<span><b>' + esc(t('off_file')) + '</b><small>' + esc(t('off_file_s')) + '</small></span></button>' +
      '<p class="cm-tip">' + esc(t('dl_one')) + '</p><div class="btns"><button class="btn btn-g btn-sm fx" data-x>' + esc(t('close')) + '</button></div></div>';
    document.body.appendChild(m);
    var x = function () { m.remove(); };
    $('[data-x]', m).onclick = x; m.onclick = function (e) { if (e.target === m) x(); };
    $('[data-in]', m).onclick = function () { x(); offSave(po); };
    $('[data-file]', m).onclick = function () { x(); dlItem(po); };
    $('[data-in]', m).focus();
  }
  function dlItem(po) {
    if (!canSave()) return;
    var q = '/api/play?type=' + (po.type === 'ep' ? 'ep' : 'vod') + '&id=' + encodeURIComponent(po.id) + (po.x ? '&x=' + encodeURIComponent(po.x) : '');
    toast(t('dl_wait'));
    api(q).then(function (j) {
      if (!j.url) { toast(j.error === 'line_busy' || j._status === 458 ? t('p_busy') : t('dl_fail')); return; }
      if (j.hls) { toast(t('dl_hls')); return; }
      var a = document.createElement('a');
      a.href = j.url.replace(/\/x$/, '/f') + '?dl=' + encodeURIComponent(po.title || 'video');
      a.setAttribute('download', ''); a.rel = 'noopener'; a.style.display = 'none';
      document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 1000);
      dlNote();
    }, function () { toast(t('dl_fail')); });
  }
  /* one line, one stream: say so once */
  function dlNote() {
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box"><h3>' + esc(t('dl_t')) + '</h3><p class="cm-tip">' + esc(t('dl_one')) + '</p><div class="btns"><button class="btn btn-p btn-sm fx" data-x>' + esc(t('cm_done')) + '</button></div></div>';
    document.body.appendChild(m);
    var x = function () { m.remove(); }; $('[data-x]', m).onclick = x; m.onclick = function (e) { if (e.target === m) x(); }; $('[data-x]', m).focus();
  }
  function catPref(type) { var d = data(), c = (d.cp && d.cp[type]) || {}; return { h: c.h || {}, p: c.p || [], home: c.home || [], fav: c.fav || [] }; }
  function saveCatPref(type, c) { var d = data(); d.cp = d.cp || {}; d.cp[type] = { h: c.h, p: c.p, home: c.home, fav: c.fav || [] }; saveData(d); }
  /* the categories rail: favourites first, clean names, a star on each */
  function railHtml(type, cats, active, base, locked) {
    var fav = {}; catPref(type).fav.forEach(function (id) { fav[id] = 1; });
    var one = function (c) {
      var np = nameParts(c.name), on = !!fav[c.id];
      return '<a class="fx' + (c.id === active ? ' on' : '') + '" href="' + base + encodeURIComponent(c.id) + '" data-c="' + esc(c.id) + '" title="' + esc(c.name) + '"><span class="cn">' + esc(np.t) + '</span>' +
        (np.tag ? '<span class="ntag">' + esc(np.tag) + '</span>' : '') + (locked[c.id] ? icon('lock') : '') +
        (isKids() ? '' : '<span class="cstar' + (on ? ' on' : '') + '" data-star="' + esc(c.id) + '" role="button" aria-label="' + esc(t(on ? 'fav_off' : 'fav_on')) + '" title="' + esc(t(on ? 'fav_off' : 'fav_on')) + '">' + icon('star') + '</span>') + '</a>';
    };
    var favs = cats.filter(function (c) { return fav[c.id]; }), rest = cats.filter(function (c) { return !fav[c.id]; });
    return (favs.length ? '<div class="cats-lbl">' + icon('star') + '<span>' + esc(t('fav_cats')) + '</span></div>' + favs.map(one).join('') + '<div class="cats-lbl">' + esc(t('all_cats')) + '</div>' : '') + rest.map(one).join('');
  }
  document.addEventListener('click', function (e) {
    var s = e.target.closest && e.target.closest('[data-star]'); if (!s) return;
    e.preventDefault(); e.stopPropagation();
    var type = route.name === 'movies' ? 'vod' : route.name === 'series' ? 'series' : 'live', id = s.getAttribute('data-star');
    var c = catPref(type), i = c.fav.indexOf(id);
    if (i >= 0) c.fav.splice(i, 1); else c.fav.push(id);
    saveCatPref(type, c); toast(t(i >= 0 ? 'fav_removed' : 'fav_added'));
    var rail = $('#cats'), y = rail ? rail.scrollTop : 0;
    render();
    setTimeout(function () { var r2 = $('#cats'); if (r2) r2.scrollTop = y; }, 400);
  }, true);
  /* favourite channels: numbered 1, 2, 3… in the order they were added */
  function favCh() { return (data().fch || []).map(function (c, i) { return Object.assign({}, c, { no: i + 1 }); }); }
  function isFavCh(id) { return (data().fch || []).some(function (c) { return String(c.id) === String(id); }); }
  function toggleFavCh(c) {
    var d = data(), L0 = d.fch || [], k = -1;
    L0.forEach(function (x, i) { if (String(x.id) === String(c.id)) k = i; });
    if (k >= 0) L0.splice(k, 1); else L0.push({ id: c.id, n: c.n, i: c.i, c: c.c, rd: c.rd });
    d.fch = L0; saveData(d); toast(t(k >= 0 ? 'fav_removed' : 'fav_added'));
    return k < 0;
  }
  function arrange(type, cats) {
    var c = catPref(type), pos = {};
    c.p.forEach(function (id, i) { pos[id] = i + 1; });
    var out = cats.filter(function (x) { return !c.h[x.id]; });
    return out.filter(function (x) { return pos[x.id]; }).sort(function (a, b) { return pos[a.id] - pos[b.id]; }).concat(out.filter(function (x) { return !pos[x.id]; }));
  }
  /* locked (1) and hidden ('h') together: every "all" list, search and home drops both; only 1 asks for the code */
  function lockedCats(type) {
    return lockedCats0(type).then(function (m) { var h = catPref(type).h, o = {}; for (var k in m) o[k] = m[k]; for (var j in h) if (h[j] && !o[j]) o[j] = 'h'; return o; });
  }
  function lockedCats0(type) {
    if (isKids()) return cachedApi('/api/cats?type=' + type, 600000).then(function (j) {
      var m = {}; (j.items || []).forEach(function (c) { if (!KIDS.test(c.name) || ADULT.test(c.name)) m[c.id] = 1; }); return m;
    });
    if (!S.set.lockAdult) return Promise.resolve({});
    return cachedApi('/api/cats?type=' + type, 600000).then(function (j) {
      var m = {}; (j.items || []).forEach(function (c) { if (ADULT.test(c.name)) m[c.id] = 1; }); return m;
    });
  }
  /* the first children's category of a type ('' when the account has none) */
  function kidsCat(type) {
    return cachedApi('/api/cats?type=' + type, 600000).then(function (j) {
      return kidsPick((j.items || []).filter(function (c) { return KIDS.test(c.name) && !ADULT.test(c.name); }));
    });
  }
  var SPORT = /(sport|رياض|bein|ssc|espn|football|soccer|كرة|dazn|alkass|الكاس|ad sport|abu dhabi sport|eurosport|arena|match|liga|premier)/i;
  function sportCat() {
    return cachedApi('/api/cats?type=live', 600000).then(function (j) { return kidsPick((j.items || []).filter(function (c) { return SPORT.test(c.name) && !ADULT.test(c.name); })); });
  }
  function kidsPick(L) {
    {
      var code = new RegExp('(^|[\\s|\\-\\[(:])' + I18N.lang + '([\\s|\\-\\])/:]|$)', 'i');
      var mine = { test: function (n) { return code.test(n) || (I18N.lang === 'ar' && /arab|عرب|سبيستون|spacetoon/i.test(n)); } };
      var c = L.filter(function (x) { return mine.test(x.name); })[0] || L[0]; return c ? c.id : '';   // your language first
    }
  }
  /* leaving the kids profile (another profile, settings) needs the code */
  /* kids daily limit: minutes of playback today, counted only while a video plays; a parent's code adds half an hour */
  var Kt = {
    day: function () { return new Date().toDateString(); },
    rec: function () { var p = curPl(), all = LS.get('kt', {}), r = p && all[p.id]; return r && r.d === Kt.day() ? r : { d: Kt.day(), s: 0, x: 0 }; },
    put: function (r) { var p = curPl(); if (!p) return; var all = LS.get('kt', {}); all[p.id] = r; LS.set('kt', all); },
    cap: function () { var p = curPl(); return isKids() && p && p.kmin ? p.kmin * 60 : 0; },
    left: function () { var c = Kt.cap(); if (!c) return Infinity; var r = Kt.rec(); return c + r.x - r.s; },
    over: function () { return Kt.left() <= 0; },
    wall: function () {
      if ($('.kt-wall')) return;
      var m = document.createElement('div'); m.className = 'modal kt-wall';
      m.innerHTML = '<div class="box"><div class="kt-ic">' + icon('clock') + '</div><h3>' + esc(t('kids_over')) + '</h3><p class="sub">' + esc(t('kids_over_s')) + '</p>' +
        '<div class="btns"><button class="btn btn-p fx" data-ok>' + esc(t('close')) + '</button><button class="btn btn-g fx" data-more>' + esc(t('kids_more')) + '</button></div></div>';
      document.body.appendChild(m);
      $('[data-ok]', m).onclick = function () { m.remove(); };
      $('[data-more]', m).onclick = function () { m.remove(); askPin(function () { var r = Kt.rec(); r.x += 1800; Kt.put(r); toast(t('kids_added')); }); };
      var b = $('[data-ok]', m); if (b) b.focus();
    }
  };
  setInterval(function () {
    if (!Kt.cap() || !window.ShoofPlayer || !ShoofPlayer.isOpen()) return;
    var v = document.querySelector('.sp video'); if (!v || v.paused || v.readyState < 3) return;
    var r = Kt.rec(); r.s += 15; Kt.put(r);
    if (Kt.over()) { ShoofPlayer.close(); Kt.wall(); }
  }, 15000);
  /* the apps' native player: how long is left, and what was watched there */
  window.ShoofKids = {
    left: function () { var l = Kt.left(); return l === Infinity ? -1 : Math.max(0, Math.floor(l)); },
    add: function (sec, over) { if (!Kt.cap()) return; var r = Kt.rec(); r.s += Math.max(0, Math.round(Number(sec) || 0)); Kt.put(r); if (over || Kt.over()) Kt.wall(); }
  };
  function kidsGate(cb) { if (!isKids() || S.kidsOpen) return cb(); askPin(function () { S.kidsOpen = true; cb(); }); }
  function askPin(cb) {
    var setting = !S.set.pin;
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box"><h3>' + esc(setting ? t('set_pin') : t('enter_pin')) + '</h3><input class="pin-in fx" inputmode="numeric" maxlength="4" autocomplete="off" type="password"><div class="form"><div class="err"></div></div><div class="btns" style="margin-top:6px"><button class="btn btn-p btn-sm fx" data-ok>' + esc(t('unlock')) + '</button><button class="btn btn-g btn-sm fx" data-x>' + esc(t('cancel')) + '</button></div></div>';
    document.body.appendChild(m);
    var inp = $('input', m); setTimeout(function () { inp.focus(); }, 50);
    function close() { m.remove(); }
    function ok() {
      var v = inp.value.replace(/\D/g, '');
      if (v.length !== 4) { $('.err', m).textContent = t('wrong_pin'); return; }
      if (setting) { S.set.pin = v; saveSet(); close(); cb(); return; }
      if (v === S.set.pin) { close(); cb(); } else { $('.err', m).textContent = t('wrong_pin'); inp.value = ''; }
    }
    $('[data-ok]', m).onclick = ok; $('[data-x]', m).onclick = close;
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') ok(); if (e.key === 'Escape') close(); });
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
  }

  /* big providers have hundreds of categories: a filter box at the top of the side list */
  function catFilter(n) {
    var box = $('#cats'); if (!box || n < 15) return;
    var on = $('a.on', box);
    box.querySelector('h3').insertAdjacentHTML('afterend', '<input class="cat-find fx" type="search" placeholder="' + esc(t('find_cat')) + '" spellcheck="false">');
    var inp = $('.cat-find', box), links = Array.prototype.slice.call(box.querySelectorAll('a[data-c]'));
    inp.oninput = function () {
      var q = inp.value.trim().toLowerCase();
      links.forEach(function (l) { l.hidden = !!q && l.textContent.toLowerCase().indexOf(q) < 0; });
    };
    if (on && on.scrollIntoView && on.getAttribute('data-c')) on.scrollIntoView({ block: 'center' });
  }

  /* a locked category opened directly (link, back button): say so and offer the code */
  function lockedCard(box, key) {
    box.innerHTML = '<div class="locked-card"><span class="lk">' + icon('lock') + '</span><p>' + esc(t('locked')) + '</p><button class="btn btn-p btn-sm fx" data-unlock>' + esc(t('unlock')) + '</button></div>';
    $('[data-unlock]', box).onclick = function () { askPin(function () { S.unlocked[key] = 1; render(); }); };
  }

  /* ───────── ambient glow from cover colour ───────── */
  var glowCanvas = document.createElement('canvas'); glowCanvas.width = glowCanvas.height = 10;
  function glowFrom(img) {
    try {
      var c = glowCanvas.getContext('2d', { willReadFrequently: true }); c.drawImage(img, 0, 0, 10, 10);
      var d = c.getImageData(0, 0, 10, 10).data, r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { var mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); var w = 1 + (mx - mn) / 40; r += d[i] * w; g += d[i + 1] * w; b += d[i + 2] * w; n += w; }
      r /= n; g /= n; b /= n;
      var mxx = Math.max(r, g, b) || 1, k = Math.min(2.2, 200 / mxx);           // lift dark covers so the glow still shows
      setGlow(Math.round(r * k), Math.round(g * k), Math.round(b * k));
    } catch (e) {}
  }
  function setGlow() {}   // the page-wide colour glow was removed in the IPTV Easy Player Pro design (lighter, calmer)
  function glowHue(h) { var c = hslToRgb(h / 360, .45, .5); setGlow(c[0], c[1], c[2]); }
  function hslToRgb(h, s, l) { var q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; function f(t2) { if (t2 < 0) t2 += 1; if (t2 > 1) t2 -= 1; return t2 < 1 / 6 ? p + (q - p) * 6 * t2 : t2 < 1 / 2 ? q : t2 < 2 / 3 ? p + (q - p) * (2 / 3 - t2) * 6 : p; } return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)]; }

  /* ───────── lazy images ───────── */
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { loadImg(e.target); io.unobserve(e.target); } });
  }, { rootMargin: '400px 400px' }) : null;
  function loadImg(img) { var s = img.getAttribute('data-src'); if (s) { img.src = s; img.removeAttribute('data-src'); } }
  /* every picture: fade in when loaded; on failure one retry, then it quietly leaves (the card's own placeholder shows) */
  function guardImg(img) {
    if (img.__g) return; img.__g = 1;
    img.decoding = 'async';
    img.addEventListener('load', function () { img.classList.add('ok'); });
    img.addEventListener('error', function () {
      if (!img.__retry && img.src) {
        img.__retry = 1;
        var s = img.src;
        setTimeout(function () { img.src = s + (s.indexOf('?') < 0 ? '?' : '&') + 'r=1'; }, 1500);
        return;
      }
      var par = img.parentNode; if (par) { par.removeChild(img); if (par.classList) par.classList.add('noi'); }
    });
  }
  function hydrate(root) {
    $$('img[data-src]', root).forEach(function (img) {
      guardImg(img);
      if (io) io.observe(img); else loadImg(img);
    });
    $$('img[src]', root).forEach(guardImg);
  }

  /* ───────── cards ───────── */
  /* the file's real container, as the provider names it (m3u8 = HLS) */
  var FMT_NAME = { m3u8: 'HLS', mpegts: 'TS' };
  function fmtTag(x, cls) {
    x = String(x || '').toLowerCase().replace(/[^a-z0-9]/g, ''); if (!x) return '';
    return '<span class="fmt fmt-' + (/^(mp4|m4v|mov|webm|m3u8)$/.test(x) ? 'ok' : 'cv') + (cls ? ' ' + cls : '') + '">' + esc(FMT_NAME[x] || x.toUpperCase()) + '</span>';
  }
  /* back from a title page: return where the viewer came from, else to its section */
  var navN = 0; window.addEventListener('hashchange', function () { navN++; });
  function backBtn(fallback) { return '<button class="dback fx" data-back="' + esc(fallback) + '" aria-label="' + esc(t('back')) + '">' + icon('back') + '<span>' + esc(t('back')) + '</span></button>'; }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-back]'); if (!b) return;
    if (navN > 0 && history.length > 1) history.back(); else go(b.getAttribute('data-back'));
  });
  /* provider names look like "EN - Title (2026)", "4K-AMZ - Title", "[AR] Title": split the tag off */
  function nameParts(n) {
    var s = splitName(n), x = s.t, y = '';
    var m = /\s*(?:[-–|]\s*)?[(\[]?((?:19|20)\d\d)[)\]]?\s*$/.exec(x);
    if (m && m.index > 0) { y = m[1]; x = x.slice(0, m.index).replace(/[\s\-–|:]+$/, ''); }
    return { tag: s.tag, t: x || s.t, y: y };
  }
  function splitName(n) {
    n = String(n || '');
    var m = /^\s*(?:\[([A-Z0-9+ -]{1,12})\]\s*|([A-Z0-9+]{1,6}(?:-[A-Z0-9+]{1,6})?)(?:\s*\|\s*|\s+-\s+|\s*:\s*))/.exec(n);
    var tg = m && (m[1] || m[2]);
    if (!m || m[0].length >= n.length - 1 || !/[A-Z]/.test(tg)) return { tag: '', t: n };
    return { tag: tg.trim(), t: n.slice(m[0].length).trim() };
  }
  /* "Breaking Bad - S01E02 - Cat's in the Bag" → "Cat's in the Bag"; nothing left → '' */
  function epTitle(raw, show) {
    var x = splitName(raw).t;
    var m = /^(.*?)\b(?:S\d{1,3}\s*E\d{1,4}|\d{1,2}x\d{1,3})\b\s*[-:|.–]*\s*/i.exec(x);
    if (m) x = x.slice(m[0].length);
    var base = splitName(show || '').t.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (base && x.toLowerCase().indexOf(base.toLowerCase()) === 0) x = x.slice(base.length).replace(/^\s*\([^)]*\)/, '').replace(/^\s*[-:|.–]+\s*/, '');
    x = x.trim();
    if (/^(episode|ep|حلقة|الحلقة)\s*\d+$/i.test(x) || /^\d+$/.test(x)) return '';
    return x;
  }
  /* "00:48:12" / "2892" / "48 min" → minutes */
  function mins(d) {
    d = String(d || '').trim(); if (!d) return 0;
    var p = d.split(':').map(Number);
    if (p.length === 3 && !p.some(isNaN)) return Math.round(p[0] * 60 + p[1] + p[2] / 60);
    if (p.length === 2 && !p.some(isNaN)) return Math.round(p[0] + p[1] / 60);
    var n = parseFloat(d); if (isNaN(n)) return 0;
    return /min/i.test(d) || n < 400 ? Math.round(n) : Math.round(n / 60);
  }
  function posterCard(it, type, extra) {
    extra = extra || {};
    var href = type === 'vod' ? '#/movie/' + it.id : type === 'series' ? '#/show/' + it.id : '#/live';
    var h = hue(it.n);
    return '<a class="pc fx" href="' + href + '" data-type="' + type + '" data-id="' + esc(it.id) + '"' + (it.c != null && it.c !== '' ? ' data-c="' + esc(it.c) + '"' : '') + '>' +
      '<div class="art' + (it.i ? '' : ' noi') + '" style="--h:' + h + '"><div class="ph"><span>' + esc(it.n) + '</span></div>' +
      (it.i ? '<img data-src="' + esc(it.i) + '" alt="">' : '') +
      (it.r ? '<span class="badge">' + icon('star') + Number(it.r).toFixed(1) + '</span>' : '') +
      (extra.prog ? '<div class="prog"><i style="width:' + Math.round(extra.prog * 100) + '%"></i></div>' : '') +
      '</div>' + (function (s) {
        var meta = [], yy = it.y || s.y; if (yy) meta.push(esc(yy)); if (s.tag) meta.push('<span class="ntag">' + esc(s.tag) + '</span>');
        return '<div class="t">' + esc(s.t) + '</div>' + (extra.sub ? '<div class="sub">' + esc(extra.sub) + '</div>' : meta.length ? '<div class="sub pm">' + meta.join('<i></i>') + '</div>' : '');
      })(nameParts(it.n)) + '</a>';
  }
  var catOf = {}, imgOf = {};   /* type:id -> category / cover of the card last opened */
  function bigPoster(src, name) {
    return '<div class="poster' + (src ? '' : ' noi') + '" style="--h:' + hue(name) + '">' + (src ? '<img src="' + esc(src) + '" alt="" id="dp">' : '<div class="ph"><span>' + esc(splitName(name).t) + '</span></div>') + '</div>';
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a.pc'); if (!a) return;
    var k = a.getAttribute('data-type') + ':' + a.getAttribute('data-id'), im = a.querySelector('.art img');
    if (a.getAttribute('data-c')) catOf[k] = a.getAttribute('data-c');
    if (im) imgOf[k] = im.getAttribute('src') || im.getAttribute('data-src');
  }, true);
  function simRow(type, id) {
    var c = catOf[type + ':' + id], rn = type === 'vod' ? 'movie' : 'show'; if (!c) return;
    Promise.all([api('/api/items?type=' + type + '&cat=' + encodeURIComponent(c) + '&lim=40&sort=new'), lockedCats(type)]).then(function (r) {
      var box = $('#sim'); if (route.name !== rn || !box || r[1][c]) return;
      var it = (r[0].items || []).filter(function (x) { return String(x.id) !== String(id) && !r[1][x.c]; }).slice(0, 24);
      if (it.length < 3) return;
      box.innerHTML = shelf(t('more_like'), '', '<div class="row">' + it.map(function (x) { return posterCard(x, type); }).join('') + '</div>');
      hydrate(box);
    }).catch(function () {});
  }
  function castChips(s) {
    var a = String(s || '').split(/\s*[,،]\s*/).filter(Boolean).slice(0, 8);
    return a.length ? '<div class="chips">' + a.map(function (x) { return '<span>' + esc(x) + '</span>'; }).join('') + '</div>' : '';
  }
  function channelCard(it, idx) {
    return '<button class="chc fx" data-ch="' + idx + '"><div class="lg">' +
      (it.i ? '<img data-src="' + esc(it.i) + '" alt="">' : '<span class="mono" style="--h:' + hue(it.n) + '">' + esc(initials(it.n)) + '</span>') +
      '</div><div class="t">' + esc(it.n) + '</div></button>';
  }

  /* ───────── player bridge ───────── */
  function contKey(type, id) { return type + ':' + id; }
  function playItem(o) {
    /* o: {type:'live'|'vod'|'ep', id, x, title, sub, poster, list, index, episodes, epIndex, show} */
    var d = data();
    var key = o.type === 'ep' ? contKey('ep', o.id) : contKey(o.type, o.id);
    var c = d.cont[key];
    o.startAt = o.fromStart ? 0 : (c && c.d && c.t / c.d < .95 ? c.t : 0);
    o.api = o.offApi || api; o.settings = S.set; o.account = S.account;
    if (o.offId) o.startAt = o.offPos || 0;
    if (o.partyPos !== undefined) o.startAt = o.partyPos;
    if (Kt.cap()) { if (Kt.over()) { Kt.wall(); return; } var kl = Math.ceil(Kt.left() / 60); if (kl <= 15) setTimeout(function () { toast(t('kids_left', { n: kl })); }, 1200); }
    if (!o.offId && Party.on()) Party.opened(o);
    if (!o.offId && window.ShoofOff && ShoofOff.hold && ShoofOff.busy() && !ShoofOff.held()) { if (ShoofOff.hold()) toast(t('off_held')); }
    if (S.set.mode === 'cinema' && o.type !== 'live' && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {});
    o.onProgress = function (tm, dur) {
      if (o.offId) { if (dur && window.ShoofOff) ShoofOff.setPos(o.offId, tm / dur < .95 ? tm : 0, dur); return; }
      if (o.type === 'live' || o.type === 'catch' || !dur || dur < 60) return;
      var dd = data();
      var cur = (o.type === 'ep' && o.episodes) ? o.episodes[o.epIndex] : null;
      dd.cont[o.type === 'ep' ? contKey('ep', cur ? cur.id : o.id) : contKey(o.type, o.id)] = {
        t: Math.floor(tm), d: Math.floor(dur), at: Date.now(), type: o.type, kd: isKids() || undefined,
        item: o.type === 'ep' ? { id: o.show.id, n: o.show.n, i: o.show.i, ep: cur ? cur.id : o.id, epName: cur ? (t('episode') + ' ' + cur.e + (cur.nm ? ' · ' + cur.nm : '')) : o.sub } : { id: o.id, n: o.title, i: o.poster, x: o.x }
      };
      var keys = Object.keys(dd.cont).sort(function (a, b) { return dd.cont[b].at - dd.cont[a].at; });
      keys.slice(40).forEach(function (k2) { delete dd.cont[k2]; });
      saveData(dd);
    };
    o.onLive = function (ch) {
      if (isKids()) ch = Object.assign({ kd: 1 }, ch);
      var dd = data(); dd.recent = [ch].concat((dd.recent || []).filter(function (x) { return x.id !== ch.id; })).slice(0, 16); saveData(dd);
    };
    window.ShoofPlayer.open(o);
  }

  /* ───────── router ───────── */
  var view = $('#view');
  var route = { name: '', args: [] };
  function go(h) { if (location.hash === h) render(); else location.hash = h; }
  function parse() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('/').map(function (x) { try { return decodeURIComponent(x); } catch (e) { return x; } });
    return { name: parts[0] || 'home', args: parts.slice(1) };
  }
  function setNav(name) {
    $$('#top [data-r]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-r') === name || (name === 'movie' && a.getAttribute('data-r') === 'movies') || ((name === 'downloads' || name === 'w') && a.getAttribute('data-r') === 'mylist') || (name === 'show' && a.getAttribute('data-r') === 'series')); });
  }
  function applyStatic() {
    $$('[data-t]').forEach(function (el) { el.textContent = t(el.getAttribute('data-t')); });
    $$('[data-tip]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-tip'))); el.title = t(el.getAttribute('data-tip')); });
  }
  var renderSeq = 0;
  function render() {
    var seq = ++renderSeq;
    route = parse();
    if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) window.ShoofPlayer.close(true);
    if (!S.pls.length && route.name !== 'add' && route.name !== 'r' && route.name !== 's') { route = { name: 'add', args: [] }; }
    var top = $('#top');
    top.hidden = (route.name === 'add' && !S.pls.length) || route.name === 'profiles' || route.name === 'r' || route.name === 's';
    setNav(route.name);
    updateChip();
    document.body.classList.toggle('no-glow', route.name === 'add' || route.name === 'settings' || route.name === 'profiles');
    var fn = VIEWS[route.name] || VIEWS.home;
    if (isKids() && !S.kidsOpen && (route.name === 'settings' || route.name === 'add' || route.name === 'doctor' || route.name === 's')) {   // grown-up pages behind the code
      var want = location.hash; kidsGate(function () { if (location.hash === want) render(); else location.hash = want; }); if (!S.kidsOpen) { go('#/home'); return; }
    }
    clear(view);
    view.className = '';
    window.scrollTo(0, 0);
    var r = fn.apply(null, route.args);
    if (r && r.then) r.catch(function (e) { if (seq === renderSeq) showError(e); });
    setTimeout(function () { view.classList.add('view-in'); }, 0);
    // on a TV something must always be highlighted: the page's main button, else its first item
    if (document.documentElement.classList.contains('tv')) {
      var tvFocus = function () {
        if (seq !== renderSeq || view.contains(document.activeElement)) return;
        var f = $('#stage', view) || $('.chrow.on', view) || $('.chrow', view) || $('.btn-p.fx', view) || focusables().filter(function (el) { return view.contains(el); })[0];
        if (f) f.focus({ preventScroll: true });
      };
      if (r && r.then) r.then(tvFocus, function () {}); else setTimeout(tvFocus, 60);
    }
  }
  function showError(e) {
    var code = (e && e.code) || 'generic';
    if (!(e && e.code)) try { console.error('shoof view error:', e && e.stack ? e.stack : e); } catch (x) {}   // a bug, not a provider answer
    view.innerHTML = '<div class="page"><div class="empty"><p>' + esc(t('err_' + code) !== 'err_' + code ? t('err_' + code, { s: (e.extra && e.extra.status) || '' }) : t('err_generic')) + '</p><div class="btns" style="justify-content:center"><button class="btn btn-g fx" data-retry>' + esc(t('retry')) + '</button><a class="btn btn-g fx" href="#/settings">' + esc(t('settings')) + '</a></div></div></div>';
    $('[data-retry]', view).onclick = function () { S.sid = null; render(); };
  }
  window.addEventListener('hashchange', render);
  window.addEventListener('scroll', function () { $('#top').classList.toggle('solid', window.scrollY > 40); }, { passive: true });

  var VIEWS = {};

  /* the wordmark: letters from the sprite, the red dot drawn here so it can animate */
  /* the logo: a screen on a stand holding the three dots of ش set as a play sign (tip = red
     recording light), beside the word شوف. Built from geometry in brand/build.py. */
  var MARK = "<rect class=\"m-scr\" x=\"50\" y=\"100\" width=\"412\" height=\"270\" rx=\"60\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"26\" pathLength=\"1\"/><path class=\"m-base\" d=\"M181.0 420H331.0\" stroke=\"currentColor\" stroke-width=\"26\" stroke-linecap=\"round\" pathLength=\"1\"/><circle class=\"m-d1\" cx=\"230.0\" cy=\"176.1\" r=\"38\" fill=\"currentColor\"/><circle class=\"m-d2\" cx=\"230.0\" cy=\"293.9\" r=\"38\" fill=\"currentColor\"/><circle class=\"m-rec\" cx=\"332.0\" cy=\"235.0\" r=\"38\" fill=\"#FF3D2E\"/>";
  /* the logo: IPTV Easy Player Pro (brand/iep, drawn as vectors; it animates itself once, then a light sweep) */
  function logoSvg(cls) {
    return '<img class="lgi' + (cls ? ' ' + cls : '') + '" src="/brand/' + (S.set.calm || S.set.tv ? 'iep-logo' : 'iep-logo-animated') + (cls === 'anim' || cls === 'wel-logo' || !document.documentElement.classList.contains('light') ? '' : '-light') + '.svg?v=2" alt="IPTV Easy Player Pro" draggable="false">';
  }

  /* ═════════ PHONE REMOTE ═════════
     The big screen (web only: the apps have no relay to meet at) shows a code and a scan code;
     the phone opens #/r/CODE on the same address and sends keys or an account. */
  var Pair = (function () {
    var room = null, loopOn = false, addUntil = 0;
    function can() { return !window.ShoofNative && !!window.fetch; }
    function post(p, b) { return fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(function (r) { return r.json().then(function (j) { if (!r.ok) { var e = new Error(j.error || 'x'); e.code = j.error; throw e; } return j; }); }); }
    function loadQr() {
      if (window.qrcode) return Promise.resolve();
      return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/vendor/qrcode.js?v=1'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    }
    function qrSvg(text) {
      var q = window.qrcode(0, 'M'); q.addData(text); q.make();
      var n = q.getModuleCount(), d = '';
      for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (q.isDark(y, x)) d += 'M' + x + ' ' + y + 'h1v1h-1z';
      return '<svg viewBox="-3 -3 ' + (n + 6) + ' ' + (n + 6) + '" shape-rendering="crispEdges" aria-hidden="true"><rect x="-3" y="-3" width="' + (n + 6) + '" height="' + (n + 6) + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
    }
    function link(code) { return location.origin + '/#/r/' + code; }
    function keyTo(v) {
      if (v === 'home') { go('#/home'); return; }
      var K = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', ok: 'Enter', back: 'Escape', play: ' ', mute: 'm', chup: 'ArrowUp', chdn: 'ArrowDown' }[v];
      if (!K) return;
      document.body.classList.add('kb');
      var tgt = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.body;
      var ev; try { ev = new KeyboardEvent('keydown', { key: K, bubbles: true, cancelable: true }); } catch (x) { return; }
      var free = tgt.dispatchEvent(ev);
      if (v === 'ok' && free && tgt !== document.body && tgt.click) tgt.click();
    }
    function addFrom(a) {
      var fill = function () {
        var f = $('#f'); if (!f) return false;
        var b = $('#seg [data-k="' + a.kind + '"]'); if (!b || b.hidden) return false;
        b.click();
        ['host', 'user', 'pass', 'url', 'portal', 'mac', 'name'].forEach(function (k) { if (f.elements[k] && a[k]) f.elements[k].value = a[k]; });
        toast(t('pr_got'));
        var sb = $('button[type=submit]', f); if (sb) sb.click();
        return true;
      };
      if (route.name === 'add' && fill()) return;
      go('#/add'); setTimeout(fill, 400);
    }
    function onMsg(m) {
      if (m.k === 'hi') { var md = $('.modal.pair'); if (md) md.parentNode.removeChild(md); toast(t('pr_on')); return; }
      if (m.k === 'key') keyTo(m.v);
      else if (m.k === 'blob') Move.piece(m);
      else if (m.k === 'play') tvPlay(m);
      else if (m.k === 'add') { if (Date.now() > addUntil) return; addUntil = 0; var md2 = $('.modal.pair'); if (md2) md2.parentNode.removeChild(md2); addFrom(m.a); }
    }
    function loop() {
      if (loopOn || !room) return; loopOn = true;
      var r = room;
      fetch('/api/pair/wait?code=' + r.code + '&tok=' + r.tok, { cache: 'no-store' }).then(function (x) { return x.json(); }).then(function (j) {
        loopOn = false;
        if (room !== r) return;
        if (j.gone) { room = null; return; }
        (j.m || []).forEach(onMsg);
        loop();
      }, function () { loopOn = false; if (room === r) setTimeout(loop, 3000); });
    }
    function start() {
      if (room) return Promise.resolve(room);
      return post('/api/pair/new').then(function (j) { room = { code: j.code, tok: j.tok }; loop(); return room; });
    }
    function end() { if (!room) return; post('/api/pair/end', room).catch(function () {}); room = null; toast(t('pr_off')); }
    function show(mode) {
      if (mode === 'add') addUntil = Date.now() + 10 * 60e3;
      Promise.all([start(), loadQr()]).then(function (a) {
        $$('.modal.pair').forEach(function (o) { o.parentNode.removeChild(o); });
        var r = a[0], md = document.createElement('div');
        md.className = 'modal pair';
        md.innerHTML = '<div class="box" role="dialog" aria-modal="true"><h3>' + esc(t(mode === 'add' ? 'pr_add' : 'pr_t')) + '</h3>' +
          '<div class="pr-qr">' + qrSvg(link(r.code)) + '</div>' +
          '<p class="pr-s">' + esc(t(mode === 'add' ? 'pr_add_s' : 'pr_s')) + '</p>' +
          '<div class="pr-code" dir="ltr">' + r.code.slice(0, 3) + ' ' + r.code.slice(3) + '</div><p class="pr-url" dir="ltr">' + esc(location.host + '/#/r') + '</p>' +
          '<div class="btns"><button class="btn btn-g fx" data-x>' + esc(t('close')) + '</button></div></div>';
        document.body.appendChild(md);
        var x = function () { if (md.parentNode) md.parentNode.removeChild(md); };
        $('[data-x]', md).onclick = x; md.onclick = function (e) { if (e.target === md) x(); };
        $('[data-x]', md).focus();
      }, function () { toast(t('err_generic')); });
    }
    return { can: can, show: show, end: end, on: function () { return !!room; }, post: post, start: start, loadQr: loadQr, qrSvg: qrSvg };
  })();

  /* ═════════ COPY TO ANOTHER DEVICE ═════════
     One-time copy (no cloud): the new device shows a code + secret; the old device opens #/s/CODE/SECRET,
     seals accounts, lists and settings with AES-GCM (key = PBKDF2 of the secret) and sends the pieces
     through the pairing room. The relay only ever holds sealed bytes. Web only, and only with Web Crypto. */
  var Move = (function () {
    var ABC = 'abcdefghjkmnpqrstuvwxyz23456789', want = null, parts = null;
    function can() { return Pair.can() && !!(window.crypto && crypto.subtle && window.TextEncoder); }
    function b64(u8) { var s = ''; for (var i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
    function unb64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    function key(code, secret) {
      var te = new TextEncoder();
      return crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveKey']).then(function (k) {
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: te.encode('shoof-move:' + code), iterations: 150000, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
    }
    function secret() { var r = new Uint8Array(8), s = ''; crypto.getRandomValues(r); for (var i = 0; i < 8; i++) s += ABC[r[i] % ABC.length]; return s; }
    /* ── new device ── */
    function receive() {
      Promise.all([Pair.start(), Pair.loadQr()]).then(function (a) {
        var r = a[0], sec = secret();
        $$('.modal.pair').forEach(function (o) { o.parentNode.removeChild(o); });
        want = { code: r.code, sec: sec, until: Date.now() + 10 * 60e3 }; parts = null;
        var md = document.createElement('div');
        md.className = 'modal pair';
        md.innerHTML = '<div class="box" role="dialog" aria-modal="true"><h3>' + esc(t('mv_get')) + '</h3>' +
          '<div class="pr-qr">' + Pair.qrSvg(location.origin + '/#/s/' + r.code + '/' + sec) + '</div>' +
          '<p class="pr-s">' + esc(t('mv_get_s')) + '</p>' +
          '<div class="pr-code" dir="ltr">' + r.code.slice(0, 3) + ' ' + r.code.slice(3) + '</div><div class="mv-sec" dir="ltr">' + sec.slice(0, 4) + '-' + sec.slice(4) + '</div>' +
          '<p class="pr-url" dir="ltr">' + esc(location.host + '/#/s') + '</p><p class="pr-s mv-st" id="mvst"></p>' +
          '<div class="btns"><button class="btn btn-g fx" data-x>' + esc(t('close')) + '</button></div></div>';
        document.body.appendChild(md);
        var x = function () { if (md.parentNode) md.parentNode.removeChild(md); };
        $('[data-x]', md).onclick = x; md.onclick = function (e) { if (e.target === md) x(); };
        $('[data-x]', md).focus();
      }, function () { toast(t('err_generic')); });
    }
    function piece(m) {
      if (!want || Date.now() > want.until) return;
      if (!parts || parts.n !== m.n) parts = { n: m.n, got: 0, d: [] };
      if (parts.d[m.i] == null) { parts.d[m.i] = m.d; parts.got++; }
      var st = $('#mvst'); if (st) st.textContent = t('mv_recv', { a: parts.got, b: parts.n });
      if (parts.got < parts.n) return;
      var w = want, all = unb64(parts.d.join('')); want = null; parts = null;
      key(w.code, w.sec).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12)); })
        .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); })
        .then(function (b) { $$('.modal.pair').forEach(function (o) { o.parentNode.removeChild(o); }); confirmApply(b); }, function () { $$('.modal.pair').forEach(function (o) { o.parentNode.removeChild(o); }); toast(t('mv_bad')); });
    }
    function sig(p) {
      if (p.kind === 'm3u') return 'm|' + String(p.url || '').trim();
      if (p.kind === 'stalker') return 's|' + String(p.portal || '').trim().toLowerCase() + '|' + String(p.mac || '').toUpperCase();
      if (p.kind === 'merge') return null;
      return 'x|' + String(p.host || '').trim().toLowerCase().replace(/\/+$/, '') + '|' + String(p.user || '');
    }
    function confirmApply(b) {
      if (!b || b.v !== 1 || !Array.isArray(b.pls)) { toast(t('mv_bad')); return; }
      var fresh = b.pls.filter(function (p) { var s = sig(p); return s && !S.pls.some(function (q) { return sig(q) === s; }); }).length;
      var md = document.createElement('div'); md.className = 'modal';
      md.innerHTML = '<div class="box" role="dialog" aria-modal="true"><h3>' + esc(t('mv_ok_t')) + '</h3>' +
        '<p class="pr-s" style="text-align:start">' + esc(t('mv_ok_s', { a: b.pls.length, b: fresh })) + '</p>' +
        '<label class="li mv-chk"><input type="checkbox" id="mvset"' + (S.pls.length ? '' : ' checked') + '><span>' + esc(t('mv_set')) + '</span></label>' +
        '<div class="btns"><button class="btn btn-p fx" data-y>' + esc(t('mv_apply')) + '</button><button class="btn btn-g fx" data-x>' + esc(t('cancel')) + '</button></div></div>';
      document.body.appendChild(md);
      var x = function () { if (md.parentNode) md.parentNode.removeChild(md); };
      $('[data-x]', md).onclick = x;
      $('[data-y]', md).onclick = function () { var withSet = $('#mvset', md).checked; x(); apply(b, withSet); };
      $('[data-y]', md).focus();
    }
    function mergeData(into, from) {
      into.fav = into.fav || {}; into.cont = into.cont || {};
      Object.keys(from.fav || {}).forEach(function (k) { if (!into.fav[k]) into.fav[k] = from.fav[k]; });
      Object.keys(from.cont || {}).forEach(function (k) { var a = into.cont[k], c = from.cont[k]; if (!a || (c && (c.at || 0) > (a.at || 0))) into.cont[k] = c; });
      var seen = {};
      into.recent = (into.recent || []).concat(from.recent || []).filter(function (x) { var k = x && (x.type || '') + ':' + x.id; if (!x || seen[k]) return false; seen[k] = 1; return true; }).slice(0, 16);
      Object.keys(from).forEach(function (k) {
        if (k === 'fav' || k === 'cont' || k === 'recent' || k === '_k') return;
        if (into[k] == null) into[k] = from[k];
        else if (Array.isArray(into[k]) && Array.isArray(from[k])) { var s2 = {}; into[k] = into[k].concat(from[k]).filter(function (x) { var j = JSON.stringify(x); if (s2[j]) return false; s2[j] = 1; return true; }); }
      });
      return into;
    }
    function apply(b, withSet) {
      var map = {}, added = 0;
      b.pls.forEach(function (p) {
        if (!p || !p.id || p.kind === 'merge') return;
        var s = sig(p), have = null;
        S.pls.forEach(function (q) { if (!have && sig(q) === s) have = q; });
        if (have) { map[p.id] = have.id; return; }
        var c = JSON.parse(JSON.stringify(p));
        if (S.pls.some(function (q) { return q.id === c.id; })) c.id = c.id + '_' + Math.random().toString(36).slice(2, 6);
        S.pls.push(c); map[p.id] = c.id; added++;
      });
      b.pls.forEach(function (p) {
        if (!p || p.kind !== 'merge') return;
        var mem = (p.members || []).map(function (id) { return map[id]; }).filter(Boolean);
        if (mem.length < 2) return;
        var key2 = mem.slice().sort().join(',');
        if (S.pls.some(function (q) { return q.kind === 'merge' && (q.members || []).slice().sort().join(',') === key2; })) return;
        var c = JSON.parse(JSON.stringify(p)); c.members = mem;
        if (S.pls.some(function (q) { return q.id === c.id; })) c.id = c.id + '_' + Math.random().toString(36).slice(2, 6);
        S.pls.push(c); map[p.id] = c.id; added++;
      });
      Object.keys(b.data || {}).forEach(function (id) {
        if (!map[id]) return;
        var k = 'd:' + map[id], cur = LS.get(k, null) || { fav: {}, cont: {}, recent: [] };
        LS.set(k, mergeData(cur, b.data[id] || {}));
      });
      if (withSet && b.set) {
        Object.keys(b.set).forEach(function (k) { if (k !== 'tv') S.set[k] = b.set[k]; });
        saveSet();
        var pf = b.prefs || {};
        try { ['sublang', 'cue', 'snd'].forEach(function (k) { if (typeof pf[k] === 'string') localStorage.setItem('shoof:' + k, pf[k]); }); } catch (x) {}
        if (pf.lang && pf.lang !== I18N.lang) { I18N.set(pf.lang); applyStatic(); }
        applyModes();
      }
      savePls();
      if (!S.cur && S.pls[0]) { S.cur = S.pls[0].id; LS.set('cur', S.cur); }
      S.cache = {};
      toast(t('mv_done', { n: added }));
      go(S.pls.length ? '#/home' : '#/add');
    }
    /* ── old device: #/s/CODE/SECRET ── */
    function bundle() {
      var data2 = {};
      S.pls.forEach(function (p) { var d = LS.get('d:' + p.id, null); if (d) data2[p.id] = d; });
      var set2 = {}; Object.keys(S.set).forEach(function (k) { if (k !== 'tv') set2[k] = S.set[k]; });
      var pf = {}; try { ['sublang', 'cue', 'snd'].forEach(function (k) { var v = localStorage.getItem('shoof:' + k); if (v != null) pf[k] = v; }); } catch (x) {}
      pf.lang = I18N.lang;
      return { v: 1, pls: S.pls, data: data2, set: set2, prefs: pf };
    }
    /* ── backup file: everything, locked with a password the viewer picks (a fresh salt each time) ── */
    var BK_IT = 310000;
    function canFile() { return !window.ShoofNative && !!(window.crypto && crypto.subtle && window.TextEncoder && window.Blob); }
    function fileKey(pass, salt, it) {
      var te = new TextEncoder();
      return crypto.subtle.importKey('raw', te.encode(pass), 'PBKDF2', false, ['deriveKey']).then(function (k) {
        return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: it, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      });
    }
    function exportFile(pass) {
      var salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      var body = new TextEncoder().encode(JSON.stringify(bundle()));
      return fileKey(pass, salt, BK_IT).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, body); }).then(function (ct) {
        var out = JSON.stringify({ shoof: 'backup', v: 1, kdf: 'pbkdf2-sha256', it: BK_IT, salt: b64(salt), iv: b64(iv), at: Date.now(), n: S.pls.length, d: b64(new Uint8Array(ct)) });
        var d = new Date(), name = 'shoof-backup-' + d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.json';
        var url = URL.createObjectURL(new Blob([out], { type: 'application/json' })), a = document.createElement('a');
        a.href = url; a.download = name; document.body.appendChild(a); a.click();
        setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 4000);
        return name;
      });
    }
    function readFile(text, pass) {
      var f; try { f = JSON.parse(text); } catch (e) { return Promise.reject(new Error('bad')); }
      if (!f || f.shoof !== 'backup' || f.v !== 1 || f.kdf !== 'pbkdf2-sha256' || !(f.it >= 100000 && f.it <= 5000000)) return Promise.reject(new Error('bad'));
      return fileKey(pass, unb64(f.salt), f.it).then(function (k) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(f.iv) }, k, unb64(f.d)); })
        .then(function (buf) { return JSON.parse(new TextDecoder().decode(buf)); }, function () { var e = new Error('pass'); e.code = 'pass'; throw e; });
    }
    function backupOut() {
      var m = document.createElement('div'); m.className = 'modal';
      m.innerHTML = '<div class="box" role="dialog" aria-modal="true"><h3>' + esc(t('bk_out')) + '</h3><p class="cm-tip">' + esc(t('bk_out_s')) + '</p>' +
        '<form class="form" autocomplete="off"><label class="field"><span>' + esc(t('bk_pass')) + '</span><input class="fx" type="password" name="a" minlength="6" autocomplete="new-password"></label>' +
        '<label class="field"><span>' + esc(t('bk_pass2')) + '</span><input class="fx" type="password" name="b" autocomplete="new-password"></label><div class="err"></div>' +
        '<div class="btns"><button class="btn btn-p btn-sm fx" type="submit">' + esc(t('bk_save')) + '</button><button class="btn btn-g btn-sm fx" type="button" data-x>' + esc(t('cancel')) + '</button></div></form></div>';
      document.body.appendChild(m);
      var f = $('form', m), x = function () { m.remove(); };
      $('[data-x]', m).onclick = x; m.onclick = function (e) { if (e.target === m) x(); };
      f.onsubmit = function (e) {
        e.preventDefault();
        var a = f.elements.a.value, b = f.elements.b.value;
        if (a.length < 6) { $('.err', m).textContent = t('bk_short'); return; }
        if (a !== b) { $('.err', m).textContent = t('bk_diff'); return; }
        $('button[type=submit]', m).disabled = true;
        exportFile(a).then(function () { x(); toast(t('bk_saved')); }, function () { $('.err', m).textContent = t('err_generic'); $('button[type=submit]', m).disabled = false; });
      };
      f.elements.a.focus();
    }
    function backupIn(file) {
      if (!file) return;
      if (file.size > 30 * 1048576) { toast(t('bk_bad')); return; }
      var rd = new FileReader();
      rd.onload = function () {
        var text = String(rd.result || '');
        var m = document.createElement('div'); m.className = 'modal';
        m.innerHTML = '<div class="box" role="dialog" aria-modal="true"><h3>' + esc(t('bk_in')) + '</h3><p class="cm-tip">' + esc(file.name) + '</p>' +
          '<form class="form" autocomplete="off"><label class="field"><span>' + esc(t('bk_pass')) + '</span><input class="fx" type="password" name="a" autocomplete="current-password"></label><div class="err"></div>' +
          '<div class="btns"><button class="btn btn-p btn-sm fx" type="submit">' + esc(t('bk_open')) + '</button><button class="btn btn-g btn-sm fx" type="button" data-x>' + esc(t('cancel')) + '</button></div></form></div>';
        document.body.appendChild(m);
        var f = $('form', m), x = function () { m.remove(); };
        $('[data-x]', m).onclick = x; m.onclick = function (e) { if (e.target === m) x(); };
        f.onsubmit = function (e) {
          e.preventDefault();
          $('button[type=submit]', m).disabled = true;
          readFile(text, f.elements.a.value).then(function (b) { x(); confirmApply(b); }, function (er) {
            $('button[type=submit]', m).disabled = false;
            $('.err', m).textContent = t(er && er.code === 'pass' ? 'bk_wrong' : 'bk_bad'); f.elements.a.value = ''; f.elements.a.focus();
          });
        };
        f.elements.a.focus();
      };
      rd.onerror = function () { toast(t('bk_bad')); };
      rd.readAsText(file);
    }
    function send(code, sec, onStep) {
      var body = new TextEncoder().encode(JSON.stringify(bundle()));
      var iv = crypto.getRandomValues(new Uint8Array(12));
      return key(code, sec).then(function (k) { return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, body); }).then(function (ct) {
        var all = new Uint8Array(12 + ct.byteLength); all.set(iv, 0); all.set(new Uint8Array(ct), 12);
        var s = b64(all), CH = 45000, n = Math.ceil(s.length / CH);
        if (n > 40) { var e = new Error('big'); e.code = 'mv_big'; throw e; }
        var i = 0;
        var next = function () {
          if (i >= n) return Promise.resolve(n);
          onStep(i + 1, n);
          return Pair.post('/api/pair/send', { code: code, m: { k: 'blob', i: i, n: n, d: s.slice(i * CH, (i + 1) * CH) } }).then(function () { i++; return next(); });
        };
        return next();
      });
    }
    return { can: can, receive: receive, piece: piece, send: send, canFile: canFile, backupOut: backupOut, backupIn: backupIn, readFile: readFile };
  })();

  VIEWS.s = function (code, sec) {
    code = String(code || '').replace(/\D/g, '').slice(0, 6); sec = String(sec || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    var head = '<div class="rm"><div class="rm-in">' + logoSvg() + '<h2>' + esc(t('mv_send')) + '</h2>';
    if (!Move.can()) { view.innerHTML = head + '<p class="rm-s">' + esc(t('mv_nocrypto')) + '</p></div></div>'; return; }
    if (!S.pls.length) { view.innerHTML = head + '<p class="rm-s">' + esc(t('mv_empty')) + '</p></div></div>'; return; }
    var favs = 0; S.pls.forEach(function (p) { var d = LS.get('d:' + p.id, null); if (d && d.fav) favs += Object.keys(d.fav).length; });
    view.innerHTML = head + '<p class="rm-s">' + esc(t('mv_send_s', { a: S.pls.length, b: favs })) + '</p>' +
      '<input class="fx rm-code" id="mvc" inputmode="numeric" maxlength="7" dir="ltr" autocomplete="off" placeholder="000 000" value="' + (code ? code.slice(0, 3) + ' ' + code.slice(3) : '') + '">' +
      '<input class="fx rm-code mv-in" id="mvk" maxlength="9" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="abcd-efgh" value="' + (sec ? sec.slice(0, 4) + '-' + sec.slice(4) : '') + '">' +
      '<button class="btn btn-p fx" id="mvgo">' + esc(t('mv_go')) + '</button><p class="rm-s" id="mvst"></p></div></div>';
    $('#mvgo').onclick = function () {
      var c = $('#mvc').value.replace(/\D/g, ''), k = $('#mvk').value.toLowerCase().replace(/[^a-z0-9]/g, ''), st = $('#mvst'), btn = this;
      if (c.length !== 6 || k.length !== 8) { st.textContent = t('mv_need'); return; }
      btn.disabled = true; st.textContent = t('mv_seal');
      Move.send(c, k, function (a, b) { st.textContent = t('mv_sending', { a: a, b: b }); }).then(function () {
        st.textContent = t('mv_sent');
      }, function (e) {
        btn.disabled = false;
        st.textContent = t(e && e.code === 'pair_gone' ? 'pr_gone' : e && e.code === 'pair_slow' ? 'pr_slow' : e && e.code === 'mv_big' ? 'mv_big' : 'pr_net');
      });
    };
  };

  /* the phone side: #/r/CODE (no account needed on the phone) */
  VIEWS.r = function (code) {
    code = String(code || '').replace(/\D/g, '').slice(0, 6);
    var tab = 'rc';
    function sendM(m) { return Pair.post('/api/pair/send', { code: code, m: m }); }
    function draw() {
      if (code.length !== 6) {
        view.innerHTML = '<div class="rm"><div class="rm-in">' + logoSvg() + '<h2>' + esc(t('pr_t')) + '</h2><p class="rm-s">' + esc(t('pr_enter')) + '</p>' +
          '<input class="fx rm-code" id="rmc" inputmode="numeric" maxlength="7" dir="ltr" autocomplete="off" placeholder="000 000"><button class="btn btn-p fx" id="rmgo">' + esc(t('connect')) + '</button><div class="err" id="rmerr"></div></div></div>';
        var g = function () { var v = $('#rmc').value.replace(/\D/g, ''); if (v.length === 6) go('#/r/' + v); else $('#rmerr').textContent = t('pr_bad'); };
        $('#rmgo').onclick = g; $('#rmc').onkeydown = function (e) { if (e.key === 'Enter') g(); };
        return;
      }
      view.innerHTML = '<div class="rm"><div class="rm-in">' +
        '<div class="rm-head">' + logoSvg() + '<span class="rm-st" id="rmst">' + esc(t('pr_linking')) + '</span></div>' +
        '<div class="seg rm-seg" id="rmseg"><span class="thumb"></span><button type="button" class="fx on" data-t2="rc">' + esc(t('pr_tab_rc')) + '</button><button type="button" class="fx" data-t2="add">' + esc(t('pr_tab_add')) + '</button></div>' +
        '<div id="rmrc"><div class="rm-pad">' +
          '<button class="rm-k up fx" data-v="up" aria-label="▲">' + icon('up') + '</button><button class="rm-k left fx" data-v="left" aria-label="◀">' + icon('chl') + '</button>' +
          '<button class="rm-k ok fx" data-v="ok">' + esc(t('pr_ok')) + '</button>' +
          '<button class="rm-k right fx" data-v="right" aria-label="▶">' + icon('chr') + '</button><button class="rm-k down fx" data-v="down" aria-label="▼">' + icon('down') + '</button></div>' +
          '<div class="rm-row"><button class="rm-b fx" data-v="back">' + icon('back') + '<span>' + esc(t('back')) + '</span></button><button class="rm-b fx" data-v="home">' + icon('home') + '<span>' + esc(t('home')) + '</span></button>' +
          '<button class="rm-b fx" data-v="play">' + icon('play') + '<span>' + esc(t('pr_play')) + '</span></button><button class="rm-b fx" data-v="mute">' + icon('mute') + '<span>' + esc(t('pr_mute')) + '</span></button></div></div>' +
        '<form id="rmadd" class="form rm-add" hidden autocomplete="off">' +
          '<div class="seg" id="rmk"><span class="thumb"></span><button type="button" class="on fx" data-k="xtream">' + esc(t('xtream')) + '</button><button type="button" class="fx" data-k="m3u">' + esc(t('m3u')) + '</button><button type="button" class="fx" data-k="stalker">' + esc(t('stk')) + '</button></div>' +
          '<div data-f="xtream"><label class="field"><span>' + esc(t('server')) + '</span><input class="fx" name="host" inputmode="url" spellcheck="false" autocapitalize="off" dir="ltr"></label>' +
            '<label class="field"><span>' + esc(t('username')) + '</span><input class="fx" name="user" spellcheck="false" autocapitalize="off" dir="ltr"></label>' +
            '<label class="field"><span>' + esc(t('password')) + '</span><input class="fx" name="pass" type="password"></label></div>' +
          '<div data-f="m3u" hidden><label class="field"><span>' + esc(t('m3u_url')) + '</span><input class="fx" name="url" inputmode="url" spellcheck="false" autocapitalize="off" dir="ltr"></label></div>' +
          '<div data-f="stalker" hidden><label class="field"><span>' + esc(t('stk_portal')) + '</span><input class="fx" name="portal" inputmode="url" spellcheck="false" autocapitalize="off" dir="ltr"></label>' +
            '<label class="field"><span>' + esc(t('stk_mac')) + '</span><input class="fx" name="mac" dir="ltr" maxlength="17" autocapitalize="characters" placeholder="00:1A:79:00:00:00"></label></div>' +
          '<label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="name" maxlength="40"></label>' +
          '<button class="btn btn-p fx" type="submit">' + esc(t('pr_send')) + '</button><p class="hint">' + esc(t('pr_add_hint')) + '</p></form>' +
        '</div></div>';
      var st = $('#rmst');
      var bad = function (e) { st.textContent = t(e && e.code === 'pair_gone' ? 'pr_gone' : e && e.code === 'pair_slow' ? 'pr_slow' : 'pr_net'); st.className = 'rm-st off'; };
      sendM({ k: 'hi' }).then(function () { st.textContent = t('pr_ready'); st.className = 'rm-st on'; try { sessionStorage.setItem('shoof:tv', code); } catch (x) {} }, bad);
      $$('#rmseg button').forEach(function (b) { b.onclick = function () {
        tab = b.getAttribute('data-t2');
        $$('#rmseg button').forEach(function (x) { x.classList.toggle('on', x === b); }); $('#rmseg').classList.toggle('b', tab === 'add');
        $('#rmrc').hidden = tab !== 'rc'; $('#rmadd').hidden = tab !== 'add';
      }; });
      $$('[data-v]', view).forEach(function (b) { b.onclick = function () {
        if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {}
        b.classList.add('hit'); setTimeout(function () { b.classList.remove('hit'); }, 160);
        sendM({ k: 'key', v: b.getAttribute('data-v') }).catch(bad);
      }; });
      var kind = 'xtream', f = $('#rmadd');
      $$('#rmk button').forEach(function (b) { b.onclick = function () {
        kind = b.getAttribute('data-k');
        $$('#rmk button').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#rmk').classList.toggle('b', kind === 'm3u'); $('#rmk').classList.toggle('c', kind === 'stalker');
        $$('[data-f]', f).forEach(function (x) { x.hidden = x.getAttribute('data-f') !== kind; });
      }; });
      f.onsubmit = function (e) {
        e.preventDefault();
        var a = { kind: kind }; ['host', 'user', 'pass', 'url', 'portal', 'mac', 'name'].forEach(function (k) { a[k] = f.elements[k].value.trim(); });
        var miss = kind === 'xtream' ? !(a.host && a.user && a.pass) : kind === 'm3u' ? !a.url : !(a.portal && a.mac);
        if (miss) { toast(t('err_fill')); return; }
        sendM({ k: 'add', a: a }).then(function () { f.reset(); toast(t('pr_sent')); }, bad);
      };
    }
    draw();
  };

  /* ═════════ ADD PLAYLIST / WELCOME ═════════ */
  /* read a provider's message (never sent anywhere: parsed right here) */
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
  window.__shoofParse = parseCreds;
  window.addEventListener('shoof:off', function (e) { offNote(e.detail && e.detail.id); });
  var offSeen = {};
  function offNote(id) {   // one toast when a download finishes, wherever you are
    if (!id || offSeen[id] || !window.ShoofOff) return;
    ShoofOff.get(id).then(function (m) { if (m && m.done && m.kind !== 'rec' && !offSeen[id] && Date.now() - m.at < 5000) { offSeen[id] = 1; toast(t('off_done', { n: m.title })); } });
  }   // for the tests only

  VIEWS.add = function () {
    var first = !S.pls.length;
    /* intro once per visit; never on TV, calm mode or reduced motion */
    var quick = !first || S.set.calm || S.set.tv || sessionStorage.getItem('shoof:intro') ||
      (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    try { sessionStorage.setItem('shoof:intro', '1'); } catch (x) {}
    /* the wall: cinema hues only (deep teal, ember, wine, ink-blue, brass), posters and a few wide frames */
    var HUES = [[188, 46, 210], [14, 58, 350], [338, 40, 280], [218, 44, 250], [38, 52, 12], [160, 30, 200], [262, 30, 220], [6, 50, 30]];
    var cols = window.innerWidth < 860 ? 6 : 11, wall = '';
    for (var c = 0; c < cols; c++) {
      var tiles = '';
      for (var k = 0; k < 7; k++) {
        var hh = HUES[(c * 3 + k * 5) % HUES.length];
        tiles += '<i' + ((c + k) % 5 === 2 ? ' class="w"' : '') + ' style="--h:' + hh[0] + ';--s:' + hh[1] + '%;--h2:' + hh[2] + '"></i>';
      }
      wall += '<div class="wel-col" style="animation-delay:-' + (c * 7.3).toFixed(1) + 's">' + tiles + tiles + '</div>';
    }
    var langs = I18N.list().map(function (l) { return '<option value="' + l.code + '"' + (l.code === I18N.lang ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
    view.innerHTML =
      '<div class="wel' + (quick ? ' quick' : '') + '" id="wel">' +
        (quick ? '' : '<div class="wel-intro" id="intro"><i class="wst s1"></i><i class="wst s2"></i><i class="wst s3"></i>' + logoSvg('anim') + '</div>') +
        '<div class="wel-wall" aria-hidden="true"><div class="wel-plane" id="welp">' + wall + '</div></div><div class="wel-beam" aria-hidden="true"></div><div class="wel-dark" id="weld"></div><div class="wel-grain"></div>' +
        (first ? '<div class="lang-mini"><select class="fx" id="lang" aria-label="Language">' + langs + '</select></div>' : '') +
        '<div class="wel-in">' +
          '<div class="wel-claim">' + logoSvg('wel-logo') +
            '<h1 aria-label="' + esc(t('welcome_t')) + '">' + t('welcome_t').split(/\s+/).map(function (w, i) { return '<span class="ww" aria-hidden="true"><span style="--i:' + i + '">' + esc(w) + '</span></span>'; }).join(' ') + '</h1><p>' + esc(t('welcome_s')) + '</p>' +
            '<ul class="wel-pts"><li>' + icon('check') + esc(t('wel_p1')) + '</li><li>' + icon('check') + esc(t('wel_p2')) + '</li><li>' + icon('check') + esc(t('wel_p3')) + '</li></ul>' +
            '<div class="wel-stats"><div><b data-n="' + I18N.list().length + '">0</b><span>' + esc(t('st_langs')) + '</span></div><div><b data-n="' + ((window.ShoofNative && !ShoofNative.full) ? 2 : 3) + '">0</b><span>' + esc(t('st_ways')) + '</span></div><div class="dv">' + icon('phone') + icon('tv') + icon('pc') + '<span>' + esc(t('st_dev')) + '</span></div></div></div>' +
          '<div class="wel-card">' +
          '<form class="form" id="f" autocomplete="off">' +
            '<h2>' + esc(first ? t('add_pl') : t('add_another')) + '</h2>' +
            '<div class="pz" id="pz"><div class="pz-h"><span class="pz-ic">' + icon('file') + '</span><div><b>' + esc(t('pz_t')) + '</b><small>' + esc(t('pz_s')) + '</small></div>' +
              (navigator.clipboard && navigator.clipboard.readText && window.isSecureContext ? '<button type="button" class="btn btn-g fx pz-go" id="pzgo">' + esc(t('pz_btn')) + '</button>' : '') + '</div>' +
              '<textarea class="fx" id="pzt" rows="2" placeholder="' + esc(t('pz_ph')) + '" spellcheck="false" autocapitalize="off" dir="auto"></textarea><div class="pz-st" id="pzst" role="status"></div></div>' +
            '<div class="wel-or"><span>' + esc(t('wel_or')) + '</span></div><button type="button" class="btn btn-g fx mantog" id="mantog">' + icon('list') + '<span>' + esc(t('man_t')) + '</span></button>' +
            '<div class="wel-man">' +
            '<div class="seg' + (window.ShoofNative && !ShoofNative.full ? ' two' : '') + '" id="seg"><span class="thumb"></span><button type="button" class="on fx" data-k="xtream">' + esc(t('xtream')) + '</button><button type="button" class="fx" data-k="m3u">' + esc(t('m3u')) + '</button>' + (window.ShoofNative && !ShoofNative.full ? '' : '<button type="button" class="fx" data-k="stalker">' + esc(t('stk')) + '</button>') + '</div>' +
            '<div data-for="xtream">' +
              '<label class="field"><span>' + esc(t('server')) + '</span><input class="fx" name="host" placeholder="http://example.com:8080" inputmode="url" spellcheck="false" autocapitalize="off"></label>' +
              '<label class="field"><span>' + esc(t('username')) + '</span><input class="fx" name="user" spellcheck="false" autocapitalize="off"></label>' +
              '<label class="field"><span>' + esc(t('password')) + '</span><input class="fx" name="pass" type="password"></label>' +
              '<details class="alts"><summary class="fx">' + esc(t('alts')) + '</summary><p class="hint">' + esc(t('alts_hint')) + '</p><textarea class="fx" name="alts" rows="3" placeholder="http://backup1.example.com\nhttp://backup2.example.com" spellcheck="false" autocapitalize="off" dir="ltr"></textarea></details>' +
            '</div>' +
            '<div data-for="m3u" hidden><label class="field"><span>' + esc(t('m3u_url')) + '</span><input class="fx" name="url" placeholder="https://…/get.php?…" inputmode="url" spellcheck="false" autocapitalize="off"></label></div>' +
            '<div data-for="stalker" hidden><label class="field"><span>' + esc(t('stk_portal')) + '</span><input class="fx" name="portal" placeholder="http://example.com:8080/c/" inputmode="url" spellcheck="false" autocapitalize="off"></label>' +
              '<label class="field"><span>' + esc(t('stk_mac')) + '</span><input class="fx" name="mac" placeholder="00:1A:79:00:00:00" dir="ltr" spellcheck="false" autocapitalize="characters" maxlength="17"></label><p class="hint">' + esc(t('stk_hint')) + '</p></div>' +
            '<details class="alts" id="uabox"' + (window.ShoofNative && !ShoofNative.full ? ' hidden' : '') + '><summary class="fx">' + esc(t('ua_t')) + '</summary><p class="hint">' + esc(t('ua_hint')) + '</p><input class="fx" name="ua" dir="ltr" maxlength="200" placeholder="VLC/3.0.20 LibVLC/3.0.20" spellcheck="false" autocapitalize="off" style="width:100%;height:44px;border-radius:12px;background:var(--card);color:var(--ink);border:1px solid var(--line2);padding:0 12px;font:inherit;font-size:14px"></details>' +
            '<label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="name" maxlength="40"></label>' +
            '</div>' +
            '<button class="btn btn-p fx" type="submit">' + esc(t('connect')) + '</button>' +
            (Pair.can() ? '<button class="btn btn-g fx byphone" type="button" id="byphone">' + icon('phone') + '<span>' + esc(t('pr_add')) + '</span></button>' : '') +
            (Move.can() ? '<button class="btn btn-g fx byphone" type="button" id="bymove">' + icon('recall') + '<span>' + esc(t('mv_get')) + '</span></button>' : '') +
            '<div class="err" id="err"></div>' +
            '<p class="legal">' + esc(t('legal')) + '</p>' +
          '</form></div></div></div>';
    var wel = $('#wel'), weld = $('#weld'), intro = $('#intro');
    if (intro) intro.onclick = function () { wel.classList.add('quick'); };
    /* the spotlight follows the pointer (rAF-throttled); touch/TV keep the resting position */
    var raf = 0;
    wel.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        weld.style.setProperty('--mx', e.clientX + 'px'); weld.style.setProperty('--my', e.clientY + 'px');
      });
    });
    if (I18N.dir === 'rtl') { weld.style.setProperty('--rx', '75%'); weld.style.setProperty('--mx', '70%'); }
    var still = quick && (S.set.calm || S.set.tv || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches));
    var numFmt = function (n) { try { return Number(n).toLocaleString(I18N.lang === 'ar' || I18N.lang === 'fa' ? I18N.lang : 'en'); } catch (x) { return String(n); } };
    $$('.wel-stats b').forEach(function (b) {
      var n = +b.getAttribute('data-n');
      if (still) { b.textContent = numFmt(n); return; }
      var t0 = 0, delay = quick ? 500 : 2900;
      setTimeout(function step(ts) {
        requestAnimationFrame(function (now) {
          if (!t0) t0 = now;
          var p = Math.min(1, (now - t0) / 1100), e = 1 - Math.pow(1 - p, 4);
          b.textContent = numFmt(Math.round(n * e));
          if (p < 1 && document.body.contains(b)) step();
        });
      }, delay);
    });
    var welp = $('#welp'), praf = 0;
    if (welp && !still) wel.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' || praf) return;
      praf = requestAnimationFrame(function () {
        praf = 0;
        var x = e.clientX / window.innerWidth - .5, y = e.clientY / window.innerHeight - .5;
        welp.style.setProperty('--px', (x * -28).toFixed(1) + 'px'); welp.style.setProperty('--py', (y * -20).toFixed(1) + 'px');
      });
    });
    var kind = 'xtream';
    $$('#seg button').forEach(function (b) {
      b.onclick = function () {
        kind = b.getAttribute('data-k');
        $$('#seg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#seg').classList.toggle('b', kind === 'm3u'); $('#seg').classList.toggle('c', kind === 'stalker');
        $$('[data-for]').forEach(function (x) { x.hidden = x.getAttribute('data-for') !== kind; });
        $('#uabox').hidden = kind === 'stalker' || !!(window.ShoofNative && !ShoofNative.full);
      };
    });
    /* paste the provider's message: fill the right form, never submit by itself */
    function fillFrom(txt) {
      var c = parseCreds(txt), f = $('#f'), st = $('#pzst'), got = [];
      var pick = function (k) { var b = $('#seg button[data-k="' + k + '"]'); if (b && kind !== k) b.onclick(); };
      if (c.mac && c.host && $('#seg button[data-k="stalker"]')) {
        pick('stalker'); f.portal.value = c.host; f.mac.value = c.mac; got = [t('pz_server'), t('pz_mac')];
      } else if (c.host && c.user && c.pass) {
        pick('xtream'); f.host.value = c.host; f.user.value = c.user; f.pass.value = c.pass; got = [t('pz_server'), t('pz_user'), t('pz_pass')];
      } else if (c.m3u) {
        pick('m3u'); f.url.value = c.m3u; got = [t('pz_m3u')];
      } else {
        if (c.host) { pick('xtream'); f.host.value = c.host; got.push(t('pz_server')); }
        if (c.user) { f.user.value = c.user; got.push(t('pz_user')); }
        if (c.pass) { f.pass.value = c.pass; got.push(t('pz_pass')); }
      }
      st.className = 'pz-st ' + (got.length ? 'ok' : 'no');
      st.innerHTML = got.length ? icon('check') + '<span>' + esc(t('pz_ok', { s: got.join(I18N.dir === 'rtl' ? '، ' : ', ') })) + '</span>' : '<span>' + esc(t('pz_none')) + '</span>';
      if (got.length) {
        f.classList.remove('min');
        $$('#f input').forEach(function (i) { if (i.value && got.length) { i.classList.remove('pz-hit'); void i.offsetWidth; i.classList.add('pz-hit'); } });
        var sb = $('button[type=submit]', f); if (sb && !S.set.tv) sb.focus();
      }
      return got.length;
    }
    var pzt = $('#pzt');
    pzt.addEventListener('input', function () { if (pzt.value.trim().length > 8) fillFrom(pzt.value); });
    /* a whole message pasted into any field (often the address box) is read the same way */
    $('#f').addEventListener('paste', function (e) {
      var tx = (e.clipboardData || window.clipboardData); tx = tx && tx.getData('text');
      if (!tx || e.target === pzt) return;
      if (/\n/.test(tx.trim()) || /\.php\?.*username=/i.test(tx)) { var c = parseCreds(tx); if (c.host || c.m3u) { e.preventDefault(); pzt.value = tx; fillFrom(tx); } }
    });
    if ($('#pzgo')) $('#pzgo').onclick = function () {
      navigator.clipboard.readText().then(function (tx) { pzt.value = tx || ''; if (tx) fillFrom(tx); }, function () { pzt.focus(); });
    };
    var langSel = $('#lang'); if (langSel) langSel.onchange = function () { I18N.set(langSel.value); applyStatic(); render(); };
    if ($('#byphone')) $('#byphone').onclick = function () { Pair.show('add'); };
    if ($('#bymove')) $('#bymove').onclick = function () { Move.receive(); };
    (function () {   // short card: paste first, the manual fields one tap away (TV keeps them open)
      var f0 = $('#f'), mt = $('#mantog');
      if (!S.set.tv) f0.classList.add('min');
      mt.onclick = function () { f0.classList.remove('min'); var i = $('#seg .on', f0) || $('input[name=host]', f0); if (i) i.focus(); };
    })();
    $('#f').onsubmit = function (e) {
      e.preventDefault();
      if (e.target.classList.contains('min')) { $('#mantog').onclick(); return; }
      var f = e.target, btn = $('button[type=submit]', f), err = $('#err');
      var pl = { id: 'p' + Date.now().toString(36), kind: kind, name: f.name.value.trim() };
      if (kind === 'xtream') { pl.host = f.host.value.trim(); pl.user = f.user.value.trim(); pl.pass = f.pass.value; pl.alts = f.alts.value.split(/[\s,]+/).filter(Boolean).slice(0, 8); if (!pl.host || !pl.user || !pl.pass) { err.textContent = t('err_missing'); return; } }
      else if (kind === 'stalker') {
        pl.host = f.portal.value.trim(); pl.mac = f.mac.value.trim().toUpperCase().replace(/-/g, ':');
        if (!pl.host || !pl.mac) { err.textContent = t('err_missing'); return; }
        if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(pl.mac)) { err.textContent = t('err_bad_mac'); return; }
      }
      else { pl.url = f.url.value.trim(); if (!pl.url) { err.textContent = t('err_missing'); return; } }
      if (kind !== 'stalker' && f.ua.value.trim()) pl.ua = f.ua.value.trim().slice(0, 200);
      // default name: the provider's own name from its address (never the username: it shows on the profile cards)
      if (!pl.name) { var hn = plHost(pl).replace(/^(www|line|live|tv|iptv|portal)\./i, ''); pl.name = hn.split('.')[0] || 'Playlist'; pl.name = pl.name.charAt(0).toUpperCase() + pl.name.slice(1); }
      err.textContent = ''; btn.disabled = true; btn.textContent = t('connecting');
      login(pl).then(function (j) {
        S.pls.push(pl); S.cur = pl.id; savePls(); LS.set('cur', S.cur); window.__shoofPicked = true;
        S.sid = j.sid; S.account = j.account; S.kind = j.kind; S.cache = {};
        go(startHash());
      }, function (x) {
        btn.disabled = false; btn.textContent = t('connect');
        var k = 'err_' + x.code; err.textContent = (t(k) !== k ? t(k, { s: (x.extra && x.extra.status) || '' }) : t('err_generic')) + (x.extra && x.extra.why ? ' [' + x.extra.why + ']' : '');
      });
    };
    setTimeout(function () { var i = $('input[name=host]'); if (i && !S.set.tv) i.focus(); }, 80);
  };

  /* ═════════ HOME — the cover stage ═════════ */
  /* account ending soon (7 days or less): one quiet bar on the home page, hidden for the day once closed */
  function expNote() {
    if (isKids()) return;
    ensureSession().then(function () {
      var a = S.account, pl = curPl();
      if (['home', 'live', 'movies', 'series'].indexOf(route.name) < 0 || !a || !a.exp || !pl || $('#expbar')) return;
      var days = Math.ceil((a.exp - Date.now()) / 864e5);
      if (days > 3) return;
      var k = pl.id + ':' + new Date().toDateString();
      if (LS.get('exphide', '') === k) return;
      var msg = days < 0 ? t('exp_gone', { d: fmtDate(a.exp) }) : days === 0 ? t('exp_today') : t(days === 1 ? 'exp_one' : 'exp_soon', { n: days, d: fmtDate(a.exp) });
      if (a.expOf) msg = a.expOf + ' · ' + msg;   // merged library: the account that ends first
      view.insertAdjacentHTML('afterbegin', '<div class="expbar' + (days <= 2 ? ' hot' : '') + '" id="expbar" role="status"><span class="ic">' + icon('clock') + '</span><span class="tx">' + esc(msg) +
        '</span><button class="ib fx" aria-label="' + esc(t('close')) + '">' + icon('close') + '</button></div>');
      $('#expbar button').onclick = function () { LS.set('exphide', k); var b = $('#expbar'); if (b) b.parentNode.removeChild(b); };
    }).catch(function () {});
  }
  VIEWS.home = function () {
    expNote();
    view.innerHTML = '<section class="hero" id="hero"><div class="hero-bg" id="hbg"></div>' +
      '<div class="hero-in"><div class="hero-txt" id="meta"><div class="spin" style="margin:30px 0"></div></div><div class="hero-pos" id="hpo"></div></div><div class="hdots" id="hdots"></div>' +
      '<div class="hero-strip" id="stage"></div></section><div id="shelves"></div>';
    var d = data(), hoff = homeOff();
    var shelves = $('#shelves');
    /* continue watching (local, instant) */
    /* one card per film / per series (its latest episode); finished films drop off */
    var seenC = {};
    var conts = Object.keys(d.cont).map(function (k) { return d.cont[k]; }).sort(function (a, b) { return b.at - a.at; }).filter(function (c) {
      if (!c || !c.item || (isKids() && !c.kd)) return false;   // a kids profile shows only what was watched as a kids profile
      var k = (c.type === 'ep' ? 's' : 'v') + c.item.id;
      if (seenC[k]) return false; seenC[k] = 1;
      return c.type === 'ep' || !c.d || c.t / c.d < .95;
    }).slice(0, 18);
    if (conts.length && !hoff.cont) {
      shelves.insertAdjacentHTML('beforeend', shelf(t('continue_watching'), '', '<div class="row">' + conts.map(function (c) {
        var it = c.item;
        return posterCard({ id: it.id, n: it.n, i: it.i }, c.type === 'ep' ? 'series' : 'vod', { prog: c.t / c.d, sub: c.type === 'ep' ? it.epName : '' });
      }).join('') + '</div>'));
      $$('#shelves .row:last-child .pc').forEach(function (a, i) {
        a.addEventListener('click', function (e) {
          var c = conts[i]; if (c.type !== 'vod') return;
          e.preventDefault(); playItem({ type: 'vod', id: c.item.id, x: c.item.x, title: c.item.n, poster: c.item.i });
        });
      });
    }
    var recent = (d.recent || []).filter(function (x) { return !isKids() || x.kd; });
    if (recent.length && !hoff.recent) {
      shelves.insertAdjacentHTML('beforeend', shelf(t('recently'), '#/live', '<div class="row ch" data-recent>' + recent.map(channelCard).join('') + '</div>'));
      $$('[data-recent] .chc').forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: recent[i].id, title: recent[i].n, poster: recent[i].i, list: recent, index: i }); }; });
    }
    var hasVod = S.kind !== 'm3u';
    var sport = S.set.mode === 'sport' && !isKids();
    function list(type, lim) {
      if (type === 'live' && sport) return sportCat().then(function (c) { return api('/api/items?type=live&lim=40' + (c ? '&cat=' + encodeURIComponent(c) : '')); });
      if (type === 'live' && S.set.mode === 'cinema') return Promise.resolve({ items: [] });
      if (!isKids()) return api('/api/items?type=' + type + '&lim=' + lim);
      return kidsCat(type).then(function (c) { return c ? api('/api/items?type=' + type + '&cat=' + encodeURIComponent(c) + '&lim=' + lim) : { items: [], total: 0 }; });
    }
    return Promise.all([
      hasVod ? list('vod', Object.keys(catPref('vod').h).length ? 160 : 40) : Promise.resolve({ items: [] }),
      hasVod ? list('series', Object.keys(catPref('series').h).length ? 120 : 24) : Promise.resolve({ items: [] }),
      list('live', Object.keys(catPref('live').h).length ? 300 : 24),
      hasVod ? lockedCats('vod') : Promise.resolve({}),
      hasVod ? lockedCats('series') : Promise.resolve({}),
      hasVod && !isKids() ? api('/api/hero?lang=' + I18N.lang).catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] })
    ]).then(function (r) {
      if (route.name !== 'home') return;
      if (r[0]._status && r[0]._status >= 400) throw Object.assign(new Error('x'), { code: r[0].error });
      var lv = r[3], ls = r[4];
      var movies = (r[0].items || []).filter(function (x) { return !lv[x.c]; });
      var series = (r[1].items || []).filter(function (x) { return !ls[x.c]; });
      var hidL = catPref('live').h;
      var live = (r[2].items || []).filter(function (x) { return sport || !hidL[x.c]; }).slice(0, sport ? 40 : 24);
      var stageItems = (r[5].items || []).filter(function (h) { return !(h.t === 'vod' ? lv : ls)[h.it.c]; });
      if (sport && live.length) stageItems = live.slice(0, 12).map(function (x) { return { t: 'live', it: x }; });
      if (stageItems.length < 5) stageItems = movies.slice(0, 15).map(function (x) { return { t: 'vod', it: x }; });
      if (stageItems.length < 5) stageItems = stageItems.concat(series.slice(0, 15 - stageItems.length).map(function (x) { return { t: 'series', it: x }; }));
      if (!stageItems.length) stageItems = live.slice(0, 12).map(function (x) { return { t: 'live', it: x }; });
      coverStage(stageItems, live);
      var html = '';
      if (!hoff.new && !isKids() && hasVod && !r[0].partial && !r[1].partial) {
        var since = lastVisit(), fresh = [];
        movies.forEach(function (x) { if (addedMs(x.a) > since) fresh.push({ x: x, t: 'vod', a: addedMs(x.a) }); });
        series.forEach(function (x) { if (addedMs(x.a) > since) fresh.push({ x: x, t: 'series', a: addedMs(x.a) }); });
        fresh.sort(function (a, b) { return b.a - a.a; });
        if (fresh.length) html += shelf(t('hr_new'), '', '<div class="row">' + fresh.slice(0, 30).map(function (f) {
          return posterCard(f.x, f.t, { sub: f.t === 'series' ? t('new_eps') : t('new_film') });
        }).join('') + '</div>', fresh.length >= 30 ? '30+' : fresh.length);
      }
      var chans = (data().chans || []).filter(function (c) { return !isKids() || c.kd; });
      if (chans.length && hasVod && !hoff.mine) html += shelf(t('ch_mine'), '', '<div class="row ch" data-chans>' + chans.map(function (c, i) {
        return '<div class="chn fx" tabindex="0" data-i="' + i + '" style="--h:' + hue(c.n) + '"><span class="chn-i">' + icon('live') + '</span><b>' + esc(c.n) + '</b><small>' + esc(chanDesc(c) || t('ch_any')) + '</small>' +
          '<button class="chn-x" data-del="' + i + '" aria-label="' + esc(t('remove')) + '">' + icon('close') + '</button></div>';
      }).join('') + '</div>');
      if (sport && live.length) html += shelf(t('sport_now'), '#/live', '<div class="row ch" data-live>' + live.map(channelCard).join('') + '</div>');
      if (movies.length && !hoff.movies) html += shelf(t('latest_movies'), '#/movies', '<div class="row">' + movies.slice(0, 30).map(function (x) { return posterCard(x, 'vod'); }).join('') + '</div>', r[0].total);
      if (series.length && !hoff.series) html += shelf(t('latest_series'), '#/series', '<div class="row">' + series.slice(0, 24).map(function (x) { return posterCard(x, 'series'); }).join('') + '</div>', r[1].total);
      if (live.length && !sport && !hoff.live) html += shelf(t('channels'), '#/live', '<div class="row ch" data-live>' + live.map(channelCard).join('') + '</div>', r[2].total);
      shelves.insertAdjacentHTML('beforeend', html);
      homeCatRows(shelves);
      if (!isKids()) { shelves.insertAdjacentHTML('beforeend', '<div class="home-tune"><button class="btn btn-g btn-sm fx" data-hm>' + icon('sliders') + '<span>' + esc(t('hr_title')) + '</span></button></div>'); $('[data-hm]', shelves).onclick = homeManage; }
      $$('[data-live] .chc').forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: live[i].id, title: live[i].n, poster: live[i].i, list: live, index: i }); }; });
      $$('[data-chans] .chn').forEach(function (b) {
        var c = chans[+b.getAttribute('data-i')];
        b.onclick = function (e) {
          if (e.target.closest('[data-del]')) { var d = data(); d.chans = (d.chans || []).filter(function (x) { return x.id !== c.id; }); saveData(d); b.parentNode.removeChild(b); toast(t('removed')); return; }
          playChan(c);
        };
        b.onkeydown = function (e) { if (e.key === 'Enter') playChan(c); };
      });
      hydrate(view);
    });
  };
  function shelf(title, href, inner, count) {
    return '<section class="shelf"><div class="shelf-h"><h2>' + esc(title) + '</h2>' + (count ? '<span class="count">' + count + '</span>' : '') +
      (href ? '<a class="more fx" href="' + href + '">' + esc(t('more')) + icon('fwd') + '</a>' : '') + '</div>' + inner + '</section>';
  }

  /* home hero: one featured title at a time (poster + facts + play), a strip of the others below.
     Flat and light: no 3D, no blur. Rotates every 8 s unless the viewer is pointing at it,
     focused in it, or asked for calm/TV mode. */
  function coverStage(items, live) {
    var strip = $('#stage'), meta = $('#meta'), bg = $('#hbg'), po = $('#hpo'), hero = $('#hero');
    if (!items.length) { meta.innerHTML = '<p class="empty">' + esc(t('empty')) + '</p>'; return; }
    var idx = 0, timer = null, hold = false;
    strip.innerHTML = items.map(function (o, i) {
      return '<button class="hs fx" data-i="' + i + '" aria-label="' + esc(o.it.n) + '" style="--h:' + hue(o.it.n) + '">' +
        (o.it.i ? '<img data-src="' + esc(o.it.i) + '" alt="">' : '<span>' + esc(initials(o.it.n)) + '</span>') + '</button>';
    }).join('');
    hydrate(strip);
    function show() {
      var o = items[idx], it = o.it;
      var kick = o.t === 'vod' ? t('movies') : o.t === 'series' ? t('series') : t('live');
      var facts = [];
      if (it.r) facts.push('<span class="rt">' + icon('star') + Number(it.r > 10 ? it.r / 10 : it.r).toFixed(1) + '</span>');
      if (it.y) facts.push('<span>' + esc(it.y) + '</span>');
      var np = nameParts(it.n); if (!it.y && np.y) facts.push('<span>' + esc(np.y) + '</span>');
      meta.innerHTML = '<div class="swap"><div class="kicker">' + esc(kick) + '</div><h1>' + esc(np.t) + '</h1><div class="facts">' + (np.tag ? '<span class="ntag">' + esc(np.tag) + '</span>' : '') + facts.join('') + '</div><p class="hplot" id="hplot"></p>' +
        '<div class="btns"><button class="btn btn-p fx" data-play>' + icon('play') + esc(t('play')) + '</button>' +
        (o.t !== 'live' ? '<a class="btn btn-g fx" href="' + (o.t === 'vod' ? '#/movie/' : '#/show/') + esc(it.id) + '">' + esc(t('details')) + '</a>' : '') + '</div></div>';
      $('[data-play]', meta).onclick = function () { open(true); };
      po.innerHTML = it.i ? '<img src="' + esc(it.i) + '" alt="" class="swap">' : '<div class="ph swap" style="--h:' + hue(it.n) + '">' + esc(it.n) + '</div>';
      bg.className = 'hero-bg pb'; hero.classList.remove('has-bk');
      bg.innerHTML = it.i ? '<img src="' + esc(it.i) + '" alt="">' : '';
      hydrate(po); hydrate(bg);
      var my = idx;
      if (o.t !== 'live' && !S.set.tv) cachedApi((o.t === 'vod' ? '/api/vod?id=' : '/api/series?id=') + encodeURIComponent(it.id), 1800000).then(function (m) {
        if (my !== idx || route.name !== 'home' || !m) return;
        var p = $('#hplot'); if (p && m.plot) { p.textContent = m.plot; p.classList.add('in'); }
        if (m.back) { var im = new Image(); im.onload = function () { if (my !== idx) return; bg.className = 'hero-bg bk'; bg.innerHTML = ''; im.alt = ''; bg.appendChild(im); hero.classList.add('has-bk'); }; im.src = m.back; }
      }).catch(function () {});
      var dots = $('#hdots'); if (dots) dots.innerHTML = items.map(function (x, i) { return '<i' + (i === idx ? ' class="on"' : '') + '></i>'; }).join('');
      $$('.hs', strip).forEach(function (b, i) { b.classList.toggle('on', i === idx); });
      var on = $('.hs.on', strip);
      if (on && strip.scrollWidth > strip.clientWidth) { var x = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2; if (strip.scrollTo) strip.scrollTo({ left: x, behavior: 'smooth' }); else strip.scrollLeft = x; }
    }
    function open(play) {
      var o = items[idx], it = o.it;
      if (o.t === 'live') return playItem({ type: 'live', id: it.id, title: it.n, poster: it.i, list: live, index: Math.max(0, live.indexOf(it)) });
      if (o.t === 'series') return go('#/show/' + it.id);
      if (play) return playItem({ type: 'vod', id: it.id, x: it.x, title: it.n, poster: it.i });
      go('#/movie/' + it.id);
    }
    function to(n) { idx = (n + items.length) % items.length; show(); }
    function tick() {
      clearTimeout(timer);
      if (S.set.calm || S.set.tv || items.length < 2) return;
      timer = setTimeout(function () {
        if (route.name !== 'home' || !document.body.contains(hero)) return;
        if (!hold && !document.hidden) to(idx + 1);
        tick();
      }, 8000);
    }
    $$('.hs', strip).forEach(function (b, i) {
      b.addEventListener('click', function () { if (i === idx) open(false); else { to(i); tick(); } });
      b.addEventListener('focus', function () { if (i !== idx) to(i); });
    });
    hero.addEventListener('mouseenter', function () { hold = true; });
    hero.addEventListener('mouseleave', function () { hold = false; });
    hero.addEventListener('focusin', function () { hold = true; });
    hero.addEventListener('focusout', function () { hold = false; });
    show(); tick();
  }


  /* ═════════ MOVIES / SERIES catalog ═════════ */
  /* the number of categories, at the top of the list (and in the phone's picker) */
  function catCount(n, total) {
    var type = route.name === 'movies' ? 'vod' : route.name === 'series' ? 'series' : 'live';
    var lbl = total > n ? t('cm_shown', { a: n, b: total }) : String(n);
    var btn = isKids() ? '' : '<a class="cm-open cm-map fx" href="#/map/' + type + '" aria-label="' + esc(t('map_btn')) + '" title="' + esc(t('map_btn')) + '">' + icon('globe') + '</a><button class="cm-open fx" data-cm aria-label="' + esc(t('cm_btn')) + '" title="' + esc(t('cm_btn')) + '">' + icon('sliders') + '</button>';
    var h = $('#cats h3'); if (h) h.innerHTML = '<span>' + esc(t('categories')) + '</span><span class="ccount" title="' + esc(t('cat_n', { n: lbl })) + '">' + esc(lbl) + '</span>' + btn;
    setTimeout(function () {
      var o = $('#catsel option'); if (o) o.textContent = t('all') + ' — ' + t('cat_n', { n: lbl });
      var cs = $('#catsel'); if (cs && btn && !$('[data-cm]', cs)) cs.insertAdjacentHTML('beforeend', btn);
      $$('[data-cm]').forEach(function (b) { b.onclick = function (e) { e.preventDefault(); catManage(type); }; });
    }, 0);
  }
  /* ═════════ categories by country: the name says the country ═════════ */
  var GEO = (function () {
    var W = {
      SA: 'saudi|ksa(?![a-z])|السعودية|سعودي', AE: 'emirates|uae(?![a-z])|dubai|abu dhabi|الإمارات|الامارات|اماراتي|إماراتي', QA: 'qatar|قطر|قطري', KW: 'kuwait|الكويت|كويتي', BH: 'bahrain|البحرين|بحريني', OM: 'oman|سلطنة عمان|عماني',
      YE: 'yemen|اليمن|يمني', IQ: 'iraq|العراق|عراقي|عراقية|kurd|kurdistan|كوردستان|كردستان|كوردي|كردي', SY: 'syria|سوريا|سوري|سورية', LB: 'lebanon|liban|لبنان|لبناني|لبنانية', JO: 'jordan|الأردن|الاردن|أردني|اردني',
      PS: 'palestin|فلسطين|فلسطيني', EG: 'egypt|egypte|مصر|مصري|مصرية', SD: 'sudan|السودان|سوداني', LY: 'libya|libye|ليبيا|ليبي', TN: 'tunisia|tunisie|تونس|تونسي|تونسية', DZ: 'algeria|algerie|algérie|الجزائر|جزائري|جزائرية',
      MA: 'morocco|maroc|المغرب|مغربي|مغربية', MR: 'mauritania|mauritanie|موريتانيا|موريتاني', SO: 'somali|الصومال|صومالي', DJ: 'djibouti|جيبوتي', KM: 'comoros|جزر القمر',
      TR: 'turkey|turkish|turkiye|türkiye|türk(?![a-z])|turk(?![a-z])|تركيا|تركي|تركية', IR: 'iran|persian|farsi|ایران|إيران|ايران|ايراني|إيراني|فارسي', AF: 'afghan|افغانستان|أفغانستان', PK: 'pakistan|urdu|باكستان|باكستاني',
      IN: 'india|indian|hindi|bollywood|tamil|telugu|malayalam|punjabi|الهند|هندي|هندية', BD: 'bangla', LK: 'sri lanka', NP: 'nepal', KR: 'korea|korean|k-drama|كوري|كورية|كوريا', JP: 'japan|japanese|ياباني|يابانية|اليابان',
      CN: 'china|chinese|صيني|صينية|الصين', PH: 'philippin|filipino|pinoy', TH: 'thai', VN: 'vietnam', ID: 'indonesia', MY: 'malaysia', AZ: 'azerbaijan|azeri', AM: 'armenia', GE: 'georgia',
      GB: 'uk(?![a-z])|united kingdom|british|britain|england|english premier|scotland|scottish|wales|cymru|بريطاني|بريطانية|بريطانيا', IE: 'ireland|irish', FR: 'france|french|français|francais|فرنسا|فرنسي|فرنسية',
      DE: 'germany|german|deutsch|deutschland|ألماني|ألمانيا|المانيا', IT: 'italy|italian|italia|ايطالي|إيطالي|إيطاليا', ES: 'spain|spanish|españa|espana|اسباني|إسباني|إسبانيا|اسبانيا', PT: 'portugal|portuguese|البرتغال',
      NL: 'netherlands|dutch|holland|nederland', BE: 'belgium|belgique|belgie', CH: 'switzerland|swiss|suisse|schweiz', AT: 'austria|österreich', SE: 'sweden|swedish|sverige', NO: 'norway|norwegian|norge', DK: 'denmark|danish|danmark',
      FI: 'finland|suomi', PL: 'poland|polish|polska', RO: 'romania|romanian', GR: 'greece|greek|ellada', AL: 'albania|albanian|shqip', RS: 'serbia|srbija', HR: 'croatia|hrvatska', BA: 'bosnia', BG: 'bulgaria', HU: 'hungary|magyar',
      CZ: 'czech|cesko', SK: 'slovakia', UA: 'ukrain', RU: 'russia|russian|россия|روسيا|روسي', CY: 'cyprus', MT: 'malta',
      US: 'usa(?![a-z])|united states|american|amerika|أمريكا|امريكي|أمريكي', CA: 'canada|canadian|québec|quebec', MX: 'mexico|méxico|mexican', BR: 'brazil|brasil|brazilian', AR: 'argentin', CO: 'colombia', CL: 'chile', PE: 'peru', VE: 'venezuela',
      NG: 'nigeria|nollywood', GH: 'ghana', KE: 'kenya', ET: 'ethiopia|amharic', ZA: 'south africa', SN: 'senegal', CM: 'cameroon', CI: 'ivoire|ivory coast', AU: 'australia|aussie', NZ: 'new zealand'
    };
    var CODE = {}; Object.keys(W).forEach(function (k) { CODE[k] = k; }); CODE.UK = 'GB';
    var RG = { arab: 'SA AE QA KW BH OM YE IQ SY LB JO PS EG SD LY TN DZ MA MR SO DJ KM', eu: 'GB IE FR DE IT ES PT NL BE CH AT SE NO DK FI PL RO GR AL RS HR BA BG HU CZ SK UA CY MT LU SI EE LV LT IS MD MK ME XK BY',
      asia: 'TR IR AF PK IN BD LK NP KR JP CN PH TH VN ID MY AZ AM GE KZ UZ KH LA MM MN TW SG HK', af: 'NG GH KE ET ZA SN CM CI UG TZ RW AO ZM ZW MZ MG ML NE TD BF', am: 'US CA MX BR AR CO CL PE VE EC BO PY UY CU DO HT JM GT HN SV NI CR PA PR TT' };
    var REGW = { eu: /(^|[^a-z])(eu|europe|european|أوروبا|اوروبي)([^a-z]|$)/i, asia: /(^|[^a-z])(asia|asian|آسيا|أسيوي|اسيوي|أسيوية|اسيوية)([^a-z]|$)/i,
      af: /(^|[^a-z])(africa|african|افريقيا|أفريقيا|افريقي)([^a-z]|$)/i, am: /(^|[^a-z])(latin|latino|latam|hispan|americas)([^a-z]|$)/i, arab: /(^|[^a-z])(ar|arab|arabic|عربي|عربية|العربية|الخليج|خليجي|khaleeji)([^a-z]|$)/i };
    var RX = {}; Object.keys(W).forEach(function (k) { RX[k] = new RegExp('(^|[^a-z\u00C0-\u024F])(' + W[k] + ')', 'i'); });
    function of(name) {
      var s = String(name || ''), low = s.toLowerCase();
      /* a flag emoji is the plainest country mark */
      var fl = s.match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/);
      if (fl) { var cc = String.fromCharCode(fl[0].charCodeAt(1) - 0xDDE6 + 65, fl[0].charCodeAt(3) - 0xDDE6 + 65); if (W[cc]) return { cc: cc }; }
      var best = null, at = 1e9;
      Object.keys(RX).forEach(function (k) { var m = RX[k].exec(low); if (m && m.index < at) { at = m.index; best = k; } });
      if (best) return { cc: best };
      for (var r0 in REGW) if (r0 !== 'arab' && REGW[r0].test(low)) return { rg: r0 };
      /* a two-letter code before the name: "FR | ...", "[TR] ...", "|DE| ...", "UK: ..." */
      var p = s.match(/^\W*([A-Za-z]{2})\s*(?:[|:\]\-–»➤]|\s{2})/);
      if (p) { var c2 = p[1].toUpperCase(); if (c2 !== 'AR' && c2 !== 'EN' && c2 !== 'EU' && CODE[c2]) return { cc: CODE[c2] }; }
      for (var r in REGW) if (REGW[r].test(low)) return { rg: r };
      return null;
    }
    function rgOf(cc) { for (var r in RG) if ((' ' + RG[r] + ' ').indexOf(' ' + cc + ' ') >= 0) return r; return ''; }
    var dn = null; try { dn = new Intl.DisplayNames([I18N.lang], { type: 'region' }); } catch (e) {}
    function nameOf(cc, fb) { try { if (dn) return dn.of(cc); } catch (e) {} return fb || cc; }
    return { of: of, rg: RG, rgOf: rgOf, name: nameOf };
  })();
  function loadWorld() {
    if (window.ShoofWorld) return Promise.resolve(window.ShoofWorld);
    return new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/js/world.js?v=1'; s.onload = function () { ok(window.ShoofWorld); }; s.onerror = no; document.head.appendChild(s); });
  }
  VIEWS.map = function (type) {
    type = type === 'vod' || type === 'series' ? type : 'live';
    var base = type === 'live' ? '#/live/' : type === 'vod' ? '#/movies/' : '#/series/';
    var RGS = ['arab', 'eu', 'asia', 'af', 'am'];
    view.innerHTML = '<div class="page geo2"><div class="geo-h"><div><span class="cat-kick">' + icon('globe') + '<span>' + esc(t('map_btn')) + '</span></span><h1>' + esc(t('map_t')) + '</h1><p class="pf-sub">' + esc(t('map_s2')) + '</p></div>' +
      '<div class="seg geo-seg">' + [['live', t('live')], ['vod', t('movies')], ['series', t('series')]].map(function (x) { return '<a class="fx' + (x[0] === type ? ' on' : '') + '" href="#/map/' + x[0] + '">' + esc(x[1]) + '</a>'; }).join('') + '</div></div>' +
      '<div class="geo-find"><span>' + icon('search') + '</span><input class="fx" id="geoq" type="search" spellcheck="false" placeholder="' + esc(t('map_find')) + '"></div>' +
      '<div id="geobody"><div class="spin" style="margin:80px auto"></div></div></div>';
    return Promise.all([cachedApi('/api/cats?type=' + type, 600000), lockedCats(type), loadWorld().catch(function () { return { c: {}, dots: {} }; })]).then(function (r) {
      if (route.name !== 'map') return;
      var locked = r[1], Wd = r[2];
      var cats = arrange(type, (r[0].items || []).filter(function (c) { return locked[c.id] !== 'h' && !(isKids() && locked[c.id]); }));
      var by = {}, rgx = {}, none = [];
      cats.forEach(function (c) { var g = GEO.of(c.name); if (g && g.cc) (by[g.cc] = by[g.cc] || []).push(c); else if (g && g.rg) (rgx[g.rg] = rgx[g.rg] || []).push(c); else none.push(c); });
      var nm = function (cc) { return GEO.name(cc, (Wd.c[cc] || Wd.dots[cc] || {}).n); };
      function shape(cc) {
        var c = Wd.c[cc];
        if (!c) return '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="3.2"></circle></svg>';
        var bb = c.b, w = bb[2] - bb[0], h = bb[3] - bb[1], m = Math.max(w, h) * .08;
        if (w > 400) return '<span class="geo-cc2">' + esc(cc) + '</span>';   // wraps the world edge: just the letters
        return '<svg viewBox="' + [bb[0] - m, bb[1] - m, w + m * 2, h + m * 2].map(function (v) { return v.toFixed(1); }).join(' ') + '"><path d="' + c.d + '"></path></svg>';
      }
      function tile(cc) { return '<button class="geo-t fx" data-cc="' + cc + '" data-q="' + esc((nm(cc) + ' ' + cc + ' ' + ((Wd.c[cc] || Wd.dots[cc] || {}).n || '')).toLowerCase()) + '"><span class="geo-sh">' + shape(cc) + '</span><b>' + esc(nm(cc)) + '</b><small>' + esc(t('map_cats', { n: by[cc].length })) + '</small></button>'; }
      function genTile(g) { return '<button class="geo-t gen fx" data-rg="' + g + '" data-q="' + esc(t('map_gen').toLowerCase()) + '"><span class="geo-sh">' + icon('grid') + '</span><b>' + esc(t('map_gen')) + '</b><small>' + esc(t('map_cats', { n: rgx[g].length })) + '</small></button>'; }
      var html = '';
      RGS.forEach(function (g) {
        var ccs = Object.keys(by).filter(function (cc) { return GEO.rgOf(cc) === g; }).sort(function (x, y) { return by[y].length - by[x].length || nm(x).localeCompare(nm(y)); });
        if (!ccs.length && !rgx[g]) return;
        html += '<section class="geo-sec"><h2>' + esc(t('rg_' + g)) + '</h2><div class="geo-g">' + ccs.map(tile).join('') + (rgx[g] ? genTile(g) : '') + '</div></section>';
      });
      var other = Object.keys(by).filter(function (cc) { return !GEO.rgOf(cc); });
      if (other.length) html += '<section class="geo-sec"><h2>' + esc(t('map_list')) + '</h2><div class="geo-g">' + other.map(tile).join('') + '</div></section>';
      if (none.length) html += '<section class="geo-sec geo-none"><details><summary><h2>' + esc(t('rg_none')) + '</h2><span>' + none.length + '</span></summary><div class="geo-cl">' +
        none.map(function (c) { return '<a class="geo-cat fx" href="' + base + encodeURIComponent(c.id) + '"><span>' + esc(nameParts(c.name).t) + '</span>' + (locked[c.id] ? icon('lock') : '') + '</a>'; }).join('') + '</div></details></section>';
      if (!Object.keys(by).length && !Object.keys(rgx).length) html = '<p class="geo-e">' + esc(t('map_none')) + '</p>' + html;
      $('#geobody').innerHTML = html + '<p class="geo-e" id="geonone" hidden>' + esc(t('map_nores')) + '</p>';
      function sheet(title, list, cc) {
        var sh = document.createElement('div'); sh.className = 'gsheet geo-sheet'; sh.setAttribute('role', 'dialog');
        sh.innerHTML = '<div class="gsheet-in"><div class="geo-sh-h">' + (cc ? '<span class="geo-sh">' + shape(cc) + '</span>' : '') + '<div><b></b><small>' + esc(t('map_cats', { n: list.length })) + '</small></div><button class="ib fx" aria-label="' + esc(t('close')) + '">' + icon('close') + '</button></div><div class="geo-cl">' +
          list.map(function (c) { var np = nameParts(c.name); return '<a class="geo-cat fx" href="' + base + encodeURIComponent(c.id) + '"><span>' + esc(np.t) + '</span>' + (np.tag ? '<em class="ntag">' + esc(np.tag) + '</em>' : '') + (locked[c.id] ? icon('lock') : icon(document.documentElement.dir === 'rtl' ? 'chl' : 'chr')) + '</a>'; }).join('') + '</div></div>';
        $('b', sh).textContent = title;
        document.body.appendChild(sh);
        var back = document.activeElement;
        function shut() { if (sh.parentNode) sh.parentNode.removeChild(sh); window.removeEventListener('hashchange', shut); if (back && back.focus && document.body.contains(back)) back.focus(); }
        sh.onclick = function (e) { if (e.target === sh) shut(); };
        $('.geo-sh-h .ib', sh).onclick = shut;
        sh.addEventListener('keydown', function (e) { if (e.key === 'Escape' || e.key === 'Backspace' || e.keyCode === 461) { e.preventDefault(); shut(); } });
        window.addEventListener('hashchange', shut);
        var f0 = $('.geo-cat', sh); if (f0) f0.focus();
      }
      $$('#geobody .geo-t').forEach(function (b) {
        b.onclick = function () {
          var cc = b.getAttribute('data-cc'), g = b.getAttribute('data-rg');
          var list = cc ? by[cc] : rgx[g];
          if (list.length === 1 && !locked[list[0].id]) { go(base + encodeURIComponent(list[0].id)); return; }
          sheet(cc ? nm(cc) : t('rg_' + g) + ' · ' + t('map_gen'), list, cc);
        };
      });
      $('#geoq').oninput = function () {
        var q = this.value.trim().toLowerCase(), any = false;
        $$('#geobody .geo-sec').forEach(function (sec) {
          var n = 0; $$('.geo-t', sec).forEach(function (b) { var ok = !q || b.getAttribute('data-q').indexOf(q) >= 0; b.hidden = !ok; if (ok) n++; });
          sec.hidden = !!q && (!n || sec.classList.contains('geo-none')); if (!sec.hidden) any = true;
        });
        $('#geonone').hidden = !q || any;
      };
    });
  };
  var HOME_MAX = 8;
  function homeCount() { return ['vod', 'series', 'live'].reduce(function (n, ty) { return n + catPref(ty).home.length; }, 0); }
  /* pin / hide / home, one row per category; works with a remote (plain buttons, no dragging) */
  function catManage(type) {
    if (isKids()) return;
    cachedApi('/api/cats?type=' + type, 600000).then(function (j) {
      var all = j.items || [], c = catPref(type), q = '', dirty = false;
      var m = document.createElement('div'); m.className = 'modal cm';
      m.innerHTML = '<div class="box" role="dialog" aria-modal="true"><div class="cm-h"><h3>' + esc(t('cm_btn')) + '</h3><span class="ccount" id="cmn"></span></div>' +
        '<p class="cm-tip">' + esc(t('cm_tip')) + '</p><input class="cat-find fx" type="search" placeholder="' + esc(t('find_cat')) + '" spellcheck="false">' +
        '<div class="cm-l" id="cml"></div><div class="btns"><button class="btn btn-p btn-sm fx" data-done>' + esc(t('cm_done')) + '</button><button class="btn btn-g btn-sm fx" data-reset>' + esc(t('cm_reset')) + '</button></div></div>';
      document.body.appendChild(m);
      function order() {
        var pos = {}; c.p.forEach(function (id, i) { pos[id] = i + 1; });
        return all.filter(function (x) { return pos[x.id]; }).sort(function (a, b) { return pos[a.id] - pos[b.id]; }).concat(all.filter(function (x) { return !pos[x.id]; }));
      }
      function b(k, on, ic, l) { return '<button class="cm-b fx' + (on ? ' on' : '') + '" data-k="' + k + '" aria-pressed="' + on + '" title="' + esc(l) + '" aria-label="' + esc(l) + '">' + icon(ic) + '</button>'; }
      function draw() {
        var hid = Object.keys(c.h).filter(function (k) { return c.h[k]; }).length;
        $('#cmn', m).textContent = t('cm_shown', { a: all.length - hid, b: all.length }) + (hid ? ' · ' + t('cm_hidden_n', { n: hid }) : '');
        var fq = q.toLowerCase();
        $('#cml', m).innerHTML = order().filter(function (x) { return !fq || x.name.toLowerCase().indexOf(fq) >= 0; }).slice(0, 400).map(function (x) {
          var pin = c.p.indexOf(x.id) >= 0, hd = !!c.h[x.id], hm = c.home.indexOf(x.id) >= 0;
          return '<div class="cm-r' + (hd ? ' hid' : '') + (pin ? ' pin' : '') + '" data-id="' + esc(x.id) + '"><span class="cm-n">' + esc(x.name) + '</span>' +
            b('p', pin, 'up', t(pin ? 'cm_unpin' : 'cm_pin')) + b('m', hm, 'home', t(hm ? 'cm_unhome' : 'cm_home')) + b('h', !hd, hd ? 'eyex' : 'eye', t(hd ? 'cm_show' : 'cm_hide')) + '</div>';
        }).join('');
      }
      $('#cml', m).addEventListener('click', function (e) {
        var bt = e.target.closest('[data-k]'); if (!bt) return;
        var id = bt.closest('[data-id]').getAttribute('data-id'), k = bt.getAttribute('data-k');
        if (k === 'p') { var i = c.p.indexOf(id); if (i >= 0) c.p.splice(i, 1); else { c.p.push(id); delete c.h[id]; } }
        if (k === 'h') { if (c.h[id]) delete c.h[id]; else { c.h[id] = 1; c.p = c.p.filter(function (x) { return x !== id; }); c.home = c.home.filter(function (x) { return x !== id; }); } }
        if (k === 'm') {
          var h = c.home.indexOf(id);
          if (h >= 0) c.home.splice(h, 1);
          else if (homeCount() >= HOME_MAX) { toast(t('cm_home_max', { n: HOME_MAX })); return; }
          else { c.home.push(id); delete c.h[id]; }
        }
        saveCatPref(type, c); dirty = true; draw();
        var again = $('[data-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"] [data-k="' + k + '"]', m); if (again) again.focus();
      });
      $('.cat-find', m).oninput = function () { q = this.value.trim(); draw(); };
      function close() { m.remove(); if (dirty) render(); }
      $('[data-done]', m).onclick = close;
      $('[data-reset]', m).onclick = function () { c = { h: {}, p: [], home: c.home }; saveCatPref(type, c); dirty = true; draw(); };
      m.addEventListener('click', function (e) { if (e.target === m) close(); });
      m.addEventListener('keydown', function (e) { if (e.key === 'Escape' || e.key === 'Backspace' && e.target.tagName !== 'INPUT') { e.preventDefault(); close(); } });
      draw();
      var f = $('.cm-r [data-k]', m) || $('[data-done]', m); if (f) f.focus();
    });
  }
  /* home rows the viewer turned off, and the categories they put there */
  var HOME_ROWS = [['cont', 'continue_watching'], ['recent', 'recently'], ['mine', 'ch_mine'], ['new', 'hr_new'], ['movies', 'latest_movies'], ['series', 'latest_series'], ['live', 'channels']];
  function homeOff() { var d = data(); return (d.hr && d.hr.off) || {}; }
  function homeCatRows(box) {
    if (isKids()) return;
    var rows = [];
    ['vod', 'series', 'live'].forEach(function (ty) { var cp = catPref(ty); cp.home.concat(cp.fav.filter(function (id) { return cp.home.indexOf(id) < 0; })).forEach(function (id) { rows.push({ t: ty, id: id }); }); });
    var fl = favCh(); if (fl.length) rows.unshift({ t: 'live', id: '~fav' });
    rows.forEach(function (rw, k) {
      var href = (rw.t === 'vod' ? '#/movies/' : rw.t === 'series' ? '#/series/' : '#/live/') + encodeURIComponent(rw.id);
      box.insertAdjacentHTML('beforeend', '<section class="shelf hc" data-hc="' + k + '"><div class="shelf-h"><h2></h2><a class="more fx" href="' + href + '">' + esc(t('more')) + icon('fwd') + '</a></div><div class="row' + (rw.t === 'live' ? ' ch' : '') + '"><div class="spin" style="margin:30px auto"></div></div></section>');
    });
    function load(sec) {
      var rw = rows[+sec.getAttribute('data-hc')];
      Promise.all([cachedApi('/api/cats?type=' + rw.t, 600000), lockedCats(rw.t), rw.id === '~fav' ? Promise.resolve({ items: favCh() }) : cachedApi('/api/items?type=' + rw.t + '&cat=' + encodeURIComponent(rw.id) + '&lim=24', 300000)]).then(function (r) {
        var cat = rw.id === '~fav' ? { id: '~fav', name: t('fav_ch') } : (r[0].items || []).filter(function (x) { return x.id === rw.id; })[0];
        if (!cat || r[1][rw.id] === 1 && !S.unlocked[rw.t + rw.id] || !document.body.contains(sec)) { sec.remove(); return; }
        $('h2', sec).textContent = nameParts(cat.name).t;
        var items = r[2].items || [], row = $('.row', sec);
        if (!items.length) { sec.remove(); return; }
        row.innerHTML = rw.t === 'live' ? items.map(channelCard).join('') : items.map(function (x) { return posterCard(x, rw.t); }).join('');
        if (rw.t === 'live') $$('.chc', row).forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: items[i].id, title: items[i].n, poster: items[i].i, list: items, index: i }); }; });
        hydrate(sec);
      }, function () { sec.remove(); });
    }
    var secs = $$('[data-hc]', box);
    if (window.IntersectionObserver) {
      var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); load(e.target); } }); }, { rootMargin: '300px' });
      secs.forEach(function (s) { io.observe(s); });
    } else secs.forEach(load);
  }
  function homeManage() {
    var d = data(), off = (d.hr && d.hr.off) || {}, dirty = false;
    var m = document.createElement('div'); m.className = 'modal cm';
    function draw() {
      var cats = [];
      ['vod', 'series', 'live'].forEach(function (ty) { catPref(ty).home.forEach(function (id) { cats.push({ t: ty, id: id }); }); });
      m.innerHTML = '<div class="box" role="dialog" aria-modal="true"><div class="cm-h"><h3>' + esc(t('hr_title')) + '</h3></div><p class="cm-tip">' + esc(t('hr_tip')) + '</p><div class="cm-l">' +
        HOME_ROWS.map(function (r) { return '<div class="cm-r"><span class="cm-n">' + esc(t(r[1])) + '</span><button class="switch fx' + (off[r[0]] ? '' : ' on') + '" role="switch" aria-checked="' + !off[r[0]] + '" data-row="' + r[0] + '" aria-label="' + esc(t(r[1])) + '"></button></div>'; }).join('') +
        '<h4 class="cm-sub">' + esc(t('hr_cats')) + '</h4>' + (cats.length ? cats.map(function (c, i) {
          return '<div class="cm-r" data-i="' + i + '"><span class="cm-n" data-nm="' + c.t + '|' + esc(c.id) + '">…</span><button class="cm-b fx" data-rm="' + i + '" aria-label="' + esc(t('cm_unhome')) + '" title="' + esc(t('cm_unhome')) + '">' + icon('close') + '</button></div>';
        }).join('') : '<p class="cm-tip">' + esc(t('hr_cats_none')) + '</p>') +
        '</div><div class="btns"><button class="btn btn-p btn-sm fx" data-done>' + esc(t('cm_done')) + '</button></div></div>';
      $$('[data-row]', m).forEach(function (b) { b.onclick = function () { var k = b.getAttribute('data-row'); if (off[k]) delete off[k]; else off[k] = 1; var dd = data(); dd.hr = { off: off }; saveData(dd); dirty = true; draw(); var a = $('[data-row="' + k + '"]', m); if (a) a.focus(); }; });
      $$('[data-rm]', m).forEach(function (b) { b.onclick = function () { var c = cats[+b.getAttribute('data-rm')], p = catPref(c.t); p.home = p.home.filter(function (x) { return x !== c.id; }); saveCatPref(c.t, p); dirty = true; draw(); }; });
      $$('[data-nm]', m).forEach(function (s) {
        var v = s.getAttribute('data-nm').split('|'), ty = v[0], id = v.slice(1).join('|');
        cachedApi('/api/cats?type=' + ty, 600000).then(function (j) { var c = (j.items || []).filter(function (x) { return x.id === id; })[0]; s.textContent = (c ? c.name : id) + ' · ' + t(ty === 'vod' ? 'movies' : ty === 'series' ? 'series' : 'live'); });
      });
      $('[data-done]', m).onclick = close;
    }
    function close() { m.remove(); if (dirty) render(); }
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    m.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    document.body.appendChild(m); draw();
    var f = $('[data-row]', m); if (f) f.focus();
  }
  function catalog(type, catId) {
    var isVod = type === 'vod';
    var base = isVod ? '#/movies/' : '#/series/';
    view.innerHTML = '<div class="cat-layout"><aside class="cats" id="cats"><h3>' + esc(t('categories')) + '</h3></aside><section><div class="cat-select" id="catsel"></div><div class="cat-head"><span class="cat-kick">' + icon(isVod ? 'film' : 'series') + '<span>' + esc(isVod ? t('movies') : t('series')) + '</span></span><h1 id="ch1">' + esc(isVod ? t('movies') : t('series')) + '</h1><span class="count" id="cnt"></span><button class="btn btn-g fx flt-btn" id="fltb" aria-expanded="false">' + icon('filter') + '<span>' + esc(t('flt')) + '</span><i class="flt-dot" hidden></i></button></div><div class="flt" id="flt" hidden></div><div class="grid" id="grid">' + skeletons(18) + '</div><div class="more-btn" id="morebox"></div></section></div>';
    return Promise.all([cachedApi('/api/cats?type=' + type, 600000), lockedCats(type)]).then(function (r) {
      var cats = r[0].items || [], locked = r[1];
      var active = catId || '', total = cats.length;
      if (isKids()) { cats = cats.filter(function (c) { return !locked[c.id]; }); if (!active) active = kidsPick(cats); }
      cats = arrange(type, cats);
      var sideHtml = (isKids() ? '' : '<a class="fx' + (!active ? ' on' : '') + '" href="' + base + '">' + esc(t('all')) + '</a>') + railHtml(type, cats, active, base, locked);
      $('#cats').insertAdjacentHTML('beforeend', sideHtml); catFilter(cats.length); catCount(cats.length, total);
      $('#catsel').innerHTML = '<select class="fx"><option value="">' + esc(t('all')) + '</option>' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>';
      $('#catsel select').onchange = function () { go(base + encodeURIComponent(this.value)); };
      var cur = null; cats.forEach(function (c) { if (c.id === active) cur = c; });
      if (cur) $('#ch1').textContent = nameParts(cur.name).t;
      var on = $('#cats a.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'center' });
      $$('#cats a[data-c]').forEach(function (a) {
        var id = a.getAttribute('data-c');
        if (locked[id] && !S.unlocked[type + id]) a.addEventListener('click', function (e) { e.preventDefault(); askPin(function () { S.unlocked[type + id] = 1; go(a.getAttribute('href')); }); });
      });
      if (active && locked[active] === 1 && !S.unlocked[type + active]) { lockedCard($('#grid'), type + active); return; }
      var off = 0, LIM = 90, F = fltLoad(type), reqN = 0, extra = 0;
      var hidAll = !active && Object.keys(locked).some(function (k) { return locked[k] === 'h'; });
      fltPanel(type, F, function () { off = 0; $('#grid').innerHTML = skeletons(12); page(); });
      if (isVod && S.kind !== 'm3u' && $('#fltb') && !$('#mkchan')) {
        $('#fltb').insertAdjacentHTML('beforebegin', '<button class="btn btn-g btn-sm fx" id="mkchan">' + icon('live') + '<span>' + esc(t('ch_make')) + '</span></button>');
        $('#mkchan').onclick = function () { makeChan(active, cur ? cur.name : '', F); };
      }
      function page() {
        var my = ++reqN;
        return api('/api/items?type=' + type + '&cat=' + encodeURIComponent(active) + '&off=' + off + '&lim=' + LIM + '&sort=' + F.sort + (F.yr ? '&yr=' + F.yr : '') + (F.minr ? '&minr=' + F.minr : '')).then(function (j) {
          if (my !== reqN) return;
          if (route.name !== (isVod ? 'movies' : 'series')) return;
          var items = (j.items || []).filter(function (x) { return active || !locked[x.c]; });
          if (off === 0) { $('#grid').innerHTML = ''; extra = 0; $('#cnt').textContent = hidAll ? '' : t('items_n', { n: j.total || 0 }); }
          $('#grid').insertAdjacentHTML('beforeend', items.map(function (x) { return posterCard(x, type); }).join(''));
          if (!j.total) $('#grid').innerHTML = '<div class="empty">' + esc(F.yr || F.minr ? t('flt_none') : t('empty')) + '</div>';
          hydrate($('#grid'));
          off += LIM;
          if (hidAll && items.length < LIM / 3 && off < j.total && extra < 12) { extra++; return page(); }   // this page was mostly hidden
          extra = 0;
          if (hidAll && !$('#grid .pc') && off >= j.total) $('#grid').innerHTML = '<div class="empty">' + esc(t('empty')) + '</div>';
          var mb = $('#morebox'); mb.innerHTML = '';
          if (off < j.total) {
            mb.innerHTML = '<button class="btn btn-g fx">' + esc(t('more')) + '</button>';
            var b = $('button', mb); b.onclick = function () { b.disabled = true; page(); };
            if (io) { var sen = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { sen.disconnect(); if (!b.disabled) { b.disabled = true; page(); } } }, { rootMargin: '600px' }); sen.observe(b); }
          }
        });
      }
      return page();
    });
  }
  /* ── filters: sort / year / rating, remembered per section ── */
  function fltLoad(type) {
    var F = { sort: 'new', yr: '', minr: '' };
    try { var v = JSON.parse(localStorage.getItem('shoof:flt:' + type)); if (v) { F.sort = v.sort || 'new'; F.yr = v.yr || ''; F.minr = v.minr || ''; } } catch (e) {}
    return F;
  }
  function fltPanel(type, F, onChange) {
    var box = $('#flt'), btn = $('#fltb'); if (!box || !btn) return;
    var y = new Date().getFullYear();
    var groups = [
      ['sort', t('flt_sort'), [['new', t('s_new')], ['year', t('s_year')], ['rating', t('s_rating')], ['name', t('s_name')]]],
      ['yr', t('flt_year'), [['', t('y_all')], [String(y), String(y)], [String(y - 1), String(y - 1)], ['recent', t('y_recent')], ['2010s', '2010s'], ['2000s', '2000s'], ['old', t('y_old')]]],
      ['minr', t('flt_rate'), [['', t('r_all')], ['6', '6+'], ['7', '7+'], ['8', '8+']]]
    ];
    function paint() {
      box.innerHTML = groups.map(function (g) {
        return '<div class="flt-g"><b>' + esc(g[1]) + '</b><div class="flt-c">' + g[2].map(function (o) {
          return '<button class="chip fx' + (F[g[0]] === o[0] ? ' on' : '') + '" data-k="' + g[0] + '" data-v="' + esc(o[0]) + '">' + esc(o[1]) + '</button>';
        }).join('') + '</div></div>';
      }).join('') + '<button class="flt-reset fx" data-reset>' + esc(t('flt_reset')) + '</button>';
      $('.flt-dot', btn).hidden = F.sort === 'new' && !F.yr && !F.minr;
    }
    paint();
    btn.onclick = function () { box.hidden = !box.hidden; btn.setAttribute('aria-expanded', String(!box.hidden)); };
    box.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-reset')) { F.sort = 'new'; F.yr = ''; F.minr = ''; }
      else F[b.getAttribute('data-k')] = b.getAttribute('data-v');
      try { localStorage.setItem('shoof:flt:' + type, JSON.stringify(F)); } catch (e2) {}
      paint(); onChange();
    };
  }
  /* ───────── personal channels: a category + filter that plays film after film ───────── */
  function chanDesc(c) {
    var bits = [];
    if (c.yr) bits.push(c.yr === 'recent' ? t('y_recent') : c.yr === 'old' ? t('y_old') : c.yr);
    if (c.minr) bits.push(c.minr + '+ ★');
    return bits.join(' · ');
  }
  function makeChan(catId, catName, F) {
    var m = document.createElement('div'); m.className = 'modal';
    var def = (catName || t('movies')) + (F.yr || F.minr ? ' · ' + chanDesc(F) : '');
    m.innerHTML = '<div class="box"><h3>' + esc(t('ch_new')) + '</h3><p class="pf-sub" style="margin:6px 0 14px">' + esc(t('ch_help')) + '</p><div class="form">' +
      '<label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="n" maxlength="40" value="' + esc(def.slice(0, 40)) + '"></label></div>' +
      '<div class="btns"><button class="btn btn-p btn-sm fx" data-ok>' + esc(t('save')) + '</button><button class="btn btn-g btn-sm fx" data-x>' + esc(t('cancel')) + '</button></div></div>';
    document.body.appendChild(m);
    function close() { m.remove(); }
    $('[data-x]', m).onclick = close; m.addEventListener('click', function (e) { if (e.target === m) close(); });
    $('[data-ok]', m).onclick = function () {
      var d = data(); d.chans = d.chans || [];
      d.chans.unshift({ id: 'c' + Date.now().toString(36), n: $('[name=n]', m).value.trim() || def, cat: catId || '', sort: F.sort, yr: F.yr, minr: F.minr, kd: isKids() || undefined });
      d.chans = d.chans.slice(0, 20); saveData(d); close(); toast(t('ch_saved'));
    };
  }
  function playChan(c) {
    toast(t('ch_tuning'));
    Promise.all([api('/api/items?type=vod&cat=' + encodeURIComponent(c.cat || '') + '&lim=300&sort=' + (c.sort || 'new') + (c.yr ? '&yr=' + c.yr : '') + (c.minr ? '&minr=' + c.minr : '')), lockedCats('vod')]).then(function (r) {
      var L = (r[0].items || []).filter(function (x) { return !r[1][x.c] && !ADULT.test(x.n); });
      if (!L.length) { toast(t('ch_empty')); return; }
      for (var i = L.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tmp = L[i]; L[i] = L[j]; L[j] = tmp; }   // a different running order every time, like a TV channel
      L = L.slice(0, 60);
      var eps = L.map(function (x) { return { id: x.id, x: x.x, n: x.n, i: x.i }; });
      playItem({ type: 'vod', id: L[0].id, x: L[0].x, title: L[0].n, poster: L[0].i, sub: c.n + ' · 1/' + eps.length, episodes: eps, epIndex: 0, chan: c.n, fromStart: true });
    });
  }
  function skeletons(n) { var s = ''; for (var i = 0; i < n; i++) s += '<div><div class="sk" style="height:0;padding-bottom:150%"></div><div class="sk" style="height:12px;margin-top:10px;width:70%"></div></div>'; return s; }
  VIEWS.movies = function (c) { return catalog('vod', c); };
  VIEWS.series = function (c) { return catalog('series', c); };

  /* ═════════ MOVIE detail ═════════ */
  /* ═════════ film / series info from TMDB (off unless the viewer adds their own key) ═════════
     Fills only what the provider left empty. Answers kept on the device for two weeks. */
  var Tmdb = (function () {
    var dev = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
    function base() { return (dev && LS.get('tmdbBase', '')) || 'https://api.themoviedb.org'; }
    function imgBase() { return (dev && LS.get('tmdbImg', '')) || 'https://image.tmdb.org/t/p/'; }
    function key() { return String(S.set.tmdbKey || '').trim(); }
    function on() { return !!(S.set.tmdb && key()); }
    function get(path, params, k) {
      k = k || key();
      var v4 = k.length > 40, q = [];
      Object.keys(params || {}).forEach(function (p) { if (params[p] !== '' && params[p] != null) q.push(p + '=' + encodeURIComponent(params[p])); });
      if (!v4) q.push('api_key=' + encodeURIComponent(k));
      var ctl = window.AbortController ? new AbortController() : null, tm = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
      return fetch(base() + '/3' + path + '?' + q.join('&'), { headers: v4 ? { Authorization: 'Bearer ' + k, Accept: 'application/json' } : { Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' })
        .then(function (r) { clearTimeout(tm); if (r.status === 401) throw new Error('key'); if (!r.ok) throw new Error('http'); return r.json(); }, function (e) { clearTimeout(tm); throw e; });
    }
    function lang() { var l = I18N.lang || 'en'; return l === 'ar' ? 'ar' : l; }
    function cacheGet(k) { var c = LS.get('tm', {}), e = c[k]; return e && Date.now() - e.at < 14 * 864e5 ? e.v : undefined; }
    function cachePut(k, v) {
      var c = LS.get('tm', {}); c[k] = { at: Date.now(), v: v };
      var ks = Object.keys(c); if (ks.length > 300) ks.sort(function (a, b) { return c[a].at - c[b].at; }).slice(0, ks.length - 300).forEach(function (x) { delete c[x]; });
      LS.set('tm', c);
    }
    function clean(n) { return splitName(n).t.replace(/\((19|20)\d\d\)|\b(19|20)\d\d\b|\b(4K|UHD|FHD|HD|SD|HEVC|H\.?26[45]|x26[45]|MULTI|DUAL|SUB|DUB|VOST\w*)\b|\[[^\]]*\]/gi, ' ').replace(/\s+/g, ' ').trim(); }
    function look(kind, name, year) {
      var title = clean(name); if (title.length < 2) return Promise.resolve(null);
      var ck = 'v2|' + kind + '|' + lang() + '|' + title.toLowerCase() + '|' + (year || ''), hit = cacheGet(ck);
      if (hit !== undefined) return Promise.resolve(hit);
      var sp = { query: title, language: lang(), include_adult: 'false' };
      if (year) sp[kind === 'tv' ? 'first_air_date_year' : 'year'] = year;
      return get('/search/' + kind, sp).then(function (j) {
        var r = (j.results || [])[0];
        if (!r && year) { delete sp.year; delete sp.first_air_date_year; return get('/search/' + kind, sp).then(function (j2) { return (j2.results || [])[0]; }); }
        return r;
      }).then(function (r) {
        if (!r) { cachePut(ck, null); return null; }
        return get('/' + kind + '/' + r.id, { language: lang(), append_to_response: 'credits,videos', include_video_language: lang() + ',en,null' }).then(function (d) {
          var o = {
            plot: d.overview || '', genre: (d.genres || []).map(function (g) { return g.name; }).slice(0, 3).join(', '),
            cast: ((d.credits && d.credits.cast) || []).slice(0, 5).map(function (p) { return p.name; }).join(', '),
            director: kind === 'tv' ? (d.created_by || []).map(function (p) { return p.name; }).slice(0, 2).join(', ') : ((d.credits && d.credits.crew) || []).filter(function (p) { return p.job === 'Director'; }).map(function (p) { return p.name; }).slice(0, 2).join(', '),
            r: d.vote_count > 20 ? Math.round(d.vote_average * 10) / 10 : 0,
            year: String(d.release_date || d.first_air_date || '').slice(0, 4),
            poster: d.poster_path ? imgBase() + 'w500' + d.poster_path : '', back: d.backdrop_path ? imgBase() + 'w1280' + d.backdrop_path : '',
            yt: trailer(d.videos && d.videos.results)
          };
          if (o.plot || lang() === 'en') return o;
          return get('/' + kind + '/' + r.id, { language: 'en-US' }).then(function (e) { o.plot = e.overview || ''; return o; }, function () { return o; });
        });
      }).then(function (o) { if (o) cachePut(ck, o); return o; });
    }
    /* the trailer: a YouTube trailer, in the app's language first, official first */
    function trailer(vs) {
      vs = (vs || []).filter(function (x) { return x && x.site === 'YouTube' && /^[\w-]{6,20}$/.test(x.key || '') && (x.type === 'Trailer' || x.type === 'Teaser'); });
      var sc = function (x) { return (x.type === 'Trailer' ? 4 : 0) + (x.iso_639_1 === lang() ? 2 : 0) + (x.official ? 1 : 0); };
      vs.sort(function (a, b) { return sc(b) - sc(a); });
      return vs.length ? vs[0].key : '';
    }
    /* m: the provider's info; only empty fields are filled; at most 3.5 s, then the page shows what it has */
    function fill(m, kind) {
      if (!on() || !m || !m.n) return Promise.resolve(m);
      var done = false;
      return Promise.race([
        look(kind, m.n, m.year).then(function (o) {
          if (done || !o) return m;
          var short = function (s) { return !s || String(s).trim().length < 40; };
          if (short(m.plot) && o.plot) m.plot = o.plot;
          if (!m.genre && o.genre) m.genre = o.genre;
          if (!m.cast && o.cast) m.cast = o.cast;
          if (!m.director && o.director) m.director = o.director;
          if (!(m.r > 0) && o.r) m.r = o.r;
          if (!m.year && o.year) m.year = o.year;
          if (!m.poster && o.poster) m.poster = o.poster;
          if (!m.back && o.back) m.back = o.back;
          if (o.yt) m.yt = o.yt;
          m.tm = true;
          return m;
        }, function () { return m; }),
        new Promise(function (ok) { setTimeout(function () { done = true; ok(m); }, 3500); })
      ]);
    }
    function check(k) { return get('/configuration', {}, k).then(function () { return true; }, function (e) { return e && e.message === 'key' ? false : null; }); }
    function credit() { return '<p class="tm-credit">' + esc(t('tm_credit')) + '</p>'; }
    return { fill: fill, check: check, credit: credit, on: on };
  })();
  VIEWS.movie = function (id) {
    view.innerHTML = '<div class="page"><div class="spin" style="margin:120px auto"></div></div>';
    if (S.kind === 'm3u') { go('#/home'); return; }
    return api('/api/vod?id=' + encodeURIComponent(id)).then(function (m) { return Tmdb.fill(m, 'movie'); }).then(function (m) {
      if (route.name !== 'movie') return;
      if (!m.poster) m.poster = imgOf['vod:' + id] || '';
      var d = data(), key = 'vod:' + id, c = d.cont[key], fav = !!d.fav[key];
      var resumable = c && c.d && c.t > 30 && c.t / c.d < .95;
      var facts = [];
      if (m.r) facts.push('<span>' + icon('star') + Number(m.r).toFixed(1) + '</span>');
      if (m.year) facts.push('<span>' + esc(m.year) + '</span>');
      if (m.dur) facts.push('<span>' + esc(m.dur) + '</span>');
      if (m.genre) facts.push('<span>' + esc(m.genre) + '</span>');
      if (m.x || m.ext) facts.push(fmtTag(m.x || m.ext, 'big'));
      view.innerHTML = '<div class="detail">' + backBtn('#/movies') + '<div class="bd">' + (m.back || m.poster ? '<img src="' + esc(m.back || m.poster) + '" alt="">' : '') + '</div>' +
        '<div class="in">' + bigPoster(m.poster, m.n) + '<div>' +
        '<h1>' + (function (s) { return (s.tag ? '<span class="ntag">' + esc(s.tag) + '</span>' : '') + esc(s.t); })(nameParts(m.n)) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (resumable ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + mmss(c.t) + '</button><button class="btn btn-g fx" data-start>' + esc(t('from_start')) + '</button>'
          : '<button class="btn btn-p fx" data-start>' + icon('play') + esc(t('play')) + '</button>') +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button>' +
        (m.yt ? '<button class="btn btn-g fx" data-yt>' + icon('film') + '<span>' + esc(t('trailer')) + '</span></button>' : '') +
        (tvCode() ? '<button class="btn btn-g fx" data-tv>' + icon('cast') + '<span>' + esc(t('tv_on')) + '</span></button>' : '') +
        (canSave() && !/^m3u8$/i.test(m.x || '') ? '<button class="btn btn-g fx" data-dl>' + icon('dl') + '<span>' + esc(t('dl_btn')) + '</span></button>' : '') +
        (Party.can() ? '<button class="btn btn-g fx" data-wt>' + icon('eye') + '<span>' + esc(t('wt_t')) + '</span></button>' : '') + '</div>' +
        (resumable ? '<div class="dprog"><i style="width:' + Math.round(c.t / c.d * 100) + '%"></i></div>' : '') +
        (m.plot ? '<p class="plot">' + esc(m.plot) + '</p>' : '') +
        (m.director ? '<dl><dt>' + esc(t('director')) + '</dt><dd>' + esc(m.director) + '</dd></dl>' : '') +
        (m.cast ? '<div class="dcast"><h4>' + esc(t('cast')) + '</h4>' + castChips(m.cast) + '</div>' : '') +
        (m.tm ? Tmdb.credit() : '') + '</div></div><div class="sim" id="sim"></div></div>';
      simRow('vod', id);
      hydrate(view);
      var dp = $('#dp'); if (dp) { if (dp.complete) glowFrom(dp); else dp.onload = function () { glowFrom(dp); }; }
      var po = { type: 'vod', id: id, x: m.x, title: m.n, poster: m.poster };
      var rb = $('[data-resume]'); if (rb) rb.onclick = function () { playItem(po); };
      $('[data-start]').onclick = function () { po.fromStart = !!resumable; playItem(po); };
      $('[data-fav]').onclick = function () { toggleFav(key, { id: id, n: m.n, i: m.poster, type: 'vod' }, this); };
      if ($('[data-yt]')) $('[data-yt]').onclick = function () { playTrailer(m.yt, m.n); };
      if ($('[data-tv]')) $('[data-tv]').onclick = function () { tvSend(po); };
      if ($('[data-wt]')) $('[data-wt]').onclick = function () { (Party.on() ? Promise.resolve() : Party.create(po)).then(function () { go('#/w'); }); };
      var dlb = $('[data-dl]');
      if (dlb) {
        dlb.onclick = function () { dlChoose(po); };
        if (canOff()) {
          var oid = offId('vod', id);
          var paint = function () {
            if (!document.body.contains(dlb)) { window.removeEventListener('shoof:off', onOff); return; }
            ShoofOff.get(oid).then(function (mm) {
              var pr = ShoofOff.progress(oid);
              if (mm && mm.done) { dlb.innerHTML = icon('check') + '<span>' + esc(t('off_saved')) + '</span>'; dlb.onclick = function () { offPlay(oid); }; }
              else if (pr) { dlb.innerHTML = icon('dl') + '<span>' + esc(t(pr.wait ? 'off_wait' : 'off_run')) + (pr.total ? ' ' + Math.round(pr.got / pr.total * 100) + '%' : '') + '</span>'; dlb.onclick = function () { go('#/downloads'); }; }
              else { dlb.innerHTML = icon('dl') + '<span>' + esc(t('dl_btn')) + '</span>'; dlb.onclick = function () { dlChoose(po); }; }
            });
          };
          var onOff = function (e) { if (e.detail && e.detail.id === oid) paint(); };
          window.addEventListener('shoof:off', onOff); paint();
        }
      }
      var f = $('.btns .btn', view); if (f && S.set.tv) f.focus();
    });
  };
  function playTrailer(k, title) {
    if (!/^[\w-]{6,20}$/.test(k || '')) return;
    if (window.ShoofNative) { location.href = 'https://www.youtube.com/watch?v=' + k; return; }
    var m = document.createElement('div'); m.className = 'modal yt-m';
    m.innerHTML = '<div class="yt-box"><div class="yt-h"><b>' + esc(t('trailer')) + (title ? ' · ' + esc(splitName(title).t) : '') + '</b><button class="ib fx" data-x aria-label="' + esc(t('close')) + '">' + icon('close') + '</button></div>' +
      '<div class="yt-f"><iframe src="https://www.youtube-nocookie.com/embed/' + k + '?autoplay=1&rel=0&modestbranding=1&playsinline=1" title="' + esc(t('trailer')) + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div></div>';
    document.body.appendChild(m);
    function close() { m.remove(); document.removeEventListener('keydown', kd, true); }
    function kd(e) { if (e.key === 'Escape' || e.key === 'Backspace' || e.keyCode === 461 || e.keyCode === 10009) { e.preventDefault(); e.stopPropagation(); close(); } }
    document.addEventListener('keydown', kd, true);
    $('[data-x]', m).onclick = close;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    $('[data-x]', m).focus();
  }
  function toggleFav(key, item, btn) {
    var d = data();
    if (d.fav[key]) delete d.fav[key]; else { item.at = Date.now(); d.fav[key] = item; }
    saveData(d);
    var on = !!d.fav[key];
    btn.innerHTML = icon(on ? 'bookmark-f' : 'bookmark') + '<span>' + esc(on ? t('in_list') : t('add_list')) + '</span>';
    toast(on ? t('saved') : t('remove'));
  }

  /* ═════════ SERIES detail ═════════ */
  VIEWS.show = function (id, seasonArg) {
    view.innerHTML = '<div class="page"><div class="spin" style="margin:120px auto"></div></div>';
    if (S.kind === 'm3u') { go('#/home'); return; }
    return api('/api/series?id=' + encodeURIComponent(id)).then(function (s) { return Tmdb.fill(s, 'tv'); }).then(function (s) {
      if (route.name !== 'show') return;
      if (!s.poster) s.poster = imgOf['series:' + id] || '';
      var d = data(), key = 'series:' + id, fav = !!d.fav[key];
      var seasons = s.seasons || [];
      seasons.forEach(function (se) { se.eps.sort(function (x, y) { return x.e - y.e; }); });
      /* find the episode to resume */
      var last = null;
      seasons.forEach(function (se) { se.eps.forEach(function (e) { var c = d.cont['ep:' + e.id]; if (c && (!last || c.at > last.c.at)) last = { c: c, e: e, se: se }; }); });
      var sel = seasonArg || (last ? last.se.n : (seasons[0] ? seasons[0].n : ''));
      var facts = [];
      if (s.r) facts.push('<span>' + icon('star') + Number(s.r).toFixed(1) + '</span>');
      if (s.year) facts.push('<span>' + esc(s.year) + '</span>');
      if (seasons.length) facts.push('<span>' + seasons.length + ' × ' + esc(t('season')) + '</span>');
      if (s.genre) facts.push('<span>' + esc(s.genre) + '</span>');
      var showInfo = { id: id, n: s.n, i: s.poster };
      view.innerHTML = '<div class="detail">' + backBtn('#/series') + '<div class="bd">' + (s.back || s.poster ? '<img src="' + esc(s.back || s.poster) + '" alt="">' : '') + '</div>' +
        '<div class="in">' + bigPoster(s.poster, s.n) + '<div>' +
        '<h1>' + (function (s) { return (s.tag ? '<span class="ntag">' + esc(s.tag) + '</span>' : '') + esc(s.t); })(splitName(s.n)) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (last ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + esc(t('season')) + ' ' + esc(last.se.n) + ' · ' + esc(t('episode')) + ' ' + last.e.e + '</button>' : (seasons.length ? '<button class="btn btn-p fx" data-first>' + icon('play') + esc(t('play')) + '</button>' : '')) +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button>' +
        (s.yt ? '<button class="btn btn-g fx" data-yt>' + icon('film') + '<span>' + esc(t('trailer')) + '</span></button>' : '') +
        (tvCode() ? '<button class="btn btn-g fx" data-tv>' + icon('cast') + '<span>' + esc(t('tv_open')) + '</span></button>' : '') +
        (canOff() && seasons.length ? '<button class="btn btn-g fx" data-dls>' + icon('dl') + '<span>' + esc(t('dl_season')) + '</span></button>' : '') +
        (Party.can() && seasons.length ? '<button class="btn btn-g fx" data-wt>' + icon('eye') + '<span>' + esc(t('wt_t')) + '</span></button>' : '') + '</div>' +
        (s.plot ? '<p class="plot">' + esc(s.plot) + '</p>' : '') + (s.director ? '<dl><dt>' + esc(t('creator')) + '</dt><dd>' + esc(s.director) + '</dd></dl>' : '') + (s.cast ? '<div class="dcast"><h4>' + esc(t('cast')) + '</h4>' + castChips(s.cast) + '</div>' : '') + (s.tm ? Tmdb.credit() : '') +
        '</div></div><div class="seasons"><div class="tabs" id="tabs">' + seasons.map(function (se) { return '<button class="fx' + (se.n === sel ? ' on' : '') + '" data-s="' + esc(se.n) + '">' + (se.n === '0' ? esc(t('specials')) : esc(t('season')) + ' ' + esc(se.n)) + '<small>' + se.eps.length + '</small></button>'; }).join('') + '</div><div class="eps" id="eps"></div></div><div class="sim" id="sim"></div></div>';
      simRow('series', id);
      hydrate(view);
      var dp = $('#dp'); if (dp) { if (dp.complete) glowFrom(dp); else dp.onload = function () { glowFrom(dp); }; }
      function allEps() { var a = []; seasons.forEach(function (se) { se.eps.forEach(function (e) { a.push({ id: e.id, x: e.x, t: e.t, nm: epTitle(e.t, s.n), se: se.n, e: e.e }); }); }); return a; }
      function playEp(epId) {
        var list = allEps(), i = 0; list.forEach(function (e, k) { if (e.id === epId) i = k; });
        var e = list[i];
        var nm = epTitle(e.t, s.n);
        playItem({ type: 'ep', id: e.id, x: e.x, title: splitName(s.n).t, sub: t('season') + ' ' + e.se + ' · ' + t('episode') + ' ' + e.e + (nm ? ' · ' + nm : ''), poster: s.poster, episodes: list, epIndex: i, show: showInfo });
      }
      function drawSeason(n) {
        var se = null; seasons.forEach(function (x) { if (x.n === n) se = x; });
        if (!se) { $('#eps').innerHTML = ''; return; }
        var nextId = last && last.se.n === n ? last.e.id : '';
        $('#eps').innerHTML = se.eps.map(function (e) {
          var c = d.cont['ep:' + e.id], pr = c && c.d ? c.t / c.d : 0, done = pr > .92;
          var nm = epTitle(e.t, s.n), m = mins(e.d), art = e.i || s.back || s.poster || '';
          return '<button class="ep fx' + (e.id === nextId ? ' next' : '') + (done ? ' done' : '') + '" data-ep="' + esc(e.id) + '">' +
            '<div class="th">' + (art ? '<img data-src="' + esc(art) + '" alt=""' + (e.i ? '' : ' class="fb"') + '>' : '') +
            (e.i ? '' : '<span class="bn">' + e.e + '</span>') + '<span class="pl">' + icon('play') + '</span>' + fmtTag(e.x) +
            (pr && !done ? '<div class="prog"><i style="width:' + Math.round(pr * 100) + '%"></i></div>' : '') +
            (canOff() && (!e.x || !/^m3u8$/i.test(e.x)) ? '<span class="epdl" data-epdl="' + esc(e.id) + '" role="button" tabindex="-1" title="' + esc(t('off_ep')) + '" aria-label="' + esc(t('off_ep')) + '">' + icon('dl') + '</span>' : '') + '</div>' +
            '<div class="ei"><div class="eh">' + (nm ? '<span class="no">' + esc(t('episode')) + ' ' + e.e + '</span>' : '') +
            (m ? '<span class="du">' + esc(t('mins', { n: m })) + '</span>' : '') +
            (done ? '<span class="ok">' + icon('check') + esc(t('watched')) + '</span>' : e.id === nextId ? '<span class="nx">' + esc(t('resume')) + '</span>' : '') + '</div>' +
            '<div class="tt">' + esc(nm || (t('episode') + ' ' + e.e)) + '</div>' +
            (e.plot ? '<p class="ds">' + esc(e.plot) + '</p>' : '') + '</div></button>';
        }).join('');
        hydrate($('#eps'));
        $$('#eps .ep').forEach(function (b) { b.onclick = function () { playEp(b.getAttribute('data-ep')); }; });
        $$('#eps [data-epdl]').forEach(function (sp) {
          var eid = sp.getAttribute('data-epdl'), oid = offId('ep', eid);
          var mk = function () { ShoofOff.get(oid).then(function (mm) { var ok = !!(mm && mm.done), run = !ok && !!ShoofOff.progress(oid); sp.classList.toggle('ok', ok); sp.classList.toggle('run', run); sp.innerHTML = icon(ok ? 'check' : 'dl'); }); };
          var hh = function (ev) { if (!document.body.contains(sp)) { window.removeEventListener('shoof:off', hh); return; } if (ev.detail && ev.detail.id === oid) mk(); };
          window.addEventListener('shoof:off', hh); mk();
          sp.addEventListener('click', function (ev) {
            ev.stopPropagation(); ev.preventDefault();
            if (sp.classList.contains('ok')) { offPlay(oid); return; }
            if (sp.classList.contains('run')) { go('#/downloads'); return; }
            var e = null; se.eps.forEach(function (x) { if (x.id === eid) e = x; });
            var nm = epTitle(e.t, s.n);
            sp.classList.add('run');
            offSave({ type: 'ep', id: e.id, x: e.x, title: splitName(s.n).t, sub: t('season') + ' ' + se.n + ' · ' + t('episode') + ' ' + e.e + (nm ? ' · ' + nm : ''), poster: e.i || s.poster });
          });
        });
        var nx = $('#eps .ep.next'); if (!drawSeason.done && nx && nx.offsetTop > 400 && nx.scrollIntoView) setTimeout(function () { nx.scrollIntoView({ block: 'center' }); }, 60);
      }
      $$('#tabs button').forEach(function (b) { b.onclick = function () { $$('#tabs button').forEach(function (x) { x.classList.toggle('on', x === b); }); drawSeason(b.getAttribute('data-s')); }; });
      drawSeason(sel); drawSeason.done = true;
      var rb = $('[data-resume]'); if (rb) rb.onclick = function () { playEp(last.e.id); };
      /* back from the player: refresh progress marks and the resume button in place (no reload, keeps scroll) */
      var onBack = function () {
        if (route.name !== 'show' || !document.body.contains(view.firstChild) || !$('#eps')) { window.removeEventListener('shoof:playerclose', onBack); return; }
        d = data(); last = null;
        seasons.forEach(function (se) { se.eps.forEach(function (e) { var c = d.cont['ep:' + e.id]; if (c && (!last || c.at > last.c.at)) last = { c: c, e: e, se: se }; }); });
        var on = $('#tabs button.on'), y = window.pageYOffset;
        drawSeason(on ? on.getAttribute('data-s') : sel); window.scrollTo(0, y);
        var b = $('[data-resume]') || $('[data-first]');
        if (b && last) {
          b.removeAttribute('data-first'); b.setAttribute('data-resume', '');
          b.innerHTML = icon('play') + esc(t('resume')) + ' · ' + esc(t('season')) + ' ' + esc(last.se.n) + ' · ' + esc(t('episode')) + ' ' + last.e.e;
          b.onclick = function () { playEp(last.e.id); };
        }
      };
      window.addEventListener('shoof:playerclose', onBack);
      var fb = $('[data-first]'); if (fb) fb.onclick = function () { playEp(seasons[0].eps[0].id); };
      $('[data-fav]').onclick = function () { toggleFav(key, { id: id, n: s.n, i: s.poster, type: 'series' }, this); };
      if ($('[data-yt]')) $('[data-yt]').onclick = function () { playTrailer(s.yt, s.n); };
      if ($('[data-tv]')) $('[data-tv]').onclick = function () { tvSend({ type: 'series', id: id, title: s.n }); };
      function epItem(e, seN) {
        var list = allEps(), i = 0; list.forEach(function (x, k) { if (x.id === e.id) i = k; });
        var nm = epTitle(e.t, s.n);
        return { type: 'ep', id: e.id, x: e.x, title: splitName(s.n).t, sub: t('season') + ' ' + seN + ' · ' + t('episode') + ' ' + e.e + (nm ? ' · ' + nm : ''), poster: e.i || s.poster, episodes: list, epIndex: i, show: showInfo };
      }
      var wtb = $('[data-wt]');
      if (wtb) wtb.onclick = function () {
        var po = last ? epItem(last.e, last.se.n) : epItem(seasons[0].eps[0], seasons[0].n);
        (Party.on() ? Promise.resolve() : Party.create(po)).then(function () { go('#/w'); });
      };
      /* the whole season, into the download queue (one at a time) */
      var dls = $('[data-dls]');
      if (dls) dls.onclick = function () {
        var on = $('#tabs button.on'), n = on ? on.getAttribute('data-s') : sel, se = null;
        seasons.forEach(function (x) { if (x.n === n) se = x; });
        if (!se) return;
        var eps = se.eps.filter(function (e) { return !e.x || !/^m3u8$/i.test(e.x); });
        Promise.all(eps.map(function (e) { return ShoofOff.get(offId('ep', e.id)); })).then(function (ms) {
          var todo = eps.filter(function (e, k) { return !(ms[k] && ms[k].done) && !ShoofOff.progress(offId('ep', e.id)); });
          if (!todo.length) { toast(t('dl_season_have')); return; }
          todo.forEach(function (e) { offSave(epItem(e, se.n)); });
          toast(t('dl_season_q', { n: todo.length }));
        });
      };
    });
  };

  /* ═════════ LIVE guide ═════════ */
  function hidCh() { var all = LS.get('hidch', {}); return all[S.cur] || {}; }
  function setHidCh(h) { var all = LS.get('hidch', {}); if (Object.keys(h).length) all[S.cur] = h; else delete all[S.cur]; LS.set('hidch', all); }
  window.addEventListener('shoof:playerclose', function () { if (window.ShoofOff && ShoofOff.release) setTimeout(function () { if (!(window.ShoofPlayer && ShoofPlayer.isOpen())) ShoofOff.release(); }, 1500); });
  window.addEventListener('shoof:playerclose', function () { if (route.name === 'live' && LS.get('hidch', {})[S.cur] && $$('#chl .chrow').length) { var n = Object.keys(hidCh()).length, shown = $('.hidnote span'); if (!shown || shown.textContent !== t('ch_hid_n', { n: n })) render(); } });
  VIEWS.live = function (catId) {
    var gLink = S.kind !== 'm3u' ? '<a class="guide-in fx" href="#/guide/' + encodeURIComponent(catId || '') + '">' + icon('clock') + '<span>' + esc(t('g_full')) + '</span></a>' : '';
    view.innerHTML = '<div class="live-layout"><aside class="cats" id="cats">' + gLink + '<h3>' + esc(t('categories')) + '</h3></aside>' +
      '<div class="cat-select" id="catsel"></div>' + (gLink ? '<div class="guide-in-m">' + gLink + '</div>' : '') + '<div class="chlist" id="chl"><div class="spin" style="margin:60px auto"></div></div>' +
      '<section class="preview" id="pv"></section></div>';
    var active = catId || '';
    return Promise.all([cachedApi('/api/cats?type=live', 600000), lockedCats('live')]).then(function (r) {
      var cats = r[0].items || [], locked = r[1], total = cats.length;
      if (isKids()) { cats = cats.filter(function (c) { return !locked[c.id]; }); if (!active) active = kidsPick(cats); }
      cats = arrange('live', cats);
      var nFav = (data().fch || []).length;
      $('#cats').insertAdjacentHTML('beforeend', (isKids() ? '' : '<a class="fx' + (!active ? ' on' : '') + '" href="#/live">' + esc(t('all')) + '</a>' +
        '<a class="fx favch' + (active === '~fav' ? ' on' : '') + '" href="#/live/~fav">' + icon('star') + '<span class="cn">' + esc(t('fav_ch')) + '</span><span class="ccount">' + nFav + '</span></a>') + railHtml('live', cats, active, '#/live/', locked)); catFilter(cats.length); catCount(cats.length, total);
      $('#catsel').innerHTML = '<select class="fx"><option value="">' + esc(t('all')) + '</option>' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>';
      $('#catsel select').onchange = function () { go('#/live/' + encodeURIComponent(this.value)); };
      $$('#cats a[data-c]').forEach(function (a) {
        var id = a.getAttribute('data-c');
        if (locked[id] && !S.unlocked['live' + id]) a.addEventListener('click', function (e) { e.preventDefault(); askPin(function () { S.unlocked['live' + id] = 1; go(a.getAttribute('href')); }); });
      });
      if (active && locked[active] === 1 && !S.unlocked['live' + active]) { lockedCard($('#chl'), 'live' + active); return; }
      var hidLive = !active && Object.keys(locked).some(function (k) { return locked[k] === 'h'; });
      function liveAll(off, acc, n) {   // with hidden categories, read on until 300 visible channels (or the end)
        if (active === '~fav') return Promise.resolve({ items: favCh(), total: (data().fch || []).length });
        return api('/api/items?type=live&cat=' + encodeURIComponent(active) + '&off=' + off + '&lim=300').then(function (j) {
          var got = (j.items || []).filter(function (x) { return active || !locked[x.c]; });
          acc = acc.concat(got);
          if (hidLive && acc.length < 300 && off + 300 < (j.total || 0) && n < 15) return liveAll(off + 300, acc, n + 1);
          j.items = acc; return j;
        });
      }
      return liveAll(0, [], 0).then(function (j) {
        if (route.name !== 'live') return;
        var hid = hidCh(), nHid = 0;
        var list = (j.items || []).filter(function (c) { if (hid[c.id]) { nHid++; return false; } return true; });
        var catName = active === '~fav' ? t('fav_ch') : ''; cats.forEach(function (c) { if (c.id === active) catName = nameParts(c.name).t; });
        var favL = favCh(); favL.__fav = 1;
        if (active === '~fav') list.__fav = 1;
        var tvOpen = function (i) { playItem({ type: 'live', id: list[i].id, title: list[i].n, poster: list[i].i, list: list, index: i, tv: 1, catName: catName || t('all'), favs: favL.length ? favL : null, favName: t('fav_ch'),
          isFav: isFavCh, onFav: function (c) { var on = toggleFavCh(c); var f2 = favCh(); favL.length = 0; f2.forEach(function (x) { favL.push(x); }); return on; },
          onHide: function (c) { var h = hidCh(); h[c.id] = c.n || 1; setHidCh(h); } }); };
        if (!list.length) { $('#chl').innerHTML = '<div class="empty">' + esc(t(active === '~fav' ? 'fav_ch_none' : 'empty')) + '</div>'; return; }
        $('#chl').innerHTML = list.map(function (c, i) {
          return '<button class="chrow fx" data-i="' + i + '"><span class="no">' + (c.no || i + 1) + '</span><span class="lg">' +
            (c.i ? '<img data-src="' + esc(c.i) + '" alt="">' : '<span class="mono" style="--h:' + hue(c.n) + '">' + esc(initials(c.n)) + '</span>') +
            '</span><span style="min-width:0"><div class="nm">' + (c.rd ? '<span class="rdmk" title="' + esc(t('radio')) + '">' + icon('radio') + '</span>' : '') + esc(c.n) + '</div><div class="nowt" data-epg="' + esc(c.id) + '"></div></span>' +
            '<span class="cfav' + (isFavCh(c.id) ? ' on' : '') + '" data-fch="' + i + '" role="button" tabindex="-1" aria-label="' + esc(t(isFavCh(c.id) ? 'fav_off' : 'fav_on')) + '" title="' + esc(t(isFavCh(c.id) ? 'fav_off' : 'fav_on')) + '">' + icon('star') + '</span>' +
            (S.kind !== 'm3u' && !c.rd ? '<span class="gd" data-gd="' + i + '" role="button" tabindex="-1" aria-label="' + esc(t('guide')) + '">' + icon('clock') + '</span>' : '') + '</button>';
        }).join('') + (active === '~fav' ? '<p class="favtip">' + icon('grid') + '<span>' + esc(t('fav_ch_tip')) + '</span></p>' : '');
        $$('#chl [data-fch]').forEach(function (s) {
          s.addEventListener('click', function (e) {
            e.stopPropagation(); e.preventDefault();
            var c = list[Number(s.getAttribute('data-fch'))], on = toggleFavCh(c);
            if (active === '~fav') { render(); return; }
            s.classList.toggle('on', on); s.setAttribute('aria-label', t(on ? 'fav_off' : 'fav_on')); s.title = t(on ? 'fav_off' : 'fav_on');
            var cnt = $('#cats .favch .ccount'); if (cnt) cnt.textContent = (data().fch || []).length;
            var f2 = favCh(); favL.length = 0; f2.forEach(function (x) { favL.push(x); });
          });
        });
        if (nHid) {
          $('#chl').insertAdjacentHTML('afterbegin', '<div class="hidnote">' + icon('eyex') + '<span>' + esc(t('ch_hid_n', { n: nHid })) + '</span><button class="btn btn-g btn-sm fx" id="hidback">' + esc(t('ch_hid_back')) + '</button></div>');
          $('#hidback').onclick = function () { setHidCh({}); render(); };
        }
        hydrate($('#chl'));
        var sel = -1;
        var mobile = function () { return window.innerWidth <= 860; };
        function preview(i) {
          if (i === sel) return; sel = i;
          $$('#chl .chrow').forEach(function (b, k) { b.classList.toggle('on', k === i); });
          var c = list[i];
          glowHue(hue(c.n));
          $('#pv').innerHTML = '<div class="pv-screen"><div class="pv-art">' + (c.i ? '<img src="' + esc(c.i) + '" alt="">' : '') + '</div><button class="pv-play fx" aria-label="play"><span>' + icon('play') + '</span></button></div>' +
            '<div class="pv-title"><h2>' + esc(c.n) + '</h2><span class="pill-live">' + esc(t('live_badge')) + '</span></div>' +
            '<div class="btns" style="margin-top:14px"><button class="btn btn-p fx" data-go>' + icon('play') + esc(t('play')) + '</button>' + (tvCode() ? '<button class="btn btn-g fx" data-tv>' + icon('cast') + '<span>' + esc(t('tv_on')) + '</span></button>' : '') + '</div><div class="epg" id="epg"></div>';
          var pim = $('.pv-art img'); if (pim) { pim.onload = function () { glowFrom(pim); }; }
          $('.pv-play').onclick = $('[data-go]').onclick = function () { tvOpen(i); };
          if ($('#pv [data-tv]')) $('#pv [data-tv]').onclick = function () { tvSend({ type: 'live', id: c.id, title: c.n }); };
          if (S.kind !== 'm3u') loadEpg(c.id, $('#epg'), c);
        }
        $$('#chl [data-gd]').forEach(function (g) {
          g.addEventListener('click', function (e) {
            e.stopPropagation(); e.preventDefault();
            var c = list[Number(g.getAttribute('data-gd'))];
            var sh = document.createElement('div'); sh.className = 'gsheet'; sh.setAttribute('role', 'dialog');
            sh.innerHTML = '<div class="gsheet-in"><div class="gsheet-h"><b></b><button class="ib fx" aria-label="' + esc(t('close')) + '">' + icon('close') + '</button></div><div class="epg"></div>' +
              '<button class="btn btn-p fx" style="width:100%;margin-top:14px">' + icon('play') + esc(t('play')) + '</button></div>';
            $('b', sh).textContent = c.n;
            document.body.appendChild(sh);
            function shut() { if (sh.parentNode) sh.parentNode.removeChild(sh); }
            sh.onclick = function (ev) { if (ev.target === sh) shut(); };
            $('.gsheet-h .ib', sh).onclick = shut;
            $('.gsheet-in > .btn', sh).onclick = function () { shut(); var k = list.indexOf(c); playItem({ type: 'live', id: c.id, title: c.n, poster: c.i, list: list, index: k }); };
            loadEpg(c.id, $('.epg', sh), c);
          });
        });
        $$('#chl .chrow').forEach(function (b, i) {
          b.addEventListener('click', function () { if (mobile() || sel === i) tvOpen(i); else preview(i); });
          b.addEventListener('focus', function () { if (!mobile()) preview(i); });
        });
        if (!mobile()) preview(0);
        /* now-playing line for the visible channels (only when guide exists) */
        if (S.kind !== 'm3u') {
          var epio = io ? new IntersectionObserver(function (es) {
            es.forEach(function (e) {
              if (!e.isIntersecting) return; epio.unobserve(e.target);
              var el = e.target;
              cachedApi('/api/epg?id=' + encodeURIComponent(el.getAttribute('data-epg')), 300000).then(function (g) {
                var now = Date.now(), cur = null; (g.items || []).forEach(function (p) { if (p.s <= now && p.e > now) cur = p; });
                if (cur) el.textContent = cur.t;
              });
            });
          }, { root: $('#chl'), rootMargin: '200px' }) : null;
          if (epio) $$('#chl [data-epg]').slice(0, 400).forEach(function (el) { epio.observe(el); });
        }
      });
    });
  };
  /* ═════════ the full guide: channels down, time across; now / later / earlier in one place ═════════ */
  VIEWS.guide = function (catId) {
    var active = catId || '', rtl = document.documentElement.dir === 'rtl', side = rtl ? 'right' : 'left';
    var HW = window.innerWidth <= 600 ? 170 : 240, CW = window.innerWidth <= 600 ? 120 : 180;   // pixels per hour, channel column (as in the CSS)
    var now = Date.now(), t0 = Math.floor((now - 2 * 3600e3) / 1800e3) * 1800e3, t1 = t0 + 12 * 3600e3;
    var X = function (ms) { return Math.round((Math.max(t0, Math.min(t1, ms)) - t0) / 3600e3 * HW); };
    view.innerHTML = '<div class="page guide"><div class="g-head"><a class="ib fx" href="#/live/' + encodeURIComponent(active) + '" aria-label="' + esc(t('back')) + '">' + icon('close') + '</a>' +
      '<h1>' + esc(t('g_full')) + '</h1><div class="g-sel" id="gsel"></div><button class="btn btn-g btn-sm fx" id="gnow">' + esc(t('now')) + '</button></div>' +
        '<p class="g-empty" id="gnone" hidden>' + icon('clock') + '<span>' + esc(t('g_none_all')) + '</span></p>' +
      '<div class="g-grid" id="gg"><div class="spin" style="margin:60px auto"></div></div></div>';
    if (S.kind === 'm3u') { $('#gg').innerHTML = '<div class="empty">' + esc(t('no_epg')) + '</div>'; return; }
    return Promise.all([cachedApi('/api/cats?type=live', 600000), lockedCats('live')]).then(function (r) {
      var cats = arrange('live', (r[0].items || []).filter(function (c) { return !(isKids() && r[1][c.id]); })), locked = r[1];
      $('#gsel').innerHTML = '<select class="fx" aria-label="' + esc(t('categories')) + '">' + (isKids() ? '' : '<option value="">' + esc(t('all')) + '</option>') + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>';
      $('#gsel select').onchange = function () { go('#/guide/' + encodeURIComponent(this.value)); };
      if (active && locked[active] === 1 && !S.unlocked['live' + active]) { lockedCard($('#gg'), 'live' + active); return; }
      return api('/api/items?type=live&cat=' + encodeURIComponent(active) + '&lim=200').then(function (j) {
        if (route.name !== 'guide') return;
        var list = (j.items || []).filter(function (x) { return active || !locked[x.c]; });
        if (!list.length) { $('#gg').innerHTML = '<div class="empty">' + esc(t('empty')) + '</div>'; return; }
        var W = X(t1), ticks = '';
        for (var m = t0; m < t1; m += 1800e3) { var full = new Date(m).getMinutes() === 0; ticks += '<span class="g-tick' + (full ? '' : ' half') + '" style="' + side + ':' + X(m) + 'px">' + (full ? fmtTime(m) : '') + '</span>'; }
        $('#gg').innerHTML = '<div class="g-scroll" id="gsc"><div class="g-in" style="width:' + (W + CW) + 'px">' +
          '<div class="g-ruler"><div class="g-corner"></div><div class="g-time" style="width:' + W + 'px">' + ticks + '</div></div>' +
          list.map(function (c, i) {
            return '<div class="g-row" data-i="' + i + '"><button class="g-ch fx" data-ch="' + i + '"><span class="no">' + (c.no || i + 1) + '</span>' +
              (c.i ? '<img data-src="' + esc(c.i) + '" alt="">' : '<span class="mono" style="--h:' + hue(c.n) + '">' + esc(initials(c.n)) + '</span>') + '<span class="nm">' + esc(c.n) + '</span></button>' +
              '<div class="g-line" style="width:' + W + 'px"></div></div>';
          }).join('') + '<div class="g-nowline" style="' + side + ':' + (CW + X(now)) + 'px"></div></div></div>';
        hydrate($('#gg'));
        var sc = $('#gsc');
        function toNow() { var x = X(now) - Math.round(HW * .75); sc.scrollLeft = rtl ? -x : x; if (rtl && sc.scrollLeft === 0 && x > 0) sc.scrollLeft = sc.scrollWidth - sc.clientWidth - x; }
        toNow(); $('#gnow').onclick = toNow;
        function playCh(i) { playItem({ type: 'live', id: list[i].id, title: list[i].n, poster: list[i].i, list: list, index: i }); }
        $$('#gg [data-ch]').forEach(function (b) { b.onclick = function () { playCh(Number(b.getAttribute('data-ch'))); }; });
        /* each row asks for its programmes when it comes near the screen, four at a time */
        var queue = [], busy = 0, seen = 0, blank = 0;
        function pump() {
          while (busy < 4 && queue.length) {
            (function (row) {
              busy++;
              var i = Number(row.getAttribute('data-i')), c = list[i], arch = !!c.ar && !(window.ShoofNative && !ShoofNative.full);
              cachedApi('/api/epg?id=' + encodeURIComponent(c.id) + (arch ? '&past=1' : ''), 300000).then(function (g) { fill(row, c, i, g.items || [], arch); }, function () { fill(row, c, i, [], arch); })
                .then(function () { busy--; pump(); });
            })(queue.shift());
          }
        }
        function fill(row, c, i, items, arch) {
          var line = $('.g-line', row), n = Date.now();
          items = items.filter(function (p) { return p.e > t0 && p.s < t1; });
          seen++; if (!items.length) blank++;
          var gn = $('#gnone');
          if (gn) gn.hidden = !(seen >= 6 && blank === seen);
          if (!items.length) { line.innerHTML = '<span class="g-none">' + esc(t('no_epg')) + '</span>'; return; }
          line.innerHTML = items.map(function (p, k) {
            var on = p.s <= n && p.e > n, was = p.e <= n, can = was ? arch && p.ar : true;
            var w = Math.max(4, X(p.e) - X(p.s) - 3), set = !was && !on && Rem.has(c.id, p.s);
            var tip = on ? t('play') + ': ' + c.n : was ? (can ? t('cu_watch', { p: p.t }) : p.t) : t(set ? 'rem_off_l' : 'rem_on_l', { p: p.t });
            return '<button class="g-p fx' + (on ? ' now' : was ? ' was' : '') + (can ? '' : ' off') + (set ? ' set' : '') + '" data-k="' + k + '" style="' + side + ':' + X(p.s) + 'px;width:' + w + 'px"' + (can ? '' : ' tabindex="-1"') + ' title="' + esc(tip) + '" aria-label="' + esc(fmtTime(p.s) + ' ' + p.t + ' — ' + tip) + '">' +
              '<b>' + esc(p.t) + '</b><small><span dir="ltr">' + fmtTime(p.s) + ' – ' + fmtTime(p.e) + '</span>' + (set ? ' ' + icon('bell-f') : was && can ? ' ' + icon('recall') : '') + '</small>' +
              (on ? '<i style="width:' + Math.round((n - p.s) / (p.e - p.s) * 100) + '%"></i>' : '') + '</button>';
          }).join('');
          $$('.g-p', line).forEach(function (b) {
            b.onclick = function () {
              var p = items[Number(b.getAttribute('data-k'))], n2 = Date.now();
              if (p.s <= n2 && p.e > n2) return playCh(i);
              if (p.e <= n2) { if (arch && p.ar) playItem({ type: 'catch', id: c.id, x: 'ts', title: p.t, sub: c.n + ' · ' + fmtTime(p.s), poster: c.i, ps: p.s, pe: Math.min(p.e, n2), fromStart: true }); return; }
              var on = Rem.toggle(c, p);
              b.classList.toggle('set', on);
              toast(on ? t('rem_set', { t: fmtTime(p.s) }) : t('rem_unset'));
              fill(row, c, i, items, arch);
            };
          });
        }
        var rows = $$('#gg .g-row');
        var io = window.IntersectionObserver ? new IntersectionObserver(function (es) {
          es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target); } });
          pump();
        }, { rootMargin: '300px 0px' }) : null;
        if (io) rows.forEach(function (r2) { io.observe(r2); }); else { queue = rows.slice(0, 40); pump(); }
        var tick = setInterval(function () {
          if (route.name !== 'guide' || !document.body.contains(sc)) return clearInterval(tick);
          now = Date.now(); var nl = $('.g-nowline', sc); if (nl) nl.style[side] = (CW + X(now)) + 'px';
        }, 60000);
      });
    });
  };
  function loadEpg(id, box, ch) {
    box.innerHTML = '';
    var arch = ch && ch.ar && S.kind !== 'm3u' && !(window.ShoofNative && !ShoofNative.full);   // the provider keeps this channel's past programmes
    cachedApi('/api/epg?id=' + encodeURIComponent(id) + (arch ? '&past=1' : ''), 300000).then(function (g) {
      var now = Date.now(), all = g.items || [];
      var past = arch ? all.filter(function (p) { return p.e <= now && p.ar; }).slice(-6).reverse() : [];
      var items = all.filter(function (p) { return p.e > now; });
      if (!items.length && !past.length) { box.innerHTML = '<p class="ds" style="color:var(--mute)">' + esc(t('no_epg')) + '</p>'; return; }
      items = items.slice(0, 8);
      var pastHtml = past.length ? '<details class="epg-past"><summary>' + icon('recall') + esc(t('cu_past', { n: past.length })) + '</summary>' + past.map(function (p, i) {
        return '<div class="it was"><div class="tm">' + fmtTime(p.s) + (now - p.s > 20 * 3600e3 ? '<small>' + esc(fmtDay(p.s)) + '</small>' : '') + '</div><div><div class="ti">' + esc(p.t) + '</div></div>' +
          '<button class="ib cu fx" data-cu="' + i + '" aria-label="' + esc(t('cu_watch', { p: p.t })) + '" title="' + esc(t('cu_watch', { p: p.t })) + '">' + icon('play') + '</button></div>';
      }).join('') + '</details>' : '';
      box.innerHTML = items.map(function (p, i) {
        var on = p.s <= now && p.e > now, set = ch && Rem.has(ch.id, p.s);
        return '<div class="it' + (on ? ' now' : '') + '"><div class="tm">' + fmtTime(p.s) + (p.s - now > 20 * 3600e3 ? '<small>' + esc(fmtDay(p.s)) + '</small>' : '') + '</div><div><div class="ti" data-now="' + esc(t('now')) + '">' + esc(p.t) + '</div>' +
          (on ? '<div class="bar"><i style="width:' + Math.round((now - p.s) / (p.e - p.s) * 100) + '%"></i></div>' : '') + (p.d && on ? '<div class="ds">' + esc(p.d) + '</div>' : '') + '</div>' +
          (on && arch ? '<button class="ib cu fx" data-cs="' + i + '" aria-label="' + esc(t('cu_start', { p: p.t })) + '" title="' + esc(t('cu_start', { p: p.t })) + '">' + icon('recall') + '</button>' : '') +
          (!on && ch ? '<button class="ib rem fx' + (set ? ' on' : '') + '" data-r="' + i + '" aria-pressed="' + !!set + '" aria-label="' + esc(t(set ? 'rem_off_l' : 'rem_on_l', { p: p.t })) + '" title="' + esc(t(set ? 'rem_off_l' : 'rem_on_l', { p: p.t })) + '">' + icon(set ? 'bell-f' : 'bell') + '</button>' : '') + '</div>';
      }).join('') + pastHtml;
      function catchUp(p) {
        if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) window.ShoofPlayer.close(true);
        playItem({ type: 'catch', id: ch.id, x: 'ts', title: p.t, sub: ch.n + ' · ' + fmtTime(p.s), poster: ch.i, ps: p.s, pe: Math.min(p.e, Date.now()), fromStart: true });
      }
      $$('[data-cu]', box).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); catchUp(past[Number(b.getAttribute('data-cu'))]); }; });
      $$('[data-cs]', box).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); catchUp(items[Number(b.getAttribute('data-cs'))]); }; });
      $$('[data-r]', box).forEach(function (b) {
        b.onclick = function (e) {
          e.stopPropagation();
          var p = items[Number(b.getAttribute('data-r'))], on = Rem.toggle(ch, p);
          b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.innerHTML = icon(on ? 'bell-f' : 'bell');
          b.title = t(on ? 'rem_off_l' : 'rem_on_l', { p: p.t }); b.setAttribute('aria-label', b.title);
          toast(on ? t('rem_set', { t: fmtTime(p.s) }) : t('rem_unset'));
        };
      });
    });
  }
  function fmtDay(ms) { try { return new Date(ms).toLocaleDateString(I18N.lang, { weekday: 'short' }); } catch (e) { return ''; } }

  /* ═════════ Reminders: a programme from the guide, while this site or app is open ═════════ */
  var Rem = (function () {
    function all() { var L = LS.get('rem', []); return Array.isArray(L) ? L : []; }
    function put(L) { LS.set('rem', L.filter(function (r) { return r.e > Date.now(); }).slice(-60)); }
    function plId() { var p = curPl(); return p ? p.id : ''; }
    var fired = {};
    function check() {
      var now = Date.now(), L = all(), due = null;
      L.forEach(function (r) { if (!due && !r.done && r.pl === plId() && r.s - 60000 <= now && now < r.e) due = r; });
      if (!due) return;
      due.done = 1; put(L);
      if (fired[due.ch.id + due.s]) return; fired[due.ch.id + due.s] = 1;
      show(due);
    }
    function show(r) {
      var old = $('#remcard'); if (old) old.parentNode.removeChild(old);
      document.body.insertAdjacentHTML('beforeend', '<div class="remcard" id="remcard" role="alert"><span class="ic">' + icon('bell-f') + '</span><div class="tx"><b></b><small></small></div>' +
        '<div class="btns"><button class="btn btn-p btn-sm fx" data-w>' + icon('play') + esc(t('rem_watch')) + '</button><button class="ib fx" data-x aria-label="' + esc(t('close')) + '">' + icon('close') + '</button></div></div>');
      var c = $('#remcard');
      $('b', c).textContent = r.p; $('small', c).textContent = t('rem_now', { c: r.ch.n });
      function done() { if (c.parentNode) c.parentNode.removeChild(c); }
      $('[data-x]', c).onclick = done;
      $('[data-w]', c).onclick = function () { done(); if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) window.ShoofPlayer.close(true); playItem({ type: 'live', id: r.ch.id, title: r.ch.n, poster: r.ch.i, list: [r.ch], index: 0 }); };
      setTimeout(done, 5 * 60000);
      try { if (window.ShoofNative && window.ShoofNative.remind) window.ShoofNative.remind(r.p + ' — ' + t('rem_now', { c: r.ch.n })); } catch (e) {}   // the app's own player sits above this page
      try { if (document.hidden && window.Notification && Notification.permission === 'granted') new Notification(r.p, { body: t('rem_now', { c: r.ch.n }), tag: 'rem' + r.ch.id + r.s }); } catch (e) {}
    }
    setInterval(check, 15000);
    setTimeout(check, 3000);
    return {
      has: function (id, s) { return all().some(function (r) { return r.ch.id === id && r.s === s && r.pl === plId(); }); },
      toggle: function (ch, p) {
        var L = all(), k = -1;
        L.forEach(function (r, i) { if (r.ch.id === ch.id && r.s === p.s && r.pl === plId()) k = i; });
        if (k >= 0) { L.splice(k, 1); put(L); return false; }
        L.push({ pl: plId(), ch: { id: ch.id, n: ch.n, i: ch.i, no: ch.no }, p: p.t, s: p.s, e: p.e });
        put(L);
        try { if (window.Notification && Notification.permission === 'default' && !window.ShoofNative) Notification.requestPermission(); } catch (e) {}
        return true;
      }
    };
  })();

  /* ═════════ MY LIST ═════════ */
  VIEWS.mylist = function () {
    var d = data();
    var favs = Object.keys(d.fav).map(function (k) { return d.fav[k]; }).sort(function (a, b) { return b.at - a.at; });
    var fch = favCh();
    view.innerHTML = '<div class="page my"><div class="cat-head"><h1>' + esc(t('mylist')) + '</h1></div>' +
      (Party.can() ? '<a class="my-off wt fx" href="#/w">' + icon('eye') + '<span><b>' + esc(t('wt_t')) + '</b><small>' + esc(t('wt_new_s')) + '</small></span>' + icon(I18N.dir === 'rtl' ? 'chl' : 'chr') + '</a>' : '') +
      (canOff() ? '<a class="my-off fx" href="#/downloads">' + icon('dl') + '<span><b>' + esc(t('off_t')) + '</b><small>' + esc(t('off_s')) + '</small></span>' + icon(I18N.dir === 'rtl' ? 'chl' : 'chr') + '</a>' : '') +
      '<section class="my-sec" id="mycats" hidden><h2>' + icon('star') + '<span>' + esc(t('my_cats')) + '</span></h2><div class="my-chips" id="mycl"></div></section>' +
      (fch.length ? '<section class="my-sec"><h2>' + icon('live') + '<span>' + esc(t('fav_ch')) + '</span><a class="my-more fx" href="#/live/~fav">' + esc(t('see_all')) + '</a></h2><div class="my-chs">' +
        fch.map(function (c, i) { return '<button class="my-ch fx" data-i="' + i + '"><span class="no">' + c.no + '</span>' + (c.i ? '<img src="' + esc(c.i) + '" alt="" loading="lazy">' : '<span class="tvf-mono">' + esc(String(c.n || '?').charAt(0)) + '</span>') + '<b>' + esc(c.n) + '</b></button>'; }).join('') + '</div></section>' : '') +
      '<section class="my-sec"><h2>' + icon('bookmark') + '<span>' + esc(t('my_saved')) + '</span><span class="count">' + t('items_n', { n: favs.length }) + '</span></h2>' +
      (favs.length ? '<div class="grid">' + favs.map(function (f) { return posterCard({ id: f.id, n: f.n, i: f.i }, f.type); }).join('') + '</div>' : '<div class="empty">' + esc(t('empty')) + '</div>') + '</section></div>';
    $$('.my-ch').forEach(function (b) { b.onclick = function () { var i = Number(b.getAttribute('data-i')); playItem({ type: 'live', id: fch[i].id, title: fch[i].n, poster: fch[i].i, list: fch, index: i }); }; });
    hydrate(view);
    var tys = S.kind === 'm3u' ? ['live'] : ['vod', 'series', 'live'];
    var want = tys.filter(function (ty) { return catPref(ty).fav.length; });
    if (want.length) Promise.all(want.map(function (ty) { return cachedApi('/api/cats?type=' + ty, 600000); })).then(function (r) {
      if (route.name !== 'mylist') return;
      var html = '';
      want.forEach(function (ty, k) {
        var fv = catPref(ty).fav, base = ty === 'live' ? '#/live/' : ty === 'vod' ? '#/movies/' : '#/series/';
        (r[k].items || []).filter(function (c) { return fv.indexOf(c.id) >= 0; }).forEach(function (c) {
          html += '<a class="my-cat fx" href="' + base + encodeURIComponent(c.id) + '">' + icon(ty === 'live' ? 'live' : ty === 'vod' ? 'film' : 'series') + '<span>' + esc(nameParts(c.name).t) + '</span></a>';
        });
      });
      if (html) { $('#mycl').innerHTML = html; $('#mycats').hidden = false; }
    }).catch(function () {});
  };

  /* ═════════ WATCH TOGETHER ═════════
     A room carries what is on (item, position, paused). Each member plays from their own account. */
  var Party = (function () {
    var P = null, loopOn = false, applying = 0, curIt = null, remoteOpen = false, sendT = 0, bound = false;
    try { P = JSON.parse(sessionStorage.getItem('shoof:party') || 'null'); } catch (e) { P = null; }
    function can() { return !window.ShoofNative && !!window.fetch; }
    function save() { try { if (P) sessionStorage.setItem('shoof:party', JSON.stringify(P)); else sessionStorage.removeItem('shoof:party'); } catch (e) {} pill(); }
    function q(p) { return 'code=' + p.code + '&tok=' + p.tok; }
    function link(c) { return location.origin + '/#/w/' + c; }
    function itemOf(o) {
      var sh = o.show || null, cur = o.type === 'ep' && o.episodes ? o.episodes[o.epIndex] || {} : {};
      return { t: o.type === 'ep' ? 'ep' : o.type === 'live' ? 'live' : 'vod', id: String(o.type === 'ep' && cur.id ? cur.id : o.id), x: o.type === 'ep' && cur.x ? cur.x : (o.x || ''), n: o.title || '', sub: o.sub || '',
        show: sh ? String(sh.id) : '', sn: sh ? sh.n || '' : '', se: Number(cur.se) || 0, e: Number(cur.e) || 0, po: String(o.poster || '').slice(0, 600), ph: P ? P.ph : '' };
    }
    function same(a, b) { return a && b && a.t === b.t && (a.id === b.id || (norm(a.n) === norm(b.n) && a.sub === b.sub)); }
    function norm(s) { return String(nameParts(s || '').t).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, ''); }
    function vid() { return $('#player-root video'); }
    function playerOpen() { return window.ShoofPlayer && ShoofPlayer.isOpen(); }
    function send(it, pos, paused) {
      if (!P) return;
      var p = P;
      rawApi('/api/party/set?' + q(p), { method: 'POST', body: { it: it, pos: pos || 0, paused: !!paused } }).then(function (j) { if (j && j.v && P === p) p.v = j.v; });
    }
    function bind() {
      if (bound) return; var v = vid(); if (!v) return; bound = true;
      var later = function () {
        if (!P || !curIt || !playerOpen() || Date.now() - applying < 1500) return;
        clearTimeout(sendT); sendT = setTimeout(function () { var v2 = vid(); if (v2 && playerOpen()) send(curIt, ShoofPlayer.time(), v2.paused); }, 450);
      };
      v.addEventListener('play', later); v.addEventListener('pause', function () { if (!v.ended) later(); }); v.addEventListener('seeked', later);
    }
    /* someone opened something: everyone follows */
    function opened(o) {
      if (!P) return;
      curIt = itemOf(o); setTimeout(bind, 600);
      if (remoteOpen) { remoteOpen = false; return; }
      send(curIt, o.startAt || 0, false);
    }
    function fmt(s) { s = Math.max(0, Math.round(s)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + x).slice(-2); }
    function apply(st, age) {
      var it = st.it; if (!it || !it.id) return;
      var at = st.pos + (st.paused ? 0 : (age || 0) / 1000);
      if (!playerOpen() || !same(curIt, it)) { openIt(it, at, st.paused); return; }
      var v = vid(); if (!v) return;
      applying = Date.now();
      var now = ShoofPlayer.time();
      if (Math.abs(now - at) > 3) { ShoofPlayer.seek(at); ShoofPlayer.osd(t('wt_jump', { t: fmt(at) })); }
      if (st.paused && !v.paused) { v.pause(); ShoofPlayer.osd(t('wt_paused')); }
      else if (!st.paused && v.paused) { v.play().catch(function () {}); ShoofPlayer.osd(t('wt_played')); }
    }
    function openIt(it, at, paused) {
      var run = function (po) {
        remoteOpen = true; applying = Date.now() + 3000; po.partyPos = it.t === 'live' ? 0 : at; playItem(po); toast(t('wt_now', { n: it.n }));
        if (paused) { var v0 = vid(); if (v0) { var hold = function () { v0.removeEventListener('playing', hold); applying = Date.now(); v0.pause(); }; v0.addEventListener('playing', hold); setTimeout(function () { v0.removeEventListener('playing', hold); }, 15000); } }
      };
      var nf = function () { toast(t('wt_nf', { n: it.sn || it.n })); };
      if (P && P.ph && it.ph === P.ph) {
        if (it.t === 'live') return run({ type: 'live', id: it.id, title: it.n, poster: it.po });
        if (it.t === 'ep') return run({ type: 'ep', id: it.id, x: it.x, title: it.n, sub: it.sub, poster: it.po, show: { id: it.show, n: it.sn, i: it.po } });
        return run({ type: 'vod', id: it.id, x: it.x, title: it.n, poster: it.po });
      }
      /* another provider: look it up by name in this account */
      var name = nameParts(it.t === 'ep' ? it.sn : it.n).t;
      api('/api/search?q=' + encodeURIComponent(name) + '&lang=' + I18N.lang).then(function (j) {
        var pool = it.t === 'live' ? j.live : it.t === 'ep' ? j.series : j.vod, best = null;
        (pool || []).forEach(function (x) { if (!best && norm(x.n) === norm(it.t === 'ep' ? it.sn : it.n)) best = x; });
        if (!best && pool && pool.length) best = pool[0];
        if (!best) return nf();
        if (it.t === 'live') return run({ type: 'live', id: best.id, title: best.n, poster: best.i });
        if (it.t === 'vod') return run({ type: 'vod', id: best.id, x: best.x, title: best.n, poster: best.i });
        return api('/api/series?id=' + encodeURIComponent(best.id)).then(function (sj) {
          var ep = null; (sj.seasons || []).forEach(function (se) { (se.eps || []).forEach(function (e) { if (!ep && Number(se.n) === it.se && Number(e.e) === it.e) ep = e; }); });
          if (!ep) return nf();
          run({ type: 'ep', id: ep.id, x: ep.x, title: splitName(best.n).t, sub: it.sub, poster: best.i, show: { id: best.id, n: best.n, i: best.i } });
        });
      }).catch(nf);
    }
    function loop() {
      if (loopOn || !P) return; loopOn = true;
      (function next() {
        if (!P) { loopOn = false; return; }
        var p = P;
        ensureSession().then(function () { return rawApi('/api/party/wait?' + q(p) + '&v=' + p.v); }).then(function (j) {
          if (P !== p) { loopOn = false; return; }
          if (j.gone) { P = null; save(); loopOn = false; toast(t('wt_gone')); return; }
          if (j._status !== 200) { if (j._status === 401) S.sid = null; setTimeout(next, 3000); return; }
          var first = p.v < 0; p.v = j.v; p.n = j.n; p.host = j.host; save(); paintRoom();
          if (j.st && (j.st.by !== p.tok || first)) apply(j.st, j.age);
          next();
        }, function () { setTimeout(next, 4000); });
      })();
    }
    function create(o) {
      return ensureSession().then(function () { return rawApi('/api/party/new', { method: 'POST', body: {} }); }).then(function (j) {
        if (!j.code) { toast(t('err_generic')); return; }
        P = { code: j.code, tok: j.tok, ph: j.ph || '', v: j.v, host: true, n: 1 }; save(); loop();
        if (o) { curIt = itemOf(o); bind(); send(curIt, playerOpen() ? ShoofPlayer.time() : 0, playerOpen() ? vid().paused : true); }
        return j.code;
      });
    }
    function join(code) {
      code = String(code || '').replace(/\D/g, '');
      if (code.length !== 6) { toast(t('wt_bad')); return Promise.resolve(false); }
      if (P && P.code === code) { loop(); return Promise.resolve(true); }
      if (P) leave(true);
      return ensureSession().then(function () { return rawApi('/api/party/join?code=' + code); }).then(function (j) {
        if (j._status === 404) { toast(t('wt_bad')); return false; }
        if (j._status === 429) { toast(t('wt_full')); return false; }
        if (!j.tok) { toast(t('err_generic')); return false; }
        P = { code: code, tok: j.tok, ph: j.ph || '', v: -1, host: j.host, n: j.n }; save(); loop(); toast(t('wt_joined'));
        return true;
      });
    }
    function leave(quiet) {
      if (!P) return; var p = P; P = null; curIt = null; save(); paintRoom();
      rawApi('/api/party/leave?' + q(p), { method: 'POST', body: {} });
      if (!quiet) toast(t('wt_left'));
    }
    function pill() {
      var el = $('#wtpill');
      if (!P) { if (el) el.parentNode.removeChild(el); return; }
      if (!el) { el = document.createElement('a'); el.id = 'wtpill'; el.className = 'wt-pill fx'; el.href = '#/w'; document.body.appendChild(el); }
      el.innerHTML = icon('eye') + '<span>' + esc(t('wt_room', { c: P.code })) + '</span><b>' + (P.n || 1) + '</b>';
    }
    function paintRoom() { if (route.name === 'w' && document.body.contains(view.firstChild)) VIEWS.w.paint(); }
    if (P) setTimeout(function () { if (P) { P.v = -1; loop(); pill(); } }, 1500);
    return { can: can, on: function () { return !!P; }, room: function () { return P; }, create: create, join: join, leave: leave, opened: opened, link: link };
  })();
  VIEWS.w = function (code) {
    view.innerHTML = '<div class="page wt"><div class="wt-box" id="wtb"></div></div>';
    VIEWS.w.paint = function () {
      var P = Party.room(), b = $('#wtb'); if (!b) return;
      if (P) {
        b.innerHTML = '<span class="cat-kick">' + icon('eye') + '<span>' + esc(t('wt_t')) + '</span></span><h1>' + esc(t('wt_room', { c: '' })) + '</h1>' +
          '<div class="wt-code" dir="ltr">' + P.code.split('').map(function (d) { return '<i>' + d + '</i>'; }).join('') + '</div>' +
          '<p class="wt-n">' + icon('eye') + esc(t('wt_people', { n: P.n || 1 })) + '</p><p class="pf-sub">' + esc(t('wt_send')) + '</p>' +
          '<div class="wt-link"><input class="fx" readonly dir="ltr" value="' + esc(Party.link(P.code)) + '"><button class="btn btn-p fx" id="wtcp">' + esc(t('wt_copy')) + '</button></div>' +
          '<p class="wt-tip">' + esc(t('wt_pick')) + '</p><p class="hint">' + esc(t('wt_s')) + '</p>' +
          '<button class="btn btn-g fx" id="wtlv">' + icon('close') + '<span>' + esc(t('wt_leave')) + '</span></button>';
        $('#wtcp').onclick = function () {
          var inp = $('.wt-link input'), ok = function () { toast(t('wt_copied')); };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(ok, function () { inp.select(); try { document.execCommand('copy'); ok(); } catch (e) {} });
          else { inp.select(); try { document.execCommand('copy'); ok(); } catch (e) {} }
        };
        $('#wtlv').onclick = function () { Party.leave(); VIEWS.w.paint(); };
        return;
      }
      b.innerHTML = '<span class="cat-kick">' + icon('eye') + '<span>' + esc(t('wt_t')) + '</span></span><h1>' + esc(t('wt_t')) + '</h1><p class="pf-sub">' + esc(t('wt_s')) + '</p>' +
        '<div class="wt-opts"><button class="wt-o fx" id="wtnew">' + icon('plus') + '<b>' + esc(t('wt_new')) + '</b><small>' + esc(t('wt_new_s')) + '</small></button>' +
        '<form class="wt-o wt-j" id="wtj"><span class="wt-o-ic">' + icon('grid') + '</span><b>' + esc(t('wt_join')) + '</b><div class="wt-jr"><input class="fx" name="c" inputmode="numeric" maxlength="6" dir="ltr" placeholder="' + esc(t('wt_code_ph')) + '" autocomplete="off"><button class="btn btn-p fx" type="submit">' + esc(t('wt_go')) + '</button></div></form></div>';
      $('#wtnew').onclick = function () { Party.create(null).then(function () { VIEWS.w.paint(); }); };
      $('#wtj').onsubmit = function (e) { e.preventDefault(); Party.join(this.c.value).then(function () { VIEWS.w.paint(); }); };
    };
    VIEWS.w.paint();
    if (code) Party.join(code).then(function () { history.replaceState(null, '', '#/w'); VIEWS.w.paint(); });
  };

  /* ═════════ DOWNLOADS (inside the device) ═════════ */
  function fmtSize(b) { return b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB'; }
  VIEWS.downloads = function () {
    view.innerHTML = '<div class="page offp"><div class="cat-head"><h1>' + esc(t('off_t')) + '</h1></div><p class="pf-sub">' + esc(t('off_s')) + '</p>' +
      '<div class="off-sp" id="offsp" hidden><div class="off-bar"><i></i></div><small></small></div><div id="offl"><div class="spin" style="margin:60px auto"></div></div></div>';
    if (!window.ShoofOff) { $('#offl').innerHTML = '<div class="empty">' + esc(t('off_none')) + '</div>'; return; }
    function draw() {
      if (route.name !== 'downloads') { window.removeEventListener('shoof:off', onOff); return; }
      ShoofOff.list().then(function (L0) {
        if (route.name !== 'downloads') return;
        if (!L0.length) { $('#offl').innerHTML = '<div class="empty">' + icon('dl') + '<p>' + esc(t('off_none')) + '</p></div>'; return; }
        $('#offl').innerHTML = '<div class="off-l">' + L0.map(function (m) {
          var pr = ShoofOff.progress(m.id), got = pr ? pr.got : m.got, tot = pr ? pr.total : m.total, pct = tot ? Math.min(100, got / tot * 100) : 0;
          var st = m.st === 'done' ? '' : m.wait ? t('off_wait') : m.st === 'run' ? t('off_run') + (tot ? ' · ' + Math.round(pct) + '%' : '') : t('off_pause');
          return '<div class="off-i' + (m.st === 'done' ? ' done' : '') + '" data-id="' + esc(m.id) + '">' +
            '<button class="off-po fx" data-play' + (m.st === 'done' ? '' : ' disabled') + '>' + (m.poster ? '<img src="' + esc(m.poster) + '" alt="" loading="lazy">' : '<span class="tvf-mono">' + esc(String(m.title || '?').charAt(0)) + '</span>') + (m.st === 'done' ? '<span class="pl">' + icon('play') + '</span>' : '') + '</button>' +
            '<div class="off-tx"><b>' + esc(m.title) + '</b>' + (m.kind === 'rec' ? '<small class="off-rec">' + esc(t('off_rec')) + ' · ' + esc(fmtDate(m.at)) + '</small>' : m.sub ? '<small>' + esc(m.sub) + '</small>' : '') +
              '<span class="off-m">' + (got ? fmtSize(got) : '') + (st ? ' · ' + esc(st) : '') + '</span>' +
              (m.st !== 'done' ? '<div class="off-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' : (m.pos && m.dur ? '<div class="off-bar seen"><i style="width:' + Math.round(m.pos / m.dur * 100) + '%"></i></div>' : '')) + '</div>' +
            '<div class="off-ac">' + (m.st === 'run' ? '<button class="btn btn-g btn-sm fx" data-pause>' + esc(t('off_stop')) + '</button>' : m.st === 'pause' ? '<button class="btn btn-p btn-sm fx" data-resume>' + esc(t('off_resume')) + '</button>' : '') +
              '<button class="ib fx" data-del title="' + esc(t('off_del')) + '" aria-label="' + esc(t('off_del')) + '">' + icon('trash') + '</button></div></div>';
        }).join('') + '</div>';
        $$('#offl .off-i').forEach(function (row) {
          var id = row.getAttribute('data-id'), m = null; L0.forEach(function (x) { if (x.id === id) m = x; });
          var pb = $('[data-play]', row); if (pb) pb.onclick = function () { if (m.st === 'done') offPlay(id); };
          var pa = $('[data-pause]', row); if (pa) pa.onclick = function () { ShoofOff.pause(id); };
          var re = $('[data-resume]', row); if (re) re.onclick = function () {
            if (m.pl && m.pl !== S.cur) { toast(t('err_generic')); return; }
            var parts = id.split('@')[0].split(':');
            offSave({ type: parts[0] === 'ep' ? 'ep' : 'vod', id: parts.slice(1).join(':'), x: m.ext, title: m.title, sub: m.sub, poster: m.poster });
          };
          $('[data-del]', row).onclick = function () { if (confirm(t('off_del_q', { n: m.title }))) ShoofOff.remove(id); };
        });
      });
      ShoofOff.usage().then(function (u) {
        if (!u || !u.quota || route.name !== 'downloads') return;
        var sp = $('#offsp'); sp.hidden = false;
        $('.off-bar i', sp).style.width = Math.min(100, u.usage / u.quota * 100).toFixed(1) + '%';
        $('small', sp).textContent = t('off_space', { u: fmtSize(u.usage || 0), q: fmtSize(u.quota) });
      });
    }
    var tmr = 0;
    var onOff = function () { if (tmr) return; tmr = setTimeout(function () { tmr = 0; draw(); }, 400); };
    window.addEventListener('shoof:off', onOff);
    draw();
  };

  /* ═════════ SEARCH ═════════ */
  VIEWS.search = function (q0) {
    view.innerHTML = '<div class="page"><div class="sbox">' + icon('search') + '<input class="fx" id="q" type="search" autocomplete="off" placeholder="' + esc(t('search_ph')) + '"></div>' +
      (S.set.tv || window.ShoofNative || ('ontouchstart' in window && !window.matchMedia('(pointer: fine)').matches) ? '' : '<p class="ck-hint"><button class="fx" id="ckopen" type="button"><kbd>Ctrl</kbd> + <kbd>K</kbd></button> ' + esc(t('ck_hint')) + '</p>') + '<div class="res" id="res"><p class="empty">' + esc(t('search_hint')) + '</p></div></div>';
    var q = $('#q'); q.value = q0 || '';
    if ($('#ckopen')) $('#ckopen').onclick = function () { cmdk(); };
    var seq = 0;
    var run = debounce(function () {
      var v = q.value.trim(); var my = ++seq;
      history.replaceState(null, '', '#/search/' + encodeURIComponent(v));
      if (v.length < 2) { $('#res').innerHTML = '<p class="empty">' + esc(t('search_hint')) + '</p>'; return; }
      $('#res').innerHTML = '<div class="spin" style="margin:40px auto"></div>';
      Promise.all([api('/api/search?q=' + encodeURIComponent(v) + '&lang=' + I18N.lang), lockedCats('live'), S.kind === 'm3u' ? {} : lockedCats('vod'), S.kind === 'm3u' ? {} : lockedCats('series')]).then(function (r) {
        if (my !== seq) return;
        var j = r[0];
        var live = (j.live || []).filter(function (x) { return !r[1][x.c]; }), vod = (j.vod || []).filter(function (x) { return !r[2][x.c]; }), ser = (j.series || []).filter(function (x) { return !r[3][x.c]; });
        if (!live.length && !vod.length && !ser.length) { $('#res').innerHTML = '<p class="empty">' + esc(t('no_results', { q: v })) + '</p>'; return; }
        var html = '';
        if (live.length) html += '<h2>' + esc(t('live')) + '</h2><div class="grid ch">' + live.map(channelCard).join('') + '</div>';
        if (vod.length) html += '<h2>' + esc(t('movies')) + '</h2><div class="grid">' + vod.map(function (x) { return posterCard(x, 'vod'); }).join('') + '</div>';
        if (ser.length) html += '<h2>' + esc(t('series')) + '</h2><div class="grid">' + ser.map(function (x) { return posterCard(x, 'series'); }).join('') + '</div>';
        $('#res').innerHTML = html;
        $$('#res .chc').forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: live[i].id, title: live[i].n, poster: live[i].i, list: live, index: i }); }; });
        hydrate($('#res'));
      });
    }, 280);
    q.addEventListener('input', run);
    if (q0) run();
    setTimeout(function () { q.focus(); }, 60);
  };

  /* ═════════ PROFILES — every saved account is a profile with its own screen ═════════
     Each profile keeps its own list, history and continue-watching (data() is keyed by
     the playlist id). The art is Shoof's own mark: a screen on a stand, tinted in the
     profile's colour, with the red recording light on the one that is on air. */
  var PF_HUES = [4, 22, 38, 150, 188, 214, 262, 338];
  function plHue(p) { return p.hue != null ? p.hue : PF_HUES[hue(p.id) % PF_HUES.length]; }
  function plHost(p) {
    if (p.kind === 'merge') return (p.members || []).map(function (id) { var n = ''; S.pls.forEach(function (x) { if (x.id === id) n = x.name; }); return n; }).filter(Boolean).join(' + ');
    try { return new URL(p.kind === 'm3u' ? p.url : (/^https?:/i.test(p.host) ? p.host : 'http://' + p.host)).hostname; }
    catch (e) { return p.kind === 'm3u' ? 'M3U' : ''; }
  }
  function plMark(p) { var s = initials(p.name); return (s || '·').toUpperCase(); }
  function screenArt(p, on, cls) {
    return '<span class="pf-art' + (cls ? ' ' + cls : '') + '" style="--h:' + plHue(p) + '"><span class="pf-scr"><b>' + esc(plMark(p)) + '</b>' +
      (on ? '<i class="pf-rec"></i>' : '') + '</span><span class="pf-base"></span></span>';
  }
  window.__shoofPicked = false;
  function prunePls() {
    S.pls = S.pls.map(function (p) {
      if (p.kind !== 'merge') return p;
      p.members = (p.members || []).filter(function (id) { return S.pls.some(function (x) { return x.id === id && x.kind === 'xtream'; }); });
      return p;
    }).filter(function (p) { return p.kind !== 'merge' || p.members.length >= 2; });
    if (S.cur && !S.pls.some(function (p) { return p.id === S.cur; })) { S.cur = S.pls[0] ? S.pls[0].id : null; LS.set('cur', S.cur); S.sid = null; S.account = null; S.kind = null; S.cache = {}; }
    savePls();
  }
  function switchTo(id) {
    if (id !== S.cur && isKids() && !S.kidsOpen) return kidsGate(function () { switchTo(id); });
    S.kidsOpen = false;
    window.__shoofPicked = true;
    try { sessionStorage.setItem('shoof:picked', '1'); } catch (x) {}
    if (id === S.cur && S.sid) { go(startHash()); return; }
    if (S.sid && !window.ShoofNative) rawApi('/api/logout');      // free the old account's line on the relay
    S.cur = id; LS.set('cur', id);
    S.sid = null; S.account = null; S.kind = null; S.cache = {}; S.unlocked = {};
    go(startHash());
  }
  function updateChip() {
    var chip = $('#pfchip'), p = curPl();
    if (!chip) return;
    chip.hidden = !p;
    if (p) chip.innerHTML = screenArt(p, false, 'mini');
  }

  VIEWS.profiles = function () {
    var edit = false;
    document.body.classList.add('no-glow');
    function draw() {
      view.innerHTML = '<div class="pf' + (edit ? ' editing' : '') + '"><div class="pf-in">' +
        '<div class="pf-logo">' + logoSvg() + '</div>' +
        '<h1>' + esc(t(edit ? 'pf_edit_t' : 'pf_title')) + '</h1><p class="pf-sub">' + esc(t(edit ? 'pf_edit_s' : 'pf_sub')) + '</p>' +
        '<div class="pf-row">' + S.pls.map(function (p) {
          var on = p.id === S.cur;
          return '<button class="pf-c fx' + (on ? ' on' : '') + '" data-id="' + esc(p.id) + '">' + screenArt(p, on && !edit) +
            (edit ? '<span class="pf-pen">' + icon('sliders') + '</span>' : '') +
            '<span class="pf-n">' + esc(p.name) + '</span><span class="pf-h" dir="ltr">' + (p.kids ? esc(t('kids_pf')) : esc(plHost(p))) + '</span></button>';
        }).join('') +
        (edit ? '' : '<a class="pf-c pf-add fx" href="#/add"><span class="pf-art"><span class="pf-scr">' + icon('plus') + '</span><span class="pf-base"></span></span><span class="pf-n">' + esc(t('pf_add')) + '</span><span class="pf-h">&nbsp;</span></a>') +
        '</div>' +
        '<div class="pf-btns"><button class="btn btn-g fx" id="pfe">' + (edit ? icon('check') + esc(t('done')) : icon('sliders') + esc(t('pf_manage'))) + '</button></div>' +
        '</div></div>';
      $$('.pf-c[data-id]').forEach(function (b) {
        b.onclick = function () { var id = b.getAttribute('data-id'); if (edit) editProfile(id, draw); else switchTo(id); };
      });
      $('#pfe').onclick = function () { if (!edit && isKids() && !S.kidsOpen) return kidsGate(function () { edit = true; draw(); }); edit = !edit; draw(); var f = $('.pf-c', view); if (f) f.focus({ preventScroll: true }); };
      var cur = $('.pf-c.on', view) || $('.pf-c', view);
      if (cur && (document.body.classList.contains('kb') || document.documentElement.classList.contains('tv'))) cur.focus({ preventScroll: true });
    }
    draw();
  };

  /* Easy Merge: pick two or more accounts → one library, each title once, falls back across accounts */
  function mergeDialog() {
    var xs = S.pls.filter(function (p) { return p.kind === 'xtream'; });
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box"><h3>' + esc(t('mg_new')) + '</h3><p class="pf-sub" style="margin:6px 0 14px">' + esc(t('mg_help')) + '</p><div class="form">' +
      '<label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="n" maxlength="40" value="' + esc(t('mg_default')) + '"></label>' +
      '<div class="mg-list">' + xs.map(function (p) { return '<label class="mg-i fx"><input type="checkbox" value="' + esc(p.id) + '" checked><b>' + esc(p.name) + '</b><small dir="ltr">' + esc(plHost(p)) + '</small></label>'; }).join('') + '</div>' +
      '<p class="err" id="mgerr"></p></div><div class="btns"><button class="btn btn-p btn-sm fx" data-ok>' + esc(t('mg_make')) + '</button><button class="btn btn-g btn-sm fx" data-x>' + esc(t('cancel')) + '</button></div></div>';
    document.body.appendChild(m);
    function close() { m.remove(); }
    $('[data-x]', m).onclick = close;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    $('[data-ok]', m).onclick = function () {
      var ids = $$('.mg-i input', m).filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      if (ids.length < 2) { $('#mgerr', m).textContent = t('mg_two'); return; }
      var pl = { id: 'm' + Date.now().toString(36), kind: 'merge', name: $('[name=n]', m).value.trim() || t('mg_default'), members: ids };
      S.pls.push(pl); savePls(); close(); switchTo(pl.id);
    };
  }
  function editProfile(id, done) {
    var p = null; S.pls.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) return;
    var h = plHue(p), sure = false;
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box pf-box"><div class="pf-ed-head">' + screenArt(p, false) + '<div><h3>' + esc(t('pf_edit')) + '</h3><small dir="ltr">' + esc(plHost(p)) + '</small></div></div>' +
      '<div class="form"><label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="n" maxlength="40" value="' + esc(p.name) + '"></label>' +
      '<div class="field"><span>' + esc(t('pf_color')) + '</span><div class="pf-sw">' + PF_HUES.map(function (x) { return '<button type="button" class="fx' + (x === h ? ' on' : '') + '" data-h="' + x + '" style="--h:' + x + '" aria-label="' + x + '"></button>'; }).join('') + '</div></div>' +
      '<label class="mg-i fx" style="margin-top:4px"><input type="checkbox" name="kids"' + (p.kids ? ' checked' : '') + '><b>' + esc(t('kids_pf')) + '</b><small>' + esc(t('kids_pf_s')) + '</small></label>' +
      '<label class="field kmin"' + (p.kids ? '' : ' hidden') + '><span>' + esc(t('kids_limit')) + '</span><select class="fx" name="km">' + [0, 30, 60, 90, 120, 180].map(function (x) { return '<option value="' + x + '"' + ((p.kmin || 0) === x ? ' selected' : '') + '>' + esc(x ? t('kids_lim_n', { n: x }) : t('kids_lim_off')) + '</option>'; }).join('') + '</select></label>' +
      (p.kind === 'xtream' ? '<label class="field"><span>' + esc(t('alts')) + '</span><textarea class="fx" name="a" rows="3" spellcheck="false" autocapitalize="off" dir="ltr">' + esc((p.alts || []).join('\n')) + '</textarea></label>' : '') +
      '</div><div class="btns"><button class="btn btn-p btn-sm fx" data-ok>' + esc(t('save')) + '</button><button class="btn btn-g btn-sm fx" data-x>' + esc(t('cancel')) + '</button>' +
      '<button class="btn btn-g btn-sm fx pf-del" data-del>' + icon('trash') + '<span>' + esc(t('remove')) + '</span></button></div></div>';
    document.body.appendChild(m);
    var art = $('.pf-art', m);
    function close() { m.remove(); }
    $$('.pf-sw button', m).forEach(function (b) {
      b.onclick = function () { h = +b.getAttribute('data-h'); art.style.setProperty('--h', h); $$('.pf-sw button', m).forEach(function (x) { x.classList.toggle('on', x === b); }); };
    });
    $('[name=kids]', m).onchange = function () { $('.kmin', m).hidden = !this.checked; };
    var nameIn = $('[name=n]', m);
    nameIn.oninput = function () { $('b', art).textContent = (initials(nameIn.value) || '·').toUpperCase(); };
    $('[data-x]', m).onclick = close;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    $('[data-ok]', m).onclick = function () {
      p.name = nameIn.value.trim() || p.name; p.hue = h;
      var wantKids = $('[name=kids]', m).checked;
      p.kmin = wantKids ? Number($('[name=km]', m).value) || 0 : 0;
      if (wantKids && !p.kids && !S.set.pin) { askPin(function () { p.kids = true; savePls(); S.cache = {}; updateChip(); close(); done(); }); return; }   // a kids profile needs a code to leave it
      if (p.kids !== wantKids) { p.kids = wantKids; S.cache = {}; }
      var a = $('[name=a]', m);
      if (a) {
        var alts = a.value.split(/[\s,]+/).filter(Boolean).slice(0, 8);
        if (alts.join('\n') !== (p.alts || []).join('\n')) { p.alts = alts; if (p.id === S.cur) { S.sid = null; S.cache = {}; } }   // new addresses: log in again
      }
      savePls(); updateChip(); close(); done();
    };
    $('[data-del]', m).onclick = function () {
      var b = this;
      if (!sure) { sure = true; b.classList.add('warn'); $('span', b).textContent = t('pf_del_sure'); return; }
      if (p.id === S.cur && S.sid && !window.ShoofNative) rawApi('/api/logout');
      S.pls = S.pls.filter(function (x) { return x.id !== p.id; }); savePls(); LS.del('d:' + p.id); prunePls();
      if (S.cur === p.id) { S.cur = S.pls[0] ? S.pls[0].id : null; LS.set('cur', S.cur); S.sid = null; S.account = null; S.kind = null; S.cache = {}; }
      close(); updateChip();
      if (!S.pls.length) go('#/add'); else done();
    };
    setTimeout(function () { nameIn.focus(); }, 50);
  }

  /* ═════════ SETTINGS ═════════ */
  /* ═════════ Easy Doctor: what works on this account ═════════ */
  VIEWS.doctor = function () {
    view.innerHTML = '<div class="page"><div class="set doc"><div class="doc-h"><div><h1>' + esc(t('doc_t')) + '</h1><p class="pf-sub">' + esc(t('doc_s')) + '</p></div>' +
      '<div class="doc-btns"><button class="btn btn-g fx" id="docdl" hidden>' + icon('dl') + '<span>' + esc(t('doc_dl')) + '</span></button><button class="btn btn-p fx" id="docrun">' + icon('recall') + '<span>' + esc(t('doc_run')) + '</span></button></div></div><div id="docout"></div></div></div>';
    function row(state, title, main, sub) {
      return '<div class="li doc-r ' + state + '"><span class="doc-d"></span><div class="lt"><b>' + esc(title) + '</b><small>' + esc(main) + (sub ? '<br>' + esc(sub) : '') + '</small></div></div>';
    }
    function secs(ms) { return (ms / 1000).toFixed(1); }
    function tiles(j) {
      var c = j.checks || {}, out = [];
      var one = function (k, v, u, tone, q) { out.push('<div class="dt ' + tone + '"><small>' + esc(t(k)) + '</small><b>' + esc(v) + '<em>' + esc(u) + '</em></b><i style="--q:' + q + '"></i></div>'); };
      var msq = function (ms, good, ok) { return ms <= good ? 'ok' : ms <= ok ? 'warn' : 'bad'; };
      if (c.server && c.server.ok) one('doc_k_reply', secs(c.server.ms), t('doc_u_s'), msq(c.server.ms, 1500, 4000), Math.max(.08, 1 - c.server.ms / 6000));
      if (c.live && c.live.ok) one('doc_k_live', secs(c.live.ms), t('doc_u_s'), msq(c.live.ms, 2500, 6000), Math.max(.08, 1 - c.live.ms / 9000));
      if (c.vod && c.vod.ok) one('doc_k_vod', secs(c.vod.ms), t('doc_u_s'), msq(c.vod.ms, 3000, 7000), Math.max(.08, 1 - c.vod.ms / 10000));
      var mb = (c.vod && c.vod.mbps) || (c.live && c.live.mbps);
      if (mb) one('doc_k_speed', String(mb), t('doc_u_mb'), mb >= 6 ? 'ok' : 'warn', Math.min(1, mb / 30));
      return out.length ? '<div class="doc-tiles">' + out.join('') + '</div>' : '';
    }
    function run() {
      var box = $('#docout'), btn = $('#docrun');
      var stp = ['doc_st_srv', 'doc_st_acc', 'doc_st_cnt', 'doc_st_play', 'doc_st_sp'];
      box.innerHTML = '<div class="dscan"><div class="dscan-r" aria-hidden="true"><i></i><i></i><i></i><b>' + icon('recall') + '</b></div><div class="dscan-t"><b>' + esc(t('doc_now')) + '</b><small>' + esc(t('doc_wait')) + '</small>' +
        '<ol>' + stp.map(function (k, i) { return '<li style="--i:' + i + '"><span></span>' + esc(t(k)) + '</li>'; }).join('') + '</ol></div></div>';
      btn.disabled = true; $('#docdl').hidden = true;
      return api('/api/doctor').then(function (j) {
        if (route.name !== 'doctor') return;
        btn.disabled = false;
        var parts = j.kind === 'merge' ? (j.parts || []) : [j];
        var body = parts.map(function (pt) {
          return (j.kind === 'merge' ? '<div class="doc-acc">' + esc(pt.name) + '</div>' : '') + accLife(pt.account) + tiles(pt) +
            '<h3 class="doc-sh">' + esc(t('doc_details')) + '</h3><div class="card">' + one(pt) + '</div>';
        }).join('');
        box.innerHTML = '<div class="doc-res">' + body + '</div>';
        var all = $$('.doc-r', box), good = all.filter(function (r) { return r.classList.contains('ok'); }).length, bad = all.length - good;
        box.insertAdjacentHTML('afterbegin', '<div class="doc-sum ' + (bad ? ($$('.doc-r.bad', box).length ? 'bad' : 'warn') : 'ok') + '"><div class="doc-ring" style="--p:' + (all.length ? good / all.length : 0) + '"><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19"/><circle class="v" cx="22" cy="22" r="19" pathLength="100"/></svg><b>' + good + '<small>/' + all.length + '</small></b></div>' +
          '<div><b>' + esc(bad ? t('doc_issues', { n: bad }) : t('doc_all_ok')) + '</b><small>' + esc(t('doc_score', { a: good, b: all.length })) + ' · ' + esc(new Date().toLocaleTimeString(I18N.lang, { hour: '2-digit', minute: '2-digit' })) + '</small></div></div>');
        $$('.doc-res > *', box).forEach(function (el, i) { el.style.animationDelay = (i * 70) + 'ms'; });
        $$('.doc-r', box).forEach(function (el, i) { el.style.animationDelay = (240 + i * 60) + 'ms'; });
        var dl = $('#docdl'); dl.hidden = false;
        dl.onclick = function () {
          var pl = curPl(), lines = [t('doc_rep') + ' — IPTV Easy Player Pro', t('doc_at') + ': ' + new Date().toLocaleString(I18N.lang), (pl && pl.name ? pl.name : ''), ''];
          lines.push($('.doc-sum > div:last-child b', box).textContent.trim() + ' — ' + $('.doc-sum > div:last-child small', box).textContent.trim(), '');
          $$('.acl, .doc-tiles, .doc-acc, .doc-r', box).forEach(function (el) {
            if (el.classList.contains('doc-acc')) { lines.push('', '■ ' + el.textContent.trim()); return; }
            if (el.classList.contains('acl')) { lines.push($$('small, b, span', el).map(function (x) { return x.textContent.trim(); }).filter(Boolean).join(' · ')); return; }
            if (el.classList.contains('doc-tiles')) { $$('.dt', el).forEach(function (x) { lines.push('  ' + $('small', x).textContent + ': ' + $('b', x).firstChild.textContent + ' ' + $('b em', x).textContent); }); return; }
            var mark = el.classList.contains('ok') ? '[✓]' : el.classList.contains('warn') ? '[!]' : '[✗]';
            lines.push(mark + ' ' + $('b', el).textContent + ': ' + $('small', el).innerText.replace(/\n+/g, ' — '));
          });
          var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' }), a = document.createElement('a');
          a.href = URL.createObjectURL(blob); a.download = 'account-check-' + new Date().toISOString().slice(0, 10) + '.txt';
          document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.parentNode.removeChild(a); }, 1500);
        };
      }, function (e) { btn.disabled = false; var k = 'err_' + ((e && e.code) || 'generic'); box.innerHTML = row('bad', t('doc_server'), t(k) !== k ? t(k, { s: '' }) : t('err_generic')); });
    }
    function one(j) {
      {
        var c = j.checks || {}, h = '', acc = j.account || {};
        if (j.kind === 'xtream') {
          h += c.server && c.server.ok ? row(c.server.ms > 4000 ? 'warn' : 'ok', t('doc_server'), t('doc_reply', { s: secs(c.server.ms) }), c.server.ms > 4000 ? t('doc_slow') : '')
                                       : row('bad', t('doc_server'), c.server && c.server.why === 'waf' ? t('err_provider_blocked') : t('doc_noreply'));
          if (!c.server || !c.server.ok) return h;
          var days = acc.exp ? Math.ceil((acc.exp - Date.now()) / 864e5) : null;
          var st = acc.status && acc.status !== 'Active' ? 'bad' : days !== null && days <= 3 ? 'warn' : 'ok';
          var main = (acc.status === 'Active' || !acc.status ? t('doc_active') : acc.status) + (acc.trial ? ' · ' + t('doc_trial') : '') +
            (days === null ? ' · ' + t('doc_noexp') : days < 0 ? ' · ' + t('doc_expired') : ' · ' + t('doc_days', { n: days }) + ' (' + fmtDate(acc.exp) + ')');
          h += row(st, t('doc_acc'), main, acc.max ? t('doc_conns', { a: acc.active, m: acc.max }) + (acc.max && acc.active >= acc.max ? ' — ' + t('doc_full') : '') : '');
        }
        function cnt(n, cats) { return n !== null && n !== undefined ? String(n) : cats ? t('doc_cats', { n: cats }) : '0'; }
        h += row((j.live || j.liveCats || j.vod || j.vodCats || j.series || j.seriesCats) ? 'ok' : 'bad', t('doc_content'),
          t('live') + ' ' + cnt(j.live, j.liveCats) + ' · ' + t('movies') + ' ' + cnt(j.vod, j.vodCats) + ' · ' + t('series') + ' ' + cnt(j.series, j.seriesCats));
        if (j.skipped) h += row('warn', t('doc_play'), t('doc_skipped'));
        function playRow(k, title) {
          var x = c[k]; if (!x) return '';
          if (x.ok) {
            var sub = '';
            if (x.mbps) sub = t('doc_speed', { n: x.mbps }) + ' — ' + (x.mbps >= 25 ? t('doc_sp_4k') : x.mbps >= 6 ? t('doc_sp_hd') : t('doc_sp_low'));
            return row(x.mbps && x.mbps < 6 ? 'warn' : 'ok', title, t('doc_ok') + ' · ' + t('doc_start', { s: secs(x.ms) }), sub);
          }
          if (x.why === 'http' && acc.max && acc.active >= acc.max) x.why = 'busy';
          var why = x.why === 'busy' ? t('doc_busy') : x.why === 'refused' ? t(k === 'live' ? 'doc_ref_live' : 'doc_ref_vod') : x.why === 'http' ? t('doc_http', { s: x.status }) : t('doc_noreply');
          return row(x.why === 'busy' ? 'warn' : 'bad', title, why + (x.tried > 1 ? ' (' + t('doc_tried', { n: x.tried }) + ')' : ''), x.why === 'refused' && acc.trial && k === 'vod' && c.live && c.live.ok ? t('doc_trial_hint') : '');
        }
        h += playRow('live', t('live')) + playRow('vod', t('movies'));
        return h;
      }
    }
    $('#docrun').onclick = run;
    return run();
  };

  /* settings: a list of the sections to jump to (side column on wide screens, a strip on narrow ones) */
  /* this device: a lasting id, a kind and a name the person can change */
  function devId() { var k = 'shoof:dev', v = ''; try { v = localStorage.getItem(k) || ''; if (!v) { v = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem(k, v); } } catch (e) { v = 'tmp'; } return v; }
  function devKind() { var u = navigator.userAgent; return S.set.tv || /smart-?tv|web0s|tizen|bravia|aft[a-z]|googletv|android tv/i.test(u) ? 'tv' : /ipad|tablet/i.test(u) || (/android/i.test(u) && !/mobile/i.test(u)) ? 'tablet' : /iphone|android.+mobile|mobile/i.test(u) ? 'phone' : 'pc'; }
  function devDefault() { var u = navigator.userAgent; return t(devKind() === 'tv' ? 'dv_tv' : /iphone/i.test(u) ? 'dv_iphone' : /ipad/i.test(u) ? 'dv_ipad' : /android/i.test(u) ? (/mobile/i.test(u) ? 'dv_android' : 'dv_atab') : /windows/i.test(u) ? 'dv_win' : /mac os/i.test(u) ? 'dv_mac' : 'dv_pc'); }
  function devQ(extra) { var n = ''; try { n = localStorage.getItem('shoof:devn') || ''; } catch (e) {} return '/api/devices?id=' + devId() + '&k=' + devKind() + '&n=' + encodeURIComponent(n || devDefault()) + (extra || ''); }
  var setTab = 0;   // the settings section on show, kept while the app is open
  function setIndex() {
    var set = $('.set'); if (!set) return;
    var secs = $$('section', set).filter(function (s) { return !s.hidden && $('h3', s); });
    var SIC = { dv_t: 'pc', playlists: 'list', language: 'globe', player_set: 'play', pr_t: 'phone', bk_sec: 'recall', tm_t: 'film', parental: 'lock', about: 'star', more: 'sliders' };
    secs.forEach(function (s) {
      var h = $('h3', s); if (h.getAttribute('data-ic')) return;
      var ic = 'gear'; for (var k in SIC) if (h.textContent.trim() === t(k)) { ic = SIC[k]; break; }
      h.setAttribute('data-ic', ic); h.insertAdjacentHTML('afterbegin', '<span class="sh-ic">' + icon(ic) + '</span>');
    });
    secs.forEach(function (s, i) { s.id = 'st' + i; });
    var nav = document.createElement('nav'); nav.className = 'set-ix';
    nav.innerHTML = secs.map(function (s, i) { return '<button class="fx' + (i ? '' : ' on') + '" data-j="' + i + '">' + icon($('h3', s).getAttribute('data-ic') || 'gear') + '<span>' + esc($('h3', s).textContent) + '</span></button>'; }).join('');
    set.parentNode.insertBefore(nav, set); set.parentNode.classList.add('set-w');
    var bs = $$('button', nav);
    function mark(i) { bs.forEach(function (b, k) { b.classList.toggle('on', k === i); }); }
    /* one section at a time: the index on the side (chips on phones) picks which */
    function show(i, focus) {
      secs.forEach(function (x, k) { x.classList.toggle('set-off', k !== i); });
      mark(i); setTab = i;
      if (focus && document.body.classList.contains('kb')) { var f = $('.card .fx', secs[i]) || $('.fx', secs[i]); if (f) try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
      var on = bs[i]; if (on && on.scrollIntoView && window.innerWidth <= 1100) on.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    bs.forEach(function (b, i) { b.onclick = function () { show(i, true); if (window.pageYOffset > 200) window.scrollTo(0, 0); }; });
    show(Math.min(setTab, secs.length - 1));
  }
  function accLife(a, name) {
    if (!a || (!a.exp && !a.created && !a.status)) return '';
    var now = Date.now(), days = a.exp ? Math.ceil((a.exp - now) / 864e5) : null;
    var tone = days === null ? 'ok' : days < 0 ? 'bad' : days <= 3 ? 'warn' : 'ok';
    var pct = a.exp && a.created && a.exp > a.created ? Math.max(0, Math.min(100, (now - a.created) / (a.exp - a.created) * 100)) : (days === null ? 0 : 100 - Math.max(0, Math.min(100, days / 30 * 100)));
    var big = days === null ? t('acc_open') : days < 0 ? t('acc_gone') : days === 0 ? t('acc_today') : days === 1 ? t('acc_left1') : t('acc_left', { n: days });
    return '<div class="acl ' + tone + '"><div class="acl-top"><div><small>' + esc(name || t('acc_t')) + (a.trial ? ' · ' + esc(t('doc_trial')) : '') + '</small><b>' + esc(big) + '</b></div>' +
      (a.max ? '<span class="acl-cn">' + esc(t('doc_conns', { a: a.active || 0, m: a.max })) + '</span>' : '') + '</div>' +
      '<div class="acl-bar"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="acl-d">' + (a.created ? '<div><small>' + esc(t('acc_from')) + '</small><span>' + esc(fmtDate(a.created)) + '</span></div>' : '') +
      '<div><small>' + esc(t('acc_to')) + '</small><span>' + esc(a.exp ? fmtDate(a.exp) : t('acc_open')) + '</span></div></div>' +
      (tone !== 'ok' ? '<p class="acl-w">' + esc(t('acc_warn')) + '</p>' : '') + '</div>';
  }

  VIEWS.settings = function () {
    var a = S.account || {};
    var langs = I18N.list().map(function (l) { return '<option value="' + l.code + '"' + (l.code === I18N.lang ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
    function sw(k) { return '<button class="switch fx' + (S.set[k] ? ' on' : '') + '" data-sw="' + k + '" role="switch" aria-checked="' + (!!S.set[k]) + '"></button>'; }
    view.innerHTML = '<div class="page"><div class="set"><h1>' + esc(t('settings')) + '</h1>' +
      '<section><h3>' + esc(t('playlists')) + '</h3>' + (curPl() && curPl().kind !== 'merge' ? accLife(a) : '') + '<div class="card">' + S.pls.map(function (p) {
        var on = p.id === S.cur;
        var sub = p.kind === 'm3u' ? 'M3U' : p.kind === 'merge' ? t('mg_of', { n: plHost(p) }) : p.kind === 'stalker' ? ('MAC ' + p.mac + ' · ' + String(p.host).replace(/^https?:\/\//, '')) : (p.user + ' · ' + String(p.host).replace(/^https?:\/\//, ''));
        if (on && a.exp && p.kind === 'merge') sub += ' · ' + t('expires') + ' ' + fmtDate(a.exp);
        var hu = p.hue != null ? p.hue : (String(p.name || '').split('').reduce(function (h, ch) { return (h * 31 + ch.charCodeAt(0)) % 360; }, 7));
        return '<div class="li pl-row' + (on ? ' cur' : '') + '"><span class="pav" style="--h:' + hu + '">' + esc((p.name || '?').trim().charAt(0).toUpperCase()) + '</span><div class="lt"><b>' + esc(p.name) + (on ? '<em class="pl-on">' + esc(t('in_use')) + '</em>' : '') + '</b><small>' + esc(sub) + '</small></div><div class="act">' +
          (on ? '' : '<button class="btn btn-g btn-sm fx" data-use="' + p.id + '">' + esc(t('switch')) + '</button>') +
          '<button class="ib fx" data-del="' + p.id + '" aria-label="' + esc(t('remove')) + '">' + icon('trash') + '</button></div></div>';
      }).join('') + (window.ShoofNative && !ShoofNative.full ? '' : '<div class="li"><div class="lt"><b>' + esc(t('rf_t')) + '</b><small id="rfsub">' + esc(t('rf_auto')) + '</small></div><button class="btn btn-g btn-sm fx" id="rfgo">' + icon('recall') + '<span>' + esc(t('rf_go')) + '</span></button></div>') +
        '<div class="li"><div class="lt">' + (window.ShoofNative && !ShoofNative.full ? '' : '<a class="btn btn-g btn-sm fx" href="#/doctor">' + esc(t('doc_t')) + '</a>') +   /* account check + merge: the web relay and the iPhone engine (not the Android one yet) */
        ((!window.ShoofNative || ShoofNative.full) && S.pls.filter(function (p) { return p.kind === 'xtream'; }).length >= 2 ? ' <button class="btn btn-g btn-sm fx" id="mkmerge">' + esc(t('mg_new')) + '</button>' : '') + '</div><a class="btn btn-g btn-sm fx" href="#/add">' + icon('plus') + esc(t('add_another')) + '</a></div></div></section>' +
      '<section><h3>' + esc(t('language')) + '</h3><div class="card"><div class="li"><span class="lt"><b>' + icon('globe') + '</b></span><select class="fx" id="lang">' + langs + '</select></div></div></section>' +
      '<section><h3>' + esc(t('player_set')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('auto_next')) + '</b></div>' + sw('autoNext') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('remember_vol')) + '</b></div>' + sw('rememberVol') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('view_mode')) + '</b><small id="modesub">' + esc(t('vm_' + (S.set.mode || 'std') + '_s')) + '</small></div><select class="fx" id="vmode">' + ['std', 'cinema', 'sport', 'classic', 'simple'].map(function (m) { return '<option value="' + m + '"' + ((S.set.mode || 'std') === m ? ' selected' : '') + '>' + esc(t('vm_' + m)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('start_pg')) + '</b><small>' + esc(t('start_pg_s')) + '</small></div><select class="fx" id="startpg">' + STARTS.filter(function (k) { return k !== 'guide' || S.kind !== 'm3u'; }).map(function (k) { return '<option value="' + k + '"' + ((S.set.start || 'home') === k ? ' selected' : '') + '>' + esc(t(k)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('th_t')) + '</b></div><select class="fx" id="theme">' + ['dark', 'light', 'auto'].map(function (m) { return '<option value="' + m + '"' + ((S.set.theme || 'dark') === m ? ' selected' : '') + '>' + esc(t('th_' + m)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('theme_motion')) + '</b></div>' + sw('calm') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('tv_mode')) + '</b></div>' + sw('tv') + '</div>' +
      '</div></section>' +
      (Pair.can() ? '<section><h3>' + esc(t('pr_t')) + '</h3><div class="card"><div class="li"><div class="lt"><b>' + esc(t('pr_use')) + '</b><small>' + esc(t('pr_use_s')) + '</small></div><button class="btn btn-g btn-sm fx" id="prgo">' + esc(t('pr_show')) + '</button>' +
        (Pair.on() ? '<button class="btn btn-g btn-sm fx" id="proff" style="margin-inline-start:8px">' + esc(t('pr_end')) + '</button>' : '') + '</div>' +
        (Move.can() ? '<div class="li"><div class="lt"><b>' + esc(t('mv_get')) + '</b><small>' + esc(t('mv_get_l')) + '</small></div><button class="btn btn-g btn-sm fx" id="mvget">' + esc(t('pr_show')) + '</button></div>' +
          '<div class="li"><div class="lt"><b>' + esc(t('mv_send')) + '</b><small>' + esc(t('mv_send_l')) + '</small></div><a class="btn btn-g btn-sm fx" href="#/s">' + esc(t('mv_open')) + '</a></div>' : '') +
        '</div></section>' + (Move.canFile() ? '<section><h3>' + esc(t('bk_sec')) + '</h3><div class="card">' : '<section hidden><div>') +
        (Move.canFile() ? '<div class="li"><div class="lt"><b>' + esc(t('bk_out')) + '</b><small>' + esc(t('bk_out_l')) + '</small></div><button class="btn btn-g btn-sm fx" id="bkout">' + esc(t('bk_save')) + '</button></div>' +
          '<div class="li"><div class="lt"><b>' + esc(t('bk_in')) + '</b><small>' + esc(t('bk_in_l')) + '</small></div><button class="btn btn-g btn-sm fx" id="bkin">' + esc(t('bk_pick')) + '</button><input type="file" id="bkfile" accept=".json,application/json" hidden></div>' : '') +
        '</div></section>' : '') +
      '<section><h3>' + esc(t('tm_t')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('tm_use')) + '</b><small>' + esc(t('tm_s')) + '</small></div>' + sw('tmdb') + '</div>' +
        '<div class="li tm-k"' + (S.set.tmdb ? '' : ' hidden') + '><div class="lt" style="flex:1"><b>' + esc(t('tm_key')) + '</b><small id="tmst">' + esc(S.set.tmdbKey ? t('tm_saved') : t('tm_how')) + '</small>' +
          '<div class="tm-row"><input class="fx" id="tmkey" type="password" autocomplete="off" spellcheck="false" dir="ltr" maxlength="400" value="' + esc(S.set.tmdbKey || '') + '"><button class="btn btn-g btn-sm fx" id="tmsave">' + esc(t('save')) + '</button></div></div></div>' +
        '<div class="li"' + (S.set.tmdb ? '' : ' hidden') + ' id="tmcr"><div class="lt"><small>' + esc(t('tm_credit')) + '</small></div></div>' +
      '</div></section>' +
      (window.ShoofNative || !curPl() || curPl().kind !== 'xtream' ? '' : '<section id="devsec"><h3>' + esc(t('dv_t')) + '</h3><div id="devl"><div class="spin" style="margin:30px auto"></div></div><p class="hint">' + esc(t('dv_note')) + '</p></section>') +
      '<section><h3>' + esc(t('parental')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('lock_adult')) + '</b></div>' + sw('lockAdult') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('pin')) + '</b><small>' + (S.set.pin ? '••••' : '—') + '</small></div><button class="btn btn-g btn-sm fx" id="setpin">' + esc(t('set_pin')) + '</button></div>' +
      '</div></section>' +
      '<section><h3>' + esc(t('about')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('clear_hist')) + '</b></div><button class="btn btn-g btn-sm fx" id="clr">' + esc(t('clear_hist')) + '</button></div>' +
        '<div class="li"><div class="lt"><b>IPTV Easy Player Pro</b><small>' + esc(t('version')) + ' ' + VERSION + ' · ' + esc(t('legal')) + '</small></div></div>' +
      '</div></section></div></div>';
    (function () { var dv = $('#devl'), first = $('.set section'); if (dv && first) first.parentNode.insertBefore(dv.parentNode, first.nextSibling); })();   // devices sit next to the playlists
    setIndex();
    if ($('#devl')) (function devs(extra) {
      api(devQ(extra)).then(function (j) {
        var box = $('#devl'); if (!box) return;
        if (j.off || !j.items) { box.innerHTML = '<p class="hint">' + esc(t('dv_none')) + '</p>'; return; }
        box.innerHTML = '<div class="dv-head">' + icon('tv') + '<div>' + (j.max ? '<b>' + esc(t('dv_max', { m: j.max })) + '</b>' : '') + '<small>' + esc(t('dv_act', { a: j.active || 0 })) + '</small></div></div><div class="card">' +
          j.items.map(function (d) {
            return '<div class="li dv' + (d.me ? ' me' : '') + '"><span class="dv-ic">' + icon(d.k === 'tv' ? 'tv' : d.k === 'pc' ? 'pc' : 'phone') + '</span><div class="lt"><b>' + esc(d.n || t('dv_pc')) + (d.me ? ' <em class="dv-me">' + esc(t('dv_me')) + '</em>' : '') + '</b><small>' + esc(t('dv_seen', { w: ago(d.seen) })) + '</small></div>' +
              (d.me ? '<button class="btn btn-g btn-sm fx" data-ren>' + esc(t('dv_ren')) + '</button>' : '<button class="ib fx" data-forget="' + esc(d.id) + '" title="' + esc(t('dv_forget')) + '" aria-label="' + esc(t('dv_forget')) + '">' + icon('close') + '</button>') + '</div>';
          }).join('') + '</div>';
        var rn = $('#devl [data-ren]'); if (rn) rn.onclick = function () {
          var cur = ''; j.items.forEach(function (d) { if (d.me) cur = d.n; });
          var v = prompt(t('dv_ren_q'), cur || devDefault()); if (v === null) return; v = v.trim().slice(0, 40); if (!v) return;
          try { localStorage.setItem('shoof:devn', v); } catch (e) {}
          devs('&set=1');
        };
        $$('#devl [data-forget]').forEach(function (b) { b.onclick = function () { devs('&forget=' + encodeURIComponent(b.getAttribute('data-forget'))); }; });
      }).catch(function () { var box = $('#devl'); if (box) box.innerHTML = ''; });
    })('');
    if (!$('.acl') && curPl() && curPl().kind !== 'merge') ensureSession().then(function () {
      if (route.name !== 'settings' || $('.acl')) return;
      var c = $('.set section .card'); if (c && S.account) c.insertAdjacentHTML('beforebegin', accLife(S.account));
    }).catch(function () {});
    $('#lang').onchange = function () { I18N.set(this.value); applyStatic(); render(); };
    $$('[data-sw]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-sw'); S.set[k] = !S.set[k]; saveSet();
        b.classList.toggle('on', !!S.set[k]); b.setAttribute('aria-checked', !!S.set[k]);
        applyModes(); S.cache = {};
        if (k === 'tmdb') { $$('.tm-k, #tmcr').forEach(function (x) { x.hidden = !S.set.tmdb; }); if (S.set.tmdb && $('#tmkey')) $('#tmkey').focus(); }
      };
    });
    if ($('#prgo')) $('#prgo').onclick = function () { Pair.show('rc'); };
    if ($('#mvget')) $('#mvget').onclick = function () { Move.receive(); };
    if ($('#bkout')) $('#bkout').onclick = function () { Move.backupOut(); };
    if ($('#bkin')) { $('#bkin').onclick = function () { $('#bkfile').value = ''; $('#bkfile').click(); }; $('#bkfile').onchange = function () { Move.backupIn(this.files && this.files[0]); }; }
    if ($('#proff')) $('#proff').onclick = function () { Pair.end(); this.parentNode.removeChild(this); };
    $('#tmsave').onclick = function () {
      var k = $('#tmkey').value.trim(), st = $('#tmst'), btn = this;
      if (!k) { S.set.tmdbKey = ''; saveSet(); st.textContent = t('tm_how'); return; }
      btn.disabled = true; st.textContent = t('tm_checking');
      Tmdb.check(k).then(function (ok) {
        btn.disabled = false;
        if (ok === false) { st.textContent = t('tm_bad'); return; }
        S.set.tmdbKey = k; saveSet(); LS.del('tm');
        st.textContent = ok ? t('tm_saved') : t('tm_offline'); toast(t('saved'));
      });
    };
    $('#setpin').onclick = function () {
      var had = S.set.pin;
      function setNew() { S.set.pin = ''; askPin(function () { toast(t('saved')); render(); }); }
      if (had) askPin(setNew); else setNew();
    };
    if ($('#mkmerge')) $('#mkmerge').onclick = function () { mergeDialog(); };
    if ($('#rfgo')) { rfShow(); $('#rfgo').onclick = function () { refreshList(this); }; }
    $('#theme').onchange = function () { S.set.theme = this.value; saveSet(); applyModes(); };
    $('#startpg').onchange = function () { S.set.start = this.value; saveSet(); toast(t('saved')); };
    $('#vmode').onchange = function () { S.set.mode = this.value; saveSet(); applyModes(); S.cache = {}; $('#modesub').textContent = t('vm_' + S.set.mode + '_s'); toast(t('saved')); };
    $('#clr').onclick = function () { var d = data(); d.cont = {}; d.recent = []; saveData(d); toast(t('cleared')); };
    $$('[data-use]').forEach(function (b) { b.onclick = function () { switchTo(b.getAttribute('data-use')); }; });
    $$('[data-del]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-del');
        S.pls = S.pls.filter(function (p) { return p.id !== id; }); savePls(); LS.del('d:' + id); prunePls();
        if (S.cur === id) { S.cur = S.pls[0] ? S.pls[0].id : null; LS.set('cur', S.cur); if (S.sid) rawApi('/api/logout'); S.sid = null; S.account = null; S.cache = {}; }
        render();
      };
    });
  };

  /* ───────── modes: TV / calm ───────── */
  function detectTv() { return /SmartTV|SMART-TV|Tizen|Web0S|WebOS|NetCast|BRAVIA|VIDAA|AFT[A-Z]|GoogleTV|Android TV|CrKey|HbbTV/i.test(navigator.userAgent); }
  function applyModes() {
    var tv = S.set.tv === null ? detectTv() : !!S.set.tv;
    document.documentElement.classList.toggle('tv', tv);
    document.documentElement.classList.toggle('calm', !!S.set.calm);
    var th = S.set.theme || 'dark', sys = window.matchMedia && matchMedia('(prefers-color-scheme: light)');
    var light = th === 'light' || (th === 'auto' && sys && sys.matches);
    document.documentElement.classList.toggle('light', light);
    $$('img.lgi').forEach(function (im) {   // the word mark in graphite on light pages (the welcome wall stays dark)
      if (im.closest && im.closest('.wel, .wel-intro')) return;
      var s0 = im.getAttribute('src') || '', s1 = s0.replace(/(iep-logo(?:-animated)?)(?:-light)?\.svg/, '$1' + (light ? '-light' : '') + '.svg');
      if (s1 !== s0) im.setAttribute('src', s1);
    });
    var mc = document.querySelector('meta[name=theme-color]'); if (mc) mc.setAttribute('content', light ? '#f6f4f0' : '#070708');
    if (sys && !applyModes.watch) { applyModes.watch = true; var on = function () { if ((S.set.theme || 'dark') === 'auto') applyModes(); }; if (sys.addEventListener) sys.addEventListener('change', on); else if (sys.addListener) sys.addListener(on); }
    ['cinema', 'sport', 'classic', 'simple'].forEach(function (m) { document.documentElement.classList.toggle('m-' + m, S.set.mode === m); });
    if (tv) document.body.classList.add('kb');
  }

  /* ───────── spatial navigation for remotes and keyboards ───────── */
  function focusables() {
    return $$('.fx, .pc, .chc, .chrow, .ep, #stage').filter(function (el) {
      if (el.disabled) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && !el.closest('[hidden]') && getComputedStyle(el).visibility !== 'hidden';
    });
  }
  function moveFocus(dir) {
    var cur = document.activeElement;
    var list = focusables();
    if (!cur || cur === document.body || list.indexOf(cur) < 0) {
      // start in the page itself (the cover stage on home), not on the logo
      var first = list.filter(function (el) { return el.closest('#view'); })[0] || list[0];
      if (first) first.focus();
      return true;
    }
    // from the cover stage, ▼ lands on Play (the thing people want), not on whichever button is nearest
    if (cur.id === 'stage' && dir === 'down') { var pb = $('#meta [data-play]'); if (pb) { pb.focus({ preventScroll: true }); pb.scrollIntoView({ block: 'nearest' }); return true; } }
    if (dir === 'up' && cur.closest('#meta')) { var sg = $('#stage'); if (sg) { sg.focus({ preventScroll: true }); sg.scrollIntoView({ block: 'nearest' }); return true; } }
    var a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    var best = null, bs = Infinity, inTop = !!cur.closest('.top');
    list.forEach(function (el) {
      if (el === cur) return;
      var b = el.getBoundingClientRect(), bx = b.left + b.width / 2, by = b.top + b.height / 2;
      var dx = bx - ax, dy = by - ay, main, cross;
      // ◀ ▶ stay on the same row: never jump up to the top bar from the last card
      if ((dir === 'left' || dir === 'right') && (b.bottom <= a.top || b.top >= a.bottom)) return;
      // the fixed top bar can overlap a scrolled row; reach it only with ▲
      if (dir !== 'up' && !inTop && el.closest('.top')) return;
      if (dir === 'left') { if (b.right > a.left + 4) return; main = -dx; cross = Math.abs(dy); }
      else if (dir === 'right') { if (b.left < a.right - 4) return; main = dx; cross = Math.abs(dy); }
      else if (dir === 'up') { if (b.bottom > a.top + 4) return; main = -dy; cross = Math.abs(dx); }
      else { if (b.top < a.bottom - 4) return; main = dy; cross = Math.abs(dx); }
      var sc = main + cross * 2.2;
      if (sc < bs) { bs = sc; best = el; }
    });
    if (best) {
      best.focus({ preventScroll: true });
      if (best.scrollIntoView) best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: S.set.calm ? 'auto' : 'smooth' });
      return true;
    }
    return false;
  }
  /* ═════════ quick bar (Ctrl+K): pages, settings, accounts and the library from one box ═════════ */
  function cmdk() {
    if ($('.cmdk') || isKids() || !S.pls.length) return;
    var back = document.activeElement, box = document.createElement('div');
    box.className = 'cmdk'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', t('ck_t'));
    box.innerHTML = '<div class="cmdk-in"><div class="cmdk-q">' + icon('search') + '<input class="fx" type="text" autocomplete="off" spellcheck="false" placeholder="' + esc(t('ck_ph')) + '" aria-label="' + esc(t('ck_t')) + '"><kbd>Esc</kbd></div><div class="cmdk-l" role="listbox"></div></div>';
    document.body.appendChild(box);
    var inp = $('input', box), ul = $('.cmdk-l', box), items = [], sel = 0, seq = 0;
    function close() { if (box.parentNode) box.parentNode.removeChild(box); if (back && back.focus) try { back.focus(); } catch (x) {} }
    function base() {
      var L = [
        { g: 'go', ic: 'home', n: t('home'), run: function () { go('#/home'); } },
        { g: 'go', ic: 'live', n: t('live'), run: function () { go('#/live'); } },
        { g: 'go', ic: 'film', n: t('movies'), run: function () { go('#/movies'); } },
        { g: 'go', ic: 'series', n: t('series'), run: function () { go('#/series'); } },
        { g: 'go', ic: 'bookmark', n: t('mylist'), run: function () { go('#/mylist'); } },
        { g: 'go', ic: 'gear', n: t('settings'), run: function () { go('#/settings'); } },
        { g: 'go', ic: 'plus', n: t('add_another'), run: function () { go('#/add'); } }
      ];
      if (S.kind !== 'm3u') L.splice(2, 0, { g: 'go', ic: 'clock', n: t('g_full'), run: function () { go('#/guide/'); } });
      var light = document.documentElement.classList.contains('light');
      L.push({ g: 'do', ic: 'moon', n: t('th_t') + ': ' + t(light ? 'th_dark' : 'th_light'), run: function () { S.set.theme = light ? 'dark' : 'light'; saveSet(); applyModes(); } });
      S.pls.forEach(function (p) { if (p.id !== S.cur && !p.kids) L.push({ g: 'acc', ic: 'globe', n: t('ck_use', { n: p.name }), run: function () { switchTo(p.id); } }); });
      return L;
    }
    function fold(s) { return String(s || '').toLowerCase().replace(/[\u064B-\u065F\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); }
    function paint() {
      if (!items.length) { ul.innerHTML = '<p class="cmdk-none">' + esc(t('no_results', { q: inp.value.trim() })) + '</p>'; return; }
      var last = '';
      ul.innerHTML = items.map(function (it, i) {
        var h = it.g !== last ? '<div class="cmdk-g">' + esc(t('ck_' + it.g)) + '</div>' : ''; last = it.g;
        return h + '<button class="cmdk-i fx' + (i === sel ? ' on' : '') + '" role="option" aria-selected="' + (i === sel) + '" data-k="' + i + '">' +
          (it.img ? '<img alt="" src="' + esc(it.img) + '">' : '<span class="ic">' + icon(it.ic || 'search') + '</span>') + '<span class="nm">' + esc(it.n) + '</span>' + (it.s ? '<small>' + esc(it.s) + '</small>' : '') + '</button>';
      }).join('');
      $$('.cmdk-i', ul).forEach(function (b) {
        b.onclick = function () { pick(Number(b.getAttribute('data-k'))); };
        b.onmousemove = function () { var k = Number(b.getAttribute('data-k')); if (k !== sel) { sel = k; mark(); } };
      });
    }
    function mark() { $$('.cmdk-i', ul).forEach(function (b) { var on = Number(b.getAttribute('data-k')) === sel; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); if (on && b.scrollIntoView) b.scrollIntoView({ block: 'nearest' }); }); }
    function pick(i) { var it = items[i]; if (!it) return; close(); it.run(); }
    var lookup = debounce(function (v, my) {
      Promise.all([api('/api/search?q=' + encodeURIComponent(v) + '&lang=' + I18N.lang), lockedCats('live'), S.kind === 'm3u' ? {} : lockedCats('vod'), S.kind === 'm3u' ? {} : lockedCats('series')]).then(function (r) {
        if (my !== seq || !box.parentNode) return;
        var j = r[0], add = [];
        var live = (j.live || []).filter(function (x) { return !r[1][x.c]; }).slice(0, 5);
        live.forEach(function (x, i) { add.push({ g: 'live', img: x.i, ic: x.rd ? 'radio' : 'live', n: x.n, s: x.no ? '#' + x.no : '', run: function () { playItem({ type: 'live', id: x.id, title: x.n, poster: x.i, list: live, index: i }); } }); });
        (j.vod || []).filter(function (x) { return !r[2][x.c]; }).slice(0, 5).forEach(function (x) { add.push({ g: 'vod', img: x.i, ic: 'film', n: x.n, s: x.y || '', run: function () { if (S.kind === 'm3u') playItem({ type: 'vod', id: x.id, title: x.n, poster: x.i }); else go('#/movie/' + encodeURIComponent(x.id)); } }); });
        (j.series || []).filter(function (x) { return !r[3][x.c]; }).slice(0, 4).forEach(function (x) { add.push({ g: 'series', img: x.i, ic: 'series', n: x.n, s: x.y || '', run: function () { if (S.kind === 'm3u') playItem({ type: 'vod', id: x.id, title: x.n, poster: x.i }); else go('#/show/' + encodeURIComponent(x.id)); } }); });
        items = items.filter(function (it) { return it.g === 'go' || it.g === 'do' || it.g === 'acc'; }).concat(add);
        if (!add.length && !items.length) items = [];
        items.push({ g: 'more', ic: 'search', n: t('ck_all', { q: v }), run: function () { go('#/search/' + encodeURIComponent(v)); } });
        if (sel >= items.length) sel = 0;
        paint();
      }, function () {});
    }, 220);
    function update() {
      var v = inp.value.trim(), f = fold(v), my = ++seq;
      items = base().filter(function (it) { return !f || fold(it.n).indexOf(f) >= 0; });
      sel = 0; paint();
      if (v.length >= 2) lookup(v, my);
    }
    inp.addEventListener('input', update);
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (items.length) { sel = (sel + 1) % items.length; mark(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (items.length) { sel = (sel - 1 + items.length) % items.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
    box.addEventListener('mousedown', function (e) { if (e.target === box) close(); });
    update(); inp.focus();
  }
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K' || e.keyCode === 75)) {
      if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) return;
      e.preventDefault(); if ($('.cmdk')) { var o0 = $('.cmdk'); o0.parentNode.removeChild(o0); } else cmdk(); return;
    }
  }, true);
  document.addEventListener('keydown', function (e) {
    if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) return;
    if ($('.modal') || $('.cmdk')) return;
    var tag = (e.target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') {
      document.body.classList.add('kb');
      if (typing && (k === 'ArrowLeft' || k === 'ArrowRight')) return;
      var dir = k.replace('Arrow', '').toLowerCase();
      // on a TV nothing else may move focus (the TV's own focus search jumps to odd places): no target = stay put
      if (moveFocus(dir) || document.documentElement.classList.contains('tv')) e.preventDefault();
    } else if (k === 'Backspace' && !typing || k === 'Escape' || e.keyCode === 461 || e.keyCode === 10009) {
      // the profile picker at start-up has nothing behind it; once a profile is chosen, back = home
      if (route.name === 'profiles') { e.preventDefault(); if (window.__shoofPicked) go('#/home'); return; }
      if (route.name !== 'home' && route.name !== 'add') { e.preventDefault(); history.back(); }
    }
  });
  document.addEventListener('mousedown', function () { if (!document.documentElement.classList.contains('tv')) document.body.classList.remove('kb'); });

  /* M3U lists have no detail pages: a film or episode card plays straight away */
  document.addEventListener('click', function (e) {
    if (S.kind !== 'm3u') return;
    var a = e.target.closest && e.target.closest('.pc[data-type]');
    if (!a || a.getAttribute('data-type') === 'live') return;
    e.preventDefault();
    var tt = a.querySelector('.t');
    playItem({ type: 'vod', id: a.getAttribute('data-id'), title: tt ? tt.textContent : '' });
  }, true);

  /* ───────── boot ───────── */
  window.ShoofApp = { party: function (o) { if (Party.on()) { go('#/w'); return; } Party.create(o).then(function () { ShoofPlayer.close(true); go('#/w'); }); }, partyCan: function () { return Party.can(); }, partyOn: function () { var r = Party.room(); return r ? r.code : ''; }, isTv: function () { return !!S.set.tv; }, download: dlItem, canSave: canSave, api: api, t: t, toast: toast, data: data, saveData: saveData, glowFrom: glowFrom, hue: hue, esc: esc, icon: icon };
  applyStatic();
  applyModes();
  Vault.load().then(function (got) {
  S.pls = got.list;
  if (got.lost) setTimeout(function () { toast(t('vault_lost')); }, 600);   // saved accounts whose key this browser no longer has
  if (got.plain && Vault.on && got.list.length) savePls();   // encrypt what an older version saved in plain text
  /* two or more accounts: start on the profile picker, once per launch */
  try { window.__shoofPicked = !!sessionStorage.getItem('shoof:picked'); } catch (x) {}
  if (S.pls.length > 1 && !window.__shoofPicked && /^(#\/?(home)?)?$/.test(location.hash)) {
    try { history.replaceState(null, '', '#/profiles'); } catch (x) { location.hash = '#/profiles'; }
  } else window.__shoofPicked = true;
  /* built-in accounts (development builds only): any that is missing gets added, once per host+user */
  /* a private link #/k/KEY loads the deployed copy's own accounts into this device, once */
  var seedKey = ''; try { var km = /^#\/k\/([A-Za-z0-9]{24,64})$/.exec(location.hash); if (km) { seedKey = km[1]; history.replaceState(null, '', S.pls.length ? '#/profiles' : '#/'); } } catch (x) {}
  window.addEventListener('hashchange', function () { if (/^#\/k\//.test(location.hash)) location.reload(); });   /* link pasted into an open page */
  function seedAccounts() {
    var sk = seedKey; seedKey = '';
    if (!sk && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return Promise.resolve(0);
    return rawApi('/api/seed' + (sk ? '?k=' + sk : '')).then(function (j) {
      var items = (j && j.items) || [], added = 0;
      items.forEach(function (it) {
        if (!it || !it.host || !it.user) return;
        var has = S.pls.some(function (p) { return p.host === it.host && p.user === it.user; });
        if (has) return;
        S.pls.push({ id: 'pm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind: it.kind || 'xtream', name: it.name || it.host, host: it.host, user: it.user, pass: it.pass, hue: it.hue });
        added++;
      });
      if (added) { savePls(); if (!S.cur) { S.cur = S.pls[0].id; LS.set('cur', S.cur); } if (sk && S.pls.length > added) render(); }
      return added;
    }, function () { return 0; });
  }
  if (S.pls.length && /^(#\/?(home)?)?$/.test(location.hash) && startHash() !== '#/home') { try { history.replaceState(null, '', startHash()); } catch (x) {} }
  /* the app's own files are kept so it opens without internet; then the downloads are the place to be */
  if ('serviceWorker' in navigator && !window.ShoofNative && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname))) navigator.serviceWorker.register('/sw.js').catch(function () {});
  if (navigator.onLine === false && S.pls.length && window.ShoofOff && !/^#\/downloads/.test(location.hash)) history.replaceState(null, '', '#/downloads');
  if (S.pls.length) { render(); seedAccounts(); }
  else seedAccounts().then(function (n) {
    var picked = false; try { picked = !!sessionStorage.getItem('shoof:picked'); } catch (x) {}
    if (n > 1 && !picked && /^(#\/?(home)?)?$/.test(location.hash)) { window.__shoofPicked = false; try { history.replaceState(null, '', '#/profiles'); } catch (x) {} }
    render();
  });
  });
})();
