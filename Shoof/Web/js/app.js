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
          if (Array.isArray(list)) return { list: list, plain: false };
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
    var body = pl.kind === 'm3u' ? { kind: 'm3u', url: pl.url } : { kind: 'xtream', host: pl.host, alts: pl.alts || [], user: pl.user, pass: pl.pass };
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
  function lockedCats(type) {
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
      if (img.parentNode) img.parentNode.removeChild(img);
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
  function splitName(n) {
    n = String(n || '');
    var m = /^\s*(?:\[([A-Z0-9+ -]{1,12})\]\s*|([A-Z0-9+]{1,6}(?:-[A-Z0-9+]{1,6})?)(?:\s+[-|]\s+|\s*:\s*))/.exec(n);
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
    return '<a class="pc fx" href="' + href + '" data-type="' + type + '" data-id="' + esc(it.id) + '">' +
      '<div class="art" style="--h:' + h + '"><div class="ph">' + esc(it.n) + '</div>' +
      (it.i ? '<img data-src="' + esc(it.i) + '" alt="">' : '') +
      (it.r ? '<span class="badge">' + icon('star') + Number(it.r).toFixed(1) + '</span>' : '') +
      (type === 'vod' && it.x ? fmtTag(it.x) : '') +
      (extra.prog ? '<div class="prog"><i style="width:' + Math.round(extra.prog * 100) + '%"></i></div>' : '') +
      '</div><div class="t">' + (function (s) { return (s.tag ? '<span class="ntag">' + esc(s.tag) + '</span>' : '') + esc(s.t); })(splitName(it.n)) + '</div>' + (extra.sub ? '<div class="sub">' + esc(extra.sub) + '</div>' : '') + '</a>';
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
    o.api = api; o.settings = S.set; o.account = S.account;
    if (S.set.mode === 'cinema' && o.type !== 'live' && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(function () {});
    o.onProgress = function (tm, dur) {
      if (o.type === 'live' || !dur || dur < 60) return;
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
    $$('#top [data-r]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-r') === name || (name === 'movie' && a.getAttribute('data-r') === 'movies') || (name === 'show' && a.getAttribute('data-r') === 'series')); });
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
    if (!S.pls.length && route.name !== 'add') { route = { name: 'add', args: [] }; }
    var top = $('#top');
    top.hidden = (route.name === 'add' && !S.pls.length) || route.name === 'profiles';
    setNav(route.name);
    updateChip();
    document.body.classList.toggle('no-glow', route.name === 'add' || route.name === 'settings' || route.name === 'profiles');
    var fn = VIEWS[route.name] || VIEWS.home;
    if (isKids() && !S.kidsOpen && (route.name === 'settings' || route.name === 'add' || route.name === 'doctor')) {   // grown-up pages behind the code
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
    return '<img class="lgi' + (cls ? ' ' + cls : '') + '" src="/brand/' + (S.set.calm || S.set.tv ? 'iep-logo.svg' : 'iep-logo-animated.svg') + '?v=2" alt="IPTV Easy Player Pro" draggable="false">';
  }

  /* ═════════ ADD PLAYLIST / WELCOME ═════════ */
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
        (quick ? '' : '<div class="wel-intro" id="intro">' + logoSvg('anim') + '</div>') +
        '<div class="wel-wall" aria-hidden="true"><div class="wel-plane">' + wall + '</div></div><div class="wel-dark" id="weld"></div><div class="wel-grain"></div>' +
        (first ? '<div class="lang-mini"><select class="fx" id="lang" aria-label="Language">' + langs + '</select></div>' : '') +
        '<div class="wel-in">' +
          '<div class="wel-claim">' + logoSvg('wel-logo') +
            '<h1>' + esc(t('welcome_t')) + '</h1><p>' + esc(t('welcome_s')) + '</p>' +
            '<div class="wel-feats"><span>' + esc(t('f_player')) + '</span><span>' + esc(t('f_devices')) + '</span><span>' + esc(t('f_langs')) + '</span></div></div>' +
          '<div class="wel-card">' +
          '<form class="form" id="f" autocomplete="off">' +
            '<h2>' + esc(first ? t('add_pl') : t('add_another')) + '</h2>' +
            '<div class="seg" id="seg"><span class="thumb"></span><button type="button" class="on fx" data-k="xtream">' + esc(t('xtream')) + '</button><button type="button" class="fx" data-k="m3u">' + esc(t('m3u')) + '</button></div>' +
            '<div data-for="xtream">' +
              '<label class="field"><span>' + esc(t('server')) + '</span><input class="fx" name="host" placeholder="http://example.com:8080" inputmode="url" spellcheck="false" autocapitalize="off"></label>' +
              '<label class="field"><span>' + esc(t('username')) + '</span><input class="fx" name="user" spellcheck="false" autocapitalize="off"></label>' +
              '<label class="field"><span>' + esc(t('password')) + '</span><input class="fx" name="pass" type="password"></label>' +
              '<details class="alts"><summary class="fx">' + esc(t('alts')) + '</summary><p class="hint">' + esc(t('alts_hint')) + '</p><textarea class="fx" name="alts" rows="3" placeholder="http://backup1.example.com\nhttp://backup2.example.com" spellcheck="false" autocapitalize="off" dir="ltr"></textarea></details>' +
            '</div>' +
            '<div data-for="m3u" hidden><label class="field"><span>' + esc(t('m3u_url')) + '</span><input class="fx" name="url" placeholder="https://…/get.php?…" inputmode="url" spellcheck="false" autocapitalize="off"></label></div>' +
            '<label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="name" maxlength="40"></label>' +
            '<button class="btn btn-p fx" type="submit">' + esc(t('connect')) + '</button>' +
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
    var kind = 'xtream';
    $$('#seg button').forEach(function (b) {
      b.onclick = function () {
        kind = b.getAttribute('data-k');
        $$('#seg button').forEach(function (x) { x.classList.toggle('on', x === b); });
        $('#seg').classList.toggle('b', kind === 'm3u');
        $$('[data-for]').forEach(function (x) { x.hidden = x.getAttribute('data-for') !== kind; });
      };
    });
    var langSel = $('#lang'); if (langSel) langSel.onchange = function () { I18N.set(langSel.value); applyStatic(); render(); };
    $('#f').onsubmit = function (e) {
      e.preventDefault();
      var f = e.target, btn = $('button[type=submit]', f), err = $('#err');
      var pl = { id: 'p' + Date.now().toString(36), kind: kind, name: f.name.value.trim() };
      if (kind === 'xtream') { pl.host = f.host.value.trim(); pl.user = f.user.value.trim(); pl.pass = f.pass.value; pl.alts = f.alts.value.split(/[\s,]+/).filter(Boolean).slice(0, 8); if (!pl.host || !pl.user || !pl.pass) { err.textContent = t('err_missing'); return; } }
      else { pl.url = f.url.value.trim(); if (!pl.url) { err.textContent = t('err_missing'); return; } }
      // default name: the provider's own name from its address (never the username: it shows on the profile cards)
      if (!pl.name) { var hn = plHost(pl).replace(/^(www|line|live|tv|iptv|portal)\./i, ''); pl.name = hn.split('.')[0] || 'Playlist'; pl.name = pl.name.charAt(0).toUpperCase() + pl.name.slice(1); }
      err.textContent = ''; btn.disabled = true; btn.textContent = t('connecting');
      login(pl).then(function (j) {
        S.pls.push(pl); S.cur = pl.id; savePls(); LS.set('cur', S.cur); window.__shoofPicked = true;
        S.sid = j.sid; S.account = j.account; S.kind = j.kind; S.cache = {};
        go('#/home');
      }, function (x) {
        btn.disabled = false; btn.textContent = t('connect');
        var k = 'err_' + x.code; err.textContent = t(k) !== k ? t(k, { s: (x.extra && x.extra.status) || '' }) : t('err_generic');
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
      if (route.name !== 'home' || !a || !a.exp || !pl || $('#expbar')) return;
      var days = Math.ceil((a.exp - Date.now()) / 864e5);
      if (days > 7) return;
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
      '<div class="hero-in"><div class="hero-txt" id="meta"><div class="spin" style="margin:30px 0"></div></div><div class="hero-pos" id="hpo"></div></div>' +
      '<div class="hero-strip" id="stage"></div></section><div id="shelves"></div>';
    var d = data();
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
    if (conts.length) {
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
    if (recent.length) {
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
      hasVod ? list('vod', 40) : Promise.resolve({ items: [] }),
      hasVod ? list('series', 24) : Promise.resolve({ items: [] }),
      list('live', 24),
      hasVod ? lockedCats('vod') : Promise.resolve({}),
      hasVod ? lockedCats('series') : Promise.resolve({}),
      hasVod && !isKids() ? api('/api/hero?lang=' + I18N.lang).catch(function () { return { items: [] }; }) : Promise.resolve({ items: [] })
    ]).then(function (r) {
      if (route.name !== 'home') return;
      if (r[0]._status && r[0]._status >= 400) throw Object.assign(new Error('x'), { code: r[0].error });
      var lv = r[3], ls = r[4];
      var movies = (r[0].items || []).filter(function (x) { return !lv[x.c]; });
      var series = (r[1].items || []).filter(function (x) { return !ls[x.c]; });
      var live = r[2].items || [];
      var stageItems = (r[5].items || []).filter(function (h) { return !(h.t === 'vod' ? lv : ls)[h.it.c]; });
      if (sport && live.length) stageItems = live.slice(0, 12).map(function (x) { return { t: 'live', it: x }; });
      if (stageItems.length < 5) stageItems = movies.slice(0, 15).map(function (x) { return { t: 'vod', it: x }; });
      if (stageItems.length < 5) stageItems = stageItems.concat(series.slice(0, 15 - stageItems.length).map(function (x) { return { t: 'series', it: x }; }));
      if (!stageItems.length) stageItems = live.slice(0, 12).map(function (x) { return { t: 'live', it: x }; });
      coverStage(stageItems, live);
      var html = '';
      var chans = (data().chans || []).filter(function (c) { return !isKids() || c.kd; });
      if (chans.length && hasVod) html += shelf(t('ch_mine'), '', '<div class="row ch" data-chans>' + chans.map(function (c, i) {
        return '<div class="chn fx" tabindex="0" data-i="' + i + '" style="--h:' + hue(c.n) + '"><span class="chn-i">' + icon('live') + '</span><b>' + esc(c.n) + '</b><small>' + esc(chanDesc(c) || t('ch_any')) + '</small>' +
          '<button class="chn-x" data-del="' + i + '" aria-label="' + esc(t('remove')) + '">' + icon('close') + '</button></div>';
      }).join('') + '</div>');
      if (sport && live.length) html += shelf(t('sport_now'), '#/live', '<div class="row ch" data-live>' + live.map(channelCard).join('') + '</div>');
      if (movies.length) html += shelf(t('latest_movies'), '#/movies', '<div class="row">' + movies.slice(0, 30).map(function (x) { return posterCard(x, 'vod'); }).join('') + '</div>', r[0].total);
      if (series.length) html += shelf(t('latest_series'), '#/series', '<div class="row">' + series.map(function (x) { return posterCard(x, 'series'); }).join('') + '</div>', r[1].total);
      if (live.length && !sport) html += shelf(t('channels'), '#/live', '<div class="row ch" data-live>' + live.map(channelCard).join('') + '</div>', r[2].total);
      shelves.insertAdjacentHTML('beforeend', html);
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
      if (o.t === 'vod' && it.x) facts.push(fmtTag(it.x));
      meta.innerHTML = '<div class="swap"><div class="kicker">' + esc(kick) + '</div><h1>' + esc(splitName(it.n).t) + '</h1><div class="facts">' + (splitName(it.n).tag ? '<span class="ntag">' + esc(splitName(it.n).tag) + '</span>' : '') + facts.join('') + '</div>' +
        '<div class="btns"><button class="btn btn-p fx" data-play>' + icon('play') + esc(t('play')) + '</button>' +
        (o.t !== 'live' ? '<a class="btn btn-g fx" href="' + (o.t === 'vod' ? '#/movie/' : '#/show/') + esc(it.id) + '">' + esc(t('details')) + '</a>' : '') + '</div></div>';
      $('[data-play]', meta).onclick = function () { open(true); };
      po.innerHTML = it.i ? '<img src="' + esc(it.i) + '" alt="" class="swap">' : '<div class="ph swap" style="--h:' + hue(it.n) + '">' + esc(it.n) + '</div>';
      bg.innerHTML = it.i ? '<img src="' + esc(it.i) + '" alt="">' : '';
      hydrate(po); hydrate(bg);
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
  function catalog(type, catId) {
    var isVod = type === 'vod';
    var base = isVod ? '#/movies/' : '#/series/';
    view.innerHTML = '<div class="cat-layout"><aside class="cats" id="cats"><h3>' + esc(t('categories')) + '</h3></aside><section><div class="cat-select" id="catsel"></div><div class="cat-head"><h1 id="ch1">' + esc(isVod ? t('movies') : t('series')) + '</h1><span class="count" id="cnt"></span><button class="btn btn-g fx flt-btn" id="fltb" aria-expanded="false">' + icon('filter') + '<span>' + esc(t('flt')) + '</span><i class="flt-dot" hidden></i></button></div><div class="flt" id="flt" hidden></div><div class="grid" id="grid">' + skeletons(18) + '</div><div class="more-btn" id="morebox"></div></section></div>';
    return Promise.all([cachedApi('/api/cats?type=' + type, 600000), lockedCats(type)]).then(function (r) {
      var cats = r[0].items || [], locked = r[1];
      var active = catId || '';
      if (isKids()) { cats = cats.filter(function (c) { return !locked[c.id]; }); if (!active) active = kidsPick(cats); }
      var sideHtml = (isKids() ? '' : '<a class="fx' + (!active ? ' on' : '') + '" href="' + base + '">' + esc(t('all')) + '</a>') + cats.map(function (c) {
        return '<a class="fx' + (c.id === active ? ' on' : '') + '" href="' + base + encodeURIComponent(c.id) + '" data-c="' + esc(c.id) + '">' + esc(c.name) + (locked[c.id] ? icon('lock') : '') + '</a>';
      }).join('');
      $('#cats').insertAdjacentHTML('beforeend', sideHtml); catFilter(cats.length);
      $('#catsel').innerHTML = '<select class="fx"><option value="">' + esc(t('all')) + '</option>' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>';
      $('#catsel select').onchange = function () { go(base + encodeURIComponent(this.value)); };
      var cur = null; cats.forEach(function (c) { if (c.id === active) cur = c; });
      if (cur) $('#ch1').textContent = cur.name;
      var on = $('#cats a.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'center' });
      $$('#cats a[data-c]').forEach(function (a) {
        var id = a.getAttribute('data-c');
        if (locked[id] && !S.unlocked[type + id]) a.addEventListener('click', function (e) { e.preventDefault(); askPin(function () { S.unlocked[type + id] = 1; go(a.getAttribute('href')); }); });
      });
      if (active && locked[active] && !S.unlocked[type + active]) { lockedCard($('#grid'), type + active); return; }
      var off = 0, LIM = 90, F = fltLoad(type), reqN = 0;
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
          if (off === 0) { $('#grid').innerHTML = ''; $('#cnt').textContent = t('items_n', { n: j.total || 0 }); }
          $('#grid').insertAdjacentHTML('beforeend', items.map(function (x) { return posterCard(x, type); }).join(''));
          if (!j.total) $('#grid').innerHTML = '<div class="empty">' + esc(F.yr || F.minr ? t('flt_none') : t('empty')) + '</div>';
          hydrate($('#grid'));
          off += LIM;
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
  VIEWS.movie = function (id) {
    view.innerHTML = '<div class="page"><div class="spin" style="margin:120px auto"></div></div>';
    if (S.kind === 'm3u') { go('#/home'); return; }
    return api('/api/vod?id=' + encodeURIComponent(id)).then(function (m) {
      if (route.name !== 'movie') return;
      var d = data(), key = 'vod:' + id, c = d.cont[key], fav = !!d.fav[key];
      var resumable = c && c.d && c.t > 30 && c.t / c.d < .95;
      var facts = [];
      if (m.r) facts.push('<span>' + icon('star') + Number(m.r).toFixed(1) + '</span>');
      if (m.year) facts.push('<span>' + esc(m.year) + '</span>');
      if (m.dur) facts.push('<span>' + esc(m.dur) + '</span>');
      if (m.genre) facts.push('<span>' + esc(m.genre) + '</span>');
      if (m.x || m.ext) facts.push(fmtTag(m.x || m.ext, 'big'));
      view.innerHTML = '<div class="detail">' + backBtn('#/movies') + '<div class="bd">' + (m.back || m.poster ? '<img src="' + esc(m.back || m.poster) + '" alt="">' : '') + '</div>' +
        '<div class="in"><div class="poster">' + (m.poster ? '<img src="' + esc(m.poster) + '" alt="" id="dp">' : '') + '</div><div>' +
        '<div class="stage-meta" style="text-align:start;padding:0;min-height:0"><div class="kicker">' + esc(t('movies')) + '</div></div>' +
        '<h1>' + (function (s) { return (s.tag ? '<span class="ntag">' + esc(s.tag) + '</span>' : '') + esc(s.t); })(splitName(m.n)) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (resumable ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + mmss(c.t) + '</button><button class="btn btn-g fx" data-start>' + esc(t('from_start')) + '</button>'
          : '<button class="btn btn-p fx" data-start>' + icon('play') + esc(t('play')) + '</button>') +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button></div>' +
        (m.plot ? '<p class="plot">' + esc(m.plot) + '</p>' : '') +
        '<dl>' + (m.director ? '<dt>' + esc(t('director')) + '</dt><dd>' + esc(m.director) + '</dd>' : '') + (m.cast ? '<dt>' + esc(t('cast')) + '</dt><dd>' + esc(m.cast) + '</dd>' : '') + '</dl>' +
        '</div></div></div>';
      hydrate(view);
      var dp = $('#dp'); if (dp) { if (dp.complete) glowFrom(dp); else dp.onload = function () { glowFrom(dp); }; }
      var po = { type: 'vod', id: id, x: m.x, title: m.n, poster: m.poster };
      var rb = $('[data-resume]'); if (rb) rb.onclick = function () { playItem(po); };
      $('[data-start]').onclick = function () { po.fromStart = !!resumable; playItem(po); };
      $('[data-fav]').onclick = function () { toggleFav(key, { id: id, n: m.n, i: m.poster, type: 'vod' }, this); };
      var f = $('.btns .btn', view); if (f && S.set.tv) f.focus();
    });
  };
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
    return api('/api/series?id=' + encodeURIComponent(id)).then(function (s) {
      if (route.name !== 'show') return;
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
        '<div class="in"><div class="poster">' + (s.poster ? '<img src="' + esc(s.poster) + '" alt="" id="dp">' : '') + '</div><div>' +
        '<div class="stage-meta" style="text-align:start;padding:0;min-height:0"><div class="kicker">' + esc(t('series')) + '</div></div>' +
        '<h1>' + (function (s) { return (s.tag ? '<span class="ntag">' + esc(s.tag) + '</span>' : '') + esc(s.t); })(splitName(s.n)) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (last ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + esc(t('season')) + ' ' + esc(last.se.n) + ' · ' + esc(t('episode')) + ' ' + last.e.e + '</button>' : (seasons.length ? '<button class="btn btn-p fx" data-first>' + icon('play') + esc(t('play')) + '</button>' : '')) +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button></div>' +
        (s.plot ? '<p class="plot">' + esc(s.plot) + '</p>' : '') + (s.cast ? '<dl><dt>' + esc(t('cast')) + '</dt><dd>' + esc(s.cast) + '</dd></dl>' : '') +
        '</div></div><div class="seasons"><div class="tabs" id="tabs">' + seasons.map(function (se) { return '<button class="fx' + (se.n === sel ? ' on' : '') + '" data-s="' + esc(se.n) + '">' + (se.n === '0' ? esc(t('specials')) : esc(t('season')) + ' ' + esc(se.n)) + '<small>' + se.eps.length + '</small></button>'; }).join('') + '</div><div class="eps" id="eps"></div></div></div>';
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
            (pr && !done ? '<div class="prog"><i style="width:' + Math.round(pr * 100) + '%"></i></div>' : '') + '</div>' +
            '<div class="ei"><div class="eh">' + (nm ? '<span class="no">' + esc(t('episode')) + ' ' + e.e + '</span>' : '') +
            (m ? '<span class="du">' + esc(t('mins', { n: m })) + '</span>' : '') +
            (done ? '<span class="ok">' + icon('check') + esc(t('watched')) + '</span>' : e.id === nextId ? '<span class="nx">' + esc(t('resume')) + '</span>' : '') + '</div>' +
            '<div class="tt">' + esc(nm || (t('episode') + ' ' + e.e)) + '</div>' +
            (e.plot ? '<p class="ds">' + esc(e.plot) + '</p>' : '') + '</div></button>';
        }).join('');
        hydrate($('#eps'));
        $$('#eps .ep').forEach(function (b) { b.onclick = function () { playEp(b.getAttribute('data-ep')); }; });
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
    });
  };

  /* ═════════ LIVE guide ═════════ */
  VIEWS.live = function (catId) {
    view.innerHTML = '<div class="live-layout"><aside class="cats" id="cats"><h3>' + esc(t('categories')) + '</h3></aside>' +
      '<div class="cat-select" id="catsel"></div><div class="chlist" id="chl"><div class="spin" style="margin:60px auto"></div></div>' +
      '<section class="preview" id="pv"></section></div>';
    var active = catId || '';
    return Promise.all([cachedApi('/api/cats?type=live', 600000), lockedCats('live')]).then(function (r) {
      var cats = r[0].items || [], locked = r[1];
      if (isKids()) { cats = cats.filter(function (c) { return !locked[c.id]; }); if (!active) active = kidsPick(cats); }
      $('#cats').insertAdjacentHTML('beforeend', (isKids() ? '' : '<a class="fx' + (!active ? ' on' : '') + '" href="#/live">' + esc(t('all')) + '</a>') + cats.map(function (c) {
        return '<a class="fx' + (c.id === active ? ' on' : '') + '" href="#/live/' + encodeURIComponent(c.id) + '" data-c="' + esc(c.id) + '">' + esc(c.name) + (locked[c.id] ? icon('lock') : '') + '</a>';
      }).join('')); catFilter(cats.length);
      $('#catsel').innerHTML = '<select class="fx"><option value="">' + esc(t('all')) + '</option>' + cats.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === active ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + '</select>';
      $('#catsel select').onchange = function () { go('#/live/' + encodeURIComponent(this.value)); };
      $$('#cats a[data-c]').forEach(function (a) {
        var id = a.getAttribute('data-c');
        if (locked[id] && !S.unlocked['live' + id]) a.addEventListener('click', function (e) { e.preventDefault(); askPin(function () { S.unlocked['live' + id] = 1; go(a.getAttribute('href')); }); });
      });
      if (active && locked[active] && !S.unlocked['live' + active]) { lockedCard($('#chl'), 'live' + active); return; }
      return api('/api/items?type=live&cat=' + encodeURIComponent(active) + '&lim=300').then(function (j) {
        if (route.name !== 'live') return;
        var list = (j.items || []).filter(function (x) { return active || !locked[x.c]; });
        if (!list.length) { $('#chl').innerHTML = '<div class="empty">' + esc(t('empty')) + '</div>'; return; }
        $('#chl').innerHTML = list.map(function (c, i) {
          return '<button class="chrow fx" data-i="' + i + '"><span class="no">' + (c.no || i + 1) + '</span><span class="lg">' +
            (c.i ? '<img data-src="' + esc(c.i) + '" alt="">' : '<span class="mono" style="--h:' + hue(c.n) + '">' + esc(initials(c.n)) + '</span>') +
            '</span><span style="min-width:0"><div class="nm">' + esc(c.n) + '</div><div class="nowt" data-epg="' + esc(c.id) + '"></div></span>' +
            (S.kind !== 'm3u' ? '<span class="gd" data-gd="' + i + '" role="button" tabindex="-1" aria-label="' + esc(t('guide')) + '">' + icon('clock') + '</span>' : '') + '</button>';
        }).join('');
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
            '<div class="btns" style="margin-top:14px"><button class="btn btn-p fx" data-go>' + icon('play') + esc(t('play')) + '</button></div><div class="epg" id="epg"></div>';
          var pim = $('.pv-art img'); if (pim) { pim.onload = function () { glowFrom(pim); }; }
          $('.pv-play').onclick = $('[data-go]').onclick = function () { playItem({ type: 'live', id: c.id, title: c.n, poster: c.i, list: list, index: i }); };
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
          b.addEventListener('click', function () { if (mobile() || sel === i) playItem({ type: 'live', id: list[i].id, title: list[i].n, poster: list[i].i, list: list, index: i }); else preview(i); });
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
  function loadEpg(id, box, ch) {
    box.innerHTML = '';
    cachedApi('/api/epg?id=' + encodeURIComponent(id), 300000).then(function (g) {
      var items = (g.items || []).filter(function (p) { return p.e > Date.now(); }), now = Date.now();
      if (!items.length) { box.innerHTML = '<p class="ds" style="color:var(--mute)">' + esc(t('no_epg')) + '</p>'; return; }
      items = items.slice(0, 8);
      box.innerHTML = items.map(function (p, i) {
        var on = p.s <= now && p.e > now, set = ch && Rem.has(ch.id, p.s);
        return '<div class="it' + (on ? ' now' : '') + '"><div class="tm">' + fmtTime(p.s) + (p.s - now > 20 * 3600e3 ? '<small>' + esc(fmtDay(p.s)) + '</small>' : '') + '</div><div><div class="ti" data-now="' + esc(t('now')) + '">' + esc(p.t) + '</div>' +
          (on ? '<div class="bar"><i style="width:' + Math.round((now - p.s) / (p.e - p.s) * 100) + '%"></i></div>' : '') + (p.d && on ? '<div class="ds">' + esc(p.d) + '</div>' : '') + '</div>' +
          (!on && ch ? '<button class="ib rem fx' + (set ? ' on' : '') + '" data-r="' + i + '" aria-pressed="' + !!set + '" aria-label="' + esc(t(set ? 'rem_off_l' : 'rem_on_l', { p: p.t })) + '" title="' + esc(t(set ? 'rem_off_l' : 'rem_on_l', { p: p.t })) + '">' + icon(set ? 'bell-f' : 'bell') + '</button>' : '') + '</div>';
      }).join('');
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
    view.innerHTML = '<div class="page"><div class="cat-head"><h1>' + esc(t('mylist')) + '</h1><span class="count">' + t('items_n', { n: favs.length }) + '</span></div>' +
      (favs.length ? '<div class="grid">' + favs.map(function (f) { return posterCard({ id: f.id, n: f.n, i: f.i }, f.type); }).join('') + '</div>' : '<div class="empty">' + esc(t('empty')) + '</div>') + '</div>';
    hydrate(view);
  };

  /* ═════════ SEARCH ═════════ */
  VIEWS.search = function (q0) {
    view.innerHTML = '<div class="page"><div class="sbox">' + icon('search') + '<input class="fx" id="q" type="search" autocomplete="off" placeholder="' + esc(t('search_ph')) + '"></div><div class="res" id="res"><p class="empty">' + esc(t('search_hint')) + '</p></div></div>';
    var q = $('#q'); q.value = q0 || '';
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
    if (id === S.cur && S.sid) { go('#/home'); return; }
    if (S.sid && !window.ShoofNative) rawApi('/api/logout');      // free the old account's line on the relay
    S.cur = id; LS.set('cur', id);
    S.sid = null; S.account = null; S.kind = null; S.cache = {}; S.unlocked = {};
    go('#/home');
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
      (p.kind === 'xtream' ? '<label class="field"><span>' + esc(t('alts')) + '</span><textarea class="fx" name="a" rows="3" spellcheck="false" autocapitalize="off" dir="ltr">' + esc((p.alts || []).join('\n')) + '</textarea></label>' : '') +
      '</div><div class="btns"><button class="btn btn-p btn-sm fx" data-ok>' + esc(t('save')) + '</button><button class="btn btn-g btn-sm fx" data-x>' + esc(t('cancel')) + '</button>' +
      '<button class="btn btn-g btn-sm fx pf-del" data-del>' + icon('trash') + '<span>' + esc(t('remove')) + '</span></button></div></div>';
    document.body.appendChild(m);
    var art = $('.pf-art', m);
    function close() { m.remove(); }
    $$('.pf-sw button', m).forEach(function (b) {
      b.onclick = function () { h = +b.getAttribute('data-h'); art.style.setProperty('--h', h); $$('.pf-sw button', m).forEach(function (x) { x.classList.toggle('on', x === b); }); };
    });
    var nameIn = $('[name=n]', m);
    nameIn.oninput = function () { $('b', art).textContent = (initials(nameIn.value) || '·').toUpperCase(); };
    $('[data-x]', m).onclick = close;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
    $('[data-ok]', m).onclick = function () {
      p.name = nameIn.value.trim() || p.name; p.hue = h;
      var wantKids = $('[name=kids]', m).checked;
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
      '<button class="btn btn-g fx" id="docrun">' + esc(t('doc_run')) + '</button></div><div class="card" id="docout"></div></div></div>';
    function row(state, title, main, sub) {
      return '<div class="li doc-r ' + state + '"><span class="doc-d"></span><div class="lt"><b>' + esc(title) + '</b><small>' + esc(main) + (sub ? '<br>' + esc(sub) : '') + '</small></div></div>';
    }
    function secs(ms) { return (ms / 1000).toFixed(1); }
    function run() {
      var box = $('#docout'), btn = $('#docrun');
      box.innerHTML = '<div class="li"><div class="spin" style="margin:6px 0"></div><div class="lt" style="padding-inline-start:14px"><small>' + esc(t('doc_wait')) + '</small></div></div>';
      btn.disabled = true;
      return api('/api/doctor').then(function (j) {
        if (route.name !== 'doctor') return;
        btn.disabled = false;
        if (j.kind === 'merge') { box.innerHTML = (j.parts || []).map(function (pt) { return '<div class="doc-acc">' + esc(pt.name) + '</div>' + one(pt); }).join(''); return; }
        box.innerHTML = one(j);
      }, function () { btn.disabled = false; box.innerHTML = row('bad', t('doc_server'), t('err_generic')); });
    }
    function one(j) {
      {
        var c = j.checks || {}, h = '', acc = j.account || {};
        if (j.kind === 'xtream') {
          h += c.server && c.server.ok ? row(c.server.ms > 4000 ? 'warn' : 'ok', t('doc_server'), t('doc_reply', { s: secs(c.server.ms) }), c.server.ms > 4000 ? t('doc_slow') : '')
                                       : row('bad', t('doc_server'), t('doc_noreply'));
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

  VIEWS.settings = function () {
    var a = S.account || {};
    var langs = I18N.list().map(function (l) { return '<option value="' + l.code + '"' + (l.code === I18N.lang ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
    function sw(k) { return '<button class="switch fx' + (S.set[k] ? ' on' : '') + '" data-sw="' + k + '" role="switch" aria-checked="' + (!!S.set[k]) + '"></button>'; }
    view.innerHTML = '<div class="page"><div class="set"><h1>' + esc(t('settings')) + '</h1>' +
      '<section><h3>' + esc(t('playlists')) + '</h3><div class="card">' + S.pls.map(function (p) {
        var on = p.id === S.cur;
        var sub = p.kind === 'm3u' ? 'M3U' : p.kind === 'merge' ? t('mg_of', { n: plHost(p) }) : (p.user + ' · ' + String(p.host).replace(/^https?:\/\//, ''));
        if (on && a.exp) sub += ' · ' + t('expires') + ' ' + fmtDate(a.exp);
        if (on && a.max) sub += ' · ' + t('connections') + ' ' + a.max;
        return '<div class="li"><span class="' + (on ? 'dot-on' : 'dot-off') + '"></span><div class="lt"><b>' + esc(p.name) + '</b><small>' + esc(sub) + '</small></div><div class="act">' +
          (on ? '' : '<button class="btn btn-g btn-sm fx" data-use="' + p.id + '">' + esc(t('switch')) + '</button>') +
          '<button class="ib fx" data-del="' + p.id + '" aria-label="' + esc(t('remove')) + '">' + icon('trash') + '</button></div></div>';
      }).join('') + '<div class="li"><div class="lt">' + (window.ShoofNative && !ShoofNative.full ? '' : '<a class="btn btn-g btn-sm fx" href="#/doctor">' + esc(t('doc_t')) + '</a>') +   /* account check + merge: the web relay and the iPhone engine (not the Android one yet) */
        ((!window.ShoofNative || ShoofNative.full) && S.pls.filter(function (p) { return p.kind === 'xtream'; }).length >= 2 ? ' <button class="btn btn-g btn-sm fx" id="mkmerge">' + esc(t('mg_new')) + '</button>' : '') + '</div><a class="btn btn-g btn-sm fx" href="#/add">' + icon('plus') + esc(t('add_another')) + '</a></div></div></section>' +
      '<section><h3>' + esc(t('language')) + '</h3><div class="card"><div class="li"><span class="lt"><b>' + icon('globe') + '</b></span><select class="fx" id="lang">' + langs + '</select></div></div></section>' +
      '<section><h3>' + esc(t('player_set')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('auto_next')) + '</b></div>' + sw('autoNext') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('remember_vol')) + '</b></div>' + sw('rememberVol') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('view_mode')) + '</b><small id="modesub">' + esc(t('vm_' + (S.set.mode || 'std') + '_s')) + '</small></div><select class="fx" id="vmode">' + ['std', 'cinema', 'sport', 'classic', 'simple'].map(function (m) { return '<option value="' + m + '"' + ((S.set.mode || 'std') === m ? ' selected' : '') + '>' + esc(t('vm_' + m)) + '</option>'; }).join('') + '</select></div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('theme_motion')) + '</b></div>' + sw('calm') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('tv_mode')) + '</b></div>' + sw('tv') + '</div>' +
      '</div></section>' +
      '<section><h3>' + esc(t('parental')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('lock_adult')) + '</b></div>' + sw('lockAdult') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('pin')) + '</b><small>' + (S.set.pin ? '••••' : '—') + '</small></div><button class="btn btn-g btn-sm fx" id="setpin">' + esc(t('set_pin')) + '</button></div>' +
      '</div></section>' +
      '<section><h3>' + esc(t('about')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('clear_hist')) + '</b></div><button class="btn btn-g btn-sm fx" id="clr">' + esc(t('clear_hist')) + '</button></div>' +
        '<div class="li"><div class="lt"><b>IPTV Easy Player Pro</b><small>' + esc(t('version')) + ' ' + VERSION + ' · ' + esc(t('legal')) + '</small></div></div>' +
      '</div></section></div></div>';
    $('#lang').onchange = function () { I18N.set(this.value); applyStatic(); render(); };
    $$('[data-sw]').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-sw'); S.set[k] = !S.set[k]; saveSet();
        b.classList.toggle('on', !!S.set[k]); b.setAttribute('aria-checked', !!S.set[k]);
        applyModes(); S.cache = {};
      };
    });
    $('#setpin').onclick = function () {
      var had = S.set.pin;
      function setNew() { S.set.pin = ''; askPin(function () { toast(t('saved')); render(); }); }
      if (had) askPin(setNew); else setNew();
    };
    if ($('#mkmerge')) $('#mkmerge').onclick = function () { mergeDialog(); };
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
  document.addEventListener('keydown', function (e) {
    if (window.ShoofPlayer && window.ShoofPlayer.isOpen()) return;
    if ($('.modal')) return;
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
  window.ShoofApp = { api: api, t: t, toast: toast, data: data, saveData: saveData, glowFrom: glowFrom, hue: hue, esc: esc, icon: icon };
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
  function seedAccounts() {
    return rawApi('/api/seed').then(function (j) {
      var items = (j && j.items) || [], added = 0;
      items.forEach(function (it) {
        if (!it || !it.host || !it.user) return;
        var has = S.pls.some(function (p) { return p.host === it.host && p.user === it.user; });
        if (has) return;
        S.pls.push({ id: 'pm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind: it.kind || 'xtream', name: it.name || it.host, host: it.host, user: it.user, pass: it.pass, hue: it.hue });
        added++;
      });
      if (added) { savePls(); if (!S.cur) { S.cur = S.pls[0].id; LS.set('cur', S.cur); } }
      return added;
    }, function () { return 0; });
  }
  if (S.pls.length) { render(); seedAccounts(); }
  else seedAccounts().then(function (n) {
    var picked = false; try { picked = !!sessionStorage.getItem('shoof:picked'); } catch (x) {}
    if (n > 1 && !picked && /^(#\/?(home)?)?$/.test(location.hash)) { window.__shoofPicked = false; try { history.replaceState(null, '', '#/profiles'); } catch (x) {} }
    render();
  });
  });
})();
