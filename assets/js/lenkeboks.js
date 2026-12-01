// Forhåndsvisning av lenker i læreboka (Bens beslutning 1. des. 2026): hold musa over en lenke til en annen lærebokside
// (for eksempel et begrep som «Newtons 2. lov», se verktoy/begrepslenker.py), så kommer en liten boks med tittelen og
// en kort forklaring fra målsiden, og «Les mer →». På berøringsskjerm viser første trykk boksen og andre trykk går dit.
(function () {
  var main = document.querySelector('main') || document.body;
  var cache = {}, boks = null, aktiv = null, tVis = null, tSkjul = null;
  var beroring = matchMedia('(hover: none)').matches;

  function erLaerebokside(a) {
    if (!a.href || a.target === '_blank' || a.hasAttribute('download')) return false;
    var u; try { u = new URL(a.href, location.href); } catch (e) { return false; }
    if (u.origin !== location.origin || !/\/kapitler\/.+\.html$/.test(u.pathname)) return false;
    if (u.pathname === location.pathname) return false;
    return !a.closest('nav, .sidebar, #quarto-sidebar, .oppg-verktoy, .loype-bunn, .kapittel, .kapitler, .dl-niva, header');
  }
  function hent(url) {
    var ren = url.split('#')[0];
    if (!cache[ren]) cache[ren] = fetch(ren).then(function (r) { return r.ok ? r.text() : Promise.reject(r.status); }).then(function (html) {
      var d = new DOMParser().parseFromString(html, 'text/html');
      var tittel = (d.querySelector('h1.title') || d.querySelector('h1') || {}).textContent || '';
      var m = d.querySelector('main') || d.body, kilde = null;
      // Først en definisjonsboks, ellers første vanlige avsnitt (ikke «Under arbeid»-boksen eller videoen).
      var def = m.querySelector('.callout.definisjon .callout-body-container, .callout.definisjon .callout-body');
      if (def) kilde = def;
      else Array.prototype.some.call(m.querySelectorAll('p'), function (p) {
        if (p.closest('.callout, header, .quarto-title, figure, .oppgaver, .eksempel, nav')) return false;
        if ((p.textContent || '').trim().length < 40) return false;
        kilde = p; return true;
      });
      var tekst = kilde ? kilde.innerHTML : '';
      var tmp = document.createElement('div'); tmp.innerHTML = tekst;
      tmp.querySelectorAll('a').forEach(function (a) { a.replaceWith(document.createTextNode(a.textContent)); });
      tmp.querySelectorAll('img, video, iframe, script, button').forEach(function (x) { x.remove(); });
      if ((tmp.textContent || '').length > 420) {   // kort ned til omtrent tre setninger, uten å kutte midt i en formel
        var ps = tmp.querySelectorAll('p'); if (ps.length > 1) for (var i = ps.length - 1; i > 0; i--) ps[i].remove();
      }
      return { tittel: tittel.trim(), html: tmp.innerHTML };
    });
    return cache[ren];
  }
  function lagBoks() {
    boks = document.createElement('div'); boks.className = 'lenkeboks'; boks.setAttribute('role', 'tooltip'); boks.hidden = true;
    boks.addEventListener('mouseenter', function () { clearTimeout(tSkjul); });
    boks.addEventListener('mouseleave', skjulSnart);
    document.body.appendChild(boks);
  }
  function plasser(a) {
    var r = a.getBoundingClientRect(), b = boks.getBoundingClientRect(), vw = document.documentElement.clientWidth;
    var x = Math.max(8, Math.min(vw - b.width - 8, r.left + window.scrollX));
    var under = r.bottom + b.height + 12 < window.innerHeight;
    boks.style.left = x + 'px';
    boks.style.top = (under ? r.bottom + window.scrollY + 8 : r.top + window.scrollY - b.height - 8) + 'px';
  }
  function vis(a) {
    if (!boks) lagBoks();
    aktiv = a;
    boks.innerHTML = '<p class="lb-laster">…</p>'; boks.hidden = false; plasser(a);
    hent(a.href).then(function (d) {
      if (aktiv !== a) return;
      boks.innerHTML = '<p class="lb-tittel"></p><div class="lb-tekst">' + d.html + '</div><a class="lb-mer" href="' + a.href + '">Les mer →</a>';
      boks.querySelector('.lb-tittel').textContent = d.tittel;
      plasser(a);
      if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([boks]).then(function () { if (aktiv === a) plasser(a); }).catch(function () {});
    }).catch(function () { if (aktiv === a) skjul(); });
  }
  function skjul() { if (boks) boks.hidden = true; aktiv = null; }
  function skjulSnart() { clearTimeout(tVis); clearTimeout(tSkjul); tSkjul = setTimeout(skjul, 250); }

  main.addEventListener('mouseover', function (e) {
    if (beroring) return;
    var a = e.target.closest('a'); if (!a || !erLaerebokside(a)) return;
    clearTimeout(tSkjul); clearTimeout(tVis);
    if (aktiv === a) return;
    tVis = setTimeout(function () { vis(a); }, 300);
  });
  main.addEventListener('mouseout', function (e) {
    var a = e.target.closest('a'); if (!a || !erLaerebokside(a)) return;
    if (e.relatedTarget && boks && boks.contains(e.relatedTarget)) return;
    skjulSnart();
  });
  main.addEventListener('focusin', function (e) { var a = e.target.closest('a'); if (a && erLaerebokside(a) && !beroring) vis(a); });
  main.addEventListener('focusout', skjulSnart);
  // Berøring: første trykk viser boksen, andre trykk på samme lenke følger den.
  main.addEventListener('click', function (e) {
    if (!beroring) return;
    var a = e.target.closest('a'); if (!a || !erLaerebokside(a)) return;
    if (aktiv === a && boks && !boks.hidden) return;
    e.preventDefault(); vis(a);
  });
  document.addEventListener('click', function (e) {
    if (!beroring || !boks || boks.hidden) return;
    if (!boks.contains(e.target) && !(aktiv && aktiv.contains(e.target))) skjul();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') skjul(); });
})();
