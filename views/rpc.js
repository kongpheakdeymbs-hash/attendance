// Same calling style as Google Apps Script: google.script.run.withSuccessHandler(f).withFailureHandler(g).fn(args...)
(function () {
  function runner() {
    var h = {};
    var p = new Proxy({}, {
      get: function (_, k) {
        if (k === 'withSuccessHandler') return function (f) { h.s = f; return p; };
        if (k === 'withFailureHandler') return function (f) { h.f = f; return p; };
        return function () {
          var args = Array.prototype.slice.call(arguments);
          fetch('/api/' + encodeURIComponent(k), {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ args: args })
          }).then(function (r) { return r.json().catch(function () { return { error: 'Server error (' + r.status + ')' }; }); })
            .then(function (j) {
              if (j.error) { if (h.f) h.f({ message: j.error }); }
              else if (h.s) h.s(j.result);
            })
            .catch(function (e) { if (h.f) h.f({ message: 'Network error – check the connection / បញ្ហាអ៊ីនធឺណិត' }); });
        };
      }
    });
    return p;
  }
  window.google = { script: { get run() { return runner(); } } };
})();
