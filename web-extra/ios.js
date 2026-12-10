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
    open: function (url) {
      var ctl = new AbortController();
      return fetch('/_net/' + ShoofEngine.b64u(url), { signal: ctl.signal }).then(function (r) {
        var rd = r.body.getReader();
        return {
          status: +(r.headers.get('X-Up-Status') || r.status), type: r.headers.get('X-Up-Type') || '',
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
  window.__shoofEngine = engine;

  window.ShoofNative = {
    api: function (id, path, method, body) {
      engine.call(path, method, body).then(function (r) { window.__shoofCb(id, r.status, r.text); });
    },
    // the player needs the stream addresses: ask the engine first, then hand everything to Swift
    play: function (opts) {
      var o = JSON.parse(opts);
      o.lang = document.documentElement.lang || '';
      var one = function (type, id, x) {
        return engine.call('/api/play?type=' + type + '&id=' + encodeURIComponent(id) + '&x=' + encodeURIComponent(x || ''), 'GET', '')
          .then(function (r) { return r.status === 200 ? JSON.parse(r.text).alts : []; });
      };
      var jobs;
      if (o.type === 'live' && o.list) jobs = o.list.map(function (c) { return one('live', c.id, ''); });
      else if (o.episodes) jobs = o.episodes.map(function (e) { return one(o.type === 'vod' ? 'vod' : 'ep', e.id, e.x); });   /* a «my channels» run is films, not episodes */
      else jobs = [one(o.type, o.id, o.x)];
      Promise.all(jobs).then(function (urls) {
        o.urls = urls;
        if (!o.list && !o.episodes) o.index = 0;
        wk.shoof.postMessage({ cmd: 'play', opts: o });
      });
    },
    isTv: function () { return false; },
    version: function () { return window.__shoofVersion || ''; }
  };
  /* Swift tells us which address actually streamed */
  window.__shoofWorked = function (url) { engine.streamWorked(url); };
})();
