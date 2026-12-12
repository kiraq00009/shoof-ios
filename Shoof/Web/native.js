/* Shoof app glue: runs only inside the Android/TV app, before the site's own scripts.
   /api/* → native engine (direct to the provider), playback → native player. */
(function () {
  if (!window.ShoofNative) return;
  document.documentElement.classList.add('native');
  var seq = 0, wait = {};
  window.__shoofCb = function (id, status, text) {
    var w = wait[id]; if (!w) return; delete wait[id];
    var j; try { j = JSON.parse(text); } catch (e) { j = {}; }
    w({ status: status, ok: status >= 200 && status < 300, json: function () { return Promise.resolve(j); } });
  };
  var webFetch = window.fetch;
  window.fetch = function (path, opt) {
    if (typeof path === 'string' && path.indexOf('/api/') === 0) {
      return new Promise(function (res) {
        var id = ++seq; wait[id] = res;
        var sid = opt && opt.headers && opt.headers['X-Shoof-Session'];   // the bridge has no headers: the session rides in the query
        if (sid) window.__shoofSid = sid;   // the player asks the engine for addresses with the page's current session
        if (sid) path += (path.indexOf('?') < 0 ? '?' : '&') + '__sid=' + encodeURIComponent(sid);
        ShoofNative.api(id, path, (opt && opt.method) || 'GET', (opt && opt.body) || '');
      });
    }
    return webFetch.apply(this, arguments);
  };

  /* hardware back: close what's open, else go back a screen, else leave the app */
  window.__shoofBack = function () {
    var m = document.querySelector('.modal'); if (m) { m.remove(); return true; }
    var h = location.hash || '#/home';
    // the picker at start-up has nothing behind it (back leaves the app); later, back = home
    if (h === '#/profiles') { if (window.__shoofPicked) { location.hash = '#/home'; return true; } return false; }
    if (h !== '#/home' && h !== '#/' && h !== '#/add') { history.back(); return true; }
    return false;
  };

  document.addEventListener('DOMContentLoaded', function () {
    var P = window.ShoofPlayer; if (!P) return;
    P.open = function (o) {
      var slim = function (a, f) { return a ? a.map(f) : null; };
      var opts = {
        type: o.type, id: o.id, x: o.x || '', title: o.title || '', sub: o.sub || '', startAt: o.startAt || 0,
        index: o.index || 0, epIndex: o.epIndex || 0, ps: o.ps || 0, pe: o.pe || 0,   // a past programme (archive)
        list: o.type === 'live' ? slim(o.list, function (c) { return { id: c.id, n: c.n, no: c.no || 0 }; }) : null,
        account: o.account ? { max: o.account.max || 0, perAccount: !!o.account.perAccount } : null,
        episodes: slim(o.episodes, function (e) { return { id: e.id, x: e.x, t: e.t || e.n || '', se: e.se, e: e.e }; })
      };
      /* skip intro, next episode before the credits, the kids' daily limit: the native player does them with what the page knows */
      var tr = function (k, v) { return window.I18N ? I18N.t(k, v) : k; };
      var showId = o.show && o.show.id ? String(o.show.id) : '';
      var im = {}; try { im = JSON.parse(localStorage.getItem('shoof:intro') || '{}') || {}; } catch (e) {}
      opts.autoNext = !(o.settings && o.settings.autoNext === false);
      opts.showId = showId; opts.intro = showId ? Number(im[showId]) || 0 : 0;
      opts.kl = window.ShoofKids ? ShoofKids.left() : -1;
      opts.tx = { intro: tr('skip_intro'), next: tr('next_ep'), nextIn: tr('next_in', { n: '%d' }), cancel: tr('cancel'), over: tr('kids_over') };
      window.__shoofIntro = function (sec) {
        if (!showId || !(sec > 0)) return;
        var m = {}; try { m = JSON.parse(localStorage.getItem('shoof:intro') || '{}') || {}; } catch (e) {}
        m[showId] = Math.round(sec); var ks = Object.keys(m); if (ks.length > 300) delete m[ks[0]];
        try { localStorage.setItem('shoof:intro', JSON.stringify(m)); } catch (e) {}
      };
      window.__shoofKids = function (sec, over) { if (window.ShoofKids) ShoofKids.add(sec, !!over); };
      window.__shoofProgress = function (k, tm, dur) {
        if (o.episodes) { o.epIndex = k; o.id = o.episodes[k].id; }
        if (o.onProgress) o.onProgress(tm, dur);
      };
      window.__shoofLive = function (k) { if (o.onLive && o.list && o.list[k]) o.onLive(o.list[k]); };
      if (o.type === 'live' && o.onLive && o.list) o.onLive(o.list[opts.index]);
      ShoofNative.play(JSON.stringify(opts));
    };
    P.isOpen = function () { return false; };
  });
})();
