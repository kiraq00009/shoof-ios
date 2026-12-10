/* ═══════════════════════════════════════════════════════════════════════
   Shoof Player — custom controls over <video> (+ hls.js where needed).
   Live: zapping (↑ ↓, channel digits), channel drawer, multi-view (only
   when the line allows 2+ connections). VOD: resume, ±10s, speed, tracks,
   quality, picture mode, sleep timer, auto-next episode.
   Never opens a second connection on a one-connection line.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var A = function () { return window.ShoofApp; };
  var t = function (k, v) { return I18N.t(k, v); };
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(s) { return A().esc(s); }
  function icon(n) { return A().icon(n); }
  function fmt(s) { s = Math.max(0, Math.floor(s || 0)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + ('0' + m).slice(-2) : m) + ':' + ('0' + x).slice(-2); }
  function canNativeHls(v) { return !!v.canPlayType('application/vnd.apple.mpegurl'); }

  var root, v, hls = null, o = null, open = false, idleT, saveT, sleepT = null, sleepAt = 0, nextT = null, digitBuf = '', digitT, lastSave = 0, retries = 0, mv = null;
  var vol = Number(localStorage.getItem('shoof:vol') || 1);

  function build() {
    root = document.createElement('div');
    root.className = 'sp';
    root.setAttribute('role', 'dialog');
    root.innerHTML =
      '<video playsinline webkit-playsinline preload="auto"></video>' +
      '<div class="sp-shade"></div>' +
      '<div class="sp-top"><button class="sp-ib" data-a="close" aria-label="back">' + icon('back') + '</button>' +
        '<div class="sp-title"><div class="sp-t"></div><div class="sp-s"></div></div><span class="pill-live sp-live" hidden></span>' +
        '<div class="sp-clock"></div></div>' +
      '<div class="sp-center"><div class="spin sp-spin"></div><button class="sp-big" data-a="toggle" aria-label="play"><span class="i-play">' + icon('play') + '</span><span class="i-pause">' + icon('pause') + '</span></button></div>' +
      '<div class="sp-tap sp-tap-a"></div><div class="sp-tap sp-tap-b"></div>' +
      '<div class="sp-msg" hidden><p></p><div class="btns" style="justify-content:center"><button class="btn btn-p btn-sm" data-a="retry"></button><button class="btn btn-g btn-sm" data-a="close"></button></div></div>' +
      '<div class="sp-next" hidden><div class="sp-next-t"></div><div class="btns"><button class="btn btn-p btn-sm" data-a="next"></button><button class="btn btn-g btn-sm" data-a="cancelnext"></button></div></div>' +
      '<div class="sp-osd"></div>' +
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
          '<button class="sp-ib" data-a="cc">' + icon('cc') + '</button>' +
          '<button class="sp-ib" data-a="menu">' + icon('sliders') + '</button>' +
          '<button class="sp-ib" data-a="pip">' + icon('pip') + '</button>' +
          '<button class="sp-ib" data-a="fs"><span class="i-fs">' + icon('fs') + '</span><span class="i-fsx">' + icon('fsx') + '</span></button>' +
        '</div></div>' +
      '<div class="sp-menu" hidden></div>' +
      '<aside class="sp-drawer" hidden><div class="sp-drawer-h"></div><div class="sp-drawer-l"></div></aside>' +
      '<div class="sp-mv" hidden></div>';
    document.getElementById('player-root').appendChild(root);
    v = $('video', root);
    v.volume = vol;

    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]');
      if (b) { act(b.getAttribute('data-a'), b); e.stopPropagation(); return; }
      if (e.target.closest('.sp-menu, .sp-drawer, .sp-bottom, .sp-top, .sp-msg, .sp-next, .sp-mv')) return;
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
    bar.addEventListener('pointerdown', function (e) { if (!isFinite(v.duration)) return; dragging = true; bar.setPointerCapture(e.pointerId); paintBar(pos(e)); });
    bar.addEventListener('pointermove', function (e) {
      if (!isFinite(v.duration)) return;
      var p = pos(e), hv = $('.sp-hover', root); hv.textContent = fmt(p * v.duration);
      var r = bar.getBoundingClientRect(); hv.style.left = ((I18N.dir === 'rtl' ? 1 - p : p) * r.width) + 'px';
      if (dragging) paintBar(p);
    });
    bar.addEventListener('pointerup', function (e) { if (!dragging) return; dragging = false; v.currentTime = pos(e) * v.duration; });

    $('.sp-vr', root).value = vol;
    $('.sp-vr', root).addEventListener('input', function () { v.volume = Number(this.value); v.muted = false; });

    v.addEventListener('play', state); v.addEventListener('pause', state);
    v.addEventListener('waiting', function () { root.classList.add('wait'); });
    v.addEventListener('playing', function () { root.classList.remove('wait'); hideMsg(); retries = 0; });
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
      if (code === 4) showMsg(t('p_err_format'), false);
      else netError();
    });
    v.addEventListener('loadedmetadata', function () {
      if (o && o.startAt && o.type !== 'live' && isFinite(v.duration) && o.startAt < v.duration - 5) v.currentTime = o.startAt;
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
  function paintBuf() { try { if (!isFinite(v.duration) || !v.buffered.length) return; $('.sp-buf', root).style.width = (v.buffered.end(v.buffered.length - 1) / v.duration * 100) + '%'; } catch (e) {} }
  function tick() {
    if (!o) return;
    if (o.type !== 'live' && isFinite(v.duration)) {
      paintBar(v.currentTime / v.duration);
      $('.sp-time', root).textContent = fmt(v.currentTime) + ' / ' + fmt(v.duration);
      var hasNext = o.episodes && o.epIndex < o.episodes.length - 1;
      if (hasNext && v.duration - v.currentTime < 25 && v.duration > 120) $('.sp-ep', root).classList.add('glow');
      if (Date.now() - lastSave > 10000) save();
    } else if (o.type === 'live') {
      $('.sp-time', root).textContent = '';
    }
  }
  function save(force) {
    if (!o || o.type === 'live' || !isFinite(v.duration)) return;
    if (!force && Date.now() - lastSave < 10000) return;
    lastSave = Date.now();
    if (o.onProgress) o.onProgress(v.currentTime, v.duration);
  }
  function seek(d) { if (!isFinite(v.duration)) return; v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + d)); wake(); }

  function hideMsg() { $('.sp-msg', root).hidden = true; }
  function showMsg(txt, canRetry) {
    var m = $('.sp-msg', root); m.hidden = false; $('p', m).textContent = txt;
    var rb = $('[data-a=retry]', m); rb.textContent = t('retry'); rb.hidden = !canRetry; $('[data-a=close]', m).textContent = t('close');
    root.classList.remove('wait'); root.classList.remove('idle');
  }
  function netError(status) {
    if (retries < 2 && o) { retries++; osd(t('p_err_net')); setTimeout(function () { if (open) start(); }, 1500 * retries); return; }
    showMsg(status ? (status === 458 || status === 403 && o.account && o.account.max === 1 ? t('p_err_conn') : t('p_err_upstream', { s: status })) : t('p_err_net'), true);
  }

  function destroyHls() { if (hls) { try { hls.destroy(); } catch (e) {} hls = null; } }
  function start() {
    destroyHls();
    hideMsg(); root.classList.add('wait');
    v.removeAttribute('src'); try { v.load(); } catch (e) {}
    var req = '/api/play?type=' + o.type + '&id=' + encodeURIComponent(o.id) + (o.x ? '&x=' + encodeURIComponent(o.x) : '');
    var my = o;
    o.api(req).then(function (j) {
      if (my !== o || !open) return;
      if (!j.url) return showMsg(t('err_generic'), true);
      if (o.type === 'live' && !j.hls && j.ext === 'ts' && !(window.Hls && false)) {
        /* raw MPEG-TS live: browsers cannot play it without a remuxer */
        return showMsg(t('p_err_format'), false);
      }
      if (j.hls) {
        if (window.Hls && Hls.isSupported()) {          // hls.js wherever MSE exists; native HLS only as fallback (iPhone)
          hls = new Hls({ enableWorker: true, lowLatencyMode: false, backBufferLength: 30, maxBufferLength: o.type === 'live' ? 20 : 40, fragLoadingMaxRetry: 4, manifestLoadingMaxRetry: 2 });
          hls.on(Hls.Events.MANIFEST_PARSED, function () { updateTracks(); v.play().catch(function () { state(); }); });
          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, updateTracks);
          hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, updateTracks);
          hls.on(Hls.Events.ERROR, function (ev, d) {
            if (!d.fatal) return;
            var st = d.response && d.response.code;
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR && retries < 1) { retries++; hls.recoverMediaError(); return; }
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return showMsg(t('p_err_format'), false);
            netError(st && st >= 400 && st !== 502 ? st : 0);
          });
          hls.loadSource(j.url);
          hls.attachMedia(v);
        } else {
          v.src = j.url; v.play().catch(function () { state(); });
        }
      } else {
        v.src = j.url; v.play().catch(function () { state(); });
      }
    }, function () { showMsg(t('err_generic'), true); });
  }

  function chrome() {
    var live = o.type === 'live';
    root.classList.toggle('is-live', live);
    $('.sp-t', root).textContent = o.title || '';
    $('.sp-s', root).textContent = o.sub || '';
    var lp = $('.sp-live', root); lp.hidden = !live; lp.textContent = t('live_badge');
    $('.sp-ep', root).hidden = !(o.episodes && o.epIndex < o.episodes.length - 1);
    $('.sp-ep', root).classList.remove('glow');
    $('.sp-ep', root).title = t('next_ep');
    $$('[data-a=mv]', root).forEach(function (b) { b.hidden = !live || !o.list || o.list.length < 2 || !(o.account && o.account.max >= 2); b.title = t('multiview'); });
    $$('[data-a=chlist]', root).forEach(function (b) { b.hidden = !live || !o.list || o.list.length < 2; b.title = t('ch_list'); });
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
    var hasA = hls ? hls.audioTracks.length > 1 : (v.audioTracks && v.audioTracks.length > 1);
    var hasS = hls ? hls.subtitleTracks.length > 0 : (v.textTracks && v.textTracks.length > 0);
    $('[data-a=cc]', root).hidden = !(hasA || hasS);
  }

  /* ───────── menus ───────── */
  function menu(kind) {
    var m = $('.sp-menu', root);
    if (!m.hidden && m.getAttribute('data-k') === kind) { m.hidden = true; return; }
    m.setAttribute('data-k', kind);
    var html = '';
    function group(title, items) { return '<div class="sp-g"><h4>' + esc(title) + '</h4>' + items.map(function (it) { return '<button class="sp-opt' + (it.on ? ' on' : '') + '" data-v="' + esc(it.v) + '" data-g="' + esc(it.g) + '">' + icon('check') + '<span>' + esc(it.l) + '</span></button>'; }).join('') + '</div>'; }
    if (kind === 'menu') {
      if (o.type !== 'live') html += group(t('speed'), [0.75, 1, 1.25, 1.5, 2].map(function (s) { return { g: 'speed', v: s, l: s === 1 ? '1×' : s + '×', on: v.playbackRate === s }; }));
      if (hls && hls.levels.length > 1) {
        var lv = [{ g: 'q', v: -1, l: t('auto'), on: hls.autoLevelEnabled }];
        hls.levels.forEach(function (L, i) { lv.push({ g: 'q', v: i, l: (L.height ? L.height + 'p' : Math.round(L.bitrate / 1000) + 'k'), on: !hls.autoLevelEnabled && hls.currentLevel === i }); });
        html += group(t('quality'), lv);
      }
      var fit = root.getAttribute('data-fit') || 'contain';
      html += group(t('aspect'), [{ g: 'fit', v: 'contain', l: t('fit'), on: fit === 'contain' }, { g: 'fit', v: 'cover', l: t('fill'), on: fit === 'cover' }, { g: 'fit', v: 'fill', l: t('stretch'), on: fit === 'fill' }]);
      html += group(t('sleep'), [0, 15, 30, 60, 90].map(function (n) { return { g: 'sleep', v: n, l: n ? t('min_n', { n: n }) : t('off'), on: n ? (sleepT && Math.round((sleepAt - Date.now()) / 60000) <= n && Math.round((sleepAt - Date.now()) / 60000) > n - 15) : !sleepT }; }));
    } else if (kind === 'cc') {
      if (hls) {
        if (hls.audioTracks.length > 1) html += group(t('audio'), hls.audioTracks.map(function (a, i) { return { g: 'aud', v: i, l: a.name || a.lang || ('#' + (i + 1)), on: hls.audioTrack === i }; }));
        if (hls.subtitleTracks.length) html += group(t('subtitles'), [{ g: 'sub', v: -1, l: t('off'), on: hls.subtitleTrack === -1 }].concat(hls.subtitleTracks.map(function (s, i) { return { g: 'sub', v: i, l: s.name || s.lang || ('#' + (i + 1)), on: hls.subtitleTrack === i }; })));
      } else {
        if (v.audioTracks && v.audioTracks.length > 1) { var al = []; for (var i = 0; i < v.audioTracks.length; i++) al.push({ g: 'naud', v: i, l: v.audioTracks[i].label || v.audioTracks[i].language || '#' + (i + 1), on: v.audioTracks[i].enabled }); html += group(t('audio'), al); }
        if (v.textTracks && v.textTracks.length) { var sl = [{ g: 'nsub', v: -1, l: t('off'), on: true }]; for (var k = 0; k < v.textTracks.length; k++) { var on = v.textTracks[k].mode === 'showing'; if (on) sl[0].on = false; sl.push({ g: 'nsub', v: k, l: v.textTracks[k].label || v.textTracks[k].language || '#' + (k + 1), on: on }); } html += group(t('subtitles'), sl); }
      }
    }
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
    else if (g === 'aud') hls.audioTrack = Number(val);
    else if (g === 'sub') hls.subtitleTrack = Number(val);
    else if (g === 'naud') { for (var i = 0; i < v.audioTracks.length; i++) v.audioTracks[i].enabled = i === Number(val); }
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
  function toChannel(n) {
    var c = o.list[n]; if (!c) return;
    o.index = n; o.id = c.id; o.title = c.n; o.poster = c.i;
    retries = 0;
    chrome(); start();
    osd((c.no || n + 1) + '  ' + c.n);
    if (o.onLive) o.onLive(c);
    markDrawer();
  }
  function drawer() {
    var d = $('.sp-drawer', root);
    if (!d.hidden) { d.hidden = true; return; }
    $('.sp-drawer-h', d).textContent = t('ch_list');
    $('.sp-drawer-l', d).innerHTML = o.list.map(function (c, i) {
      return '<button class="sp-chi" data-i="' + i + '"><span class="no">' + (c.no || i + 1) + '</span>' + (c.i ? '<img src="' + esc(c.i) + '" alt="">' : '<span class="no"></span>') + '<span class="nm">' + esc(c.n) + '</span></button>';
    }).join('');
    $$('.sp-chi', d).forEach(function (b) { b.onclick = function (e) { e.stopPropagation(); var i = Number(b.getAttribute('data-i')); if (mv) mvAssign(i); else toChannel(i); }; });
    d.hidden = false; markDrawer();
    var on = $('.sp-chi.on', d); if (on) { on.scrollIntoView({ block: 'center' }); on.focus(); }
  }
  function markDrawer() { $$('.sp-chi', root).forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-i')) === o.index); }); }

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
    mv.slots.forEach(function (s, i) { var ch = (o.index + i) % o.list.length; mv.focus = i; mvAssign(ch, true); });
    mvFocus(0);
    root.classList.add('mv-on');
  }
  function mvFocus(i) { mv.focus = i; mv.slots.forEach(function (s, k) { s.el.classList.toggle('on', k === i); s.v.muted = k !== i; }); }
  function mvAssign(chIdx, silent) {
    var s = mv.slots[mv.focus], c = o.list[chIdx];
    if (s.hls) { s.hls.destroy(); s.hls = null; }
    s.ch = chIdx; $('.sp-slot-t', s.el).textContent = c.n; s.el.classList.add('has');
    o.api('/api/play?type=live&id=' + encodeURIComponent(c.id)).then(function (j) {
      if (!mv || !j.url) return;
      if (j.hls && window.Hls && Hls.isSupported()) { s.hls = new Hls({ maxBufferLength: 12 }); s.hls.loadSource(j.url); s.hls.attachMedia(s.v); }
      else s.v.src = j.url;
      s.v.play().catch(function () {});
    });
    if (!silent) $('.sp-drawer', root).hidden = true;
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
    if (!o.settings || !o.settings.autoNext) { act('next'); return; }
    var n = 8, box = $('.sp-next', root);
    box.hidden = false;
    $('[data-a=next]', box).textContent = t('next_ep'); $('[data-a=cancelnext]', box).textContent = t('cancel');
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
    var e = o.episodes[o.epIndex];
    o.id = e.id; o.x = e.x; o.sub = t('season') + ' ' + e.se + ' · ' + t('episode') + ' ' + e.e; o.startAt = 0;
    retries = 0; chrome(); start();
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
    else if (a === 'pip') { if (document.pictureInPictureElement) document.exitPictureInPicture(); else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(function () {}); }
    else if (a === 'menu' || a === 'cc') menu(a);
    else if (a === 'chlist') drawer();
    else if (a === 'mv') multiView();
    else if (a === 'next') nextEp();
    else if (a === 'cancelnext') { clearInterval(nextT); $('.sp-next', root).hidden = true; }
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
      if (mv) { mvClose(); return; }
      close(); return;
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
      digitBuf += k; osd(digitBuf); clearTimeout(digitT);
      digitT = setTimeout(function () {
        var want = Number(digitBuf); digitBuf = '';
        var idx = -1; o.list.forEach(function (c, i) { if (idx < 0 && Number(c.no) === want) idx = i; });
        if (idx < 0 && want >= 1 && want <= o.list.length) idx = want - 1;
        if (idx >= 0) toChannel(idx);
      }, 1100);
    }
    else if (k === 'c' && live) drawer();
    else if (k === 'n') act('next');
  }

  function openP(opts) {
    if (!root) build();
    if (open) close(true);
    o = opts; open = true; retries = 0; lastSave = 0;
    if (o.type === 'live' && o.list && o.index == null) o.index = 0;
    root.setAttribute('data-fit', localStorage.getItem('shoof:fit') || 'contain');
    root.classList.add('on'); root.classList.remove('paused');
    document.documentElement.classList.add('sp-open');
    $('.sp-menu', root).hidden = true; $('.sp-drawer', root).hidden = true; $('.sp-next', root).hidden = true;
    chrome();
    v.playbackRate = 1;
    start();
    wake();
    if (o.type === 'live' && o.onLive && o.list) o.onLive(o.list[o.index]);
    history.pushState({ sp: 1 }, '');
  }
  function close(silent) {
    if (!open) return;
    save(true);
    open = false;
    if (mv) { mv.slots.forEach(function (s) { if (s.hls) s.hls.destroy(); s.v.removeAttribute('src'); }); mv = null; $('.sp-mv', root).hidden = true; root.classList.remove('mv-on'); }
    destroyHls(); v.pause(); v.removeAttribute('src'); try { v.load(); } catch (e) {}
    clearInterval(nextT);
    root.classList.remove('on');
    document.documentElement.classList.remove('sp-open');
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    if (!silent && history.state && history.state.sp) history.back();
  }
  window.addEventListener('popstate', function () { if (open) close(true); });

  window.ShoofPlayer = { open: openP, close: close, isOpen: function () { return open; } };
})();
