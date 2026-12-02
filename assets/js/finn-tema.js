// «🔍 Finn tema» i toppmenyen og velg-nivå-boksen for lenker til undertemaer (Bens beslutning 1. des. 2026): søkefelt og alfabetisk liste over undertemaer, temaer
// og begreper (tema-sok.json, laget av verktoy/tema.py). Finnes et tema på flere nivåer, velger man nivå i en boks;
// nivået huskes («fh-niva») og kan byttes senere med bryteren øverst på siden.
(function () {
  var knapp = document.getElementById('finn-tema-knapp') || document.querySelector('a[href$="tema/index.html#finn-tema"]');
  var sl = document.querySelector('script[src*="site_libs/"]'), rot = sl ? sl.getAttribute('src').split('site_libs/')[0] : '';
  var data = null, panel = null;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function url(u) { return u.charAt(0) === '/' ? (rot || '/') + u.slice(1) : u; }
  function hent() { return data ? Promise.resolve(data) : fetch(rot + 'tema-sok.json').then(function (r) { return r.json(); }).then(function (d) { data = d; return d; }); }
  function nivaNavn(k) { return (data && data.nivanavn && data.nivanavn[k]) || ({ annet: 'Annet', alle: 'Alle nivåer' })[k] || k; }

  function lagPanel() {
    panel = document.createElement('div'); panel.className = 'finn-tema'; panel.hidden = true;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Finn tema');
    panel.innerHTML = '<div class="ft-boks"><div class="ft-topp"><input type="search" class="ft-sok" placeholder="Søk, f.eks. «Bernoulli» eller «Newtons 2. lov»" aria-label="Søk etter tema">' +
      '<button type="button" class="ft-lukk" aria-label="Lukk">✕</button></div><div class="ft-liste" role="listbox"></div></div>';
    document.body.appendChild(panel);
    panel.addEventListener('click', function (e) { if (e.target === panel) lukk(); });
    panel.querySelector('.ft-lukk').addEventListener('click', lukk);
    panel.querySelector('.ft-sok').addEventListener('input', tegn);
    panel.querySelector('.ft-sok').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { var f = panel.querySelector('.ft-treff'); if (f) f.click(); }
    });
    panel.querySelector('.ft-liste').addEventListener('click', function (e) {
      var b = e.target.closest('.ft-treff'); if (!b) return;
      velg(data.liste[+b.dataset.i]);
    });
  }
  function tegn() {
    var q = panel.querySelector('.ft-sok').value.trim().toLowerCase(), liste = data.liste, h = [], bokstav = '';
    liste.forEach(function (x, i) {
      if (q && (x.t + ' ' + x.hvor).toLowerCase().indexOf(q) < 0) return;
      var b0 = x.t.charAt(0).toUpperCase();
      if (!q && b0 !== bokstav) { bokstav = b0; h.push('<p class="ft-bokstav">' + esc(b0) + '</p>'); }
      var nv = Object.keys(x.nv);
      h.push('<button type="button" class="ft-treff" data-i="' + i + '"><span class="ft-t">' + esc(x.t) + '</span><span class="ft-hvor">' + esc(x.hvor) +
        (nv.length > 1 ? ' · ' + nv.length + ' nivåer' : '') + '</span></button>');
    });
    panel.querySelector('.ft-liste').innerHTML = h.join('') || '<p class="ft-tom">Fant ingenting. Prøv et annet ord.</p>';
  }
  function velg(x) {
    var nv = Object.keys(x.nv);
    if (nv.length === 1) { location.href = url(x.nv[nv[0]]); return; }
    var valgt = null; try { valgt = localStorage.getItem('fh-niva'); } catch (e) {}
    var b = panel.querySelector('.ft-boks');
    b.innerHTML = '<p class="ft-velg-tittel">' + esc(x.t) + '</p><p>Temaet finnes på flere nivåer. Hvilket vil du lese?</p><div class="ft-nivaer">' +
      nv.map(function (k) { return '<a class="ft-niva' + (k === valgt ? ' valgt' : '') + '" data-nv="' + esc(k) + '" href="' + esc(url(x.nv[k])) + '">' + esc(nivaNavn(k)) + '</a>'; }).join('') +
      '</div><p class="ft-hjelp">Du kan alltid bytte nivå med bryteren øverst på siden.</p><button type="button" class="ft-tilbake">← Tilbake til søket</button>';
    b.querySelectorAll('.ft-niva').forEach(function (a) { a.addEventListener('click', function () { try { localStorage.setItem('fh-niva', a.dataset.nv); } catch (e) {} }); });
    b.querySelector('.ft-tilbake').textContent = '← Søk etter et annet tema';
    b.querySelector('.ft-tilbake').addEventListener('click', function () { panel.remove(); panel = null; apne(); });
    var lk = document.createElement('button'); lk.type = 'button'; lk.className = 'ft-lukk ft-lukk-hjorne'; lk.setAttribute('aria-label', 'Lukk'); lk.textContent = '✕';
    lk.addEventListener('click', lukk); b.insertBefore(lk, b.firstChild);
  }
  function apne() {
    if (!panel) lagPanel();
    panel.hidden = false;
    var s = panel.querySelector('.ft-sok'); if (s) setTimeout(function () { s.focus(); }, 30);
    hent().then(function () { if (panel.querySelector('.ft-sok')) tegn(); }).catch(function () { location.href = rot + 'tema/index.html'; });
  }
  function lukk() { if (panel) { panel.remove(); panel = null; } }
  if (knapp) knapp.addEventListener('click', function (e) { e.preventDefault(); apne(); });
  // Lenker til en undertemaside (sidemenyen, temasidene): ett nivå → rett dit; flere → velg nivå i en boks.
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    var u; try { u = new URL(a.href, location.href); } catch (er) { return; }
    if (u.origin !== location.origin || !/\/tema\/[^/]+\/[^/]+\/[^/]+\.html$/.test(u.pathname)) return;
    e.preventDefault();
    hent().then(function (d) {
      var x = d.liste.filter(function (y) { return y.u && u.pathname.slice(-y.u.length) === y.u; })[0];
      if (!x) { location.href = a.href; return; }
      var nv = Object.keys(x.nv);
      if (nv.length === 1) { location.href = url(x.nv[nv[0]]); return; }
      if (!panel) lagPanel();
      panel.hidden = false; velg(x);
    }).catch(function () { location.href = a.href; });
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') lukk(); });
  if (location.hash === '#finn-tema') apne();
})();
