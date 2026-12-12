/* Shoof iPhone, native screens: what the player reports goes back to Swift (the screens keep it). */
(function () {
  var wk = window.webkit && window.webkit.messageHandlers;
  if (!wk || !wk.shoof) return;
  var post = function (o) { try { wk.shoof.postMessage(o); } catch (e) {} };
  window.__shoofProgress = function (k, t, d) { post({ cmd: 'progress', k: k, t: t, d: d }); };
  window.__shoofLive = function (k) { post({ cmd: 'live', k: k }); };
  window.__shoofIntro = function (sec) { post({ cmd: 'intro', sec: sec }); };
  window.__shoofKids = function (sec, over) { post({ cmd: 'kids', sec: sec, over: over }); };
  post({ cmd: 'log', m: 'engine page ready' });
})();
