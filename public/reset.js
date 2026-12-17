// "Reset demo" button: tap once, then tap again within 4 seconds to clear this clinic's demo data.
// No browser pop-up is used, so nothing blocks the page.
function setupDemoReset(region, onDone) {
  var btn = document.getElementById('demo-reset');
  if (!btn) return;
  var armed = null;
  function disarm() { armed = null; btn.textContent = 'Reset demo'; btn.classList.remove('armed'); }
  btn.addEventListener('click', function () {
    if (!armed) {
      btn.textContent = 'Tap again to reset';
      btn.classList.add('armed');
      armed = setTimeout(disarm, 4000);
      return;
    }
    clearTimeout(armed);
    btn.disabled = true;
    btn.textContent = 'Resetting…';
    fetch('/api/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ region: region }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.error) throw new Error(d.error);
        btn.textContent = 'Done';
        onDone();
      })
      .catch(function () { btn.textContent = 'Could not reset'; })
      .then(function () { setTimeout(function () { btn.disabled = false; disarm(); }, 1500); });
  });
}
