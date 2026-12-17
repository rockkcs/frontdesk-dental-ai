// Patient chat page. Plain JavaScript, no framework.
// Tester hooks stay as they were: #chat-input, #chat-send, and every bot reply is a .bot-msg
// whose text is the answer. Avatars, times and buttons sit OUTSIDE the .bot-msg bubble.
(function () {
  var log = document.getElementById('chat-log');
  var historyBox = document.getElementById('history');
  var form = document.getElementById('chat-form');
  var input = document.getElementById('chat-input');
  var params = new URLSearchParams(window.location.search);
  // India is the default version; /dubai is the Dubai clinic. Each keeps its own chat.
  var region = /^\/dubai(\/|$)/.test(window.location.pathname) || params.get('region') === 'dubai' ? 'dubai' : 'india';
  var patientKey = region === 'dubai' ? 'fd_patient_dubai' : 'fd_patient';
  Array.prototype.forEach.call(document.querySelectorAll('[data-region-link]'), function (a) {
    if (a.getAttribute('data-region-link') === region) a.setAttribute('aria-current', 'page');
  });

  // ---- who is this patient? A random id kept in the browser. No login. ----
  function makeId() { return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
  var patient = params.get('patient');
  if (!patient) {
    try { patient = window.localStorage.getItem(patientKey); } catch (e) { patient = null; }
    if (!patient) {
      patient = makeId();
      try { window.localStorage.setItem(patientKey, patient); } catch (e) { /* stays in memory */ }
    }
  }

  var lastId = 0;            // newest message id we have seen
  var myTickets = {};        // tickets made in this page view
  var shown = {};            // message ids already on screen
  var busy = false;
  var waiting = [];          // questions typed while the bot was still answering
  var clinic = {};           // clinic details, for the avatar and the call buttons
  var initials = 'FD';

  // ---------- building messages ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function timeText(when) {
    var d = when ? new Date(when) : new Date();
    try { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; }
  }
  function avatar(staff) {
    var a = el('div', 'avatar' + (staff ? ' avatar-staff' : ''), staff ? 'ST' : initials);
    a.setAttribute('aria-hidden', 'true');
    return a;
  }
  function scrollDown() { log.scrollTop = log.scrollHeight; window.scrollTo(0, document.body.scrollHeight); }

  // A patient message: bubble on the right, time underneath.
  function userRow(text, when) {
    var row = el('div', 'row row-user');
    var col = el('div', 'col');
    col.appendChild(el('div', 'msg user-msg', text));
    col.appendChild(el('small', 'meta', timeText(when) + ' ✓✓'));
    row.appendChild(col);
    return row;
  }
  // A bot (or staff) message: avatar on the left, bubble, time underneath. Returns { row, bubble, col }.
  function botRow(text, when, opts) {
    opts = opts || {};
    var row = el('div', 'row row-bot');
    row.appendChild(avatar(opts.staff));
    var col = el('div', 'col');
    var b = el('div', 'msg bot-msg' + (opts.staff ? ' staff-msg' : '') + (opts.extra ? ' ' + opts.extra : ''));
    if (opts.staff) {
      b.appendChild(el('small', 'who', 'Clinic staff'));
      b.appendChild(document.createTextNode(' '));
    }
    b.appendChild(document.createTextNode(text));
    col.appendChild(b);
    col.appendChild(el('small', 'meta', timeText(when)));
    row.appendChild(col);
    return { row: row, bubble: b, col: col };
  }

  function addStaff(m, where) {
    if (shown[m.id]) return;
    shown[m.id] = true;
    var r = botRow(m.text, m.created_at, { staff: true });
    r.bubble.setAttribute('data-ticket-ref', m.ticket_id);
    where.appendChild(r.row);
  }

  // Buttons under a reply: the offered times, or a call button for an emergency.
  function actions(col, items) {
    var box = el('div', 'msg-actions');
    items.forEach(function (it) { box.appendChild(it); });
    col.insertBefore(box, col.lastChild);
    return box;
  }
  function slotButtons(col, slots) {
    var btns = slots.map(function (t, i) {
      var b = el('button', 'slot-btn', t);
      b.type = 'button';
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(b.parentNode.querySelectorAll('.slot-btn'), function (x) { x.disabled = true; });
        b.classList.add('picked');
        ask(String(i + 1), t);
      });
      return b;
    });
    actions(col, btns);
  }
  function callButton(col, number, label) {
    var href = window.FDPhone && window.FDPhone.tel(number, region);
    if (!href) return;
    var a = el('a', 'call-btn', label);
    a.href = href;
    actions(col, [a]);
  }

  // ---------- asking ----------
  // shownAs: what to show in the patient bubble (a tapped time shows "6:00 pm" while "2" is sent).
  function ask(q, shownAs) {
    q = String(q || '').trim();
    if (!q) return;
    // Never drop a message: if the bot is still answering, ask this one right after.
    if (busy) { waiting.push([q, shownAs]); return; }
    busy = true;
    log.appendChild(userRow(shownAs || q));
    var typing = el('div', 'row row-bot typing-row');
    typing.appendChild(avatar());
    var dots = el('div', 'msg typing');
    dots.setAttribute('aria-label', 'The clinic is typing');
    dots.appendChild(el('span')); dots.appendChild(el('span')); dots.appendChild(el('span'));
    typing.appendChild(dots);
    log.appendChild(typing);
    scrollDown();

    fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: q, patient: patient, region: region }) })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        typing.remove();
        if (d && d.silent) return; // the chat already said goodbye
        if (!d || !d.reply) throw new Error((d && d.error) || 'No reply');
        var extra = d.kind === 'booking_confirmed' || /^Your appointment is confirmed\./.test(d.reply) ? 'confirm-card' : d.status === 'urgent' ? 'urgent-card' : '';
        var r = botRow(d.reply, null, { extra: extra });
        r.bubble.setAttribute('data-status', d.status || '');
        if (d.ticket_id) { r.bubble.setAttribute('data-ticket-ref', d.ticket_id); myTickets[d.ticket_id] = true; }
        if (d.label) {
          r.bubble.appendChild(document.createTextNode(' '));
          r.bubble.appendChild(el('small', 'source-label', d.label));
        }
        log.appendChild(r.row);
        if (d.slots && d.slots.length) slotButtons(r.col, d.slots);
        if (d.status === 'urgent') {
          var em = clinic.emergency_phone || clinic.emergency || clinic.phone;
          if (em) callButton(r.col, em, 'Call ' + em);
        }
        if (d.last_message_id) lastId = Math.max(lastId, Number(d.last_message_id));
      })
      .catch(function () {
        typing.remove();
        var r = botRow('Sorry, something went wrong on our side. Please try again, or call the clinic.', null, { extra: 'error-msg' });
        r.bubble.classList.remove('bot-msg');
        log.appendChild(r.row);
      })
      .then(function () {
        busy = false;
        scrollDown();
        if (!historyLoaded) loadHistory();
        if (waiting.length) { var next = waiting.shift(); ask(next[0], next[1]); }
      });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var q = input.value;
    input.value = '';
    ask(q);
    input.focus();
  });

  document.getElementById('quick-replies').addEventListener('click', function (e) {
    var b = e.target.closest('.quick-reply');
    if (b) ask(b.getAttribute('data-q'));
  });

  // ---- earlier messages go at the top, so the newest answer is always the last bot message ----
  var historyLoaded = false;
  function loadHistory() {
    historyLoaded = true;
    return fetch('/api/messages?patient=' + encodeURIComponent(patient) + '&after=0')
      .then(function (r) { return r.json(); })
      .then(function (d) {
        (d.messages || []).forEach(function (m) {
          lastId = Math.max(lastId, Number(m.id));
          if (myTickets[m.ticket_id] && m.sender !== 'staff') return; // already on screen
          if (m.sender === 'staff') {
            // a staff reply to a question asked in this page view belongs under it
            addStaff(m, myTickets[m.ticket_id] ? log : historyBox);
          } else if (!shown[m.id]) {
            shown[m.id] = true;
            if (m.sender === 'patient') historyBox.appendChild(userRow(m.text, m.created_at));
            else {
              var confirmed = /^Your appointment is confirmed\./.test(m.text);
              historyBox.appendChild(botRow(m.text, m.created_at, { extra: confirmed ? 'confirm-card' : '' }).row);
            }
          }
        });
      })
      .catch(function () { /* history is a nice-to-have */ });
  }

  // ---- staff replies: check every 3 seconds ----
  function poll() {
    if (!historyLoaded) return;
    fetch('/api/messages?patient=' + encodeURIComponent(patient) + '&after=' + lastId)
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var added = false;
        (d.messages || []).forEach(function (m) {
          lastId = Math.max(lastId, Number(m.id));
          if (m.sender === 'staff' && !shown[m.id]) { addStaff(m, log); added = true; }
        });
        if (added) scrollDown();
      })
      .catch(function () { /* try again next time */ });
  }
  setInterval(poll, 3000);

  // ---- clinic name, initials and the call / WhatsApp buttons in the header ----
  function initialsOf(name) {
    var words = String(name || '').replace(/[^A-Za-z\s]/g, ' ').split(/\s+/).filter(function (w) { return w && !/^(dental|clinic|the|of|and|dubai)$/i.test(w); });
    var s = words.slice(0, 2).map(function (w) { return w.charAt(0).toUpperCase(); }).join('');
    return s || 'FD';
  }
  // Wake the answering server as soon as the page opens, so the first reply is quick.
  fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ warm: true, patient: patient, region: region }) }).catch(function () {});
  fetch('/api/clinic?region=' + region).then(function (r) { return r.json(); }).then(function (d) {
    clinic = (d && d.data && d.data.clinic) || {};
    if (clinic.name) { document.getElementById('clinic-name').textContent = clinic.name; document.title = clinic.name + ' | Front Desk'; }
    initials = initialsOf(clinic.name);
    document.getElementById('clinic-avatar').textContent = initials;
    Array.prototype.forEach.call(document.querySelectorAll('.avatar:not(.avatar-staff)'), function (a) { a.textContent = initials; });
    var call = document.getElementById('call-clinic');
    var wa = document.getElementById('whatsapp-clinic');
    var tel = window.FDPhone && clinic.phone ? window.FDPhone.tel(clinic.phone, region) : '';
    var w = window.FDPhone && (clinic.whatsapp || clinic.phone) ? window.FDPhone.wa(clinic.whatsapp || clinic.phone, region) : '';
    if (tel) { call.href = tel; call.hidden = false; call.setAttribute('aria-label', 'Call ' + clinic.phone); }
    if (w) { wa.href = w; wa.hidden = false; }
  }).catch(function () {});

  // ---- light and dark ----
  var toggle = document.getElementById('theme-toggle');
  function currentTheme() {
    var set = document.documentElement.getAttribute('data-theme');
    if (set) return set;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function paintToggle() { toggle.textContent = currentTheme() === 'dark' ? 'Light' : 'Dark'; }
  try { var saved = window.localStorage.getItem('fd_theme'); if (saved) document.documentElement.setAttribute('data-theme', saved); } catch (e) {}
  paintToggle();
  toggle.addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { window.localStorage.setItem('fd_theme', next); } catch (e) {}
    paintToggle();
  });

  // ---- Reset demo: start again as a brand-new patient with an empty chat ----
  if (window.setupDemoReset) {
    window.setupDemoReset(region, function () {
      patient = makeId();
      try { window.localStorage.setItem(patientKey, patient); } catch (e) {}
      lastId = 0; myTickets = {}; shown = {}; waiting = [];
      historyBox.textContent = '';
      Array.prototype.slice.call(log.querySelectorAll('.row')).forEach(function (m) { m.remove(); });
      if (params.get('patient') || params.get('q')) window.history.replaceState(null, '', window.location.pathname);
    });
  }

  // ---- ?q=<question> asks once when the page opens ----
  var q = params.get('q');
  if (q && q.trim()) ask(q);
  else loadHistory();
})();
