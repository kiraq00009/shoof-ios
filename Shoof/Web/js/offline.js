/* Downloads kept inside the device (IndexedDB), played back without the provider.
   A film or an episode is stored as 4 MB pieces, so a broken download carries on where it stopped.
   A live recording keeps its MPEG-TS pieces one by one with their lengths, and plays back as a little HLS list. */
(function () {
  'use strict';
  if (!window.indexedDB || !window.fetch || !window.Blob) return;
  var DBP = null, PIECE = 4 * 1048576, jobs = {}, urls = {};
  function db() {
    if (DBP) return DBP;
    DBP = new Promise(function (ok, no) {
      var r = indexedDB.open('shoof-off', 1);
      r.onupgradeneeded = function () { var d = r.result; if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' }); if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { DBP = null; no(r.error); };
    });
    return DBP;
  }
  function run(stores, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, no) {
        var tx = d.transaction(stores, mode), out = {};
        fn(tx, out);
        tx.oncomplete = function () { ok(out.v); };
        tx.onerror = tx.onabort = function () { no(tx.error || new Error('idb')); };
      });
    });
  }
  function key(id, n) { return id + '#' + ('00000' + n).slice(-6); }
  function range(id) { return IDBKeyRange.bound(id + '#', id + '#￿'); }
  function emit(id) { try { window.dispatchEvent(new CustomEvent('shoof:off', { detail: { id: id } })); } catch (e) {} }
  function getMeta(id) { return run('meta', 'readonly', function (tx, out) { var r = tx.objectStore('meta').get(id); r.onsuccess = function () { out.v = r.result || null; }; }); }
  function putMeta(m) { return run('meta', 'readwrite', function (tx) { tx.objectStore('meta').put(m); }); }
  function list() {
    return run('meta', 'readonly', function (tx, out) { var r = tx.objectStore('meta').getAll(); r.onsuccess = function () { out.v = r.result || []; }; })
      .then(function (L) { return L.sort(function (a, b) { return b.at - a.at; }).map(function (m) { var j = jobs[m.id] || inQ(m.id); return Object.assign({}, m, { st: m.done ? 'done' : j ? 'run' : 'pause', wait: !jobs[m.id] && !!inQ(m.id) }); }); });
  }
  function remove(id) {
    if (jobs[id]) { jobs[id].stop = true; try { jobs[id].ctl.abort(); } catch (e) {} delete jobs[id]; }
    if (urls[id]) { URL.revokeObjectURL(urls[id]); delete urls[id]; }
    return run(['meta', 'chunks'], 'readwrite', function (tx) { tx.objectStore('meta').delete(id); tx.objectStore('chunks').delete(range(id)); }).then(function () { emit(id); });
  }
  function pieces(id) { return run('chunks', 'readonly', function (tx, out) { var r = tx.objectStore('chunks').getAll(range(id)); r.onsuccess = function () { out.v = r.result || []; }; }); }
  /* where to play it from: one file, or an HLS list for a recording */
  function source(id) {
    return getMeta(id).then(function (m) {
      if (!m || !m.done) return Promise.reject(new Error('not_ready'));
      return pieces(id).then(function (ps) {
        if (urls[id]) { (urls[id + ':p'] || []).forEach(function (u) { URL.revokeObjectURL(u); }); URL.revokeObjectURL(urls[id]); }
        if (m.kind !== 'rec') { urls[id] = URL.createObjectURL(new Blob(ps, { type: m.mime || 'video/mp4' })); return { url: urls[id], hls: false, meta: m }; }
        var segs = ps.map(function (b) { return URL.createObjectURL(b); }), durs = m.durs || [], top = 1;
        durs.forEach(function (d) { if (d > top) top = d; });
        var txt = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-TARGETDURATION:' + Math.ceil(top) + '\n#EXT-X-MEDIA-SEQUENCE:0\n' +
          segs.map(function (u, i) { return '#EXTINF:' + (durs[i] || 6).toFixed(3) + ',\n' + u; }).join('\n') + '\n#EXT-X-ENDLIST\n';
        urls[id + ':p'] = segs;
        urls[id] = URL.createObjectURL(new Blob([txt], { type: 'application/vnd.apple.mpegurl' }));
        return { url: urls[id], hls: true, meta: m };
      });
    });
  }
  /* m: {id, kind:'vod'|'ep', title, sub, poster, ext, show, ep}; getUrl() → Promise of {url, remux} (asked again on each resume) */
  /* one download at a time: most accounts allow a single connection, so the rest wait their turn */
  var waitq = [], holding = false;
  /* playback on a one-connection account: the running download steps aside and comes back after */
  function hold() {
    holding = true;
    var n = 0, noop = function () {};
    Object.keys(jobs).forEach(function (id) {
      var j = jobs[id]; if (!j.m) return;
      j.stop = true; try { if (j.ctl) j.ctl.abort(); } catch (e) {}
      delete jobs[id]; waitq.unshift({ m: j.m, getUrl: j.getUrl, res: noop, rej: noop }); emit(id); n++;
    });
    return n;
  }
  function release() { if (!holding) return; holding = false; next(); }
  function inQ(id) { for (var i = 0; i < waitq.length; i++) if (waitq[i].m.id === id) return waitq[i]; return null; }
  function download(m, getUrl) {
    if (jobs[m.id] || inQ(m.id)) return Promise.resolve('busy');
    if (!holding && !Object.keys(jobs).length && !waitq.length) return runOne(m, getUrl).then(function (r) { next(); return r; }, function (e) { next(); throw e; });
    return getMeta(m.id).then(function (old) {
      if (old && old.done) return 'done';
      if (!old) return putMeta(Object.assign({ at: Date.now(), got: 0, n: 0, total: 0, done: false }, m));
    }).then(function (r) {
      if (r === 'done') return 'done';
      return new Promise(function (res, rej) { waitq.push({ m: m, getUrl: getUrl, res: res, rej: rej }); emit(m.id); });
    });
  }
  function next() {
    setTimeout(function () {
      if (holding || Object.keys(jobs).length) return;
      var w = waitq.shift(); if (!w) return;
      runOne(w.m, w.getUrl).then(function (r) { w.res(r); next(); }, function (e) { w.rej(e); next(); });
    }, 400);
  }
  function runOne(m, getUrl) {
    if (jobs[m.id]) return Promise.resolve('busy');
    var job = jobs[m.id] = { m: m, got: 0, total: 0, ctl: window.AbortController ? new AbortController() : null, stop: false, getUrl: getUrl };
    emit(m.id);
    return getMeta(m.id).then(function (old) {
      var meta = old && !old.done ? old : Object.assign({ at: Date.now(), got: 0, n: 0, total: 0, done: false }, m);
      if (old && old.done) { delete jobs[m.id]; return 'done'; }
      return getUrl().then(function (u) {
        if (!u || !u.url) throw new Error(u && u.error || 'no_url');
        var canResume = !u.remux && meta.got > 0;
        if (!canResume && meta.got) {   // a converted stream starts from zero: drop what was there
          return run('chunks', 'readwrite', function (tx) { tx.objectStore('chunks').delete(range(m.id)); }).then(function () { meta.got = 0; meta.n = 0; return go(u, meta, false); });
        }
        return go(u, meta, canResume);
      });
    }).catch(function (e) { delete jobs[m.id]; emit(m.id); throw e; });
    function go(u, meta, resume) {
      meta.mime = u.remux ? 'video/mp4' : (meta.ext === 'webm' ? 'video/webm' : 'video/mp4');
      meta.remux = !!u.remux;
      return putMeta(meta).then(function () {
        var h = resume ? { Range: 'bytes=' + meta.got + '-' } : {};
        var q = u.remux ? u.url + (u.url.indexOf('?') < 0 ? '?' : '&') + 't=0&mse=1&request=dl' + Date.now() : u.url;
        return fetch(q, { headers: h, cache: 'no-store', signal: job.ctl ? job.ctl.signal : undefined });
      }).then(function (r) {
        if (!(r.ok || r.status === 206)) throw new Error('http_' + r.status);
        if (resume && r.status !== 206) { meta.got = 0; meta.n = 0; }   // the server ignored the range: start again
        var len = Number(r.headers.get('content-length')) || 0;
        if (len && !meta.total) meta.total = (r.status === 206 ? meta.got : 0) + len;
        if (!r.body || !r.body.getReader) throw new Error('no_stream');
        var rd = r.body.getReader(), buf = [], bufN = 0, last = 0;
        function flush(final) {
          if (!bufN) return Promise.resolve();
          var blob = new Blob(buf), n = meta.n; buf = []; bufN = 0;
          return run('chunks', 'readwrite', function (tx) { tx.objectStore('chunks').put(blob, key(meta.id, n)); }).then(function () {
            meta.n = n + 1; meta.got += blob.size;
            if (final) { meta.done = true; meta.total = meta.got; meta.at = Date.now(); }
            return putMeta(meta);
          }).then(function () { job.got = meta.got; job.total = meta.total; emit(meta.id); });
        }
        function pump() {
          return rd.read().then(function (x) {
            if (job.stop) { try { rd.cancel(); } catch (e) {} return 'stopped'; }
            if (x.done) return flush(true).then(function () { delete jobs[meta.id]; emit(meta.id); return 'done'; });
            buf.push(x.value); bufN += x.value.length;
            job.got = meta.got + bufN; job.total = meta.total;
            var now = Date.now(); if (now - last > 700) { last = now; emit(meta.id); }
            return (bufN >= PIECE ? flush(false) : Promise.resolve()).then(pump);
          });
        }
        return pump().catch(function (e) { return flush(false).then(function () { throw e; }); });
      }).catch(function (e) { delete jobs[meta.id]; emit(meta.id); throw e; });
    }
  }
  function pause(id) {
    var w = inQ(id); if (w) { waitq.splice(waitq.indexOf(w), 1); w.res('stopped'); emit(id); return; }
    var j = jobs[id]; if (!j) return; j.stop = true; try { if (j.ctl) j.ctl.abort(); } catch (e) {} delete jobs[id]; emit(id); }
  function progress(id) { var j = jobs[id]; if (j) return { got: j.got, total: j.total }; return inQ(id) ? { got: 0, total: 0, wait: 1 } : null; }
  /* a live recording: TS pieces in order, each with its length in seconds */
  function saveRec(r, parts, durs) {
    var id = 'rec:' + r.id + ':' + r.at, size = 0;
    parts.forEach(function (p) { size += p.byteLength || p.size || 0; });
    var meta = { id: id, kind: 'rec', title: r.name, sub: '', poster: r.poster || '', at: r.at, got: size, total: size, n: parts.length, done: true, mime: 'video/mp2t', durs: durs };
    return run(['meta', 'chunks'], 'readwrite', function (tx) {
      var cs = tx.objectStore('chunks');
      parts.forEach(function (p, i) { cs.put(new Blob([p], { type: 'video/mp2t' }), key(id, i)); });
      tx.objectStore('meta').put(meta);
    }).then(function () { emit(id); return id; });
  }
  function setPos(id, t, d) { return getMeta(id).then(function (m) { if (!m) return; m.pos = Math.floor(t); m.dur = Math.floor(d); return putMeta(m); }).catch(function () {}); }
  function usage() { return navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().catch(function () { return null; }) : Promise.resolve(null); }
  function persist() { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); }
  window.ShoofOff = { list: list, get: getMeta, remove: remove, source: source, download: download, pause: pause, progress: progress, saveRec: saveRec, setPos: setPos, usage: usage, persist: persist, busy: function () { return Object.keys(jobs).length + waitq.length; }, hold: hold, release: release, held: function () { return holding; } };
})();
