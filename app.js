/* Mr. Pediker – menu, rezervace, cookie lišta */
(function () {
  'use strict';
  var PHONE = '+420737307321';
  var EMAIL = 'mrpediker@seznam.cz';

  /* ---------- Menu ---------- */
  var menuBtn = document.querySelector('.menu-btn');
  var nav = document.getElementById('nav');
  if (menuBtn && nav) {
    var setMenu = function (open) {
      nav.classList.toggle('open', open);
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      menuBtn.setAttribute('aria-label', open ? 'Zavřít menu' : 'Otevřít menu');
      document.body.style.overflow = open ? 'hidden' : '';
    };
    menuBtn.addEventListener('click', function () { setMenu(!nav.classList.contains('open')); });
    nav.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
  }

  /* ---------- Cookie lišta ---------- */
  var KEY = 'mp_cookie_consent';
  var store = {
    get: function () { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } },
    set: function (v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {} }
  };
  function applyConsent(c) {
    // Místo pro budoucí analytiku / marketing – načítat jen když c.analytics / c.marketing === true.
    document.documentElement.dataset.analytics = c && c.analytics ? '1' : '0';
    if (c && c.marketing) loadMap();
  }
  function loadMap() {
    var m = document.getElementById('map');
    if (!m || m.querySelector('iframe')) return;
    var f = document.createElement('iframe');
    f.src = m.getAttribute('data-src'); f.loading = 'lazy'; f.title = 'Mapa – Pospíšilova 311/10, Hradec Králové';
    f.referrerPolicy = 'no-referrer-when-downgrade'; f.allowFullscreen = true;
    m.appendChild(f);
  }
  var mapBtn = document.getElementById('map-load');
  if (mapBtn) mapBtn.addEventListener('click', loadMap);
  function cookieBar(showPrefs) {
    var old = document.querySelector('.cookie'); if (old) old.remove();
    var c = store.get() || { analytics: false, marketing: false };
    var el = document.createElement('div');
    el.className = 'cookie' + (showPrefs ? ' show-prefs' : '');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-labelledby', 'ck-t');
    el.innerHTML = '<div class="in"><div>' +
      '<h2 id="ck-t">Cookies</h2>' +
      '<p>Používám jen nezbytné technické úložiště. Analytické a marketingové cookies zapnu jedině s vaším souhlasem. <a href="cookies">Více informací</a></p></div>' +
      '<div class="prefs">' +
      '<label><input type="checkbox" checked disabled> <span><b>Nezbytné</b> – vždy aktivní, nutné pro fungování webu.</span></label>' +
      '<label><input type="checkbox" id="ck-a"' + (c.analytics ? ' checked' : '') + '> <span><b>Analytické</b> – anonymní statistika návštěvnosti.</span></label>' +
      '<label><input type="checkbox" id="ck-m"' + (c.marketing ? ' checked' : '') + '> <span><b>Marketingové a externí obsah</b> – mapa Google, měření reklam na sociálních sítích.</span></label>' +
      '</div>' +
      '<div class="acts">' +
      '<button type="button" class="btn btn-line" data-a="none">Jen nezbytné</button>' +
      '<button type="button" class="btn btn-red" data-a="all">Přijmout vše</button>' +
      '<button type="button" class="btn btn-line wide" data-a="prefs">' + (showPrefs ? 'Uložit výběr' : 'Nastavení') + '</button>' +
      '</div></div>';
    document.body.appendChild(el);
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var a = b.getAttribute('data-a'), v;
      if (a === 'all') v = { analytics: true, marketing: true };
      else if (a === 'none') v = { analytics: false, marketing: false };
      else if (a === 'prefs') {
        if (!el.classList.contains('show-prefs')) { el.classList.add('show-prefs'); b.textContent = 'Uložit výběr'; return; }
        v = { analytics: el.querySelector('#ck-a').checked, marketing: el.querySelector('#ck-m').checked };
      } else return;
      v.date = new Date().toISOString();
      store.set(v); applyConsent(v); el.remove();
    });
  }
  var saved = store.get();
  var expired = saved && saved.date && (Date.now() - new Date(saved.date).getTime() > 365 * 864e5);
  if (!saved || expired) cookieBar(false); else applyConsent(saved);
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-cookie-settings]')) { e.preventDefault(); cookieBar(true); }
  });

  /* ---------- Rezervace ---------- */
  var form = document.getElementById('bk');
  if (!form) return;

  var SERVICES = [
    { id: 'mokra', name: 'Mokrá pedikúra', time: '50–70 min', price: '690 Kč', dur: 80 },
    { id: 'pristrojova', name: 'Přístrojová pedikúra', time: '50–70 min', price: '790 Kč', dur: 80 },
    { id: 'kombinovana', name: 'Kombinovaná pedikúra', time: '50–70 min', price: '890 Kč', dur: 80 },
    { id: 'spa', name: 'SPA pedikúra', time: '60–70 min', price: '1 290 Kč', dur: 80 },
    { id: 'rovnatko', name: 'Aplikace nehtového rovnátka', time: '20–40 min', price: '650 Kč', dur: 30 },
    { id: 'nehty', name: 'Stříhání a zapilování nehtů', time: '', price: '250 Kč', dur: 20 },
    { id: 'zarostly', name: 'Ošetření zarostlého nehtu', time: '', price: '250 Kč', dur: 20 },
    { id: 'masaz', name: 'Masáž nohou', time: '15–20 min', price: '290 Kč', dur: 20 }
  ];
  // Nabízené časy – upravte podle skutečné pracovní doby.
  var TIMES = ['8:00', '9:30', '11:00', '12:30', '14:00', '15:30', '17:00', '18:30'];
  var DAYS_AHEAD = 28;
  var DN = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];
  var MN = ['ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince'];

  var state = { step: 1, service: null, day: null, time: null };
  var $ = function (s) { return form.querySelector(s); };
  var err = $('#bk-err');

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function press(list, el) { list.forEach(function (b) { b.setAttribute('aria-pressed', b === el ? 'true' : 'false'); }); }

  // Služby
  var svcBox = $('#bk-services');
  SERVICES.forEach(function (s) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'opt'; b.setAttribute('aria-pressed', 'false'); b.dataset.id = s.id;
    b.innerHTML = '<span>' + esc(s.name) + (s.time ? '<small>' + esc(s.time) + '</small>' : '') + '</span><b>' + esc(s.price) + '</b>';
    b.addEventListener('click', function () { state.service = s; if (avail) { drawDays(); drawTimes(); } press(svcBox.querySelectorAll('.opt').length ? [].slice.call(svcBox.querySelectorAll('.opt')) : [], b); err.textContent = ''; setTimeout(function () { go(2); }, 160); });
    svcBox.appendChild(b);
  });

  // Dny
  var dayBox = $('#bk-days');
  var today = new Date(); today.setHours(0, 0, 0, 0);
  for (var i = 1; i <= DAYS_AHEAD; i++) {
    var d = new Date(today); d.setDate(today.getDate() + i);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'day'; b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', DN[d.getDay()] + ' ' + d.getDate() + '. ' + MN[d.getMonth()]);
    b.innerHTML = '<span>' + DN[d.getDay()] + '</span><b>' + d.getDate() + '.</b><span>' + (d.getMonth() + 1) + '.</span>';
    (function (date, btn) {
      btn.addEventListener('click', function () { state.day = date; press([].slice.call(dayBox.children), btn); err.textContent = ''; });
    })(d, b);
    dayBox.appendChild(b);
  }
  // Časy
  var timeBox = $('#bk-times');
  TIMES.forEach(function (t) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'time'; b.textContent = t; b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', function () { state.time = t; press([].slice.call(timeBox.children), b); err.textContent = ''; setTimeout(function () { if (state.step === 2 && state.time === t && !validate(2)) go(3); }, 220); });
    timeBox.appendChild(b);
  });

  /* --- Online volné termíny ze Supabase --- */
  var CLOUD = !!(window.MPDB && MPDB.enabled), avail = null;
  function isoD(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function m2(t) { var p = t.split(':'); return +p[0] * 60 + +p[1]; }
  function hm2(m) { return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); }
  function freeTimes(ds) {
    if (!avail) return TIMES;
    var sh = avail.shifts[ds]; if (!sh || !sh.is_on) return [];
    var dur = (state.service && state.service.dur) || 80, buf = avail.buffer, out = [], busy = avail.busy.filter(function (b) { return b.date === ds; });
    var start = m2(sh.t_from), end = m2(sh.t_to), cand = {};
    for (var t = start; t + dur <= end; t += 15) cand[t] = 1;
    /* hned po předchozím klientovi + přestávce, ať nepropadá čas mimo čtvrthodiny */
    busy.forEach(function (b) { var n = m2(b.time) + b.dur + buf; if (n >= start && n + dur <= end) cand[n] = 1; });
    /* pauza během dne: hned po ní lze začít */
    var bf = sh.b_from && sh.b_to ? m2(sh.b_from) : null, bt = bf != null ? m2(sh.b_to) : null;
    if (bf != null && bt + dur <= end) cand[bt] = 1;
    Object.keys(cand).map(Number).sort(function (x, y) { return x - y; }).forEach(function (t) {
      if (bf != null && t < bt && bf < t + dur) return;
      var clash = busy.some(function (b) { var s = m2(b.time); return t < s + b.dur + buf && s < t + dur + buf; });
      if (!clash) out.push(hm2(t));
    });
    return out;
  }
  function drawTimes() {
    var list = state.day ? freeTimes(isoD(state.day)) : (avail ? [] : TIMES);
    timeBox.innerHTML = '';
    if (avail && state.day && !list.length) { timeBox.innerHTML = '<p class="hint" style="grid-column:1/-1;margin:0">V tento den už není volno – zkuste jiný den.</p>'; return; }
    if (avail && !state.day) {
      var any = [].some.call(dayBox.children, function (x) { return !x.disabled; });
      timeBox.innerHTML = '<p class="hint" style="grid-column:1/-1;margin:0">' + (any ? 'Nejdřív vyberte den.' : 'V nejbližších týdnech už bohužel není volný termín. Zavolejte na <a href="tel:+420737307321">737 307 321</a> – zkusíme to domluvit.') + '</p>'; return;
    }
    list.forEach(function (t) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'time'; b.textContent = t; b.setAttribute('aria-pressed', state.time === t ? 'true' : 'false');
      b.addEventListener('click', function () { state.time = t; press([].slice.call(timeBox.children), b); err.textContent = ''; setTimeout(function () { if (state.step === 2 && state.time === t && !validate(2)) go(3); }, 220); });
      timeBox.appendChild(b);
    });
    if (state.time && list.indexOf(state.time) === -1) state.time = null;
  }
  function drawDays() {
    if (!avail) return;
    [].forEach.call(dayBox.children, function (b, i) {
      var ds = isoD(addD(i + 1)), sh = avail.shifts[ds], open = sh && sh.is_on && freeTimes(ds).length > 0;
      b.disabled = !open; b.style.opacity = open ? '' : '.35';
      if (!open && state.day && isoD(state.day) === ds) { state.day = null; b.setAttribute('aria-pressed', 'false'); }
    });
  }
  function addD(n) { var d = new Date(today); d.setDate(today.getDate() + n); return d; }
  function loadAvail() {
    var from = isoD(addD(1)), to = isoD(addD(DAYS_AHEAD));
    return Promise.all([MPDB.rpc('public_shifts', { d_from: from, d_to: to }, true).then(function (rows) { return rows.map(function (x) { return { date: x.shift_date, is_on: x.is_on, t_from: x.t_from, t_to: x.t_to, b_from: x.b_from, b_to: x.b_to }; }); })
        .catch(function () { return MPDB.selectPublic('shifts', 'select=*&date=gte.' + from + '&date=lte.' + to); }), MPDB.rpc('busy_slots', { d_from: from, d_to: to }, true), MPDB.rpc('public_settings', {}, true).catch(function () { return null; })])
      .then(function (r) {
        var shifts = {}; r[0].forEach(function (x) { shifts[x.date] = { is_on: x.is_on, t_from: x.t_from.slice(0, 5), t_to: x.t_to.slice(0, 5), b_from: x.b_from ? String(x.b_from).slice(0, 5) : null, b_to: x.b_to ? String(x.b_to).slice(0, 5) : null }; });
        if (!Object.keys(shifts).some(function (k) { return shifts[k].is_on; })) { // směny nevyplněné → klasická žádost přes SMS
          avail = null; form.classList.remove('online'); $('#bk-online').hidden = true; $('#bk-offline').hidden = false; drawTimes(); return;
        }
        var ps = r[2] || {};
        (ps.services || []).forEach(function (x) { SERVICES.forEach(function (sv) { if (x.name && x.dur && sv.name.toLowerCase() === String(x.name).toLowerCase()) sv.dur = +x.dur; }); });
        avail = { buffer: ps.buffer == null ? 15 : +ps.buffer, shifts: shifts, busy: (r[1] || []).map(function (b) { return { date: b.slot_date, time: String(b.slot_time).slice(0, 5), dur: b.slot_dur }; }) };
        form.classList.add('online');
        drawDays(); drawTimes();
        $('#bk-online').hidden = false; $('#bk-offline').hidden = true;
        form.querySelector('[data-step="2"] .hint').textContent = 'Zobrazuji jen volné termíny. Rezervace se uloží hned a potvrdím ji SMS.';
      }).catch(function () { /* databáze nedostupná → klasický režim */ });
  }
  if (CLOUD) loadAvail();
  dayBox.addEventListener('click', function () { if (avail) setTimeout(drawTimes, 0); });

  function fmtDay(d) { return DN[d.getDay()] + ' ' + d.getDate() + '. ' + MN[d.getMonth()] + ' ' + d.getFullYear(); }
  function val(id) { return ($('#' + id).value || '').trim(); }

  function validate(step) {
    if (step === 1 && !state.service) return 'Vyberte prosím ošetření.';
    if (step === 2 && !state.day) return 'Vyberte prosím den.';
    if (step === 2 && !state.time) return 'Vyberte prosím čas.';
    if (step === 3) {
      if (val('f-name').length < 3) { $('#f-name').focus(); return 'Vyplňte prosím jméno a příjmení.'; }
      if (val('f-tel').replace(/\D/g, '').length < 9) { $('#f-tel').focus(); return 'Zadejte prosím platné telefonní číslo.'; }
      var m = val('f-mail'); if (m && !/^\S+@\S+\.\S+$/.test(m)) { $('#f-mail').focus(); return 'E-mail nevypadá správně.'; }
    }
    if (step === 4 && (!$('#c-terms').checked || !$('#c-start').checked)) return 'Pro odeslání potvrďte prosím oba souhlasy.';
    return '';
  }

  function message() {
    var lines = [
      'Dobrý den, rezervace z webu Mr. Pediker:',
      'Ošetření: ' + state.service.name + ' (' + state.service.price + ')',
      'Termín: ' + fmtDay(state.day) + ' v ' + state.time,
      'Jméno: ' + val('f-name'),
      'Telefon: ' + val('f-tel')
    ];
    if (val('f-mail')) lines.push('E-mail: ' + val('f-mail'));
    if (val('f-note')) lines.push('Poznámka: ' + val('f-note'));
    lines.push('Souhlasím s obchodními podmínkami a žádám o poskytnutí služby ve zvoleném termínu.');
    return lines.join('\n');
  }

  function summary() {
    var rows = [['Ošetření', state.service.name + ' · ' + state.service.price], ['Termín', fmtDay(state.day) + ', ' + state.time], ['Jméno', val('f-name')], ['Telefon', val('f-tel')]];
    if (val('f-mail')) rows.push(['E-mail', val('f-mail')]);
    if (val('f-note')) rows.push(['Poznámka', val('f-note')]);
    $('#bk-sum').innerHTML = rows.map(function (r) { return '<dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('');
    var body = encodeURIComponent(message());
    var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    $('#send-sms').href = 'sms:' + PHONE + (ios ? '&' : '?') + 'body=' + body;
    $('#send-mail').href = 'mailto:' + EMAIL + '?subject=' + encodeURIComponent('Rezervace: ' + state.service.name + ' – ' + fmtDay(state.day) + ' ' + state.time) + '&body=' + body;
  }

  function go(step) {
    state.step = step;
    form.querySelectorAll('.bk-pane').forEach(function (p) { p.hidden = Number(p.dataset.step) !== step; });
    form.querySelectorAll('.bk-steps li').forEach(function (li, i) { li.classList.toggle('on', i < Math.min(step, 4)); });
    $('#bk-back').hidden = step === 1 || step === 5;
    $('#bk-next').hidden = step >= 4;
    $('.bk-nav').hidden = step === 5;
    if (step === 2 && avail) loadAvail();
    if (step === 4) summary();
    err.textContent = '';
    var top = form.getBoundingClientRect().top + window.scrollY - 80;
    if (Math.abs(window.scrollY - top) > 40) window.scrollTo({ top: top, behavior: 'smooth' });
  }

  $('#bk-next').addEventListener('click', function () {
    var e = validate(state.step); if (e) { err.textContent = e; return; }
    go(state.step + 1);
  });
  $('#bk-back').addEventListener('click', function () { go(state.step - 1); });
  var onlineBtn = $('#send-online');
  if (onlineBtn) onlineBtn.addEventListener('click', function () {
    var m = validate(4); if (m) { err.textContent = m; return; }
    onlineBtn.disabled = true; onlineBtn.textContent = 'Odesílám…';
    MPDB.rpc('book', { p_name: val('f-name'), p_tel: val('f-tel'), p_email: val('f-mail'), p_service: state.service.name,
      p_price: parseInt(state.service.price.replace(/\D/g, ''), 10) || 0, p_date: isoD(state.day), p_time: state.time, p_dur: state.service.dur || 60, p_note: val('f-note') }, true)
      .then(function () {
        avail.busy.push({ date: isoD(state.day), time: state.time, dur: state.service.dur || 60 });
        $('#bk-done-text').textContent = 'Rezervace na ' + fmtDay(state.day) + ' v ' + state.time + ' je uložená. Potvrdím ji SMS nebo telefonem co nejdřív.';
        go(5);
      })
      .catch(function (e) {
        var msg = e.message || 'Rezervaci se nepodařilo odeslat';
        if (/neordinuje|obsazen|Neplatné datum/.test(msg)) {
          state.time = null;
          loadAvail().then(function () { if (avail) { drawDays(); drawTimes(); } go(2); err.textContent = 'Tento čas už bohužel není volný. Vyberte prosím jiný – zobrazuji aktuální volné termíny.'; });
        } else { err.textContent = msg + '. Zkuste to znovu, nebo pošlete SMS.'; $('#bk-offline').hidden = false; }
      })
      .then(function () { onlineBtn.disabled = false; onlineBtn.textContent = 'Rezervovat termín'; });
  });

  ['#send-sms', '#send-mail'].forEach(function (id) {
    $(id).addEventListener('click', function (e) {
      var m = validate(4); if (m) { e.preventDefault(); err.textContent = m; return; }
      setTimeout(function () { go(5); }, 600);
    });
  });
  $('#bk-again').addEventListener('click', function () {
    state.service = state.day = state.time = null;
    form.reset();
    form.querySelectorAll('[aria-pressed]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    if (avail) { drawDays(); drawTimes(); }
    go(1);
  });
  form.addEventListener('submit', function (e) { e.preventDefault(); });

  // Tlačítka „Rezervovat“ u služeb předvyplní službu
  document.querySelectorAll('[data-service]').forEach(function (a) {
    a.addEventListener('click', function () {
      var btn = svcBox.querySelector('[data-id="' + a.dataset.service + '"]');
      if (btn) btn.click();
    });
  });
})();

/* ---------- Vánoční dárkový poukaz (popup, kroky jako rezervace) ---------- */
(function () {
  var modal = document.getElementById('vcm'), form = document.getElementById('vc'); if (!modal || !form) return;
  var $ = function (q) { return form.querySelector(q); };
  var SV = [['Mokrá pedikúra', 690], ['Přístrojová pedikúra', 790], ['Kombinovaná pedikúra', 890], ['SPA pedikúra', 1290], ['Masáž nohou', 290]];
  var st = { step: 1, kind: 'value', value: 0, service: null, delivery: null };
  var err = $('#vc-err'), lastFocus = null;
  function kc(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Kč'; }
  function esc(x) { return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function press(list, el) { list.forEach(function (x) { x.setAttribute('aria-pressed', String(x === el)); }); }
  function v(id) { return ($(id).value || '').trim(); }

  // otevření / zavření
  function open() {
    lastFocus = document.activeElement; modal.hidden = false; document.documentElement.classList.add('vcm-open');
    requestAnimationFrame(function () { modal.classList.add('on'); });
    if (st.step === 5) reset();
    setTimeout(function () { var f = form.querySelector('.bk-pane:not([hidden]) button, .bk-pane:not([hidden]) input'); if (f) f.focus({ preventScroll: true }); }, 60);
  }
  function close() {
    modal.classList.remove('on'); document.documentElement.classList.remove('vcm-open');
    setTimeout(function () { modal.hidden = true; }, 200); if (lastFocus) lastFocus.focus({ preventScroll: true });
  }
  [].forEach.call(document.querySelectorAll('[data-vc-open]'), function (b) { b.addEventListener('click', open); });
  modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('[data-vc-close]')) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) close(); });
  if (location.hash === '#objednat-poukaz') setTimeout(open, 300);

  // krok 1 – typ a hodnota
  var svBox = $('#vc-services');
  SV.forEach(function (x) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.setAttribute('aria-pressed', 'false');
    b.innerHTML = '<span>' + esc(x[0]) + '</span><b>' + kc(x[1]) + '</b>';
    b.addEventListener('click', function () { st.service = x; press([].slice.call(svBox.children), b); auto(1); });
    svBox.appendChild(b);
  });
  var segs = [].slice.call(form.querySelectorAll('.seg-b'));
  segs.forEach(function (b) { b.addEventListener('click', function () { st.kind = b.dataset.kind; press(segs, b); $('#vc-values').hidden = st.kind !== 'value'; svBox.hidden = st.kind !== 'service'; err.textContent = ''; }); });
  var chips = [].slice.call(form.querySelectorAll('.chipv[data-v]')), own = $('#vc-own');
  chips.forEach(function (b) { b.addEventListener('click', function () { st.value = +b.dataset.v; own.value = ''; press(chips, b); auto(1); }); });
  own.addEventListener('input', function () { st.value = +own.value || 0; press(chips, null); });
  own.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); next(); } });
  // krok 3 – předání
  var dels = [].slice.call(form.querySelectorAll('[data-del]'));
  dels.forEach(function (b) { b.addEventListener('click', function () { st.delivery = b.dataset.del; press(dels, b); $('#vc-mail-req').textContent = st.delivery === 'email' ? '(pošlu na něj poukaz)' : '(nepovinné)'; auto(3); }); });

  function auto(step) { setTimeout(function () { if (st.step === step && !validate(step)) go(step + 1); }, 220); }
  function what() { return st.kind === 'value' ? 'Na částku ' + kc(st.value || 0) : st.service ? st.service[0] + ' (' + kc(st.service[1]) + ')' : ''; }
  function validate(step) {
    if (step === 1 && st.kind === 'value' && (!(st.value >= 300) || st.value > 20000)) return 'Zvolte hodnotu poukazu (300–20 000 Kč).';
    if (step === 1 && st.kind === 'service' && !st.service) return 'Vyberte ošetření.';
    if (step === 3 && !st.delivery) return 'Vyberte, jak chcete poukaz předat.';
    if (step === 4) {
      if (v('#vc-name').length < 3) { $('#vc-name').focus(); return 'Vyplňte prosím jméno a příjmení.'; }
      if (v('#vc-tel').replace(/\D/g, '').length < 9) { $('#vc-tel').focus(); return 'Zadejte prosím platné telefonní číslo.'; }
      if (st.delivery === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('#vc-mail'))) { $('#vc-mail').focus(); return 'Pro zaslání e-mailem vyplňte e-mail.'; }
      if (!$('#vc-terms').checked) return 'Potvrďte prosím souhlas s obchodními podmínkami.';
    }
    return '';
  }
  function live() {
    var big = st.kind === 'value' ? (st.value ? kc(st.value) : '') : st.service ? st.service[0] : '';
    var to = v('#vc-to').replace(/^pro\s+/i, ''), msg = v('#vc-msg');
    [].forEach.call(form.querySelectorAll('.mv-live'), function (m) {
      var vEl = m.querySelector('[data-mv=val]'); vEl.textContent = big || '…'; vEl.classList.toggle('sm', big.length > 16);
      m.querySelector('[data-mv=to]').innerHTML = to ? 'Pro: <b>' + esc(to) + '</b>' : '';
      m.querySelector('[data-mv=msg]').textContent = msg ? '„' + msg + '“' : '';
    });
  }
  $('#vc-to').addEventListener('input', live); $('#vc-msg').addEventListener('input', live);
  function summary() {
    var rows = [['Poukaz', what()], ['Pro', v('#vc-to') || '—'], ['Věnování', v('#vc-msg') || '—'], ['Předání', st.delivery === 'email' ? 'E-mailem jako PDF' : 'Osobní vyzvednutí']];
    $('#vc-sum').innerHTML = rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join('');
  }
  function go(step) {
    st.step = step;
    form.querySelectorAll('.bk-pane').forEach(function (p) { p.hidden = Number(p.dataset.step) !== step; });
    form.querySelectorAll('.bk-steps li').forEach(function (li, i) { li.classList.toggle('on', i < Math.min(step, 4)); });
    $('#vc-back').hidden = step === 1 || step === 5;
    $('#vc-next').hidden = step >= 4;
    $('#vc-nav').hidden = step === 5;
    form.querySelector('.bk-steps').hidden = step === 5;
    if (step === 4) summary();
    live();
    err.textContent = '';
    modal.querySelector('.vcm-box').scrollTop = 0;
  }
  function next() { var e = validate(st.step); if (e) { err.textContent = e; return; } go(st.step + 1); }
  $('#vc-next').addEventListener('click', next);
  $('#vc-back').addEventListener('click', function () { go(st.step - 1); });
  function reset() {
    st = { step: 1, kind: 'value', value: 0, service: null, delivery: null };
    press(chips, null); press(dels, null); press([].slice.call(svBox.children), null); press(segs, segs[0]);
    $('#vc-values').hidden = false; svBox.hidden = true; own.value = ''; $('#vc-to').value = ''; $('#vc-msg').value = ''; $('#vc-terms').checked = false;
    go(1);
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var m = validate(4); if (m) { err.textContent = m; return; }
    var args = { p_kind: st.kind, p_value: st.kind === 'value' ? st.value : st.service[1], p_service: st.kind === 'service' ? st.service[0] : null,
      p_recipient: v('#vc-to'), p_message: v('#vc-msg'), p_name: v('#vc-name'), p_tel: v('#vc-tel'), p_email: v('#vc-mail'), p_delivery: st.delivery };
    var btn = $('#vc-send'); btn.disabled = true; btn.textContent = 'Odesílám…';
    var done = function (code) {
      $('#vc-done-text').innerHTML = (code ? 'Číslo objednávky <b>' + esc(code) + '</b>.<br>' : '') + esc(what()) + '.<br>Ozvu se vám co nejdřív kvůli platbě' +
        (st.delivery === 'email' ? ' a po zaplacení vám poukaz pošlu na ' + esc(v('#vc-mail')) + '.' : ' a domluvíme, kdy si poukaz vyzvednete.');
      go(5);
    };
    var finish = function () { btn.disabled = false; btn.textContent = 'Objednat poukaz'; };
    if (!(window.MPDB && MPDB.enabled)) {
      var t = 'Objednávka dárkového poukazu: ' + what() + '. Pro: ' + (args.p_recipient || '-') + '. Věnování: ' + (args.p_message || '-') + '. Předání: ' + (st.delivery === 'email' ? 'e-mailem na ' + args.p_email : 'osobně') + '. ' + args.p_name + ', ' + args.p_tel;
      location.href = 'sms:+420737307321' + (/iPhone|iPad/.test(navigator.userAgent) ? '&' : '?') + 'body=' + encodeURIComponent(t);
      finish(); return done(null);
    }
    MPDB.rpc('order_voucher', args, true).then(done)
      .catch(function (x) { var msg = (x && x.message) || ''; err.textContent = /Neplatn|Hodnota|Vyberte|e-mail|Příliš/.test(msg) ? msg : 'Objednávku se nepodařilo odeslat. Zkuste to prosím znovu nebo zavolejte 737 307 321.'; })
      .then(finish);
  });
})();
