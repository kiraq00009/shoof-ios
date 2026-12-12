/* ═══════════════════════════════════════════════════════════════════════
   Shoof Player — custom controls over <video> (+ hls.js where needed).
   Live: zapping (↑ ↓, channel digits), channel drawer, multi-view (only
   when the line allows 2+ connections). VOD: resume, ±10s, speed, tracks,
   quality, picture mode, sleep timer, auto-next episode.
   Never opens a second connection on a one-connection line.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  /* hls.js (600 KB) is fetched only when something plays, or once the page is idle */
  var hlsP = null;
  setTimeout(function () { if (window.requestIdleCallback) requestIdleCallback(function () { loadHls(); }, { timeout: 4000 }); else loadHls(); }, 2500);
  function loadHls() {
    if (window.Hls) return Promise.resolve();
    if (!hlsP) hlsP = new Promise(function (ok) {
      var sc = document.createElement('script'); sc.src = '/vendor/hls.min.js?v=175';
      sc.onload = ok; sc.onerror = function () { hlsP = null; ok(); };
      document.head.appendChild(sc);
    });
    return hlsP;
  }
  window.addEventListener('load', function () { setTimeout(loadHls, 4000); });
  window.ShoofLoadHls = loadHls;

  /* a repackaged stream (server ffmpeg) starts at rx.off: the bar shows the whole film, seeking restarts it */
  var rx = null, remux = null, remuxId = 0, startId = 0, retryT = null;
  /* intro skip: each show remembers where its intro ends (learned from the viewer's own skip); credits: the next episode is offered before the end */
  var epState = { intro: false, next: 0, seek: null };
  function introMap() { try { return JSON.parse(localStorage.getItem('shoof:intro') || '{}') || {}; } catch (e) { return {}; } }
  function introOf() { return o && o.show && o.show.id ? Number(introMap()[o.show.id]) || 0 : 0; }
  function introSet(x) {
    if (!o || !o.show || !o.show.id) return;
    var m = introMap(); m[o.show.id] = Math.round(x);
    var ks = Object.keys(m); if (ks.length > 300) delete m[ks[0]];
    try { localStorage.setItem('shoof:intro', JSON.stringify(m)); } catch (e) {}
  }
  function epReset() { epState = { intro: false, next: 0, seek: null }; var b = root && $('.sp-intro', root); if (b) b.hidden = true; }
  function stopRemux() { if (remux) { remux.stop(); remux = null; } if (typeof cueT !== 'undefined') { clearTimeout(cueT); cueT = null; } }
  var HEVC = !!(window.MediaSource && MediaSource.isTypeSupported && MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L150.90"'));
  var DIRECT = /^(mp4|m4v|mov|webm|m3u8)$/i;
  /* development report: what the browser did with this title (codes and timings only) */
  var t0p = 0;
  function clog(ev, d) {
    try {
      var b = JSON.stringify({ ev: ev, d: d || '', type: o && o.type, x: o && o.x, rx: !!rx, hevc: HEVC, rs: v.readyState, ms: t0p ? Math.round(Date.now() - t0p) : 0, ua: (navigator.userAgent.match(/(Edg|OPR|Chrome|Firefox|Safari)\/[\d.]+/) || [''])[0] });
      if (navigator.sendBeacon) navigator.sendBeacon('/api/clog', b);
    } catch (e) {}
  }
  /* play() refused: autoplay rule (show the play button, a tap starts it) or a real failure (say so) */
  function playFail(e) {
    state();
    var n = e && e.name || '';
    clog('play_rejected', n + ': ' + (e && e.message || '').slice(0, 120));
    if (n === 'NotAllowedError') { root.classList.remove('wait'); return; }
    if (n === 'AbortError') return;
    showMsg(t('p_err_format') + (n ? ' (' + n + ')' : ''), true);
  }
  /* ───────── subtitles and audio inside the provider's file (MKV …) ───────── */
  var L3 = { ara: 'ar', eng: 'en', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', tur: 'tr', per: 'fa', fas: 'fa', rus: 'ru', dut: 'nl', nld: 'nl',
    swe: 'sv', nor: 'no', nob: 'no', dan: 'da', fin: 'fi', pol: 'pl', gre: 'el', ell: 'el', heb: 'he', hin: 'hi', urd: 'ur', kur: 'ku', chi: 'zh', zho: 'zh', jpn: 'ja',
    kor: 'ko', rum: 'ro', ron: 'ro', hun: 'hu', cze: 'cs', ces: 'cs', bul: 'bg', srp: 'sr', hrv: 'hr', ind: 'id', may: 'ms', msa: 'ms', tha: 'th', vie: 'vi', ukr: 'uk', alb: 'sq', sqi: 'sq' };
  function lang2(x) { x = String(x || '').toLowerCase(); return L3[x] || (x.length === 2 ? x : ''); }
  function trackName(x, i) {
    var l = lang2(x.lang), n = '';
    if (l) { try { n = new Intl.DisplayNames([I18N.lang], { type: 'language' }).of(l); } catch (e) { n = l.toUpperCase(); } }
    var extra = x.title && x.title.toLowerCase() !== (n || '').toLowerCase() ? x.title : '';
    return (n || extra || (t('track') + ' ' + (i + 1))) + (n && extra ? ' · ' + extra : '') + (x.forced ? ' · ' + t('forced') : '');
  }
  function prefLang() { try { return localStorage.getItem('shoof:sublang') || I18N.lang; } catch (e) { return I18N.lang; } }
  function pickSub(L) {
    var want = prefLang(); if (want === 'off') return -1;
    var best = -1;
    L.forEach(function (x, i) { if (lang2(x.lang) === want && (best < 0 || (L[best].forced && !x.forced))) best = i; });
    return best;
  }
  function pickAudio(L) {
    var want = I18N.lang, i;
    for (i = 0; i < L.length; i++) if (lang2(L[i].lang) === want) return i;   // a dubbed track in your language first
    return 0;
  }
  var cues = [], cueGen = 0, cueT = null, cueShown = '';
  function subReset() { cues = []; cueGen++; clearTimeout(cueT); cueT = null; drawCue(true); if (rx) subPoll(cueGen); }
  function parseVtt(txt) {
    var out = [], blocks = txt.replace(/\r/g, '').split(/\n\n+/);
    function sec(s) { var p = s.split(':').map(Number); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; }
    blocks.forEach(function (b) {
      var lines = b.split('\n'), k = 0;
      while (k < lines.length && lines[k].indexOf('-->') < 0) k++;
      if (k >= lines.length) return;
      var m = /([\d:.]+)\s+-->\s+([\d:.]+)/.exec(lines[k]); if (!m) return;
      var text = lines.slice(k + 1).join('\n').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').trim();
      if (text) out.push({ a: sec(m[1]), b: sec(m[2]), x: text });
    });
    return out;
  }
  /* a subtitle file from the viewer's own device (SRT / VTT / ASS): kept for this title only, with a timing nudge */
  var ext = null;   // { cues, name, shift }
  function parseAss(txt) {
    var out = [];
    function sec(s) { var p = s.trim().split(':').map(Number); return p[0] * 3600 + p[1] * 60 + p[2]; }
    txt.replace(/\r/g, '').split('\n').forEach(function (line) {
      if (line.indexOf('Dialogue:') !== 0) return;
      var f = line.slice(9).split(','); if (f.length < 10) return;
      var x = f.slice(9).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim();
      if (x) out.push({ a: sec(f[1]), b: sec(f[2]), x: x });
    });
    return out.sort(function (p, q) { return p.a - q.a; });
  }
  function readSubFile(file) {
    if (!file) return;
    if (file.size > 5e6) { osd(t('sub_bad')); return; }
    var fr = new FileReader();
    fr.onload = function () {
      var buf = new Uint8Array(fr.result), txt = '';
      /* most Arabic SRT files are not UTF-8 but Windows-1256 */
      try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { try { txt = new TextDecoder('windows-1256').decode(buf); } catch (e2) { txt = ''; } }
      txt = txt.replace(/^\uFEFF/, '');
      var cs = /\[Events\]/i.test(txt) ? parseAss(txt) : parseVtt(txt.replace(/(\d\d:\d\d:\d\d),(\d{1,3})/g, '$1.$2'));
      if (!cs.length) { osd(t('sub_bad')); return; }
      ext = { cues: cs, name: file.name, shift: 0, key: o.type + o.id };
      cueShown = null; drawCue(false); updateTracks();
      osd(t('sub_loaded', { n: file.name.replace(/\.[^.]+$/, '') }));
    };
    fr.onerror = function () { osd(t('sub_bad')); };
    fr.readAsArrayBuffer(file);
  }
  function subPoll(gen) {
    if (!rx || gen !== cueGen || !open) return;
    var my = rx;
    /* also brings o: where in the film this conversion's picture begins (the keyframe before the asked second) */
    fetch(rx.url.replace(/\/x$/, '/sub') + '?k=' + rx.si, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (gen !== cueGen || my !== rx || !open) return;
      var mine = j.gen !== null && j.at === rx.off;
      if (mine && typeof j.o === 'number' && rx.o == null) { rx.o = j.o; alignTo(rx.off - rx.o, gen); }
      if (mine && rx.si >= 0) cues = parseVtt(j.txt || '');
      if (rx.si < 0 && rx.o != null) return;
      if (!(j.done && mine)) cueT = setTimeout(function () { subPoll(gen); }, cues.length ? 4000 : rx.o == null ? 700 : 1500);
    }, function () { if (gen === cueGen) cueT = setTimeout(function () { subPoll(gen); }, 5000); });
  }
  /* the picture began at the keyframe before the asked second: step forward to that second inside what is already loaded */
  function alignTo(d, gen) {
    if (!(d > 0.4)) return;
    var tries = 0;
    (function chk() {
      if (gen !== cueGen || !open || !rx || v.currentTime >= d) return;
      var b = v.buffered;
      if (b.length && b.end(b.length - 1) > d + 0.3) { v.currentTime = d; return; }
      if (++tries < 40) setTimeout(chk, 250);
    })();
  }
  function drawCue(clear) {
    var el = $('.sp-cue', root); if (!el) return;
    var txt = '';
    if (!clear && ext) {
      var at = T() - ext.shift;
      for (var j = 0; j < ext.cues.length; j++) { var c = ext.cues[j]; if (c.a > at) break; if (at < c.b) txt = txt ? txt + '\n' + c.x : c.x; }
    } else if (!clear && rx && rx.si >= 0 && cues.length) {
      var now = T();   // cues carry the film's own times
      for (var i = 0; i < cues.length; i++) if (cues[i].a <= now && now < cues[i].b) { txt = txt ? txt + '\n' + cues[i].x : cues[i].x; }
    }
    if (txt === cueShown) return;
    cueShown = txt;
    el.textContent = '';
    txt.split('\n').forEach(function (line, i) { if (i) el.appendChild(document.createElement('br')); var s = document.createElement('span'); s.dir = 'auto'; s.textContent = line; el.appendChild(s); });
    el.classList.toggle('on', !!txt);
  }
  setInterval(function () { if (open && (rx || ext)) drawCue(false); }, 200);
  /* ───────── sound: level the volume, or night mode (dialogue up, explosions down) ───────── */
  var snd = null, sndMode = (function () { try { return localStorage.getItem('shoof:snd') || 'std'; } catch (e) { return 'std'; } })();
  function sndGraph() {
    if (snd || !(window.AudioContext || window.webkitAudioContext)) return snd;
    try {
      var ctx = new (window.AudioContext || window.webkitAudioContext)();
      var src = ctx.createMediaElementSource(v), low = ctx.createBiquadFilter(), voice = ctx.createBiquadFilter(), comp = ctx.createDynamicsCompressor(), gain = ctx.createGain();
      low.type = 'lowshelf'; low.frequency.value = 120; voice.type = 'peaking'; voice.frequency.value = 2500; voice.Q.value = 1;
      src.connect(low); low.connect(voice); voice.connect(comp); comp.connect(gain); gain.connect(ctx.destination);
      snd = { ctx: ctx, low: low, voice: voice, comp: comp, gain: gain };
    } catch (e) { snd = null; }
    return snd;
  }
  function setSound(mode) {
    sndMode = mode; try { localStorage.setItem('shoof:snd', mode); } catch (e) {}
    if (mode === 'std' && !snd) return;          // never touch the audio path unless asked
    var g = sndGraph(); if (!g) return;
    if (g.ctx.state === 'suspended') g.ctx.resume();
    var P = mode === 'night' ? { th: -42, ra: 12, kn: 18, at: .002, re: .3, lo: -7, vo: 5, mk: 2.1 }
          : mode === 'level' ? { th: -26, ra: 4, kn: 30, at: .004, re: .25, lo: 0, vo: 0, mk: 1.5 }
          : { th: 0, ra: 1, kn: 0, at: .003, re: .25, lo: 0, vo: 0, mk: 1 };
    var c = g.comp, n = g.ctx.currentTime;
    c.threshold.setValueAtTime(P.th, n); c.ratio.setValueAtTime(P.ra, n); c.knee.setValueAtTime(P.kn, n); c.attack.setValueAtTime(P.at, n); c.release.setValueAtTime(P.re, n);
    g.low.gain.setValueAtTime(P.lo, n); g.voice.gain.setValueAtTime(P.vo, n); g.gain.gain.setValueAtTime(P.mk, n);
  }
  function D() { return rx ? rx.dur : v.duration; }
  function base() { return rx ? (rx.o != null ? rx.o : rx.off) : 0; }
  function T() { return rx ? base() + (v.currentTime || 0) : v.currentTime; }
  function setT(x) {
    if (o && o.type === 'ep') epState.seek = { from: T() || 0, to: x, at: Date.now() };
    if (!rx) { v.currentTime = x; return; }
    rx.off = Math.max(0, Math.min(Math.floor(x), Math.floor(rx.dur) - 2)); rx.o = null;
    root.classList.add('wait');
    stopRemux();
    if (!window.MediaSource) {
      subReset();
      v.src = rx.url + '?t=' + rx.off + (rx.ai ? '&a=' + rx.ai : '');
      v.play().catch(playFail); return;
    }
    if (!window.ShoofRemux) { showMsg(t('p_err_format'), false); return; }
    var current = rx;
    subReset();
    remux = ShoofRemux(v, rx.url + '?t=' + rx.off + '&mse=1&request=' + (++remuxId) + (HEVC ? '&hv=1' : '') + (rx.ai ? '&a=' + rx.ai : ''), {
      duration: Math.max(0, rx.dur - rx.off), audio: !!rx.ac,
      error: function (e, format) {
        if (!open || rx !== current) return;
        clog('remux_error', e.message);
        if (format) showMsg(t('p_err_format'), true);
        else { o.startAt = T(); netError(e.status); }
      }
    });
    v.play().catch(playFail);
  }
  'use strict';
  var A = function () { return window.ShoofApp; };
  /* Chrome's cast list works only for a plain file address (not for streams pieced together in the page) */
  var rec = null, REC_MAX = 700 * 1048576;
  function canRec() { return !window.ShoofNative && o && o.type === 'live' && !!hls && !!window.Blob && !(A() && A().isTv && A().isTv()); }
  /* hls.js hands each piece to its worker (the buffer arrives empty here), so read it again from the relay:
     the relay keeps recent pieces in memory, so this does not open a second line to the provider */
  function recFrag(ev, d) {
    if (!rec || !d || !d.frag || d.frag.type !== 'main' || !d.frag.url) return;
    var r = rec, key = String(d.frag.sn);
    if (r.seen[key]) return; r.seen[key] = 1;
    var slot = r.parts.length; r.parts.push(null); r.wait++; r.durs = r.durs || []; r.durs[slot] = d.frag.duration || 6;
    fetch(d.frag.url, { cache: 'no-store' }).then(function (x) { return x.ok ? x.arrayBuffer() : Promise.reject(x.status); }).then(function (buf) {
      var u8 = new Uint8Array(buf);
      if (u8[0] !== 0x47) { if (rec === r) { recStop(false); osd(t('rec_fmt')); } return; }   // only MPEG-TS pieces can simply be joined
      r.parts[slot] = u8; r.size += u8.length;
      if (r.size > REC_MAX && rec === r) { recStop(true); osd(t('rec_full')); }
    }).catch(function () {}).then(function () { r.wait--; if (r.done && !r.wait) recSave(r); });
  }
  function recTick() {
    var el = $('.sp-rec', root); if (!el) return;
    if (!rec) { el.hidden = true; return; }
    var s = Math.round((Date.now() - rec.at) / 1000);
    el.hidden = false; el.textContent = t('rec_on') + ' ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) + ' · ' + t('mb', { n: Math.round(rec.size / 1048576) });
  }
  function recStart() {
    if (rec || !canRec()) return;
    rec = { id: o.id, name: o.title || 'live', at: Date.now(), parts: [], size: 0, seen: {}, wait: 0, done: false, keep: false, tk: setInterval(recTick, 1000) };
    recTick(); osd(t('rec_started'));
  }
  function recStop(keep) {
    if (!rec) return;
    var r = rec; rec = null; clearInterval(r.tk); recTick();
    r.done = true; r.keep = !!keep;
    if (!r.wait) recSave(r);
  }
  function recSave(r) {
    if (!r.keep || r.saved) return; r.saved = true;
    var parts = r.parts.filter(Boolean); if (!parts.length) return;
    if (window.ShoofOff) {
      var ds = []; r.parts.forEach(function (p, i) { if (p) ds.push((r.durs && r.durs[i]) || 6); });
      r.poster = o && o.poster;
      ShoofOff.saveRec(r, parts, ds).then(function () { if (A()) A().toast(t('rec_saved_in')); }, function () { recFile(r, parts); });
      return;
    }
    recFile(r, parts);
  }
  function recFile(r, parts) {
    var d = new Date(r.at), stamp = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + ' ' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
    var url = URL.createObjectURL(new Blob(parts, { type: 'video/mp2t' })), a = document.createElement('a');
    a.href = url; a.download = String(r.name).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + ' ' + stamp + '.ts';
    document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 4000);
    if (A()) A().toast(t('rec_saved'));
  }
  /* hand the stream to another player: VLC on phones, a playlist file anywhere, or just the address */
  function extUrl() { if (!o || !o.src) return ''; return location.origin + String(o.src).replace(/\/x$/, '/f'); }
  function extOpen(how) {
    var u = extUrl(); if (!u) return;
    if (how === 'copy') {
      var ok = function () { osd(t('ext_copied')); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(ok, function () { legacy(); });
      else legacy();
      function legacy() { var ta = document.createElement('textarea'); ta.value = u; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); ok(); } catch (e) {} ta.remove(); }
      return;
    }
    v.pause();   // one line, one stream: the other player takes it over
    if (how === 'vlc') {
      if (/android/i.test(navigator.userAgent)) location.href = 'intent://' + u.replace(/^https?:\/\//, '') + '#Intent;scheme=' + location.protocol.replace(':', '') + ';package=org.videolan.vlc;type=video/*;end';
      else location.href = 'vlc-x-callback://x-callback-url/stream?url=' + encodeURIComponent(u);
      return;
    }
    var m3u = '#EXTM3U\n#EXTINF:-1,' + String(o.title || '').replace(/[\r\n]+/g, ' ') + '\n' + u + '\n';
    var url = URL.createObjectURL(new Blob([m3u], { type: 'audio/x-mpegurl' })), a = document.createElement('a');
    a.href = url; a.download = String(o.title || 'video').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.m3u';
    document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 4000);
    osd(t('ext_file'));
  }
  function castWatch() {
    var b = $('[data-a=cast]', root); if (!b || window.ShoofNative || v.webkitShowPlaybackTargetPicker) return;
    b.hidden = true; b.title = t('cast'); b.setAttribute('aria-label', b.title);
    if (!v.remote || !v.remote.watchAvailability || /^blob:/.test(v.currentSrc || v.src || '')) return;
    v.remote.cancelWatchAvailability().catch(function () {}).then(function () {
      return v.remote.watchAvailability(function (ok) { b.hidden = !ok; });
    }).catch(function () { b.hidden = true; });
  }
  var t = function (k, v) { return I18N.t(k, v); };
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return A().esc(s); }
  function icon(n) { return A().icon(n); }
  function fmt(s) { s = Math.max(0, Math.floor(s || 0)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + x).slice(-2); }
  function canNativeHls(v) { return !!v.canPlayType('application/vnd.apple.mpegurl'); }

  var root, v, hls = null, o = null, open = false, idleT, saveT, sleepT = null, sleepAt = 0, nextT = null, digitBuf = '', digitT, lastSave = 0, retries = 0, mv = null;
  var vol = Number(localStorage.getItem('shoof:vol') || 1);
  var tvf = null, tvList = null;
  function tvPaint() {
    if (!tvf || !o || !o.list) return;
    tvList = o.list;
    $('.tvf-c', tvf).textContent = o.catName || t('live');
    $('.tvf-cnt', tvf).textContent = o.list.length;
    $('.tvf-l', tvf).innerHTML = o.list.map(function (c, i) {
      return '<div class="tvf-i" data-i="' + i + '" data-n="' + esc(String(c.n || '').toLowerCase()) + '"><button class="tvf-go fx" data-i="' + i + '"><span class="no">' + (c.no || i + 1) + '</span>' +
        (c.i ? '<img src="' + esc(c.i) + '" alt="" loading="lazy">' : '<span class="tvf-mono">' + esc(String(c.n || '?').trim().charAt(0)) + '</span>') + '<span class="nm">' + esc(c.n) + '</span><span class="eq" aria-hidden="true"><i></i><i></i><i></i></span></button>' +
        '<div class="tvf-g" data-g="' + i + '"></div>' +
        (o.onFav ? '<button class="tvf-s fx' + (o.isFav(c.id) ? ' on' : '') + '" data-s="' + i + '" title="' + esc(t(o.isFav(c.id) ? 'fav_off' : 'fav_on')) + '" aria-label="' + esc(t(o.isFav(c.id) ? 'fav_off' : 'fav_on')) + '">' + icon('star') + '</button>' : '') +
        (o.onHide ? '<button class="tvf-x fx" data-x="' + i + '" title="' + esc(t('ch_hide')) + '" aria-label="' + esc(t('ch_hide')) + '">' + icon('eyex') + '</button>' : '') + '</div>';
    }).join('');
    $$('.tvf-s', tvf).forEach(function (b) { b.onclick = function () { var c = o.list[Number(b.getAttribute('data-s'))], on = o.onFav(c); b.classList.toggle('on', on); b.title = t(on ? 'fav_off' : 'fav_on'); b.setAttribute('aria-label', b.title); }; });
    tgFill();
    $$('.tvf-go', tvf).forEach(function (b) { b.onclick = function () { toChannel(Number(b.getAttribute('data-i'))); }; });
    $$('.tvf-x', tvf).forEach(function (b) { b.onclick = function () { hideCh(Number(b.getAttribute('data-x'))); }; });
    var q = $('.tvf-q', tvf); if (q.value) q.oninput();
    tvMark(true);
  }
  /* now / next for each channel in the TV list, asked a few at a time as rows come into view */
  var tgCache = {}, tgQ = [], tgBusy = 0, tgIO = null;
  function tgFmt(ms) { var d = new Date(ms); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function tgRow(cell, items) {
    var n = Date.now(), cur = null, nx = null;
    (items || []).forEach(function (p) { if (p.s <= n && p.e > n) cur = p; else if (p.s > n && (!nx || p.s < nx.s)) nx = p; });
    if (!cur && !nx) { cell.innerHTML = '<span class="tg-no">' + esc(t('tg_none')) + '</span>'; return; }
    cell.innerHTML = (cur ? '<div class="tg-c now"><small>' + esc(t('tg_now')) + ' · <span dir="ltr">' + tgFmt(cur.s) + '</span></small><b>' + esc(cur.t) + '</b><i style="width:' + Math.round((n - cur.s) / (cur.e - cur.s) * 100) + '%"></i></div>' : '<div class="tg-c now"></div>') +
      (nx ? '<div class="tg-c"><small>' + esc(t('tg_next')) + ' · <span dir="ltr">' + tgFmt(nx.s) + '</span></small><b>' + esc(nx.t) + '</b></div>' : '<div class="tg-c"></div>');
  }
  function tgPump() {
    while (tgBusy < 3 && tgQ.length) (function (cell) {
      var c = o && o.list && o.list[Number(cell.getAttribute('data-g'))]; if (!c || !o.api) return;
      if (tgCache[c.id]) { tgRow(cell, tgCache[c.id]); return; }
      tgBusy++;
      o.api('/api/epg?id=' + encodeURIComponent(c.id)).then(function (g) { tgCache[c.id] = (g && g.items) || []; tgRow(cell, tgCache[c.id]); }, function () { tgRow(cell, []); })
        .then(function () { tgBusy--; tgPump(); });
    })(tgQ.shift());
  }
  function tgFill() {
    if (!tvf || !root.classList.contains('tvg')) return;
    if (tgIO) tgIO.disconnect();
    var cells = $$('.tvf-g', tvf);
    if (!window.IntersectionObserver) { tgQ = cells.slice(0, 30); tgPump(); return; }
    tgIO = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && !e.target.getAttribute('data-q')) { e.target.setAttribute('data-q', '1'); tgQ.push(e.target); } }); tgPump(); }, { root: $('.tvf-l', tvf), rootMargin: '200px' });
    cells.forEach(function (c) { tgIO.observe(c); });
  }
  function tvMark(scroll) {
    if (!tvf || !o) return;
    if (tvList !== o.list) return tvPaint();
    $('.tvf-n', tvf).textContent = o.title || '';
    $$('.tvf-i', tvf).forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-i')) === o.index); });
    var on = $('.tvf-i.on', tvf); if (on && scroll) { var l = $('.tvf-l', tvf); l.scrollTop = on.offsetTop - l.clientHeight / 2 + on.offsetHeight / 2; }
  }
  function hideCh(i) {
    if (!o.list || o.list.length < 2) return;
    var c = o.list[i];
    if (i === o.index) toChannel((i + 1) % o.list.length);
    o.list.splice(i, 1);
    if (o.index > i) o.index--;
    if (lastCh && lastCh.list === o.list) lastCh = null;
    if (o.onHide) o.onHide(c);
    tvPaint(); osd(t('ch_hidden', { n: c.n }));
  }

  function build() {
    root = document.createElement('div');
    root.className = 'sp'; try { root.setAttribute('data-cue', localStorage.getItem('shoof:cue') || 'm'); ['cuec', 'cueb', 'cuep'].forEach(function (k) { var s = localStorage.getItem('shoof:' + k); if (s) root.setAttribute('data-' + k, s); }); } catch (e) {}
    root.setAttribute('role', 'dialog');
    root.innerHTML =
      '<video playsinline webkit-playsinline preload="auto"></video>' +
      '<div class="sp-radio" hidden><div class="sp-radio-in"><div class="sp-radio-lg"></div><div class="sp-radio-n"></div><div class="sp-radio-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div></div></div>' +
      '<div class="sp-shade"></div>' +
      '<div class="sp-top"><button class="sp-ib" data-a="close" aria-label="back">' + icon('back') + '</button>' +
        '<div class="sp-title"><div class="sp-t"></div><div class="sp-s"></div></div><span class="pill-live sp-live" hidden></span><span class="sp-rec" hidden></span>' +
        '<div class="sp-clock"></div></div>' +
      '<div class="sp-center"><div class="spin sp-spin"></div><button class="sp-skip sp-vod" data-a="back10" aria-label="-10">' + icon('r10') + '</button><button class="sp-big" data-a="toggle" aria-label="play"><span class="i-play">' + icon('play') + '</span><span class="i-pause">' + icon('pause') + '</span></button><button class="sp-skip sp-vod" data-a="fwd10" aria-label="+10">' + icon('f10') + '</button></div>' +
      '<div class="sp-tap sp-tap-a"></div><div class="sp-tap sp-tap-b"></div>' +
      '<div class="sp-msg" hidden><p></p><div class="btns" style="justify-content:center"><button class="btn btn-p btn-sm" data-a="retry"></button><button class="btn btn-g btn-sm" data-a="close"></button></div></div>' +
      '<div class="sp-next" hidden><div class="sp-next-t"></div><div class="btns"><button class="btn btn-p btn-sm" data-a="next"></button><button class="btn btn-g btn-sm" data-a="cancelnext"></button></div></div>' +
      '<button class="sp-intro" data-a="intro" hidden></button>' +
      '<div class="sp-osd"></div><div class="sp-cue" aria-live="off"></div>' +
      '<div class="sp-bottom">' +
        '<div class="sp-bar"><div class="sp-track"><i class="sp-buf"></i><i class="sp-done"></i><span class="sp-knob"></span></div><span class="sp-hover"></span></div>' +
        '<div class="sp-row">' +
          '<button class="sp-ib" data-a="toggle"><span class="i-play">' + icon('play') + '</span><span class="i-pause">' + icon('pause') + '</span></button>' +
          '<button class="sp-ib sp-vod" data-a="back10">' + icon('r10') + '</button><button class="sp-ib sp-vod" data-a="fwd10">' + icon('f10') + '</button>' +
          '<div class="sp-vol"><button class="sp-ib" data-a="mute"><span class="i-vol">' + icon('vol') + '</span><span class="i-mute">' + icon('mute') + '</span></button><input type="range" min="0" max="1" step="0.05" class="sp-vr" aria-label="volume"></div>' +
          '<span class="sp-time"></span>' +
          '<span class="sp-sp"></span>' +
          '<button class="sp-ib sp-ep" data-a="next" hidden>' + icon('next') + '</button>' +
          '<button class="sp-ib sp-lv" data-a="chlist">' + icon('list') + '</button>' +
          '<button class="sp-ib sp-lv" data-a="mv">' + icon('grid') + '</button>' +
          '<button class="sp-ib sp-lv" data-a="pad">' + icon('pad') + '</button>' +
          '<button class="sp-ib" data-a="cc">' + icon('cc') + '</button>' +
          '<button class="sp-ib" data-a="menu">' + icon('sliders') + '</button>' +
          '<button class="sp-ib" data-a="cast" hidden>' + icon('cast') + '</button>' +
          '<button class="sp-ib" data-a="pip">' + icon('pip') + '</button>' +
          '<button class="sp-ib" data-a="fs"><span class="i-fs">' + icon('fs') + '</span><span class="i-fsx">' + icon('fsx') + '</span></button>' +
        '</div></div>' +
      '<div class="sp-menu" hidden></div>' +
      '<input type="file" class="sp-file" accept=".srt,.vtt,.ass,.ssa" hidden>' +
      '<div class="sp-pad" hidden></div>' +
      '<aside class="sp-drawer" hidden><div class="sp-drawer-h"></div><div class="sp-drawer-l"></div></aside>' +
      '<div class="sp-mv" hidden></div>';
    document.getElementById('player-root').appendChild(root);
    tvf = document.createElement('div'); tvf.className = 'tvf';
    tvf.innerHTML = '<div class="tvf-h"><button class="btn btn-g fx tvf-back">' + icon('back') + '<span>' + esc(t('tv_cats')) + '</span></button>' +
      '<div class="tvf-t"><small class="tvf-c"></small><b class="tvf-n"></b></div>' +
      '<button class="btn btn-p fx tvf-fs">' + icon('fs') + '<span>' + esc(t('tv_full')) + '</span></button></div>' +
      '<aside class="tvf-p"><div class="tvf-ph"><b>' + esc(t('ch_list')) + '</b><span class="tvf-cnt"></span><button class="tvf-gb fx" aria-pressed="false">' + icon('clock') + '<span>' + esc(t('tg_t')) + '</span></button></div>' +
      '<input class="tvf-q fx" type="search" spellcheck="false" placeholder="' + esc(t('find_ch')) + '"><div class="tvf-l"></div></aside>';
    document.getElementById('player-root').appendChild(tvf);
    $('.tvf-back', tvf).onclick = function () { close(); };
    $('.tvf-fs', tvf).onclick = function () { act('fs'); };
    $('.tvf-gb', tvf).onclick = function () {
      var on = !root.classList.contains('tvg'); root.classList.toggle('tvg', on); document.documentElement.classList.toggle('tvg-open', on); this.setAttribute('aria-pressed', String(on));
      try { localStorage.setItem('shoof:tvg', on ? '1' : ''); } catch (e) {}
      tgFill(); tvMark(true);
    };
    $('.tvf-q', tvf).oninput = function () {
      var q = this.value.trim().toLowerCase();
      $$('.tvf-i', tvf).forEach(function (b) { b.hidden = !!q && b.getAttribute('data-n').indexOf(q) < 0; });
    };
    v = $('video', root);
    v.volume = vol;
    root.addEventListener('dragover', function (e) { if (!o || o.type === 'live') return; e.preventDefault(); root.classList.add('drop'); osd(t('sub_drop')); });
    root.addEventListener('dragleave', function (e) { if (e.target === root || e.target === v) root.classList.remove('drop'); });
    root.addEventListener('drop', function (e) {
      root.classList.remove('drop'); if (!o || o.type === 'live') return;
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f && /\.(srt|vtt|ass|ssa)$/i.test(f.name)) readSubFile(f); else osd(t('sub_bad'));
    });
    $('.sp-file', root).addEventListener('change', function () { readSubFile(this.files && this.files[0]); });

    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]');
      if (b) { act(b.getAttribute('data-a'), b); e.stopPropagation(); return; }
      if (e.target.closest('.sp-menu, .sp-drawer, .sp-pad, .sp-bottom, .sp-top, .sp-msg, .sp-next, .sp-mv')) return;
      if (e.target.closest('.sp-tap')) return;
      if (matchMedia('(hover: none)').matches) { root.classList.toggle('idle'); return; }
      if (root.classList.contains('idle')) { wake(); return; }   // first click only brings the controls back
      act('toggle');
    });
    /* touch: double-tap left/right ±10s */
    var lastTap = { t: 0, side: '' };
    $$('.sp-tap', root).forEach(function (z) {
      z.addEventListener('click', function () {
        var side = z.classList.contains('sp-tap-a') ? 'a' : 'b', now = Date.now();
        if (now - lastTap.t < 320 && lastTap.side === side && o && o.type !== 'live') {
          var startSide = I18N.dir === 'rtl' ? 'b' : 'a';
          seek(side === startSide ? -10 : 10); osd(side === startSide ? '−10' : '+10');
        } else { root.classList.toggle('idle'); }
        lastTap = { t: now, side: side };
      });
    });
    root.addEventListener('pointermove', wake);
    root.addEventListener('dblclick', function (e) { if (!e.target.closest('.sp-bottom,.sp-top,.sp-menu,.sp-drawer,.sp-tap')) act('fs'); });

    /* seek bar */
    var bar = $('.sp-bar', root), dragging = false;
    function pos(e) { var r = bar.getBoundingClientRect(); var x = (e.clientX - r.left) / r.width; if (I18N.dir === 'rtl') x = 1 - x; return Math.max(0, Math.min(1, x)); }
    bar.addEventListener('pointerdown', function (e) { if (!isFinite(D())) return; dragging = true; bar.setPointerCapture(e.pointerId); paintBar(pos(e)); });
    bar.addEventListener('pointermove', function (e) {
      if (!isFinite(D())) return;
      var p = pos(e), hv = $('.sp-hover', root); hv.textContent = fmt(p * D());
      var r = bar.getBoundingClientRect(); hv.style.left = ((I18N.dir === 'rtl' ? 1 - p : p) * r.width) + 'px';
      if (dragging) paintBar(p);
    });
    bar.addEventListener('pointerup', function (e) { if (!dragging) return; dragging = false; setT(pos(e) * D()); });

    $('.sp-vr', root).value = vol;
    $('.sp-vr', root).addEventListener('input', function () { v.volume = Number(this.value); v.muted = false; });

    v.addEventListener('play', state); v.addEventListener('pause', state);
    v.addEventListener('play', function () { if (sndMode !== 'std') setSound(sndMode); else if (snd && snd.ctx.state === 'suspended') snd.ctx.resume(); });
    v.addEventListener('waiting', function () { root.classList.add('wait'); });
    v.addEventListener('playing', function () { root.classList.remove('wait'); hideMsg(); retries = 0; if (t0p) { clog('playing', v.videoWidth + 'x' + v.videoHeight); t0p = 0; } });
    /* a file whose sound the browser can't decode (AC-3/DTS inside mp4) plays silently with no error:
       picture moving but no audio decoded after 4 s → switch to the repackaged stream, same second */
    var silentT = null;
    v.addEventListener('playing', function () {
      clearTimeout(silentT);
      if (rx || !o || o.type === 'live' || o.forceRemux || v.webkitAudioDecodedByteCount === undefined) return;
      silentT = setTimeout(function () {
        if (!open || rx || v.paused || v.muted) return;
        if (v.webkitVideoDecodedByteCount > 0 && v.webkitAudioDecodedByteCount === 0) { o.forceRemux = true; o.startAt = T(); start(); }
      }, 4000);
    });
    v.addEventListener('canplay', function () { root.classList.remove('wait'); });
    v.addEventListener('timeupdate', tick);
    v.addEventListener('progress', paintBuf);
    v.addEventListener('volumechange', function () {
      root.classList.toggle('muted', v.muted || v.volume === 0);
      $('.sp-vr', root).value = v.muted ? 0 : v.volume;
      if (o && o.settings && o.settings.rememberVol) try { localStorage.setItem('shoof:vol', v.volume); } catch (e) {}
    });
    v.addEventListener('ended', ended);
    v.addEventListener('error', function () {
      if (hls || !open) return;
      /* clearing src between streams fires a harmless "Empty src" error */
      if (!v.getAttribute('src') || (v.error && /empty src/i.test(v.error.message || ''))) return;
      var code = v.error ? v.error.code : 0;
      clog('video_error', code + ' ' + (v.error && v.error.message || '').slice(0, 120));
      if ((code === 4 || code === 3) && !rx && o && o.type !== 'live' && !o.forceRemux) { o.forceRemux = true; o.startAt = T() || o.startAt || 0; start(); return; }
      if (rx) {
        if (code === 3 || code === 4) { stopRemux(); showMsg(t('p_err_format'), true); return; }
        o.startAt = T(); netError(); return;
      }
      if (code === 4) showMsg(t('p_err_format'), false);
      else netError();
    });
    if (v.webkitShowPlaybackTargetPicker && window.WebKitPlaybackTargetAvailabilityEvent && !window.ShoofNative)
      v.addEventListener('webkitplaybacktargetavailabilitychanged', function (e) { var b = $('[data-a=cast]', root); if (b) b.hidden = e.availability !== 'available'; });
    v.addEventListener('loadedmetadata', function () {
      castWatch();
      if (!rx && o && o.startAt && o.type !== 'live' && isFinite(v.duration) && o.startAt < v.duration - 5) v.currentTime = o.startAt;
      o.startAt = 0;
      updateTracks();
    });
    document.addEventListener('fullscreenchange', function () { root.classList.toggle('fs', !!document.fullscreenElement); });
    document.addEventListener('keydown', keys, true);
    setInterval(clock, 15000);
  }

  function clock() { if (!root) return; var d = new Date(); $('.sp-clock', root).textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function wake() { root.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(function () { if (!v.paused && !$('.sp-menu', root).offsetParent && !$('.sp-drawer', root).offsetParent) root.classList.add('idle'); }, 3000); }
  function state() { root.classList.toggle('paused', v.paused); if (v.paused) { root.classList.remove('idle'); save(true); } else wake(); }
  function osd(txt) { var el = $('.sp-osd', root); el.textContent = txt; el.classList.remove('on'); void el.offsetWidth; el.classList.add('on'); }
  function paintBar(p) { $('.sp-done', root).style.width = (p * 100) + '%'; $('.sp-knob', root).style[I18N.dir === 'rtl' ? 'right' : 'left'] = (p * 100) + '%'; $('.sp-knob', root).style[I18N.dir === 'rtl' ? 'left' : 'right'] = 'auto'; }
  function paintBuf() { try { if (!isFinite(D()) || !v.buffered.length) return; $('.sp-buf', root).style.width = ((base() + v.buffered.end(v.buffered.length - 1)) / D() * 100) + '%'; } catch (e) {} }
  function tick() {
    if (!o) return;
    if (o.type !== 'live' && isFinite(D())) {
      paintBar(T() / D());
      $('.sp-time', root).textContent = fmt(T()) + ' / ' + fmt(D());
      var hasNext = o.episodes && o.epIndex < o.episodes.length - 1;
      if (hasNext && D() - T() < 25 && D() > 120) $('.sp-ep', root).classList.add('glow');
      if (o.type === 'ep') epTick(hasNext);
      if (Date.now() - lastSave > 10000) save();
    } else if (o.type === 'live') {
      $('.sp-time', root).textContent = '';
    }
  }
  function epTick(hasNext) {
    var now = T(), known = introOf(), ib = $('.sp-intro', root);
    /* learn: a forward jump from the opening into the first six minutes, then 15 s of watching */
    var sk = epState.seek;
    if (sk && Date.now() - sk.at > 15000) {
      if ((o.startAt || 0) < 5 && sk.from <= 200 && sk.to > sk.from + 20 && sk.to >= 30 && sk.to <= 360) introSet(sk.to);
      epState.seek = null;
    }
    var showIntro = !epState.intro && D() > 600 && now >= 3 && now < (known ? known - 3 : 150) && (o.startAt || 0) < 30;
    if (ib.hidden === showIntro) { ib.hidden = !showIntro; if (showIntro) ib.textContent = t('skip_intro'); }
    /* credits: offer the next episode 25 s before the end */
    if (hasNext && !epState.next && D() > 300 && D() - now <= 25 && !v.paused && o.settings && o.settings.autoNext) { epState.next = 1; offerNext(8); }
  }
  function save(force) {
    if (!o || o.type === 'live' || !isFinite(D())) return;
    if (!force && Date.now() - lastSave < 10000) return;
    lastSave = Date.now();
    if (o.onProgress) o.onProgress(T(), D());
  }
  function seek(d) { if (!isFinite(D())) return; setT(Math.max(0, Math.min(D() - 1, T() + d))); wake(); }

  function hideMsg() { $('.sp-msg', root).hidden = true; }
  function showMsg(txt, canRetry) {
    /* Easy Switch: this copy failed (refused / broken / unsupported) — try another copy of the same title once.
       Not for a busy line or our own network: every copy shares that problem */
    if (o && open && o.api && !o.altTried && (o.type === 'vod' || o.type === 'live' || (o.type === 'ep' && o.show && /~/.test(String(o.id)))) && txt !== t('p_busy') && txt !== t('p_err_conn') && txt !== t('p_err_net')) {
      o.altTried = true;
      var my = o, from = T() || o.startAt || 0;
      root.classList.add('wait');
      var ce = o.type === 'ep' && o.episodes ? o.episodes[o.epIndex] || {} : {};
      o.api('/api/alts?type=' + o.type + '&id=' + encodeURIComponent(o.id) + '&lang=' + (window.I18N ? I18N.lang : '') + (o.type === 'ep' ? '&show=' + encodeURIComponent(o.show.id) + '&se=' + encodeURIComponent(ce.se) + '&e=' + encodeURIComponent(ce.e) : '')).then(function (j) {
        if (my !== o || !open) return;
        var it = j && j.items && j.items[0];
        if (!it) { showMsg(txt, canRetry); return; }
        clog('switch', o.type + ' ' + (o.x || '') + ' → ' + (it.x || ''));
        o.id = it.id; o.x = it.x || o.x; o.forceRemux = false; o.startAt = o.type !== 'live' ? from : 0; retries = 0;
        if (o.type === 'live') o.title = it.n;
        chrome(); osd(t('sw_to', { n: it.n })); start();
      }, function () { if (my === o && open) showMsg(txt, canRetry); });
      return;
    }
    var m = $('.sp-msg', root); m.hidden = false; $('p', m).textContent = txt;
    var rb = $('[data-a=retry]', m); rb.textContent = t('retry'); rb.hidden = !canRetry; $('[data-a=close]', m).textContent = t('close');
    root.classList.remove('wait'); root.classList.remove('idle');
  }
  function netError(status) {
    if (retryT) return;
    stopRemux();
    if (retries < 2 && o) { retries++; osd(t('p_err_net')); var current = o; retryT = setTimeout(function () { retryT = null; if (open && o === current) start(); }, 1500 * retries); return; }
    showMsg(status === 459 ? t(o && o.type === 'live' ? 'p_refused_live' : 'p_refused_vod') : status ? (status === 458 || status === 403 && o.account && o.account.max === 1 ? t('p_err_conn') : t('p_err_upstream', { s: status })) : t('p_err_net'), true);
  }

  function destroyHls() { if (hls) { try { hls.destroy(); } catch (e) {} hls = null; } }
  function start() {
    if (rec && (!o || rec.id !== o.id)) recStop(true);
    var generation = ++startId;
    clearTimeout(retryT); retryT = null;
    stopRemux();
    destroyHls();
    hideMsg(); root.classList.add('wait');
    v.removeAttribute('src'); try { v.load(); } catch (e) {}
    rx = null;
    var wantRx = o.type !== 'live' && (o.forceRemux || (o.x && !DIRECT.test(o.x)));
    var req = '/api/play?type=' + o.type + '&id=' + encodeURIComponent(o.id) + (o.x ? '&x=' + encodeURIComponent(o.x) : '') + (o.ps ? '&s=' + o.ps + '&e=' + o.pe : '') + (wantRx ? '&remux=1' : '');
    var my = o;
    t0p = Date.now(); clog('start', wantRx ? 'remux' : 'direct');
    Promise.all([o.api(req), loadHls()]).then(function (rr) {
      var j = rr[0];
      if (my !== o || !open || generation !== startId) return;
      clog('api', (j._status || 200) + ' ' + (j.error || '') + (j.remux ? ' remux ' + j.vc + '/' + j.ac : j.hls ? ' hls' : j.url ? ' file' : ''));
      o.src = j.url; o.hlsSrc = !!j.hls;
      if (!j.url) return showMsg(j.error === 'line_busy' || j._status === 458 ? t('p_busy') : j.error === 'refused' || j._status === 459 ? t(o && o.type === 'live' ? 'p_refused_live' : 'p_refused_vod') : t('err_generic'), true);
      if (j.remux) {
        rx = { url: j.url, dur: j.dur || 0, off: 0, ac: j.ac, auds: j.auds || [], subs: j.subs || [], ai: pickAudio(j.auds || []), si: -1, o: null };
        rx.si = pickSub(rx.subs);
        var from = o.startAt && o.startAt < rx.dur - 5 ? o.startAt : 0; o.startAt = 0;
        updateTracks && setTimeout(updateTracks, 1500);
        return setT(from);
      }
      if (o.type === 'live' && !j.hls && j.ext === 'ts' && !(window.Hls && false)) {
        /* raw MPEG-TS live: browsers cannot play it without a remuxer */
        return showMsg(t('p_err_format'), false);
      }
      if (j.hls) {
        if (window.Hls && Hls.isSupported()) {          // hls.js wherever MSE exists; native HLS only as fallback (iPhone)
          hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 30, maxBufferLength: o.type === 'live' ? 20 : 40, fragLoadingMaxRetry: 4, manifestLoadingMaxRetry: 2, startFragPrefetch: true, testBandwidth: false, startLevel: -1, abrEwmaDefaultEstimate: 4e6 });
          hls.on(Hls.Events.MANIFEST_PARSED, function () { updateTracks(); v.play().catch(playFail); });
          hls.on(Hls.Events.FRAG_LOADED, recFrag);
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, updateTracks);
          hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, updateTracks);
          hls.on(Hls.Events.ERROR, function (ev, d) {
            if (!d.fatal) return;
            var st = d.response && d.response.code;
            clog('hls_error', d.type + ' ' + d.details + ' ' + (st || ''));
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR && retries < 1) { retries++; hls.recoverMediaError(); return; }
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return showMsg(t('p_err_format'), false);
            netError(st && st >= 400 && st !== 502 ? st : 0);
          });
          hls.loadSource(j.url);
          hls.attachMedia(v);
        } else {
          v.src = j.url; v.play().catch(playFail);
        }
      } else {
        v.src = j.url; v.play().catch(playFail);
      }
    }, function (e) { if (my !== o || !open || generation !== startId) return; clog('api_fail', String(e && e.message || e).slice(0, 120)); showMsg(t('err_generic'), true); });
  }

  function chrome() {
    var live = o.type === 'live';
    root.classList.toggle('is-live', live);
    $('.sp-t', root).textContent = o.title || '';
    $('.sp-s', root).textContent = o.sub || '';
    var cc0 = live && o.list && o.list[o.index], radio = !!(o.rd || (cc0 && cc0.rd && String(cc0.id) === String(o.id)));
    root.classList.toggle('is-radio', radio);
    var rb = $('.sp-radio', root); rb.hidden = !radio;
    if (radio) {
      $('.sp-radio-n', rb).textContent = o.title || '';
      var lg = $('.sp-radio-lg', rb), nm = String(o.title || '');
      lg.innerHTML = o.poster ? '<img alt="" src="' + String(o.poster).replace(/"/g, '&quot;') + '">' : '<span>' + icon('radio') + '</span>';
      lg.style.setProperty('--h', String(nm.split('').reduce(function (h, ch) { return (h * 31 + ch.charCodeAt(0)) % 360; }, 0)));
    }
    var lp = $('.sp-live', root); lp.hidden = !live; lp.textContent = t('live_badge');
    $('.sp-ep', root).hidden = !(o.episodes && o.epIndex < o.episodes.length - 1);
    $('.sp-ep', root).classList.remove('glow');
    $('.sp-ep', root).title = t(o.chan ? 'next_film' : 'next_ep'); $('.sp-ep', root).setAttribute('aria-label', $('.sp-ep', root).title);
    $$('[data-a=mv]', root).forEach(function (b) { b.hidden = !live || !o.list || o.list.length < 2 || !(o.account && o.account.max >= 2); b.title = t('multiview'); });
    $$('[data-a=chlist]', root).forEach(function (b) { b.hidden = !live || !o.list || o.list.length < 2; b.title = t('ch_list'); });
    $$('[data-a=pad]', root).forEach(function (b) { b.hidden = !live || !o.list; b.title = t('ch_pad'); b.setAttribute('aria-label', b.title); });
    $('[data-a=pip]', root).hidden = !document.pictureInPictureEnabled;
    $('[data-a=pip]', root).title = t('pip'); $('[data-a=fs]', root).title = t('fullscreen'); $('[data-a=menu]', root).title = t('more');
    $('[data-a=cc]', root).title = t('subtitles');
    paintBar(0); $('.sp-buf', root).style.width = '0';
    clock();
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: o.title || '', artist: o.sub || 'Shoof', artwork: o.poster ? [{ src: location.origin + o.poster, sizes: '512x512' }] : [] });
        navigator.mediaSession.setActionHandler('seekbackward', function () { seek(-10); });
        navigator.mediaSession.setActionHandler('seekforward', function () { seek(10); });
        navigator.mediaSession.setActionHandler('nexttrack', o.episodes ? function () { act('next'); } : (live ? function () { zap(1); } : null));
        navigator.mediaSession.setActionHandler('previoustrack', live ? function () { zap(-1); } : null);
      } catch (e) {}
    }
  }

  function updateTracks() {
    var hasA = rx ? rx.auds.length > 1 : hls ? hls.audioTracks.length > 1 : (v.audioTracks && v.audioTracks.length > 1);
    var hasS = rx ? rx.subs.length > 0 : hls ? hls.subtitleTracks.length > 0 : (v.textTracks && v.textTracks.length > 0);
    $('[data-a=cc]', root).hidden = !(hasA || hasS || (o && o.type !== 'live'));
  }

  /* ───────── menus ───────── */
  function menu(kind) {
    var m = $('.sp-menu', root);
    if (!m.hidden && m.getAttribute('data-k') === kind) { m.hidden = true; return; }
    m.setAttribute('data-k', kind);
    var html = '';
    var CHIP = { speed: 1, q: 1, snd: 1, fit: 1, sleep: 1, cue: 1, shift: 1, cuec: 1, cueb: 1, cuep: 1 };
    function looks() {   // how the subtitles look, whatever their source
      var g = function (k, d) { return root.getAttribute('data-' + k) || d; };
      return group(t('sub_size'), [['s', t('small')], ['m', t('medium')], ['l', t('large')]].map(function (z) { return { g: 'cue', v: z[0], l: z[1], on: g('cue', 'm') === z[0] }; })) +
        group(t('sub_color'), [['w', t('c_white')], ['y', t('c_yellow')]].map(function (z) { return { g: 'cuec', v: z[0], l: z[1], on: g('cuec', 'w') === z[0] }; })) +
        group(t('sub_bg'), [['box', t('bg_box')], ['none', t('bg_none')]].map(function (z) { return { g: 'cueb', v: z[0], l: z[1], on: g('cueb', 'box') === z[0] }; })) +
        group(t('sub_pos'), [['low', t('pos_low')], ['high', t('pos_high')]].map(function (z) { return { g: 'cuep', v: z[0], l: z[1], on: g('cuep', 'low') === z[0] }; }));
    }
    function group(title, items) {
      var chip = items.length > 1 && CHIP[items[0].g];
      return '<div class="sp-g' + (chip ? ' ch' : '') + '"><h4>' + esc(title) + '</h4>' + (chip ? '<div class="sp-chips">' : '') + items.map(function (it) { return '<button class="sp-opt' + (it.on ? ' on' : '') + '" data-v="' + esc(it.v) + '" data-g="' + esc(it.g) + '">' + (chip ? '' : icon('check')) + '<span>' + esc(it.l) + '</span></button>'; }).join('') + (chip ? '</div>' : '') + '</div>';
    }
    if (kind === 'menu') {
      if (o.type !== 'live') html += group(t('speed'), [0.75, 1, 1.25, 1.5, 2].map(function (s) { return { g: 'speed', v: s, l: s === 1 ? '1×' : s + '×', on: v.playbackRate === s }; }));
      if (hls && hls.levels.length > 1) {
        var lv = [{ g: 'q', v: -1, l: t('auto'), on: hls.autoLevelEnabled }];
        hls.levels.forEach(function (L, i) { lv.push({ g: 'q', v: i, l: (L.height ? L.height + 'p' : Math.round(L.bitrate / 1000) + 'k'), on: !hls.autoLevelEnabled && hls.currentLevel === i }); });
        html += group(t('quality'), lv);
      }
      var fit = root.getAttribute('data-fit') || 'contain';
      html += group(t('sound'), [['std', t('snd_std')], ['level', t('snd_level')], ['night', t('snd_night')]].map(function (z) { return { g: 'snd', v: z[0], l: z[1], on: sndMode === z[0] }; }));
      html += group(t('aspect'), [{ g: 'fit', v: 'contain', l: t('fit'), on: fit === 'contain' }, { g: 'fit', v: 'cover', l: t('fill'), on: fit === 'cover' }, { g: 'fit', v: 'fill', l: t('stretch'), on: fit === 'fill' }]);
      if (A() && A().partyCan && A().partyCan() && o.type !== 'catch') { var rc = A().partyOn(); html += group(t('wt_t'), [{ g: 'party', v: 'go', l: rc ? t('wt_in', { c: rc }) : t('wt_new'), on: !!rc }]); }
      if (canRec()) html += group(t('rec_t'), [{ g: 'rec', v: rec ? 'stop' : 'go', l: t(rec ? 'rec_stop' : 'rec_go'), on: !!rec }]);
      if (!window.ShoofNative && o.src && !(A() && A().isTv && A().isTv())) {
        var mob = /android|iphone|ipad/i.test(navigator.userAgent);
        html += group(t('ext_t'), (mob ? [{ g: 'ext', v: 'vlc', l: t('ext_vlc') }] : []).concat([{ g: 'ext', v: 'm3u', l: t('ext_m3u') }, { g: 'ext', v: 'copy', l: t('ext_copy') }])
          .concat((o.type === 'vod' || o.type === 'ep') && !o.hlsSrc && A() && A().canSave() ? [{ g: 'ext', v: 'dl', l: t('dl_btn') }] : []));
      }
      html += group(t('sleep'), [0, 15, 30, 60, 90].map(function (n) { return { g: 'sleep', v: n, l: n ? t('min_n', { n: n }) : t('off'), on: n ? (sleepT && Math.round((sleepAt - Date.now()) / 60000) <= n && Math.round((sleepAt - Date.now()) / 60000) > n - 15) : !sleepT }; }));
    } else if (kind === 'cc') {
      if (rx) {
        if (rx.auds.length > 1) html += group(t('audio'), rx.auds.map(function (x, i) { return { g: 'rxa', v: i, l: trackName(x, i), on: rx.ai === i }; }));
        if (rx.subs.length) {
          html += group(t('subtitles'), [{ g: 'rxs', v: -1, l: t('off'), on: rx.si < 0 }].concat(rx.subs.map(function (x, i) { return { g: 'rxs', v: i, l: trackName(x, i), on: rx.si === i }; })));
        }
      } else if (hls) {
        if (hls.audioTracks.length > 1) html += group(t('audio'), hls.audioTracks.map(function (a, i) { return { g: 'aud', v: i, l: a.name || a.lang || ('#' + (i + 1)), on: hls.audioTrack === i }; }));
        if (hls.subtitleTracks.length) html += group(t('subtitles'), [{ g: 'sub', v: -1, l: t('off'), on: hls.subtitleTrack === -1 }].concat(hls.subtitleTracks.map(function (s, i) { return { g: 'sub', v: i, l: s.name || s.lang || ('#' + (i + 1)), on: hls.subtitleTrack === i }; })));
      } else {
        if (v.audioTracks && v.audioTracks.length > 1) { var al = []; for (var i = 0; i < v.audioTracks.length; i++) al.push({ g: 'naud', v: i, l: v.audioTracks[i].label || v.audioTracks[i].language || '#' + (i + 1), on: v.audioTracks[i].enabled }); html += group(t('audio'), al); }
        if (v.textTracks && v.textTracks.length) { var sl = [{ g: 'nsub', v: -1, l: t('off'), on: true }]; for (var k = 0; k < v.textTracks.length; k++) { var on = v.textTracks[k].mode === 'showing'; if (on) sl[0].on = false; sl.push({ g: 'nsub', v: k, l: v.textTracks[k].label || v.textTracks[k].language || '#' + (k + 1), on: on }); } html += group(t('subtitles'), sl); }
      }
    }
    if (kind === 'cc' && o.type !== 'live') {
      html += group(t('sub_file'), [{ g: 'subfile', v: 'pick', l: ext ? ext.name : t('sub_choose'), on: !!ext }].concat(ext ? [{ g: 'subfile', v: 'off', l: t('sub_remove') }] : []));
      if (ext) {
        html += group(t('sub_shift', { n: (ext.shift > 0 ? '+' : '') + ext.shift.toFixed(1) }), [{ g: 'shift', v: -0.5, l: t('sub_earlier') }, { g: 'shift', v: 0.5, l: t('sub_later') }, { g: 'shift', v: 0, l: t('sub_reset') }]);
      }
    }
    if (kind === 'cc' && (ext || (rx && rx.subs.length) || (hls && hls.subtitleTracks.length) || (!rx && !hls && v.textTracks && v.textTracks.length))) html += looks();
    m.innerHTML = html;
    m.hidden = false;
    $$('.sp-opt', m).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); pick(b.getAttribute('data-g'), Number(b.getAttribute('data-v')) || (b.getAttribute('data-v') === '0' ? 0 : b.getAttribute('data-v'))); menu(kind); menu(kind); }; });
    var f = $('.sp-opt.on', m) || $('.sp-opt', m); if (f) f.focus();
  }
  function pick(g, val) {
    if (g === 'speed') { v.playbackRate = Number(val); osd(val + '×'); }
    else if (g === 'q') { hls.currentLevel = Number(val); osd(val < 0 ? t('auto') : (hls.levels[val].height || '') + 'p'); }
    else if (g === 'fit') { root.setAttribute('data-fit', val); try { localStorage.setItem('shoof:fit', val); } catch (e) {} }
    else if (g === 'sleep') { setSleep(Number(val)); }
    else if (g === 'party') { if (A() && A().party) A().party(o); }
    else if (g === 'rec') { if (rec) recStop(true); else recStart(); }
    else if (g === 'ext') {
      if (val === 'dl') { var po = { type: o.type, id: o.id, x: o.x, title: o.title + (o.sub ? ' ' + o.sub : '') }; close(); A().download(po); }
      else extOpen(val);
    }
    else if (g === 'aud') hls.audioTrack = Number(val);
    else if (g === 'sub') hls.subtitleTrack = Number(val);
    else if (g === 'naud') { for (var i = 0; i < v.audioTracks.length; i++) v.audioTracks[i].enabled = i === Number(val); }
    else if (g === 'rxa') { if (rx && rx.ai !== Number(val)) { rx.ai = Number(val); osd(trackName(rx.auds[rx.ai], rx.ai)); setT(T()); } }
    else if (g === 'rxs') {
      rx.si = Number(val);
      try { localStorage.setItem('shoof:sublang', rx.si < 0 ? 'off' : (lang2(rx.subs[rx.si].lang) || I18N.lang)); } catch (e) {}
      osd(rx.si < 0 ? t('subs_off') : trackName(rx.subs[rx.si], rx.si)); subReset();
    }
    else if (g === 'snd') { setSound(val); osd(t('snd_' + val)); }
    else if (g === 'cue' || g === 'cuec' || g === 'cueb' || g === 'cuep') { root.setAttribute('data-' + g, val); try { localStorage.setItem('shoof:' + g, val); } catch (e) {} }
    else if (g === 'subfile') {
      if (val === 'off') { ext = null; cueShown = null; drawCue(true); osd(t('sub_removed')); }
      else { var fi = $('.sp-file', root); fi.value = ''; fi.click(); }
    }
    else if (g === 'shift') { if (ext) { ext.shift = Number(val) === 0 ? 0 : Math.round((ext.shift + Number(val)) * 10) / 10; cueShown = null; osd(t('sub_shift', { n: (ext.shift > 0 ? '+' : '') + ext.shift.toFixed(1) })); } }
    else if (g === 'nsub') { for (var k = 0; k < v.textTracks.length; k++) v.textTracks[k].mode = k === Number(val) ? 'showing' : 'disabled'; }
  }
  function setSleep(min) {
    clearTimeout(sleepT); sleepT = null;
    if (!min) { osd(t('sleep_off')); return; }
    sleepAt = Date.now() + min * 60000;
    sleepT = setTimeout(function () { v.pause(); close(); }, min * 60000);
    osd(t('sleeping', { n: min }));
  }

  /* ───────── live: zapping, drawer, multi-view ───────── */
  function zap(d) {
    if (!o.list || o.list.length < 2) return;
    var n = (o.index + d + o.list.length) % o.list.length;
    toChannel(n);
  }
  function digit(d) {
    if (digitBuf.length >= 5) return;
    digitBuf += d; osd(digitBuf); paintPad(); clearTimeout(digitT);
    digitT = setTimeout(numberGo, 1300);
  }
  function numberGo() {
    clearTimeout(digitT);
    var want = Number(digitBuf); digitBuf = ''; paintPad();
    if (!want) return;
    if (o.favs && o.favs.length && o.list !== o.favs && want <= o.favs.length) {   // favourites own the small numbers
      lastCh = { list: o.list, index: o.index };
      o.list = o.favs; o.catName = o.favName || o.catName; toChannel(want - 1, true);
      if (tvf) tvPaint();
      return;
    }
    var idx = -1; o.list.forEach(function (c, i) { if (idx < 0 && Number(c.no) === want) idx = i; });
    if (idx >= 0) { toChannel(idx); return; }
    /* not in this list: the provider's own number, anywhere in the account */
    var my = o;
    osd(t('ch_finding', { n: want }));
    (o.api ? o.api('/api/chno?n=' + want) : Promise.reject()).then(function (j) {
      if (my !== o || !open) return;
      if (!j || j._status !== 200 || !j.cat) throw 0;
      return o.api('/api/items?type=live&lim=300&cat=' + encodeURIComponent(j.cat)).then(function (L) {
        if (my !== o || !open) return;
        var items = (L && L.items) || [], k2 = -1;
        items.forEach(function (c, i) { if (k2 < 0 && c.id === j.id) k2 = i; });
        if (k2 < 0) throw 0;
        lastCh = { list: o.list, index: o.index };
        o.list = items; toChannel(k2, true);
        if ($('.sp-drawer', root).hidden === false) { $('.sp-drawer', root).hidden = true; drawer(); }
      });
    }).catch(function () {
      if (my !== o || !open) return;
      if (want >= 1 && want <= o.list.length) toChannel(want - 1); else osd(t('ch_none', { n: want }));
    });
  }
  /* back to the channel before (like a receiver's «last» key) */
  var lastCh = null;
  function recall() {
    if (!lastCh) { osd(t('ch_nolast')); return; }
    var b = lastCh;
    lastCh = { list: o.list, index: o.index };
    o.list = b.list; toChannel(b.index, true);
  }
  function pad() {
    var p = $('.sp-pad', root);
    if (!p.hidden) { p.hidden = true; return; }
    $('.sp-menu', root).hidden = true; $('.sp-drawer', root).hidden = true;
    var k = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
    p.innerHTML = '<div class="sp-pad-n" aria-live="polite"></div><div class="sp-pad-g">' + k.map(function (x) {
      return '<button class="sp-pk' + (x === 'ok' ? ' ok' : '') + '" data-k="' + x + '" aria-label="' + (x === 'del' ? esc(t('ch_del')) : x === 'ok' ? esc(t('ch_go')) : x) + '">' +
        (x === 'del' ? icon('back') : x === 'ok' ? icon('check') : x) + '</button>';
    }).join('') + '</div><div class="sp-pad-r">' +
      '<button class="sp-pk w" data-k="up">' + icon('up') + '<span>' + esc(t('ch_prev')) + '</span></button>' +
      '<button class="sp-pk w" data-k="down">' + icon('down') + '<span>' + esc(t('ch_next')) + '</span></button>' +
      '<button class="sp-pk w" data-k="recall">' + icon('recall') + '<span>' + esc(t('ch_last')) + '</span></button></div>';
    $$('.sp-pk', p).forEach(function (b) {
      b.onclick = function (e) {
        e.stopPropagation(); wake();
        var x = b.getAttribute('data-k');
        if (/^\d$/.test(x)) digit(x);
        else if (x === 'del') { digitBuf = digitBuf.slice(0, -1); clearTimeout(digitT); if (digitBuf) digitT = setTimeout(numberGo, 1300); paintPad(); }
        else if (x === 'ok') numberGo();
        else if (x === 'up') zap(-1);
        else if (x === 'down') zap(1);
        else if (x === 'recall') recall();
      };
    });
    p.hidden = false; paintPad();
  }
  function paintPad() {
    var n = root && $('.sp-pad-n', root); if (!n) return;
    var c = o && o.list && o.list[o.index];
    n.textContent = digitBuf || (c ? (c.no || o.index + 1) + '  ' + c.n : '');
    n.classList.toggle('typing', !!digitBuf);
  }
  function toChannel(n, keepLast) {
    var c = o.list[n]; if (!c) return;
    if (!keepLast && n !== o.index) lastCh = { list: o.list, index: o.index };
    o.index = n; o.id = c.id; o.title = c.n; o.poster = c.i; o.rd = c.rd; o.altTried = false;
    retries = 0;
    chrome(); start();
    osd((c.no || n + 1) + '  ' + c.n);
    if (o.onLive) o.onLive(c);
    markDrawer(); paintPad();
  }
  function drawer() {
    var d = $('.sp-drawer', root);
    if (!d.hidden) { d.hidden = true; return; }
    $('.sp-drawer-h', d).textContent = t('ch_list');
    $('.sp-drawer-l', d).innerHTML = o.list.map(function (c, i) {
      return '<button class="sp-chi" data-i="' + i + '"><span class="no">' + (c.no || i + 1) + '</span>' + (c.i ? '<img src="' + esc(c.i) + '" alt="">' : '<span class="no"></span>') + '<span class="nm">' + esc(c.n) + '</span>' + (o.onHide && !mv ? '<span class="sp-chx" role="button" tabindex="0" data-x="' + i + '" aria-label="' + esc(t('ch_hide')) + '">' + icon('eyex') + '</span>' : '') + '</button>';
    }).join('');
    $$('.sp-chi', d).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var i = Number(b.getAttribute('data-i')); if (mv) mvAssign(i); else toChannel(i); }; });
    $$('.sp-chx', d).forEach(function (x) { x.onclick = function (e) { e.stopPropagation(); hideCh(Number(x.getAttribute('data-x'))); d.hidden = true; drawer(); }; });
    d.hidden = false; markDrawer();
    var on = $('.sp-chi.on', d); if (on) { on.scrollIntoView({ block: 'center' }); on.focus(); }
  }
  function markDrawer() { $$('.sp-chi', root).forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-i')) === o.index); }); if (root.classList.contains('tvl')) tvMark(true); }

  function multiView() {
    var max = (o.account && o.account.max) || 0;
    if (mv) return mvClose();
    if (!max || max < 2) { osd(t('mv_need')); return; }   // unknown limit (M3U) = off
    var n = max >= 4 ? 4 : max >= 3 ? 3 : 2;
    v.pause(); destroyHls(); v.removeAttribute('src'); try { v.load(); } catch (e) {}
    var box = $('.sp-mv', root); box.hidden = false; box.className = 'sp-mv n' + n;
    mv = { slots: [], focus: 0 };
    var html = '';
    for (var i = 0; i < n; i++) html += '<div class="sp-slot" data-s="' + i + '"><video playsinline muted></video><div class="sp-slot-t"></div><button class="sp-slot-add">' + icon('plus') + '</button></div>';
    box.innerHTML = html + '<button class="sp-ib sp-mv-x" data-a="mv">' + icon('close') + '</button>';
    $$('.sp-slot', box).forEach(function (el, i) {
      mv.slots.push({ el: el, v: $('video', el), hls: null, ch: -1 });
      el.addEventListener('click', function (e) { e.stopPropagation(); mvFocus(i); if (mv.slots[i].ch < 0) drawer(); });
    });
    mvFocus(0);
    /* fill the screens one after another: in a merged library each screen must take a different account's line */
    var chain = Promise.resolve();
    mv.slots.forEach(function (s, i) { chain = chain.then(function () { if (!mv) return; mv.focus = i; return mvAssign((o.index + i) % o.list.length, true); }); });
    chain.then(function () { if (mv) mvFocus(0); });
    mvFocus(0);
    root.classList.add('mv-on');
  }
  function mvFocus(i) { mv.focus = i; mv.slots.forEach(function (s, k) { s.el.classList.toggle('on', k === i); s.v.muted = k !== i; }); }
  function acctOf(id) { var m = /^(\d+)~/.exec(String(id)); return m ? m[1] : null; }
  function mvAssign(chIdx, silent) {
    var s = mv.slots[mv.focus], c = o.list[chIdx], me = mv.focus;
    if (s.hls) { s.hls.destroy(); s.hls = null; }
    s.v.removeAttribute('src');
    s.ch = chIdx; s.acct = null; $('.sp-slot-t', s.el).textContent = c.n; s.el.classList.add('has');
    if (!silent) $('.sp-drawer', root).hidden = true;
    var used = mv.slots.filter(function (x, k) { return k !== me && x.acct !== null && x.acct !== undefined; }).map(function (x) { return x.acct; });
    var pick = Promise.resolve(c);
    if (o.account && o.account.perAccount && used.indexOf(acctOf(c.id)) >= 0) {
      /* that account's line is busy on another screen: the same channel from an account that is free */
      pick = o.api('/api/alts?type=live&id=' + encodeURIComponent(c.id) + '&lang=' + (window.I18N ? I18N.lang : '')).then(function (j) {
        return (j.items || []).filter(function (x) { return used.indexOf(acctOf(x.id)) < 0; })[0] || null;
      });
    }
    return pick.then(function (cc) {
      if (!mv || mv.slots[me] !== s || s.ch !== chIdx) return;
      if (!cc) { s.ch = -1; s.el.classList.remove('has'); $('.sp-slot-t', s.el).textContent = t('mv_noline'); return; }   // tap the screen to pick another channel
      s.acct = acctOf(cc.id); $('.sp-slot-t', s.el).textContent = cc.n;
      return o.api('/api/play?type=live&id=' + encodeURIComponent(cc.id));
    }).then(function (j) {
      if (!j || !mv || mv.slots[me] !== s || s.ch !== chIdx || !j.url) return;
      if (j.hls && window.Hls && Hls.isSupported()) { s.hls = new Hls({ maxBufferLength: 12 }); s.hls.loadSource(j.url); s.hls.attachMedia(s.v); }
      else s.v.src = j.url;
      s.v.play().catch(function () {});
    });
  }
  function mvClose() {
    if (!mv) return;
    var keep = mv.slots[mv.focus].ch;
    mv.slots.forEach(function (s) { if (s.hls) s.hls.destroy(); s.v.removeAttribute('src'); try { s.v.load(); } catch (e) {} });
    mv = null; $('.sp-mv', root).hidden = true; root.classList.remove('mv-on');
    if (keep >= 0) toChannel(keep); else start();
  }

  /* ───────── episodes ───────── */
  function ended() {
    save(true);
    if (!(o.episodes && o.epIndex < o.episodes.length - 1)) return;
    if (!o.chan && (!o.settings || !o.settings.autoNext)) return;
    if (epState.next === 2) return;   // the viewer said no during the credits
    offerNext(5);
  }
  function offerNext(n) {
    var box = $('.sp-next', root);
    box.hidden = false;
    $('[data-a=next]', box).textContent = t(o.chan ? 'next_film' : 'next_ep'); $('[data-a=cancelnext]', box).textContent = t('cancel');
    function paint() { $('.sp-next-t', box).textContent = t('next_in', { n: n }); }
    paint();
    clearInterval(nextT);
    nextT = setInterval(function () { n--; paint(); if (n <= 0) { clearInterval(nextT); act('next'); } }, 1000);
    $('[data-a=next]', box).focus();
  }
  function nextEp() {
    clearInterval(nextT); $('.sp-next', root).hidden = true;
    if (!(o.episodes && o.epIndex < o.episodes.length - 1)) return;
    save(true);
    o.epIndex++;
    ext = null;
    var e = o.episodes[o.epIndex];
    o.id = e.id; o.x = e.x; o.forceRemux = false; o.altTried = false; o.startAt = 0;
    if (o.chan) { o.title = e.n; o.poster = e.i; o.sub = o.chan + ' · ' + (o.epIndex + 1) + '/' + o.episodes.length; }
    else o.sub = t('season') + ' ' + e.se + ' · ' + t('episode') + ' ' + e.e + (e.nm ? ' · ' + e.nm : '');
    retries = 0; epReset(); chrome(); start();
  }

  /* ───────── actions & keys ───────── */
  function act(a) {
    wake();
    if (a === 'toggle') { if (v.paused) v.play().catch(function () {}); else v.pause(); }
    else if (a === 'close') close();
    else if (a === 'back10') { seek(-10); osd('−10'); }
    else if (a === 'fwd10') { seek(10); osd('+10'); }
    else if (a === 'mute') v.muted = !v.muted;
    else if (a === 'fs') {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (root.requestFullscreen) root.requestFullscreen().then(function () { try { screen.orientation.lock('landscape').catch(function () {}); } catch (e) {} }).catch(function () {});
      else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
    }
    else if (a === 'cast') {
      if (v.webkitShowPlaybackTargetPicker) v.webkitShowPlaybackTargetPicker();
      else if (v.remote) v.remote.prompt().catch(function () { osd(t('cast_no')); });
    }
    else if (a === 'pip') { if (document.pictureInPictureElement) document.exitPictureInPicture(); else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(function () {}); }
    else if (a === 'menu' || a === 'cc') menu(a);
    else if (a === 'chlist') { if (root.classList.contains('tvl')) { var on = $('.tvf-i.on .tvf-go', tvf) || $('.tvf-go', tvf); if (on) on.focus(); } else drawer(); }
    else if (a === 'pad') pad();
    else if (a === 'recall') recall();
    else if (a === 'chup') zap(-1);
    else if (a === 'chdown') zap(1);
    else if (a === 'mv') multiView();
    else if (a === 'next') nextEp();
    else if (a === 'cancelnext') { clearInterval(nextT); $('.sp-next', root).hidden = true; epState.next = 2; }
    else if (a === 'intro') { var to = introOf() || Math.min(D() - 30, T() + 85); epState.intro = true; $('.sp-intro', root).hidden = true; setT(to); osd(t('skip_intro')); if (!introOf()) epState.seek = { from: 0, to: to, at: Date.now() }; else epState.seek = null; }
    else if (a === 'retry') { retries = 0; start(); }
  }
  function keys(e) {
    if (!open) return;
    var k = e.key, code = e.keyCode;
    var m = $('.sp-menu', root), d = $('.sp-drawer', root);
    var inPanel = (!m.hidden && m.contains(document.activeElement)) || (!d.hidden && d.contains(document.activeElement));
    if (k === 'Escape' || k === 'Backspace' || code === 461 || code === 10009) {
      e.preventDefault(); e.stopPropagation();
      if (!m.hidden) { m.hidden = true; return; }
      if (!d.hidden) { d.hidden = true; return; }
      var pd = $('.sp-pad', root); if (!pd.hidden) { pd.hidden = true; return; }
      if (mv) { mvClose(); return; }
      close(); return;
    }
    if (inPanel && !m.hidden && (k === 'ArrowLeft' || k === 'ArrowRight')) {   // across the chips of one row
      e.preventDefault();
      var ae = document.activeElement, row = ae && ae.parentNode && ae.parentNode.className === 'sp-chips' ? $$('.sp-opt', ae.parentNode) : null;
      if (row) { var j = row.indexOf(ae) + ((k === 'ArrowLeft') === (I18N.dir === 'rtl') ? 1 : -1); if (row[j]) row[j].focus(); }
      return;
    }
    if (inPanel && !m.hidden && (k === 'ArrowUp' || k === 'ArrowDown')) {   // chips: one step = one group
      e.preventDefault();
      var all = $$('.sp-opt', m), cur = document.activeElement, ci = all.indexOf(cur), dn = k === 'ArrowDown', box = cur && cur.parentNode;
      var x = ci < 0 ? (dn ? 0 : all.length - 1) : ci + (dn ? 1 : -1);
      while (all[x] && box && box.className === 'sp-chips' && all[x].parentNode === box) x += dn ? 1 : -1;
      var tgt = all[x];
      if (tgt && tgt.parentNode.className === 'sp-chips') { var grp = $$('.sp-opt', tgt.parentNode); tgt = $('.sp-opt.on', tgt.parentNode) || (dn ? grp[0] : grp[grp.length - 1]); }
      if (tgt) tgt.focus();
      return;
    }
    if (inPanel && (k === 'ArrowUp' || k === 'ArrowDown')) {
      e.preventDefault();
      var opts = $$(!m.hidden ? '.sp-opt' : '.sp-chi', !m.hidden ? m : d), i = opts.indexOf(document.activeElement);
      var n = opts[Math.max(0, Math.min(opts.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))]; if (n) n.focus();
      return;
    }
    if (inPanel && k === 'Enter') return;
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    var live = o.type === 'live', rtl = I18N.dir === 'rtl';
    if (k === ' ' || k === 'k' || code === 179 || code === 415 || code === 19) { e.preventDefault(); act('toggle'); }
    else if (k === 'Enter') { if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.sp') && document.activeElement.tagName === 'BUTTON') return; e.preventDefault(); act('toggle'); }
    else if (k === 'f') act('fs');
    else if (k === 'm') act('mute');
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.sp-row')) return;
      e.preventDefault(); var fwd = (k === 'ArrowRight') !== rtl;
      if (!live) { seek(fwd ? 10 : -10); osd(fwd ? '+10' : '−10'); } else wake();
    }
    else if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'PageUp' || k === 'PageDown' || code === 427 || code === 428) {
      if (live && !mv) { e.preventDefault(); zap(k === 'ArrowUp' || k === 'PageUp' || code === 427 ? -1 : 1); }
      else if (!live && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); var row = $$('.sp-row .sp-ib', root).filter(function (b) { return !b.hidden; }); wake(); if (k === 'ArrowDown' && row[0]) row[0].focus(); else if (document.activeElement) document.activeElement.blur(); }
    }
    else if (/^[0-9]$/.test(k) && live) {
      e.preventDefault(); digit(k);
    }
    else if (k === 'c' && live) drawer();
    else if ((k === 'r' || k === 'l') && live) recall();
    else if (k === 'n') act('next');
  }

  function openP(opts) {
    if (!root) build();
    if (open) close(true);
    o = opts; open = true; retries = 0; lastSave = 0; ext = null; lastCh = null; epReset();
    if (o.type === 'live' && o.list && o.index == null) o.index = 0;
    root.setAttribute('data-fit', localStorage.getItem('shoof:fit') || 'contain');
    root.classList.add('on'); root.classList.remove('paused');
    document.documentElement.classList.add('sp-open');
    $('.sp-menu', root).hidden = true; $('.sp-drawer', root).hidden = true; $('.sp-next', root).hidden = true;
    var tvl = o.type === 'live' && !!o.tv && !!o.list && o.list.length > 1 && window.innerWidth > 860;
    root.classList.toggle('tvl', tvl); document.documentElement.classList.toggle('tvl-open', tvl);
    var tg0 = false; try { tg0 = localStorage.getItem('shoof:tvg') === '1'; } catch (e) {}
    root.classList.toggle('tvg', tvl && tg0); document.documentElement.classList.toggle('tvg-open', tvl && tg0); if (tvf) { var gb = $('.tvf-gb', tvf); if (gb) gb.setAttribute('aria-pressed', String(tvl && tg0)); }
    if (tvl) { $('.tvf-q', tvf).value = ''; tvPaint(); }
    chrome();
    v.playbackRate = 1;
    start();
    wake();
    if (o.type === 'live' && o.onLive && o.list) o.onLive(o.list[o.index]);
    history.pushState({ sp: 1 }, '');
  }
  function close(silent) {
    if (!open) return;
    recStop(true);
    save(true);
    open = false;
    startId++; clearTimeout(retryT); retryT = null; stopRemux();
    if (mv) { mv.slots.forEach(function (s) { if (s.hls) s.hls.destroy(); s.v.removeAttribute('src'); }); mv = null; $('.sp-mv', root).hidden = true; root.classList.remove('mv-on'); }
    destroyHls(); v.pause(); v.removeAttribute('src'); try { v.load(); } catch (e) {}
    clearInterval(nextT);
    root.classList.remove('on', 'tvl', 'tvg'); document.documentElement.classList.remove('tvg-open');
    document.documentElement.classList.remove('sp-open', 'tvl-open');
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    if (!silent && history.state && history.state.sp) history.back();
    try { window.dispatchEvent(new Event('shoof:playerclose')); } catch (e) {}
  }
  window.addEventListener('popstate', function () { if (open) close(true); });

  window.ShoofPlayer = { open: openP, close: close, isOpen: function () { return open; },
    time: function () { return open ? T() : 0; }, seek: function (x) { if (open && o && o.type !== 'live') setT(x); }, osd: function (m) { if (open) osd(m); },
    soundState: function () { return { mode: sndMode, ctx: snd ? snd.ctx.state : 'none', reduction: snd ? Math.round(snd.comp.reduction * 10) / 10 : 0 }; } };
})();
