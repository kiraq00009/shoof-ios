/* Cloud-simulator self-test only (launched with -shoofTest 1): checks the shoof:// plumbing,
   adds the fake server's test account, opens home, then plays the multi-track test channel. */
(function () {
  var log = function (m) { try { window.webkit.messageHandlers.shoof.postMessage({ cmd: 'log', m: 'TEST ' + m }); } catch (e) {} };
  var step = sessionStorage.getItem('shoof:test') || '0';
  log('step ' + step + ' secure=' + window.isSecureContext + ' hash=' + location.hash + ' engine=' + !!window.__shoofEngine);
  if (step === '0') {
    sessionStorage.setItem('shoof:test', '1');
    fetch('/_net/' + ShoofEngine.b64u('http://127.0.0.1:4901/player_api.php?username=tester&password=test123'))
      .then(function (r) { log('net status=' + r.headers.get('X-Up-Status')); return r.text(); })
      .then(function (t) { log('net body=' + t.slice(0, 60)); })
      .catch(function (e) { log('net FAIL ' + e); })
      .then(function () { return fetch('/_store/selftest', { method: 'POST', body: 'hello-' + Date.now() }); })
      .then(function () { return fetch('/_store/selftest'); })
      .then(function (r) { return r.text(); })
      .then(function (t) { log('store=' + t); })
      .catch(function (e) { log('store FAIL ' + e); })
      .then(function () {
        localStorage.setItem('shoof:pls', JSON.stringify([{ id: 'ptest', kind: 'xtream', name: 'Mock', host: 'http://127.0.0.1:4901', user: 'tester', pass: 'test123', alts: [] }]));
        localStorage.setItem('shoof:cur', JSON.stringify('ptest'));
        localStorage.setItem('shoof:lang', 'ar');   // Arabic UI: the player should pick the Arabic subtitles by itself
        location.hash = '#/home'; location.reload();
      });
  } else if (step === '1') {
    sessionStorage.setItem('shoof:test', '2');
    setTimeout(function () {
      var h = document.querySelector('#meta h1');
      log('home hero=' + (h && h.textContent) + ' cards=' + document.querySelectorAll('#shelves .pc, #shelves .chc').length);
      // saved accounts must be in the Keychain, not in the page (no password shown: only counts)
      fetch('/_kc/pls').then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
        var n = -1; try { n = JSON.parse(t).length; } catch (e) {}
        log('vault keychain=' + n + ' pageCopy=' + (localStorage.getItem('shoof:pls') ? 'YES' : 'no'));
      });
    }, 12000);
    setTimeout(function () {
      log('playing mkv episode 9021 (2 audio eng/ara + subs ara/eng) from 22s');
      window.ShoofNative.play(JSON.stringify({ type: 'ep', id: '9021', x: 'mkv', title: 'Lighthouse', sub: 'S1 E2', startAt: 22, testSub: true, episodes: [{ id: '9020', x: 'mp4', t: 'E1', se: 1, e: 1 }, { id: '9021', x: 'mkv', t: 'E2', se: 1, e: 2 }], epIndex: 1,
        /* then: four live channels in multi-view (the player opens it by itself in this test) */
        testNext: { type: 'live', id: '100', title: 'Live', index: 0, account: { max: 4 }, testMV: true, testChno: 12, list: [{ id: '100', n: 'Ch 100' }, { id: '101', n: 'Ch 101' }, { id: '102', n: 'Ch 102' }, { id: '103', n: 'Ch 103' }] } }));
    }, 22000);
  }
})();
