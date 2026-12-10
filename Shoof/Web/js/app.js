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
  var S = {
    pls: LS.get('pls', []),          // [{id,name,kind,host,user,pass,url}]
    cur: LS.get('cur', null),
    sid: null, account: null, kind: null,
    set: Object.assign({ autoNext: true, rememberVol: true, lockAdult: true, pin: '', calm: false, tv: null }, LS.get('set', {})),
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
  function lockedCats(type) {
    if (!S.set.lockAdult) return Promise.resolve({});
    return cachedApi('/api/cats?type=' + type, 600000).then(function (j) {
      var m = {}; (j.items || []).forEach(function (c) { if (ADULT.test(c.name)) m[c.id] = 1; }); return m;
    });
  }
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
  function setGlow(r, g, b) { document.documentElement.style.setProperty('--glow', r + ', ' + g + ', ' + b); }
  function glowHue(h) { var c = hslToRgb(h / 360, .45, .5); setGlow(c[0], c[1], c[2]); }
  function hslToRgb(h, s, l) { var q = l < .5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; function f(t2) { if (t2 < 0) t2 += 1; if (t2 > 1) t2 -= 1; return t2 < 1 / 6 ? p + (q - p) * 6 * t2 : t2 < 1 / 2 ? q : t2 < 2 / 3 ? p + (q - p) * (2 / 3 - t2) * 6 : p; } return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)]; }

  /* ───────── lazy images ───────── */
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { loadImg(e.target); io.unobserve(e.target); } });
  }, { rootMargin: '400px 400px' }) : null;
  function loadImg(img) { var s = img.getAttribute('data-src'); if (s) { img.src = s; img.removeAttribute('data-src'); } }
  function hydrate(root) {
    $$('img[data-src]', root).forEach(function (img) {
      img.addEventListener('load', function () { img.classList.add('ok'); });
      img.addEventListener('error', function () { img.remove(); });
      if (io) io.observe(img); else loadImg(img);
    });
  }

  /* ───────── cards ───────── */
  function posterCard(it, type, extra) {
    extra = extra || {};
    var href = type === 'vod' ? '#/movie/' + it.id : type === 'series' ? '#/show/' + it.id : '#/live';
    var h = hue(it.n);
    return '<a class="pc fx" href="' + href + '" data-type="' + type + '" data-id="' + esc(it.id) + '">' +
      '<div class="art" style="--h:' + h + '"><div class="ph">' + esc(it.n) + '</div>' +
      (it.i ? '<img data-src="' + esc(it.i) + '" alt="">' : '') +
      (it.r ? '<span class="badge">' + icon('star') + Number(it.r).toFixed(1) + '</span>' : '') +
      (extra.prog ? '<div class="prog"><i style="width:' + Math.round(extra.prog * 100) + '%"></i></div>' : '') +
      '</div><div class="t">' + esc(it.n) + '</div>' + (extra.sub ? '<div class="sub">' + esc(extra.sub) + '</div>' : '') + '</a>';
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
    o.onProgress = function (tm, dur) {
      if (o.type === 'live' || !dur || dur < 60) return;
      var dd = data();
      var cur = (o.type === 'ep' && o.episodes) ? o.episodes[o.epIndex] : null;
      dd.cont[o.type === 'ep' ? contKey('ep', cur ? cur.id : o.id) : key] = {
        t: Math.floor(tm), d: Math.floor(dur), at: Date.now(), type: o.type,
        item: o.type === 'ep' ? { id: o.show.id, n: o.show.n, i: o.show.i, ep: cur ? cur.id : o.id, epName: cur ? cur.t : o.sub } : { id: o.id, n: o.title, i: o.poster, x: o.x }
      };
      var keys = Object.keys(dd.cont).sort(function (a, b) { return dd.cont[b].at - dd.cont[a].at; });
      keys.slice(40).forEach(function (k2) { delete dd.cont[k2]; });
      saveData(dd);
    };
    o.onLive = function (ch) {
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
  function logoSvg(cls) {
    return '<span class="lg' + (cls ? ' ' + cls : '') + '" role="img" aria-label="شوف">' +
      '<svg class="lg-m" viewBox="0 0 512 512" aria-hidden="true">' + MARK + '</svg>' +
      '<svg class="lg-w" viewBox="0 0 2163 1105" aria-hidden="true"><use href="#logo-word"/></svg></span>';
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
        S.pls.push(pl); S.cur = pl.id; LS.set('pls', S.pls); LS.set('cur', S.cur); window.__shoofPicked = true;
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
  VIEWS.home = function () {
    view.innerHTML = '<div class="stage-wrap"><div class="stage" id="stage" tabindex="0"></div>' +
      '<button class="stage-nav prev fx" aria-label="prev">' + icon('back') + '</button><button class="stage-nav next fx" aria-label="next">' + icon('fwd') + '</button>' +
      '<div class="floor"></div></div><div class="stage-meta" id="meta"><div class="spin" style="margin:30px auto"></div></div><div class="dots" id="dots"></div><div id="shelves"></div>';
    var d = data();
    var shelves = $('#shelves');
    /* continue watching (local, instant) */
    var conts = Object.keys(d.cont).map(function (k) { return d.cont[k]; }).sort(function (a, b) { return b.at - a.at; }).slice(0, 18);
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
    var recent = (d.recent || []);
    if (recent.length) {
      shelves.insertAdjacentHTML('beforeend', shelf(t('recently'), '#/live', '<div class="row ch" data-recent>' + recent.map(channelCard).join('') + '</div>'));
      $$('[data-recent] .chc').forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: recent[i].id, title: recent[i].n, poster: recent[i].i, list: recent, index: i }); }; });
    }
    var hasVod = S.kind !== 'm3u';
    return Promise.all([
      hasVod ? api('/api/items?type=vod&lim=40') : Promise.resolve({ items: [] }),
      hasVod ? api('/api/items?type=series&lim=24') : Promise.resolve({ items: [] }),
      api('/api/items?type=live&lim=24'),
      hasVod ? lockedCats('vod') : Promise.resolve({}),
      hasVod ? lockedCats('series') : Promise.resolve({})
    ]).then(function (r) {
      if (route.name !== 'home') return;
      if (r[0]._status && r[0]._status >= 400) throw Object.assign(new Error('x'), { code: r[0].error });
      var lv = r[3], ls = r[4];
      var movies = (r[0].items || []).filter(function (x) { return !lv[x.c]; });
      var series = (r[1].items || []).filter(function (x) { return !ls[x.c]; });
      var live = r[2].items || [];
      var stageItems = movies.slice(0, 15).map(function (x) { return { t: 'vod', it: x }; });
      if (stageItems.length < 5) stageItems = stageItems.concat(series.slice(0, 15 - stageItems.length).map(function (x) { return { t: 'series', it: x }; }));
      if (!stageItems.length) stageItems = live.slice(0, 12).map(function (x) { return { t: 'live', it: x }; });
      coverStage(stageItems, live);
      var html = '';
      if (movies.length) html += shelf(t('latest_movies'), '#/movies', '<div class="row">' + movies.slice(0, 30).map(function (x) { return posterCard(x, 'vod'); }).join('') + '</div>', r[0].total);
      if (series.length) html += shelf(t('latest_series'), '#/series', '<div class="row">' + series.map(function (x) { return posterCard(x, 'series'); }).join('') + '</div>', r[1].total);
      if (live.length) html += shelf(t('channels'), '#/live', '<div class="row ch" data-live>' + live.map(channelCard).join('') + '</div>', r[2].total);
      shelves.insertAdjacentHTML('beforeend', html);
      $$('[data-live] .chc').forEach(function (b, i) { b.onclick = function () { playItem({ type: 'live', id: live[i].id, title: live[i].n, poster: live[i].i, list: live, index: i }); }; });
      hydrate(view);
    });
  };
  function shelf(title, href, inner, count) {
    return '<section class="shelf"><div class="shelf-h"><h2>' + esc(title) + '</h2>' + (count ? '<span class="count">' + count + '</span>' : '') +
      (href ? '<a class="more fx" href="' + href + '">' + esc(t('more')) + icon('fwd') + '</a>' : '') + '</div>' + inner + '</section>';
  }

  function coverStage(items, live) {
    var st = $('#stage'), meta = $('#meta'), dots = $('#dots');
    if (!items.length) { meta.innerHTML = '<p class="empty">' + esc(t('empty')) + '</p>'; return; }
    var rtl = I18N.dir === 'rtl';
    var idx = Math.min(2, items.length - 1);
    st.innerHTML = items.map(function (o, i) {
      var it = o.it;
      return '<div class="cf" data-i="' + i + '"><div class="face" style="background:linear-gradient(160deg,hsl(' + hue(it.n) + ',28%,22%),hsl(' + hue(it.n) + ',22%,8%))">' +
        (it.i ? '<img src="' + esc(it.i) + '" alt="" draggable="false">' : '') + '<div class="shine"></div></div></div>';
    }).join('');
    dots.innerHTML = items.map(function () { return '<i></i>'; }).join('');
    var cfs = $$('.cf', st);
    cfs.forEach(function (c) { var im = $('img', c); if (im) im.addEventListener('error', function () { im.remove(); }); });
    function cw() { var W = window.innerWidth, H = window.innerHeight; return W < 860 ? Math.max(120, Math.min(W * .36, H * .26)) : Math.max(150, Math.min(W * .15, H * .36)); }
    function layout() {
      var w = cw(); st.style.setProperty('--cw', w + 'px'); st.style.height = Math.round(w * 1.5 * 1.38) + 'px';   // cover + its reflection, no dead floor
      var wide = window.innerWidth >= 1400, gap = w * (wide ? .82 : .74), step = w * (wide ? .38 : .30);
      cfs.forEach(function (c, i) {
        var k = i - idx, a = Math.abs(k), s = k === 0 ? 0 : (k > 0 ? 1 : -1);
        if (rtl) s = -s;
        var x = k === 0 ? 0 : s * (gap + (a - 1) * step);
        var tr = k === 0 ? 'translate3d(0,0,90px)' : 'translate3d(' + x + 'px,0,' + (-a * 40) + 'px) rotateY(' + (-s * 58) + 'deg)';
        c.style.transform = tr;
        c.style.zIndex = 100 - a;
        c.classList.toggle('side', k !== 0);
        c.classList.toggle('far', a > 5);
      });
      $$('i', dots).forEach(function (d, i) { d.classList.toggle('on', i === idx); });
    }
    function showMeta() {
      var o = items[idx], it = o.it;
      var im = $('img', cfs[idx]);
      if (im && im.complete && im.naturalWidth) glowFrom(im); else if (im) im.onload = function () { glowFrom(im); }; else glowHue(hue(it.n));
      var kick = o.t === 'vod' ? t('latest_movies') : o.t === 'series' ? t('latest_series') : t('live');
      var facts = [];
      if (it.r) facts.push('★ ' + Number(it.r).toFixed(1));
      if (it.y) facts.push(it.y);
      if (it.a && o.t !== 'live') facts.push(fmtDate(it.a * 1000));
      meta.innerHTML = '<div class="swap"><div class="kicker">' + esc(kick) + '</div><h1>' + esc(it.n) + '</h1><div class="facts">' + esc(facts.join('  ·  ')) + '</div>' +
        '<div class="btns"><button class="btn btn-p fx" data-play>' + icon('play') + esc(t('play')) + '</button>' +
        (o.t !== 'live' ? '<a class="btn btn-g fx" href="' + (o.t === 'vod' ? '#/movie/' : '#/show/') + esc(it.id) + '">' + esc(t('details')) + '</a>' : '') + '</div></div>';
      $('[data-play]', meta).onclick = function () { open(true); };
    }
    function open(play) {
      var o = items[idx], it = o.it;
      if (o.t === 'live') return playItem({ type: 'live', id: it.id, title: it.n, poster: it.i, list: live, index: Math.max(0, live.indexOf(it)) });
      if (o.t === 'series') return go('#/show/' + it.id);
      if (play) return playItem({ type: 'vod', id: it.id, x: it.x, title: it.n, poster: it.i });
      go('#/movie/' + it.id);
    }
    function to(n) { n = Math.max(0, Math.min(items.length - 1, n)); if (n === idx) return; idx = n; layout(); showMeta(); }
    var fwd = rtl ? -1 : 1;
    $('.stage-nav.prev').onclick = function () { to(idx - 1); };
    $('.stage-nav.next').onclick = function () { to(idx + 1); };
    cfs.forEach(function (c, i) { c.addEventListener('click', function () { if (moved) return; if (i === idx) open(false); else to(i); }); });
    st.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { to(idx + fwd); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'ArrowLeft') { to(idx - fwd); e.preventDefault(); e.stopPropagation(); }
      else if (e.key === 'Enter') { open(false); e.preventDefault(); }
    });
    /* drag / swipe */
    var sx = null, moved = false;
    st.addEventListener('pointerdown', function (e) { sx = e.clientX; moved = false; });
    window.addEventListener('pointerup', function (e) {
      if (sx === null) return;
      var dx = e.clientX - sx; sx = null;
      if (Math.abs(dx) > 30) { moved = true; var n = Math.round(Math.abs(dx) / 90) || 1; to(idx + (dx < 0 ? 1 : -1) * n * fwd); setTimeout(function () { moved = false; }, 50); }
    });
    var wheelT = 0;
    st.addEventListener('wheel', function (e) {
      if (Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
      e.preventDefault(); var now = Date.now(); if (now - wheelT < 160) return; wheelT = now; to(idx + (e.deltaX > 0 ? 1 : -1) * fwd);
    }, { passive: false });
    if (window.__stageResize) window.removeEventListener('resize', window.__stageResize);   // one listener, for the stage on screen now
    window.__stageResize = debounce(function () { if (route.name === 'home' && document.body.contains(st)) layout(); }, 120);
    window.addEventListener('resize', window.__stageResize);
    layout(); showMeta();
  }

  /* ═════════ MOVIES / SERIES catalog ═════════ */
  function catalog(type, catId) {
    var isVod = type === 'vod';
    var base = isVod ? '#/movies/' : '#/series/';
    view.innerHTML = '<div class="cat-layout"><aside class="cats" id="cats"><h3>' + esc(t('categories')) + '</h3></aside><section><div class="cat-select" id="catsel"></div><div class="cat-head"><h1 id="ch1">' + esc(isVod ? t('movies') : t('series')) + '</h1><span class="count" id="cnt"></span></div><div class="grid" id="grid">' + skeletons(18) + '</div><div class="more-btn" id="morebox"></div></section></div>';
    return Promise.all([cachedApi('/api/cats?type=' + type, 600000), lockedCats(type)]).then(function (r) {
      var cats = r[0].items || [], locked = r[1];
      var active = catId || '';
      var sideHtml = '<a class="fx' + (!active ? ' on' : '') + '" href="' + base + '">' + esc(t('all')) + '</a>' + cats.map(function (c) {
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
      var off = 0, LIM = 90;
      function page() {
        return api('/api/items?type=' + type + '&cat=' + encodeURIComponent(active) + '&off=' + off + '&lim=' + LIM).then(function (j) {
          if (route.name !== (isVod ? 'movies' : 'series')) return;
          var items = (j.items || []).filter(function (x) { return active || !locked[x.c]; });
          if (off === 0) { $('#grid').innerHTML = ''; $('#cnt').textContent = t('items_n', { n: j.total || 0 }); }
          $('#grid').insertAdjacentHTML('beforeend', items.map(function (x) { return posterCard(x, type); }).join(''));
          if (!j.total) $('#grid').innerHTML = '<div class="empty">' + esc(t('empty')) + '</div>';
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
      view.innerHTML = '<div class="detail"><div class="bd">' + (m.back || m.poster ? '<img src="' + esc(m.back || m.poster) + '" alt="">' : '') + '</div>' +
        '<div class="in"><div class="poster">' + (m.poster ? '<img src="' + esc(m.poster) + '" alt="" id="dp">' : '') + '</div><div>' +
        '<div class="stage-meta" style="text-align:start;padding:0;min-height:0"><div class="kicker">' + esc(t('movies')) + '</div></div>' +
        '<h1>' + esc(m.n) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (resumable ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + mmss(c.t) + '</button><button class="btn btn-g fx" data-start>' + esc(t('from_start')) + '</button>'
          : '<button class="btn btn-p fx" data-start>' + icon('play') + esc(t('play')) + '</button>') +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button></div>' +
        (m.plot ? '<p class="plot">' + esc(m.plot) + '</p>' : '') +
        '<dl>' + (m.director ? '<dt>' + esc(t('director')) + '</dt><dd>' + esc(m.director) + '</dd>' : '') + (m.cast ? '<dt>' + esc(t('cast')) + '</dt><dd>' + esc(m.cast) + '</dd>' : '') + '</dl>' +
        '</div></div></div>';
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
      view.innerHTML = '<div class="detail"><div class="bd">' + (s.back || s.poster ? '<img src="' + esc(s.back || s.poster) + '" alt="">' : '') + '</div>' +
        '<div class="in"><div class="poster">' + (s.poster ? '<img src="' + esc(s.poster) + '" alt="" id="dp">' : '') + '</div><div>' +
        '<div class="stage-meta" style="text-align:start;padding:0;min-height:0"><div class="kicker">' + esc(t('series')) + '</div></div>' +
        '<h1>' + esc(s.n) + '</h1><div class="facts">' + facts.join('') + '</div>' +
        '<div class="btns">' + (last ? '<button class="btn btn-p fx" data-resume>' + icon('play') + esc(t('resume')) + ' · ' + esc(t('season')) + ' ' + esc(last.se.n) + ' · ' + esc(t('episode')) + ' ' + last.e.e + '</button>' : (seasons.length ? '<button class="btn btn-p fx" data-first>' + icon('play') + esc(t('play')) + '</button>' : '')) +
        '<button class="btn btn-g fx" data-fav>' + icon(fav ? 'bookmark-f' : 'bookmark') + '<span>' + esc(fav ? t('in_list') : t('add_list')) + '</span></button></div>' +
        (s.plot ? '<p class="plot">' + esc(s.plot) + '</p>' : '') + (s.cast ? '<dl><dt>' + esc(t('cast')) + '</dt><dd>' + esc(s.cast) + '</dd></dl>' : '') +
        '</div></div><div class="seasons"><div class="tabs" id="tabs">' + seasons.map(function (se) { return '<button class="fx' + (se.n === sel ? ' on' : '') + '" data-s="' + esc(se.n) + '">' + esc(t('season')) + ' ' + esc(se.n) + '</button>'; }).join('') + '</div><div class="eps" id="eps"></div></div></div>';
      var dp = $('#dp'); if (dp) { if (dp.complete) glowFrom(dp); else dp.onload = function () { glowFrom(dp); }; }
      function allEps() { var a = []; seasons.forEach(function (se) { se.eps.forEach(function (e) { a.push({ id: e.id, x: e.x, t: e.t, se: se.n, e: e.e }); }); }); return a; }
      function playEp(epId) {
        var list = allEps(), i = 0; list.forEach(function (e, k) { if (e.id === epId) i = k; });
        var e = list[i];
        playItem({ type: 'ep', id: e.id, x: e.x, title: s.n, sub: t('season') + ' ' + e.se + ' · ' + t('episode') + ' ' + e.e, poster: s.poster, episodes: list, epIndex: i, show: showInfo });
      }
      function drawSeason(n) {
        var se = null; seasons.forEach(function (x) { if (x.n === n) se = x; });
        if (!se) { $('#eps').innerHTML = ''; return; }
        $('#eps').innerHTML = se.eps.map(function (e) {
          var c = d.cont['ep:' + e.id];
          return '<button class="ep fx" data-ep="' + esc(e.id) + '"><div class="th">' + (e.i ? '<img data-src="' + esc(e.i) + '" alt="">' : '') + '<span class="n">' + e.e + '</span>' +
            (c && c.d ? '<div class="prog"><i style="width:' + Math.round(c.t / c.d * 100) + '%"></i></div>' : '') + '</div>' +
            '<div><div class="tt">' + esc(e.t || (t('episode') + ' ' + e.e)) + '</div><div class="dd">' + esc(e.d || '') + '</div></div></button>';
        }).join('');
        hydrate($('#eps'));
        $$('#eps .ep').forEach(function (b) { b.onclick = function () { playEp(b.getAttribute('data-ep')); }; });
      }
      $$('#tabs button').forEach(function (b) { b.onclick = function () { $$('#tabs button').forEach(function (x) { x.classList.toggle('on', x === b); }); drawSeason(b.getAttribute('data-s')); }; });
      drawSeason(sel);
      var rb = $('[data-resume]'); if (rb) rb.onclick = function () { playEp(last.e.id); };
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
      $('#cats').insertAdjacentHTML('beforeend', '<a class="fx' + (!active ? ' on' : '') + '" href="#/live">' + esc(t('all')) + '</a>' + cats.map(function (c) {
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
            '</span><span style="min-width:0"><div class="nm">' + esc(c.n) + '</div><div class="nowt" data-epg="' + esc(c.id) + '"></div></span></button>';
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
          if (S.kind === 'xtream') loadEpg(c.id, $('#epg'));
        }
        $$('#chl .chrow').forEach(function (b, i) {
          b.addEventListener('click', function () { if (mobile() || sel === i) playItem({ type: 'live', id: list[i].id, title: list[i].n, poster: list[i].i, list: list, index: i }); else preview(i); });
          b.addEventListener('focus', function () { if (!mobile()) preview(i); });
        });
        if (!mobile()) preview(0);
        /* now-playing line for the visible channels (only when guide exists) */
        if (S.kind === 'xtream') {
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
  function loadEpg(id, box) {
    box.innerHTML = '';
    cachedApi('/api/epg?id=' + encodeURIComponent(id), 300000).then(function (g) {
      var items = g.items || [], now = Date.now();
      if (!items.length) { box.innerHTML = '<p class="ds" style="color:var(--mute)">' + esc(t('no_epg')) + '</p>'; return; }
      box.innerHTML = items.slice(0, 5).map(function (p) {
        var on = p.s <= now && p.e > now;
        return '<div class="it' + (on ? ' now' : '') + '"><div class="tm">' + fmtTime(p.s) + '</div><div><div class="ti" data-now="' + esc(t('now')) + '">' + esc(p.t) + '</div>' +
          (on ? '<div class="bar"><i style="width:' + Math.round((now - p.s) / (p.e - p.s) * 100) + '%"></i></div>' : '') + (p.d && on ? '<div class="ds">' + esc(p.d) + '</div>' : '') + '</div></div>';
      }).join('');
    });
  }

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
      Promise.all([api('/api/search?q=' + encodeURIComponent(v)), lockedCats('live'), S.kind === 'm3u' ? {} : lockedCats('vod'), S.kind === 'm3u' ? {} : lockedCats('series')]).then(function (r) {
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
    try { return new URL(p.kind === 'm3u' ? p.url : (/^https?:/i.test(p.host) ? p.host : 'http://' + p.host)).hostname; }
    catch (e) { return p.kind === 'm3u' ? 'M3U' : ''; }
  }
  function plMark(p) { var s = initials(p.name); return (s || '·').toUpperCase(); }
  function screenArt(p, on, cls) {
    return '<span class="pf-art' + (cls ? ' ' + cls : '') + '" style="--h:' + plHue(p) + '"><span class="pf-scr"><b>' + esc(plMark(p)) + '</b>' +
      (on ? '<i class="pf-rec"></i>' : '') + '</span><span class="pf-base"></span></span>';
  }
  window.__shoofPicked = false;
  function switchTo(id) {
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
            '<span class="pf-n">' + esc(p.name) + '</span><span class="pf-h" dir="ltr">' + esc(plHost(p)) + '</span></button>';
        }).join('') +
        (edit ? '' : '<a class="pf-c pf-add fx" href="#/add"><span class="pf-art"><span class="pf-scr">' + icon('plus') + '</span><span class="pf-base"></span></span><span class="pf-n">' + esc(t('pf_add')) + '</span><span class="pf-h">&nbsp;</span></a>') +
        '</div>' +
        '<div class="pf-btns"><button class="btn btn-g fx" id="pfe">' + (edit ? icon('check') + esc(t('done')) : icon('sliders') + esc(t('pf_manage'))) + '</button></div>' +
        '</div></div>';
      $$('.pf-c[data-id]').forEach(function (b) {
        b.onclick = function () { var id = b.getAttribute('data-id'); if (edit) editProfile(id, draw); else switchTo(id); };
      });
      $('#pfe').onclick = function () { edit = !edit; draw(); var f = $('.pf-c', view); if (f) f.focus({ preventScroll: true }); };
      var cur = $('.pf-c.on', view) || $('.pf-c', view);
      if (cur && (document.body.classList.contains('kb') || document.documentElement.classList.contains('tv'))) cur.focus({ preventScroll: true });
    }
    draw();
  };

  function editProfile(id, done) {
    var p = null; S.pls.forEach(function (x) { if (x.id === id) p = x; });
    if (!p) return;
    var h = plHue(p), sure = false;
    var m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = '<div class="box pf-box"><div class="pf-ed-head">' + screenArt(p, false) + '<div><h3>' + esc(t('pf_edit')) + '</h3><small dir="ltr">' + esc(plHost(p)) + '</small></div></div>' +
      '<div class="form"><label class="field"><span>' + esc(t('pl_name')) + '</span><input class="fx rtl-ok" name="n" maxlength="40" value="' + esc(p.name) + '"></label>' +
      '<div class="field"><span>' + esc(t('pf_color')) + '</span><div class="pf-sw">' + PF_HUES.map(function (x) { return '<button type="button" class="fx' + (x === h ? ' on' : '') + '" data-h="' + x + '" style="--h:' + x + '" aria-label="' + x + '"></button>'; }).join('') + '</div></div>' +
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
      var a = $('[name=a]', m);
      if (a) {
        var alts = a.value.split(/[\s,]+/).filter(Boolean).slice(0, 8);
        if (alts.join('\n') !== (p.alts || []).join('\n')) { p.alts = alts; if (p.id === S.cur) { S.sid = null; S.cache = {}; } }   // new addresses: log in again
      }
      LS.set('pls', S.pls); updateChip(); close(); done();
    };
    $('[data-del]', m).onclick = function () {
      var b = this;
      if (!sure) { sure = true; b.classList.add('warn'); $('span', b).textContent = t('pf_del_sure'); return; }
      if (p.id === S.cur && S.sid && !window.ShoofNative) rawApi('/api/logout');
      S.pls = S.pls.filter(function (x) { return x.id !== p.id; }); LS.set('pls', S.pls); LS.del('d:' + p.id);
      if (S.cur === p.id) { S.cur = S.pls[0] ? S.pls[0].id : null; LS.set('cur', S.cur); S.sid = null; S.account = null; S.kind = null; S.cache = {}; }
      close(); updateChip();
      if (!S.pls.length) go('#/add'); else done();
    };
    setTimeout(function () { nameIn.focus(); }, 50);
  }

  /* ═════════ SETTINGS ═════════ */
  VIEWS.settings = function () {
    var a = S.account || {};
    var langs = I18N.list().map(function (l) { return '<option value="' + l.code + '"' + (l.code === I18N.lang ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('');
    function sw(k) { return '<button class="switch fx' + (S.set[k] ? ' on' : '') + '" data-sw="' + k + '" role="switch" aria-checked="' + (!!S.set[k]) + '"></button>'; }
    view.innerHTML = '<div class="page"><div class="set"><h1>' + esc(t('settings')) + '</h1>' +
      '<section><h3>' + esc(t('playlists')) + '</h3><div class="card">' + S.pls.map(function (p) {
        var on = p.id === S.cur;
        var sub = p.kind === 'm3u' ? 'M3U' : (p.user + ' · ' + String(p.host).replace(/^https?:\/\//, ''));
        if (on && a.exp) sub += ' · ' + t('expires') + ' ' + fmtDate(a.exp);
        if (on && a.max) sub += ' · ' + t('connections') + ' ' + a.max;
        return '<div class="li"><span class="' + (on ? 'dot-on' : 'dot-off') + '"></span><div class="lt"><b>' + esc(p.name) + '</b><small>' + esc(sub) + '</small></div><div class="act">' +
          (on ? '' : '<button class="btn btn-g btn-sm fx" data-use="' + p.id + '">' + esc(t('switch')) + '</button>') +
          '<button class="ib fx" data-del="' + p.id + '" aria-label="' + esc(t('remove')) + '">' + icon('trash') + '</button></div></div>';
      }).join('') + '<div class="li"><div class="lt"></div><a class="btn btn-g btn-sm fx" href="#/add">' + icon('plus') + esc(t('add_another')) + '</a></div></div></section>' +
      '<section><h3>' + esc(t('language')) + '</h3><div class="card"><div class="li"><span class="lt"><b>' + icon('globe') + '</b></span><select class="fx" id="lang">' + langs + '</select></div></div></section>' +
      '<section><h3>' + esc(t('player_set')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('auto_next')) + '</b></div>' + sw('autoNext') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('remember_vol')) + '</b></div>' + sw('rememberVol') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('theme_motion')) + '</b></div>' + sw('calm') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('tv_mode')) + '</b></div>' + sw('tv') + '</div>' +
      '</div></section>' +
      '<section><h3>' + esc(t('parental')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('lock_adult')) + '</b></div>' + sw('lockAdult') + '</div>' +
        '<div class="li"><div class="lt"><b>' + esc(t('pin')) + '</b><small>' + (S.set.pin ? '••••' : '—') + '</small></div><button class="btn btn-g btn-sm fx" id="setpin">' + esc(t('set_pin')) + '</button></div>' +
      '</div></section>' +
      '<section><h3>' + esc(t('about')) + '</h3><div class="card">' +
        '<div class="li"><div class="lt"><b>' + esc(t('clear_hist')) + '</b></div><button class="btn btn-g btn-sm fx" id="clr">' + esc(t('clear_hist')) + '</button></div>' +
        '<div class="li"><div class="lt"><b>Shoof</b><small>' + esc(t('version')) + ' ' + VERSION + ' · ' + esc(t('legal')) + '</small></div></div>' +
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
    $('#clr').onclick = function () { var d = data(); d.cont = {}; d.recent = []; saveData(d); toast(t('cleared')); };
    $$('[data-use]').forEach(function (b) { b.onclick = function () { switchTo(b.getAttribute('data-use')); }; });
    $$('[data-del]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-del');
        S.pls = S.pls.filter(function (p) { return p.id !== id; }); LS.set('pls', S.pls); LS.del('d:' + id);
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
  /* two or more accounts: start on the profile picker, once per launch */
  try { window.__shoofPicked = !!sessionStorage.getItem('shoof:picked'); } catch (x) {}
  if (S.pls.length > 1 && !window.__shoofPicked && /^(#\/?(home)?)?$/.test(location.hash)) {
    try { history.replaceState(null, '', '#/profiles'); } catch (x) { location.hash = '#/profiles'; }
  } else window.__shoofPicked = true;
  render();
})();
