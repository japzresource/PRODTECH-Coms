// Shows LYVN load problems directly on the page, no devtools needed. Classic script, loaded BEFORE lyvn-monitor.js.
(function () {
  var box = document.createElement('div');
  box.id = 'lyvn-debug';
  box.style.cssText = 'display:none;position:fixed;left:8px;right:8px;bottom:8px;z-index:99999;background:#1a0000;color:#ffb3b3;border:2px solid #ff4444;font:12px/1.4 monospace;padding:10px;max-height:40vh;overflow:auto;white-space:pre-wrap';
  document.addEventListener('DOMContentLoaded', function () { document.body.appendChild(box); });
  function show(msg) { box.style.display = 'block'; box.textContent += msg + '\n\n'; }
  window.addEventListener('error', function (e) {
    if (e.filename && /lyvn/i.test(e.filename)) show('LYVN ERROR: ' + e.message + '\nFile: ' + e.filename + ':' + e.lineno + ':' + e.colno);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason; show('LYVN PROMISE ERROR: ' + (r && r.stack ? r.stack : r));
  });
  window.addEventListener('load', function () {
    setTimeout(function () {
      var root = document.getElementById('lyvn-root'), tab = document.getElementById('lyTab'), mbh = document.querySelector('#monv .mbh');
      var lines = [];
      if (!root) lines.push('MISSING: #lyvn-root div is not on the page.');
      if (!mbh) lines.push('MISSING: .mbh (Monitor Board header) not found — WALL button has nowhere to attach.');
      if (root && !tab) lines.push('lyvn-root exists, but the WALL button (#lyTab) was never created. The module likely threw an error before reaching that point, or failed to load (check Network tab / file name case).');
      if (lines.length) show('LYVN DIAGNOSIS:\n' + lines.join('\n'));
      else if (tab) show('LYVN OK: WALL button was created successfully. If you still do not see it, open Monitor Board and look right next to "MONITOR BOARD".');
    }, 2500);
  });
})();
