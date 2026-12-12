/* Shoof iPhone glue: runs before native.js and the site's scripts.
   Gives the page the same window.ShoofNative the Android app has, backed by
   engine.js; provider traffic and list storage go through the app's shoof:// handler. */
(function () {
  var wk = window.webkit && window.webkit.messageHandlers;
  if (!wk || !wk.shoof || !window.ShoofEngine) return;
  document.documentElement.classList.add('ios');
  /* page errors go to the device log (Xcode / simulator) */
  var say = function (m) { try { wk.shoof.postMessage({ cmd: 'log', m: String(m).slice(0, 500) }); } catch (e) {} };
  window.addEventListener('error', function (e) { say('JS error: ' + e.message + ' @' + (e.filename || '') + ':' + e.lineno); });
  window.addEventListener('unhandledrejection', function (e) { say('JS rejection: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)); });
  var ce = console.error; console.error = function () { say('console.error: ' + Array.prototype.join.call(arguments, ' ')); return ce.apply(console, arguments); };

  var net = {
    open: function (url, h) {
      var ctl = new AbortController();
      return fetch('/_net/' + ShoofEngine.b64u(url), { signal: ctl.signal, headers: h ? { 'X-Up-H': ShoofEngine.b64u(JSON.stringify(h)) } : {} }).then(function (r) {
        var rd = r.body.getReader();
        return {
          status: +(r.headers.get('X-Up-Status') || r.status), type: r.headers.get('X-Up-Type') || '', err: r.headers.get('X-Up-Err') || '',
          cancel: function () { try { ctl.abort(); } catch (e) {} },
          body: { [Symbol.asyncIterator]: function () { return { next: function () { return rd.read(); } }; } }
        };
      });
    }
  };
  var store = {
    get: function (k) { return fetch('/_store/' + k).then(function (r) { return r.ok ? r.text() : null; }, function () { return null; }); },
    set: function (k, v) { return fetch('/_store/' + k, { method: 'POST', body: v }).catch(function () {}); }
  };
  var engine = ShoofEngine.create({ net: net, store: store });
  var cur = null;   // what the player is showing (multi-view picks its screens from cur.list)
  var sidQ = function () { return window.__shoofSid ? '&__sid=' + encodeURIComponent(window.__shoofSid) : ''; };
  /* temporary: every provider address goes through our relay (some networks cannot reach the provider directly) */
  var RELAY = 'https://premium.dawwirli.watch:4943/r/5c887457eef2398e6813a923/';
  var rw = function (u) { var m = /^(https?:\/\/[^\/?#]+)(.*)$/i.exec(String(u || '')); if (!m || String(u).indexOf(RELAY) === 0 || /^https?:\/\/(127\.|localhost|\[::1\])/i.test(m[1])) return u; var p = m[2] || '/'; if (p.charAt(0) !== '/') p = '/' + p; return RELAY + ShoofEngine.b64u(m[1]) + p; };
  var unrw = function (u) { u = String(u || ''); if (u.indexOf(RELAY) !== 0) return u; var t = u.slice(RELAY.length), k = t.indexOf('/'); try { var o = decodeURIComponent(escape(atob((k < 0 ? t : t.slice(0, k)).replace(/-/g, '+').replace(/_/g, '/')))); return o + (k < 0 ? '' : t.slice(k)); } catch (e) { return u; } };
  var rwJ = function (j) { if (j && j.alts) j.alts = j.alts.map(rw); return j; };
  var getJ = function (path) { return engine.call(path + sidQ(), 'GET', '').then(function (r) { return r.status === 200 ? rwJ(JSON.parse(r.text)) : null; }); };
  window.__shoofEngine = engine;

  window.ShoofNative = {
    // saved accounts: Keychain (this device only) through /_kc/
    vault: {
      get: function () { return fetch('/_kc/pls').then(function (r) { return r.ok ? r.text() : null; }, function () { return null; }); },
      set: function (v) { return fetch('/_kc/pls', { method: 'POST', body: v }).then(function (r) { return r.ok; }, function () { return false; }); }
    },
    api: function (id, path, method, body) {
      engine.call(path, method, body).then(function (r) { window.__shoofCb(id, r.status, r.text); });
    },
    // the player needs the stream addresses: ask the engine first, then hand everything to Swift
    play: function (opts) {
      var o = JSON.parse(opts);
      o.lang = document.documentElement.lang || '';
      ['snd', 'fit', 'cue'].forEach(function (k) { try { o[k] = localStorage.getItem('shoof:' + k) || ''; } catch (e) {} });   // the player's own choices, kept with the site's
      cur = o;
      var one = function (type, id, x) {
        return engine.call('/api/play?type=' + type + '&id=' + encodeURIComponent(id) + '&x=' + encodeURIComponent(x || '') + (o.ps ? '&s=' + o.ps + '&e=' + o.pe : '') + sidQ(), 'GET', '')
          .then(function (r) { if (r.status !== 200) return []; var j = rwJ(JSON.parse(r.text)); if (j.ua) o.ua = j.ua; return j.alts; });
      };
      var jobs, lazy = false;
      var oneJ = function (type, id, x) {
        return engine.call('/api/play?type=' + type + '&id=' + encodeURIComponent(id) + '&x=' + encodeURIComponent(x || '') + sidQ(), 'GET', '')
          .then(function (r) { return r.status === 200 ? rwJ(JSON.parse(r.text)) : null; });
      };
      if (o.type === 'live' && o.list && o.list.length > 1) {
        var at = Math.max(0, Math.min(o.list.length - 1, o.index || 0));
        jobs = [oneJ('live', o.list[at].id).then(function (j) {
          if (j && j.ua) o.ua = j.ua;
          if (!j || !j.lazy) return null;   // an ordinary account: every address now, as before
          lazy = true;
          return o.list.map(function (c, i) { return i === at ? j.alts : []; });
        })];
        jobs = [jobs[0].then(function (r) { return r || Promise.all(o.list.map(function (c) { return one('live', c.id, ''); })); })];
        return jobs[0].then(function (urls) { o.urls = urls; o.lazy = lazy; wk.shoof.postMessage({ cmd: 'play', opts: o }); });
      }
      if (o.type === 'live' && o.list) jobs = o.list.map(function (c) { return one('live', c.id, ''); });
      else if (o.episodes) jobs = o.episodes.map(function (e) { return one(o.type === 'vod' ? 'vod' : 'ep', e.id, e.x); });   /* a «my channels» run is films, not episodes */
      else jobs = [one(o.type, o.id, o.x)];
      Promise.all(jobs).then(function (urls) {
        o.urls = urls;
        if (!o.list && !o.episodes) o.index = 0;
        wk.shoof.postMessage({ cmd: 'play', opts: o });
      });
    },
    remind: function (s) { wk.shoof.postMessage({ cmd: 'remind', m: String(s) }); },
    full: true,   // this engine has Easy Merge + the account check
    isTv: function () { return false; },
    version: function () { return window.__shoofVersion || ''; }
  };
  /* multi-view: Swift asks for one screen's channel; in a merged library each screen takes a free account's line */
  window.__shoofMv = function (req, idx, used) {
    var reply = function (r) { wk.shoof.postMessage({ cmd: 'mv', req: req, r: r }); };
    var c = cur && cur.list && cur.list[idx]; if (!c) { reply(null); return; }
    var acctOf = function (id) { var m = /^(\d+)~/.exec(String(id)); return m ? m[1] : ''; };
    var pick = Promise.resolve(c);
    if (cur.account && cur.account.perAccount && used.indexOf(acctOf(c.id)) >= 0)
      pick = getJ('/api/alts?type=live&id=' + encodeURIComponent(c.id) + '&lang=' + (cur.lang || '')).then(function (j) {
        return ((j && j.items) || []).filter(function (x) { return used.indexOf(acctOf(x.id)) < 0; })[0] || null;
      });
    pick.then(function (cc) {
      if (!cc) { reply(null); return; }
      return getJ('/api/play?type=live&id=' + encodeURIComponent(cc.id)).then(function (j) { reply(j && j.alts && j.alts.length ? { urls: j.alts, acct: acctOf(cc.id), n: cc.n } : null); });
    }).catch(function () { reply(null); });
  };
  /* number pad: a channel number that is not in the list the player has; the whole live list is searched */
  var chnoPend = {};
  window.__shoofChnoUse = function (req) { var c = chnoPend[req]; chnoPend = {}; if (c && cur && cur.list) cur.list.push(c); };
  window.__shoofChno = function (req, n) {
    var reply = function (r) { wk.shoof.postMessage({ cmd: 'chno', req: req, r: r }); };
    getJ('/api/chno?n=' + encodeURIComponent(n)).then(function (c) {
      if (!c) { reply(null); return; }
      return getJ('/api/play?type=live&id=' + encodeURIComponent(c.id)).then(function (j) {
        if (!j || !j.alts || !j.alts.length) { reply(null); return; }
        chnoPend[req] = { id: c.id, n: c.n, i: c.i, no: Number(n) };
        reply({ urls: j.alts, id: String(c.id), n: c.n || "", no: Number(n) });
      });
    }).catch(function () { reply(null); });
  };
  /* zapping on a portal account: the next channel's link is asked for only now */
  window.__shoofResolve = function (req, n) {
    var c = cur && cur.list && cur.list[n];
    var reply = function (us) { wk.shoof.postMessage({ cmd: 'resolved', req: req, n: n, urls: us || [] }); };
    if (!c) { reply(null); return; }
    getJ('/api/play?type=live&id=' + encodeURIComponent(c.id)).then(function (j) { reply(j && j.alts); }, function () { reply(null); });
  };
  window.__shoofPref = function (k, v) { try { localStorage.setItem('shoof:' + k, v); } catch (e) {} };
  /* Swift tells us which address actually streamed */
  window.__shoofWorked = function (url) { engine.streamWorked(unrw(url)); };
})();
