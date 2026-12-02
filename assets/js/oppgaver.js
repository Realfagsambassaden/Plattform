// Oppgaver: «Få et hint» (KI-hint via hint-tjeneren) og «Vis svar» (bare sluttsvaret, ::: {.fasit}).
// Løsningsforslagene står ikke i lærebøkene (de kan brukes i øvingsopplegg): de ligger i det private repoet og
// hentes av hint-tjeneren. Undervisere og admin får knappen «Løsningsforslag (lærer)» (/losning).
// Etter et hint: innloggede kan fortsette med Dashman (assets/js/dashman.js) om oppgaven; andre får lenke til innlogging.
// Er studenten påmeldt et fag der faglæreren har satt Dashman i fase 4 (selvstendighet) eller av, svarer tjenesten
// at hint er slått av.
// Bruk i en .qmd-fil:
//   ::: {.oppgave niva="Middels"}
//   Oppgavetekst …
//   ::: {.fasit}
//   a) $4.5\,\mathrm{MJ}$ · b) $12\,^\circ\mathrm{C}$
//   :::
//   :::
//
// Varierende tall (oppgavemal): hver student får egne tall (frø = bruker + oppgave), og «Nye tall» gir et nytt sett.
//   ::: {.oppgave tittel="Bremselengde" variabler="v=12:30:1 a=4.0:8.0:0.5" krav="v^2/(2*a) < 120" siffer="2"}
//   En bil i {{v}} m/s bremser med {{a}} m/s². Hvor lang er bremselengden?
//   ::: {.fasit}
//   {{v^2/(2*a)}} m
//   :::
//   :::
// variabler: navn=min:maks:steg (desimalene i tallene bestemmer hvor mange som vises, «2.0» → 2.0).
// avledet (valgfritt): navn=uttrykk; …  – hjelpestørrelser som kan brukes i tekst, krav og fasit.
// krav (valgfritt): betingelser skilt med ; (<, >, <=, >=) – tall som bryter dem trekkes på nytt (fysisk meningsfulle tall).
// {{uttrykk}} regnes ut og vises med «siffer» gjeldende siffer (standard 2); {{uttrykk|3}} gir 3 siffer, {{uttrykk|h}} et helt tall.
// Funksjoner: sqrt, sin, cos, tan (radianer), sind, cosd, tand (grader), asin … atand, ln, log, exp, abs, floor, round.
// Konstanter: g, ke, eps0, mu0, qe, me, mp, c, G, kB, NA, Rg, h, sigma (variabler med samme navn går foran).
// Kontroll før publisering: python3 verktoy/sjekk_maloppgaver.py <lærebokmappe>.
(function () {
  var meta = document.querySelector('meta[name="fysikkhjelp-hint-api"]');
  var API = meta ? meta.getAttribute('content') : '';
  var MAX_HINT = 3;
  var SB = (document.querySelector('meta[name="supabase-url"]') || {}).content || '';
  function innlogget() { try { return !!SB && !!localStorage.getItem('sb-' + SB.split('//')[1].split('.')[0] + '-auth-token'); } catch (e) { return false; } }
  function token() {
    if (!innlogget() || !window.fhKonto) return Promise.resolve(null);
    return window.fhKonto().then(function (k) { return k.auth.getSession(); }).then(function (r) { return r && r.data && r.data.session && r.data.session.access_token; }).catch(function () { return null; });
  }
  var emne = ((document.querySelector('h1.title') || {}).textContent || document.title) + ' – ' + ((document.querySelector('.subtitle') || {}).textContent || '');

  // Er brukeren underviser eller admin? (Spørres én gang per side.)
  var laerer = null;
  function erLaerer() {
    if (!laerer) laerer = !innlogget() || !window.fhKonto ? Promise.resolve(false)
      : window.fhKonto().then(function (k) { return k.rpc('min_rolle'); }).then(function (r) { return r && (r.data === 'underviser' || r.data === 'admin'); }).catch(function () { return false; });
    return laerer;
  }
  var LOS_API = API.replace(/\/hint\/?$/, '/losning');
  // Oppgave-id-ene bruker adressen med «.html», som i løsningsforslagene (nettstedet viser den uten).
  var SIDE = location.pathname.replace(/\/$/, '/index.html').replace(/(\/[^/.]+)$/, '$1.html');

  // ---------------------------------------------------------------- oppgavemaler med varierende tall
  var KONST = { g: 9.81, ke: 8.99e9, eps0: 8.85e-12, mu0: 4e-7 * Math.PI, qe: 1.602e-19, me: 9.11e-31, mp: 1.673e-27, c: 3.00e8, G: 6.67e-11, kB: 1.38e-23, NA: 6.022e23, Rg: 8.314, h: 6.626e-34, sigma: 5.67e-8 };
  var FUNK = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, ln: Math.log, log: Math.log10, exp: Math.exp, abs: Math.abs, floor: Math.floor, round: Math.round,
    sind: function (x) { return Math.sin(x * Math.PI / 180); }, cosd: function (x) { return Math.cos(x * Math.PI / 180); }, tand: function (x) { return Math.tan(x * Math.PI / 180); },
    asind: function (x) { return Math.asin(x) * 180 / Math.PI; }, acosd: function (x) { return Math.acos(x) * 180 / Math.PI; }, atand: function (x) { return Math.atan(x) * 180 / Math.PI; } };
  function regn(uttr, v) {
    var ren = String(uttr).replace(/\s+/g, '').replace(/·|×/g, '*').replace(/−/g, '-');
    var t = ren.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-zA-Z_]\w*|<=|>=|[-+*/^()<>]/g) || [], i = 0;
    if (t.join('') !== ren) throw new Error('Ugyldige tegn i «' + uttr + '»');
    function sml() { var x = sum(); var o = t[i]; if (o === '<' || o === '>' || o === '<=' || o === '>=') { i++; var y = sum(); return (o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : x >= y) ? 1 : 0; } return x; }
    function sum() { var x = prod(); while (t[i] === '+' || t[i] === '-') { var o = t[i++], y = prod(); x = o === '+' ? x + y : x - y; } return x; }
    function prod() { var x = pot(); while (t[i] === '*' || t[i] === '/') { var o = t[i++], y = pot(); x = o === '*' ? x * y : x / y; } return x; }
    function pot() { var x = fortegn(); if (t[i] === '^') { i++; x = Math.pow(x, pot()); } return x; }
    function fortegn() { if (t[i] === '-') { i++; return -pot(); } if (t[i] === '+') { i++; return pot(); } return enkel(); }
    function enkel() {
      var a = t[i++];
      if (a === '(') { var x = sum(); if (t[i++] !== ')') throw new Error('Mangler «)»'); return x; }
      if (a == null) throw new Error('Uttrykket «' + uttr + '» slutter for tidlig');
      if (/^[\d.]/.test(a)) return parseFloat(a);
      if (FUNK[a] && t[i] === '(') { i++; var y = sum(); if (t[i++] !== ')') throw new Error('Mangler «)»'); return FUNK[a](y); }
      if (v && Object.prototype.hasOwnProperty.call(v, a)) return v[a];
      if (a === 'pi') return Math.PI; if (a === 'e') return Math.E;
      if (Object.prototype.hasOwnProperty.call(KONST, a)) return KONST[a];
      throw new Error('Ukjent navn «' + a + '»');
    }
    var r = sml(); if (i < t.length) throw new Error('Kunne ikke lese «' + uttr + '»'); return r;
  }
  function desimaler(s) { var m = String(s).match(/\.(\d+)/); return m ? m[1].length : 0; }
  function tallTekst(x, n) {
    if (!isFinite(x)) return '?';
    var y = +x.toPrecision(n); if (y === 0) return '0';
    var ex = Math.floor(Math.log10(Math.abs(y)));
    if (ex >= 5 || ex <= -4) { var m = (y / Math.pow(10, ex)).toFixed(Math.max(0, n - 1)); return m + ' \\cdot 10^{' + ex + '}'; }
    return ex >= n - 1 ? String(Math.round(y)) : y.toFixed(n - 1 - ex);
  }
  function lagRng(fro) {
    var s = String(fro), h = 1779033703 ^ s.length;
    for (var i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; }
    var a = h >>> 0;
    return function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function brukerFro() {
    try { var n = SB && localStorage.getItem('sb-' + SB.split('//')[1].split('.')[0] + '-auth-token'); var u = n && JSON.parse(n); if (u && u.user && u.user.id) return u.user.id; } catch (e) {}
    try { var f = localStorage.getItem('fh-tallfro'); if (!f) { f = String(Math.random()).slice(2); localStorage.setItem('fh-tallfro', f); } return f; } catch (e) { return 'gjest'; }
  }
  function lesMal(opp) {
    var va = opp.getAttribute('data-variabler') || opp.getAttribute('variabler'); if (!va) return null;
    var vars = va.trim().split(/[\s;]+/).filter(Boolean).map(function (d) {
      var m = d.match(/^([a-zA-Z_]\w*)=([^:]+):([^:]+):([^:]+)$/); if (!m) throw new Error('Ugyldig variabel «' + d + '»');
      return { navn: m[1], min: +m[2], maks: +m[3], steg: +m[4], des: Math.max(desimaler(m[2]), desimaler(m[3]), desimaler(m[4])) };
    });
    var avl = (opp.getAttribute('data-avledet') || opp.getAttribute('avledet') || '').split(';').map(function (d) { var k = d.indexOf('='); return k > 0 ? { navn: d.slice(0, k).trim(), u: d.slice(k + 1).trim() } : null; }).filter(Boolean);
    var krav = (opp.getAttribute('data-krav') || opp.getAttribute('krav') || '').split(';').map(function (x) { return x.trim(); }).filter(Boolean);
    return { vars: vars, avl: avl, krav: krav, siffer: +(opp.getAttribute('data-siffer') || opp.getAttribute('siffer') || 2) };
  }
  function trekk(mal, rng) {
    for (var f = 0; f < 200; f++) {
      var v = {}, vis = {};
      mal.vars.forEach(function (a) { var k = Math.floor((a.maks - a.min) / a.steg + 1e-9) + 1; var x = a.min + Math.floor(rng() * k) * a.steg; v[a.navn] = +x.toFixed(a.des + 6); vis[a.navn] = x.toFixed(a.des); });
      try {
        mal.avl.forEach(function (d) { v[d.navn] = regn(d.u, v); });
        if (mal.avl.some(function (d) { return !isFinite(v[d.navn]); })) continue;   // ugyldig hjelpestørrelse: trekk på nytt
        if (mal.krav.every(function (k) { return regn(k, v) === 1; })) return { v: v, vis: vis };
      } catch (e) { return null; }
    }
    return null;
  }
  // Tar fram TeX-en igjen hvis MathJax alt har satt formlene, så {{…}} inne i formler kan byttes.
  function tilbakeTeX(el) {
    var MJ = window.MathJax;
    if (!MJ || !MJ.startup || !MJ.startup.document || !MJ.startup.document.getMathItemsWithin) return;
    MJ.startup.document.getMathItemsWithin([el]).forEach(function (it) {
      var rot = it.typesetRoot; if (!rot || !rot.parentNode) return;
      rot.parentNode.replaceChild(document.createTextNode(it.display ? '\\[' + it.math + '\\]' : '\\(' + it.math + '\\)'), rot);
    });
    if (MJ.typesetClear) MJ.typesetClear([el]);
  }
  function settInnTall(el, mal, tr) {
    var gang = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), noder = [], n;
    while ((n = gang.nextNode())) if (n.nodeValue.indexOf('{{') >= 0) noder.push(n);
    noder.forEach(function (nd) {
      var iSpan = !!(nd.parentNode && nd.parentNode.closest && nd.parentNode.closest('.math')), txt = nd.nodeValue;
      nd.nodeValue = txt.replace(/\{\{([^{}|]+)(?:\|(\d|h))?\}\}/g, function (_, u, sf, pos) {
        u = u.trim();
        if (Object.prototype.hasOwnProperty.call(tr.vis, u)) return tr.vis[u];
        var f; try { var x = regn(u, tr.v); f = sf === 'h' ? String(Math.round(x)) : tallTekst(x, +sf || mal.siffer); } catch (e) { return '?'; }
        var foran = txt.slice(0, pos), iFormel = iSpan || (foran.split('\\(').length - foran.split('\\)').length) > 0 || (foran.split('\\[').length - foran.split('\\]').length) > 0;
        return f.indexOf('\\cdot') >= 0 && !iFormel ? '\\(' + f + '\\)' : f;
      });
    });
  }
  // Gjør alle maloppgavene på siden klare (før hint-knappene leser teksten). Mal-HTML-en tas vare på, så «Nye tall» kan bytte igjen.
  var MALER = [];
  document.querySelectorAll('div.oppgave').forEach(function (opp, i) {
    var mal; try { mal = lesMal(opp); } catch (e) { console.warn('Oppgavemal', e.message); return; }
    if (!mal) return;
    tilbakeTeX(opp);
    var m = { opp: opp, mal: mal, id: SIDE + '#' + i };
    MALER.push(m); fyllMal(m);
  });
  function fyllMal(m) {
    var nr = 0; try { nr = +localStorage.getItem('fh-tall:' + m.id) || 0; } catch (e) {}
    var tr = trekk(m.mal, lagRng(brukerFro() + '|' + m.id + '|' + nr));
    if (!tr) return;
    m.tr = tr;
    settInnTall(m.opp, m.mal, tr);
    if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([m.opp]).catch(function () {});
  }
  function nyeTall(m) {
    try { localStorage.setItem('fh-tall:' + m.id, (+localStorage.getItem('fh-tall:' + m.id) || 0) + 1); } catch (e) {}
    location.reload();   // enklest og tryggest: alt (hint, Dashman, fasit) bygges på nytt med de nye tallene
  }

  document.querySelectorAll('div.oppgave').forEach(function (opp, i) {
    var oppId = SIDE + '#' + i;
    var malen = MALER.filter(function (m) { return m.opp === opp; })[0];
    // Gammelt oppsett med løsning i læreboka vises som før; nytt oppsett har bare fasit.
    var los = opp.querySelector(':scope > .losning') || opp.querySelector(':scope > .fasit');
    var erFasit = !!(los && los.classList.contains('fasit'));
    var niva = opp.getAttribute('data-niva') || opp.getAttribute('niva') || '';
    var tittel = opp.getAttribute('data-tittel') || opp.getAttribute('tittel') || '';
    var tEl = opp.querySelector(':scope > p > .oppg-tittel, :scope > .oppg-tittel'); if (tEl) { var par = tEl.closest('p'); (par && par.parentNode === opp && par.textContent.trim() === tEl.textContent.trim() ? par : tEl).remove(); }

    // Oppgaveteksten = alt utenom løsningen
    var tekstDeler = [];
    Array.prototype.forEach.call(opp.children, function (ch) { if (ch !== los) tekstDeler.push(ch.textContent.trim()); });
    var oppgavetekst = (tittel ? tittel + '\n' : '') + tekstDeler.join('\n');
    var losningstekst = los ? los.textContent.trim() : '';

    var hode = document.createElement('div');
    hode.className = 'oppg-hode';
    hode.innerHTML = '<span class="nr">Oppgave</span>' + (tittel ? '<span class="tt"></span>' : '') + (niva ? '<span class="niva"></span>' : '');
    if (tittel) hode.querySelector('.tt').textContent = tittel;
    if (niva) hode.querySelector('.niva').textContent = niva;
    opp.insertBefore(hode, opp.firstChild);

    var verktoy = document.createElement('div');
    verktoy.className = 'oppg-verktoy';
    verktoy.innerHTML = '<button type="button" class="hint" aria-expanded="false">Få et hint</button>' +
                        (los ? '<button type="button" class="vis" aria-expanded="false">' + (erFasit ? 'Vis svar' : 'Vis løsning') + '</button>' : '') +
                        '<button type="button" class="laerer-los" hidden>Løsningsforslag (lærer)</button>' +
                        // Skann: ta bilde av den håndskrevne løsningen i studieappen, som henter oppgaven og løsningsforslaget fra oppgaver.json
                        '<a class="skann" href="/studie/index.html#skann=' + encodeURIComponent(SIDE + '#' + i) + '">📷 Skann løsningen din</a>';
    var panel = document.createElement('div');
    panel.className = 'hint-panel'; panel.hidden = true;
    var id = 'forsok-' + (i + 1);
    panel.innerHTML = '<label for="' + id + '">Hva har du prøvd så langt? (valgfritt)</label>' +
      '<textarea id="' + id + '" placeholder="For eksempel: Jeg ganget 50 med 20 og fikk 1000 J, men fasiten er annerledes."></textarea>' +
      '<div><button type="button" class="hint send">Send og få hint</button></div>' +
      '<div class="hint-liste" aria-live="polite"></div>';
    if (malen && malen.tr) {
      var nb = document.createElement('button'); nb.type = 'button'; nb.className = 'nye-tall'; nb.textContent = '🎲 Nye tall';
      nb.title = 'Samme oppgave med nye tall. Tallene du har fått, er dine egne.';
      nb.addEventListener('click', function () { nyeTall(malen); });
      verktoy.insertBefore(nb, verktoy.querySelector('.skann'));
    }
    var tallsvar = malen && malen.tr && erFasit ? losningstekst : '';
    if (los) { los.hidden = true; opp.insertBefore(verktoy, los); opp.insertBefore(panel, los); }
    else { opp.appendChild(verktoy); opp.appendChild(panel); }

    var visBtn = verktoy.querySelector('.vis');
    if (visBtn) visBtn.addEventListener('click', function () {
      los.hidden = !los.hidden;
      visBtn.textContent = los.hidden ? (erFasit ? 'Vis svar' : 'Vis løsning') : (erFasit ? 'Skjul svar' : 'Skjul løsning');
      visBtn.setAttribute('aria-expanded', String(!los.hidden));
      if (!los.hidden && window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([los]);
    });

    // Undervisere: løsningsforslaget fra det private repoet, vist under oppgaven.
    var lBtn = verktoy.querySelector('.laerer-los'), lBoks = null;
    erLaerer().then(function (ja) { if (ja) lBtn.hidden = false; });
    lBtn.addEventListener('click', function () {
      if (lBoks) { lBoks.hidden = !lBoks.hidden; return; }
      lBtn.disabled = true;
      token().then(function (t) { return fetch(LOS_API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify({ id: oppId }) }); })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          lBoks = document.createElement('div'); lBoks.className = 'losning laerer-losning';
          var md = (j && j.losning) || (j && j.feil) || 'Det finnes ikke noe løsningsforslag til denne oppgaven.';
          lBoks.innerHTML = '<p class="laerer-merke">Løsningsforslag – bare for undervisere</p>' + md.split(/\n{2,}/).map(function (p) {
            return '<p>' + p.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>') + '</p>'; }).join('');
          panel.after(lBoks);
          if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([lBoks]);
        })
        .catch(function () { alert('Fikk ikke hentet løsningsforslaget.'); })
        .then(function () { lBtn.disabled = false; });
    });

    var hintBtn = verktoy.querySelector('.hint');
    hintBtn.addEventListener('click', function () {
      panel.hidden = !panel.hidden;
      hintBtn.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) panel.querySelector('textarea').focus();
    });

    var liste = panel.querySelector('.hint-liste');
    var send = panel.querySelector('.send');
    var tidligere = [];
    send.addEventListener('click', function () {
      if (tidligere.length >= MAX_HINT) { vis('Du har fått tre hint på denne oppgaven. Prøv litt selv, eller snakk med Dashman om den.', true); return; }
      if (!API || API.indexOf('DITTNAVN') >= 0) { vis('Hint-tjenesten er ikke satt opp ennå.', true); return; }
      send.disabled = true; send.textContent = 'Tenker …';
      token().then(function (t) { return fetch(API, {
        method: 'POST',
        headers: t ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t } : { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          emne: emne.trim(),
          id: oppId,
          oppgave: oppgavetekst,
          losning: erFasit ? '' : losningstekst,
          tallsvar: tallsvar || undefined,
          forsok: panel.querySelector('textarea').value.slice(0, 1500),
          tidligereHint: tidligere
        })
      }); }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var f = new Error(j.feil || 'Hint-tjenesten svarte ikke (' + r.status + ').'); f.sperret = !!j.sperret; throw f; }
          return j;
        });
      }).then(function (j) {
        tidligere.push(j.hint);
        vis(j.hint, false, tidligere.length);
        videre();
      }).catch(function (e) {
        if (e.sperret) { vis(e.message, true); return; }
        vis(e instanceof TypeError ? 'Fikk ikke kontakt med hint-tjenesten. Prøv igjen om litt.' : (e.message || 'Noe gikk galt. Prøv igjen om litt.'), true);
      }).finally(function () {
        send.disabled = false;
        send.textContent = tidligere.length ? 'Gi meg et hint til' : 'Send og få hint';
      });
    });
    // Videre med Dashman: oppgaven, forsøket, hintene og løsningen (som Dashman ikke viser) sendes med.
    function videre() {
      var gml = panel.querySelector('.hint-videre'); if (gml) gml.remove();
      var d = document.createElement('div'); d.className = 'hint-videre';
      if (innlogget()) {
        d.innerHTML = '<button type="button" class="hint-dashman">Snakk med Dashman om denne oppgaven</button>';
        d.querySelector('button').addEventListener('click', function () {
          window.dispatchEvent(new CustomEvent('dashman:oppgave', { detail: {
            emne: emne.trim(), tittel: tittel, oppgave: oppgavetekst, losning: erFasit ? '' : losningstekst, id: oppId, tallsvar: tallsvar,
            forsok: panel.querySelector('textarea').value.slice(0, 1500), hint: tidligere.slice()
          } }));
        });
      } else {
        d.innerHTML = 'Står du fortsatt fast? <a href="/konto/">Logg inn</a> for å jobbe videre med Dashman, læringspartneren vår.';
      }
      liste.after(d);
    }
    function vis(tekst, feil, n) {
      var d = document.createElement('div');
      d.className = 'hint-svar' + (feil ? ' feil' : '');
      var t = document.createElement('div'); t.className = 'hint-tittel'; t.textContent = feil ? 'Obs' : 'Hint ' + n;
      var p = document.createElement('div'); p.textContent = tekst;
      d.appendChild(t); d.appendChild(p); liste.appendChild(d);
      if (window.MathJax && MathJax.typesetPromise) MathJax.typesetPromise([d]);
    }
  });
})();

// Eksempler: løsningen (::: {.losning} inne i ::: {.eksempel}) skjules bak «Vis løsning».
(function () {
  document.querySelectorAll('div.eksempel').forEach(function (eks) {
    var los = eks.querySelector(':scope > .losning'); if (!los) return;
    eks.classList.add('eks-skjult');
    var knapp = document.createElement('button');
    knapp.type = 'button'; knapp.className = 'eks-vis'; knapp.setAttribute('aria-expanded', 'false');
    knapp.textContent = 'Vis løsning';
    eks.insertBefore(knapp, los);
    knapp.addEventListener('click', function () {
      var apen = eks.classList.toggle('eks-apen');
      knapp.setAttribute('aria-expanded', String(apen));
      knapp.textContent = apen ? 'Skjul løsning' : 'Vis løsning';
    });
  });
})();
