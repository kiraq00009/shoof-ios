/* Feed the relay's fragmented MP4 through MSE. A progressive <video src>
   treats empty_moov's zero duration as EOF before the first fragment arrives. */
(function () {
  'use strict';
  function join(a, b) {
    var c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c;
  }
  function size(b, i) { return new DataView(b.buffer, b.byteOffset + i, 4).getUint32(0); }
  function tag(b, i) { return String.fromCharCode.apply(null, b.subarray(i, i + 4)); }
  function config(b, name) {
    for (var i = 4; i + 4 <= b.length; i++) {
      if (tag(b, i) === name) {
        var n = size(b, i - 4);
        if (n >= 8 && i - 4 + n <= b.length) return b.subarray(i + 4, i - 4 + n);
      }
    }
    return null;
  }
  function mime(b, audio) {
    var codecs = [], avc = config(b, 'avcC'), hevc = config(b, 'hvcC');
    if (avc) codecs.push('avc1.' + Array.prototype.map.call(avc.subarray(1, 4), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''));
    else if (hevc) {
      var flags = new DataView(hevc.buffer, hevc.byteOffset + 2, 4).getUint32(0), reversed = 0;
      for (var k = 0; k < 32; k++) { reversed = (reversed * 2 + (flags & 1)) >>> 0; flags >>>= 1; }
      var cs = Array.prototype.slice.call(hevc.subarray(6, 12));
      while (cs.length && cs[cs.length - 1] === 0) cs.pop();
      codecs.push('hvc1.' + ['', 'A', 'B', 'C'][hevc[1] >> 6] + (hevc[1] & 31) + '.' + reversed.toString(16) + '.' + (hevc[1] & 32 ? 'H' : 'L') + hevc[12] + cs.map(function (x) { return '.' + x.toString(16); }).join(''));
    }
    if (audio) {
      var es = config(b, 'esds'), objectType = 2;
      if (es) for (var i = 4; i < es.length - 2; i++) {
        if (es[i] !== 5) continue;
        var j = i + 1, len = 0, octet;
        do { octet = es[j++]; len = len * 128 + (octet & 127); } while ((octet & 128) && j < i + 5);
        if (len >= 2 && j + len <= es.length) { objectType = es[j] >> 3; break; }
      }
      codecs.push('mp4a.40.' + objectType);
    }
    return 'video/mp4; codecs="' + codecs.join(',') + '"';
  }
  window.ShoofRemux = function (video, url, opts) {
    var ms = new MediaSource(), blob = URL.createObjectURL(ms), abort = new AbortController();
    var stopped = false, reader, pendingWake;
    function stop() {
      if (stopped) return;
      stopped = true; abort.abort();
      if (reader) reader.cancel().catch(function () {});
      if (pendingWake) pendingWake();
      URL.revokeObjectURL(blob);
    }
    function delay() {
      return new Promise(function (ok) {
        var timer = setTimeout(done, 250);
        function done() { clearTimeout(timer); pendingWake = null; ok(); }
        pendingWake = done;
      });
    }
    function update(sb, fn) {
      return new Promise(function (ok, fail) {
        function clean() { sb.removeEventListener('updateend', end); sb.removeEventListener('error', error); abort.signal.removeEventListener('abort', error); }
        function end() { clean(); ok(); }
        function error() { clean(); fail(new Error(stopped ? 'aborted' : 'media_append')); }
        sb.addEventListener('updateend', end); sb.addEventListener('error', error); abort.signal.addEventListener('abort', error);
        try { fn(); } catch (e) { clean(); fail(e); }
      });
    }
    ms.addEventListener('sourceopen', async function () {
      if (stopped) return;
      try {
        var response = await fetch(url, { signal: abort.signal });
        if (!response.ok) throw Object.assign(new Error('relay_http'), { status: response.status });
        reader = response.body.getReader();
        var init = new Uint8Array(0), sb = null;
        while (!stopped) {
          // Bound both downloaded data and decoder memory during long films / pause.
          while (!stopped && sb && sb.buffered.length && sb.buffered.end(sb.buffered.length - 1) - video.currentTime > 40) await delay();
          if (stopped) return;
          var part = await reader.read();
          if (part.done) break;
          var chunk = part.value;
          if (!sb) {
            init = join(init, chunk);
            if (init.length > 4 * 1024 * 1024) throw new Error('media_init');
            var found = false;
            for (var i = 0; i + 8 <= init.length;) {
              var n = size(init, i);
              if (n < 8) throw new Error('media_init');
              if (i + n > init.length) break;
              if (tag(init, i + 4) === 'moov') { found = true; break; }
              i += n;
            }
            if (!found) continue;
            var type = mime(init.subarray(i, i + n), opts.audio);
            if (!MediaSource.isTypeSupported(type)) throw new Error('media_codec');
            sb = ms.addSourceBuffer(type);
            if (opts.duration > 0) ms.duration = opts.duration;
            chunk = init; init = null;
          }
          if (video.currentTime > 65 && sb.buffered.length && sb.buffered.start(0) < video.currentTime - 60) {
            await update(sb, function () { sb.remove(0, video.currentTime - 30); });
          }
          await update(sb, function () { sb.appendBuffer(chunk); });
        }
        if (!stopped) {
          if (!sb || !sb.buffered.length) throw new Error('relay_empty');
          if (ms.readyState === 'open') ms.endOfStream();
        }
      } catch (e) {
        if (stopped) return;
        stop(); opts.error(e, /^media_|QuotaExceededError|NotSupportedError/.test(e.message + ' ' + e.name));
      }
    }, { once: true });
    video.src = blob;
    return { stop: stop };
  };
})();
