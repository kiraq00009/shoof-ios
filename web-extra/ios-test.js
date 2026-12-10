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
        location.hash = '#/home'; location.reload();
      });
  } else if (step === '1') {
    sessionStorage.setItem('shoof:test', '2');
    setTimeout(function () {
      var h = document.querySelector('#meta h1');
      log('home hero=' + (h && h.textContent) + ' cards=' + document.querySelectorAll('#shelves .pc, #shelves .chc').length);
    }, 12000);
    setTimeout(function () {
      log('playing 118');
      window.ShoofNative.play(JSON.stringify({ type: 'live', id: '118', title: 'Test 118', list: [{ id: '118', n: 'Multi 118' }, { id: '101', n: 'Demo 101' }], index: 0 }));
    }, 22000);
  }
})();
