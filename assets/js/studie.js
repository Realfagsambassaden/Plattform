// Studieappen (fysikkhjelp.no/studie/): temavalg, løype, ukens quiz med tilpasset nivå, kunnskapsprofil og kurs.
// Data lagres i Supabase (tabellene studie_* og kurs*, se supabase/oppsett.sql). Én konto og én profil for alle
// nettstedene: svarene merkes med nettsted, og temavalget lagres som «nettsted/tema».
// KI-vurdering og eksamensråd går via hint-tjeneren (/vurder og /rad i hint-tjener/worker.js).
// Spørsmålene ligger i studie/sporsmal.json (lages av verktoy/sporsmal/lag_bank.py).
(function vent(n) {
  if (!window.fhKonto && (n || 0) < 100) return setTimeout(function () { vent((n || 0) + 1); }, 50);   // konto.js lastes etter denne
  studieStart();
})();

function studieStart() {
  'use strict';
  var rot = document.getElementById('studie');
  // Inne i fokusvisningen (arbeidskrav-kortet) trengs ikke sidens overskrift.
  if (document.documentElement.classList.contains('fh-innebygd')) { var tb = document.getElementById('title-block-header'); if (tb) tb.style.display = 'none'; }
  var NETTSTED = ((document.querySelector('meta[name="nettsted-navn"]') || {}).content || 'fysikkhjelp.no').replace(/\.no$/, '');
  var apiMeta = (document.querySelector('meta[name="fysikkhjelp-hint-api"]') || {}).content || '';
  var API = apiMeta.replace(/\/hint\/?$/, '');
  var NIV = ['lett', 'middels', 'vanskelig'], VEKT = { lett: 1, middels: 1.5, vanskelig: 2 };
  var OKT = 6, REP = 2, PER_DAG = 2;
  var S = {}, K = {}, Q = [], k = null, bruker = null;
  var T = { vis: 'idag', meny: false, skann: null, inn: null, svar: [], ukevurd: {}, deltar: [], mine: [], q: null };

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pst = function (v) { return v == null ? '–' : Math.round(v * 100) + ' %'; };

  // ---------------------------------------------------------------- formler
  // Gjengir den delen av LaTeX som spørsmålene bruker (variabler i kursiv, konstanter og enheter oppreist, jf. NOTASJON.md).
  var SYM = { cdot: '·', Delta: 'Δ', pi: 'π', theta: 'θ', mu: 'μ', omega: 'ω', alpha: 'α', tau: 'τ', eta: 'η', varepsilon: 'ε', int: '∫', hbar: 'ħ',
    approx: '≈', times: '×', Rightarrow: '⇒', rightarrow: '→', to: '→', leq: '≤', geq: '≥', le: '≤', ge: '≥', neq: '≠', pm: '±', infty: '∞', circ: '°',
    sum: 'Σ', sigma: 'σ', rho: 'ρ', lambda: 'λ', phi: 'φ', varphi: 'φ', gamma: 'γ', beta: 'β', epsilon: 'ε', Omega: 'Ω', ldots: '…', dots: '…',
    quad: ' ', qquad: '  ', left: '', right: '', displaystyle: '' };
  var FUNK = { sin: 1, cos: 1, tan: 1 };
  function mat(s, rett) {
    var o = '', i = 0;
    function arg() {
      while (s[i] === ' ') i++;
      var j, d;
      if (s[i] === '\\') {
        var m = /^\\[A-Za-z]+/.exec(s.slice(i)); j = i + (m ? m[0].length : 1);
        if (s[j] === '{') { d = 0; do { if (s[j] === '{') d++; if (s[j] === '}') d--; j++; } while (d > 0 && j < s.length); }
        var a0 = s.slice(i, j); i = j; return a0;
      }
      if (s[i] === '{') { j = i; d = 0; do { if (s[j] === '{') d++; if (s[j] === '}') d--; j++; } while (d > 0 && j < s.length); var a = s.slice(i + 1, j - 1); i = j; return a; }
      return s[i++] || '';
    }
    while (i < s.length) {
      var c = s[i];
      if (c === '\\') {
        i++; var m = /^[A-Za-z]+/.exec(s.slice(i));
        if (!m) { i++; o += ' '; continue; }
        var n = m[0]; i += n.length;
        if (n === 'mathrm' || n === 'text') o += mat(arg(), true);
        else if (n === 'frac') { var a = arg(), b = arg(); o += '<span class="st-brok"><span>' + mat(a, rett) + '</span><span>' + mat(b, rett) + '</span></span>'; }
        else if (n === 'sqrt') o += '√(' + mat(arg(), rett) + ')';
        else if (n === 'vec') o += mat(arg(), rett) + '⃗';
        else if (n === 'underline' || n === 'boxed') o += mat(arg(), rett);
        else if (FUNK[n]) o += ' ' + n + ' ';
        else o += SYM[n] || n;
      } else if (c === '^' || c === '_') { i++; var t = c === '^' ? 'sup' : 'sub'; o += '<' + t + '>' + mat(arg(), rett) + '</' + t + '>'; }
      else if (c === '{' || c === '}') i++; // grupper, f.eks. desimalkomma 2{,}5, vises uten klammer
      else if (/[A-Za-z]/.test(c)) { o += rett ? c : '<i>' + c + '</i>'; i++; }
      else { o += esc(c); i++; }
    }
    return o;
  }
  // Tekst med formler: $$ … $$ (og \[ … \]) blir en formel på egen linje, $ … $ en formel i teksten.
  // Forståelse, presisjon og hurtighet får hver sin faste farge (samme som stolpene), så studenten finner dem igjen.
  var ORD = { 'forståelse': 'f', 'presisjon': 'p', 'hurtighet': 'h' };
  function fargeOrd(h) { return h.replace(/(forståelse|presisjon|hurtighet)[a-zæøå]*/gi, function (m, rot) { return '<span class="st-ord ' + ORD[rot.toLowerCase()] + '">' + m + '</span>'; }); }
  // Tierpotenser skrevet uten formel (KI skriver av og til «1,602 · 10^-19») vises pent, med punktum som desimaltegn.
  function tierpot(h) {
    return h.replace(/(\d+)[,.](\d+)(?=\s*[·*×]\s*10\^)/g, '$1.$2')
      .replace(/(\d)\s*[*×·]\s*10\^\(?([-−+]?\d+)\)?/g, '$1 · 10<sup>$2</sup>')
      .replace(/(^|[^\w>])10\^\(?([-−+]?\d+)\)?/g, '$110<sup>$2</sup>');
  }
  function txLinje(s) { return s.split('$').map(function (d, i) { return i % 2 ? '<span class="st-mat">' + mat(d) + '</span>' : fargeOrd(tierpot(esc(d).replace(/\s*\n\s*/g, ' '))); }).join(''); }
  var tx = function (s) {
    return String(s || '').replace(/\\\[([\s\S]*?)\\\]/g, function (_, f) { return '$$' + f + '$$'; }).split('$$').map(function (d, i) {
      return i % 2 ? '<div class="st-formel">' + mat(d.trim()) + '</div>' : txLinje(d.trim());
    }).join('');
  };

  // ---------------------------------------------------------------- data
  var nokkel = function (t) { return NETTSTED + '/' + t; };
  var valgt = function () { return (T.inn.valgt || []).filter(function (x) { return x.indexOf(NETTSTED + '/') === 0; }).map(function (x) { return x.slice(NETTSTED.length + 1); }).filter(function (t) { return S[t]; }); };
  var niva = function (t) { var n = (T.inn.niva || {})[nokkel(t)]; return typeof n === 'number' ? n : 1; };
  var eff = function (s) { var v = s.ki && s.ki.vurdering; return v === 'riktig' || v === 'regnefeil' || v === 'begrep' ? v : s.type; };
  // Undertemasider finnes bare når det er stoff om dem (se verktoy/tema.py). FINNES lages fra loyper.json:
  // adressen til undertemasiden → sidene om undertemaet ({ url, tittel }).
  var FINNES = null;
  var LOYPER = [], ALLE_LOYPER = [];   // løyper med ukeplan (kilde: utvalg i Plattform/loyper), til «Bygg etter løype»
  var temaUrl = function (t, u) {
    var sti = '/tema/' + (S[t] || K[t]).omrade + '/' + t + (u ? '/' + u : '') + '.html';
    return u && FINNES && !FINNES[sti] ? null : '..' + sti;
  };
  var tittel = function (t) { return S[t] ? S[t].tittel : K[t] ? K[t].tittel : t; };

  function feilmelding(e) {
    var m = (e && (e.message || e.feil)) || String(e || '');
    if (/relation .* does not exist|schema cache/i.test(m)) return 'Databasen er ikke satt opp for studieappen ennå.';
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Fikk ikke kontakt. Sjekk nettforbindelsen.';
    return m || 'Noe gikk galt.';
  }
  function varsle(tekst, feil) {
    var el = document.getElementById('st-varsel');
    if (!el) return;
    el.textContent = tekst; el.className = 'st-varsel' + (feil ? ' feil' : ''); el.hidden = false;
    clearTimeout(varsle.t); varsle.t = setTimeout(function () { var x = document.getElementById('st-varsel'); if (x) x.hidden = true; }, feil ? 8000 : 3000);
  }
  var sjekk = function (r) { if (r.error) throw r.error; return r.data; };

  function lagreInn() {
    T.inn.endret = new Date().toISOString();
    return k.from('studie_innstillinger').upsert({ eier: bruker.id, valgt: T.inn.valgt, modus: T.inn.modus, repetisjon: T.inn.repetisjon, varsler: T.inn.varsler, niva: T.inn.niva, endret: T.inn.endret })
      .then(sjekk).catch(function (e) { varsle('Fikk ikke lagret: ' + feilmelding(e), true); });
  }
  function fraRad(r) {
    return { dbid: r.id, id: r.sporsmal, nettsted: r.nettsted, tema: r.tema, undertema: r.undertema, v: r.vanskelighet, type: r.type,
             tid: r.tid_s, forv: r.forventet_s, rep: r.repetisjon, ki: r.ki, dato: r.opprettet };
  }
  function hentAlt() {
    return Promise.all([
      k.from('studie_innstillinger').select('*').eq('eier', bruker.id).maybeSingle().then(sjekk),
      k.from('studie_svar').select('*').eq('eier', bruker.id).order('opprettet').limit(5000).then(sjekk),
      k.from('studie_ukevurdering').select('*').eq('eier', bruker.id).then(sjekk),
      k.from('kurs_deltaker').select('kurs, samtykke_innsyn, pameldt, kursinfo:kurs ( id, navn, krev_innsyn, temaer, beskrivelse, moduler, ramme, elementer )').eq('student', bruker.id).then(sjekk),
      // Egne kurs og kurs der du er i lærerteamet (mine_laererkurs); uten den SQL-en: bare egne. Først gjøres ventende
      // invitasjoner til lærerteam (til e-posten din) om til plasser i teamet (bruk_invitasjoner).
      k.rpc('bruk_invitasjoner').then(function () {}, function () {}).then(function () { return k.rpc('mine_laererkurs').then(sjekk); })
        .catch(function () { return k.from('kurs').select('*').eq('eier', bruker.id).order('opprettet').then(sjekk); }),
      // Øvinger kom senere: mangler tabellene (SQL ikke kjørt ennå), virker resten likevel.
      k.from('ovelser').select('*').order('opprettet').then(sjekk).catch(function () { return []; }),
      k.from('studie_quiz').select('*').eq('eier', bruker.id).then(sjekk).catch(function () { return []; }),
      k.from('profiler').select('navn').eq('id', bruker.id).maybeSingle().then(function (r) { T.navn = ((r && r.data && r.data.navn) || '').trim(); }, function () {}),
      k.rpc('apne_kurs').then(function (r) { T.apne = (r && r.data) || []; }, function () { T.apne = []; }),
      // Rollen din i lærerteamene (faglarer / hovedhjelpelarer / hjelpelarer). Eieren av et kurs er faglærer.
      k.from('kurs_larer').select('kurs, rolle').eq('larer', bruker.id).then(function (r) { T.kursroller = {}; ((r && r.data) || []).forEach(function (x) { T.kursroller[x.kurs] = x.rolle || 'hjelpelarer'; }); }, function () { T.kursroller = {}; }),
    ]).then(function (r) {
      T.ovelser = r[5] || []; T.quizer = r[6] || [];
      T.inn = r[0] || { valgt: [], modus: 'alle', repetisjon: true, varsler: true, niva: {} };
      T.ny = !r[0];
      T.svar = r[1].map(fraRad);
      T.ukevurd = {}; r[2].forEach(function (x) { if (x.nettsted === NETTSTED) T.ukevurd[x.tema] = x.vurdering; });
      T.deltar = r[3]; T.mine = r[4];
      if (!erLarer() || T.eksempel) return;
      return Promise.all(T.mine.map(function (c) { return k.rpc('kurs_antall', { k: c.id }).then(function (x) { c.antall = x.data; }); }));
    });
  }

  // ---------------------------------------------------------------- kunnskapsprofil
  // Forståelse: riktig tanke (riktig svar eller regnefeil), vektet etter vanskelighet. Presisjon: riktig blant dem med riktig tanke.
  // Hurtighet: riktig innen forventet tid. Har KI vurdert forklaringen, gjelder KI-vurderingen.
  function skar(l) {
    if (!l.length) return null;
    var v = 0, sv = 0, tanke = 0, rett = 0, fort = 0, ki = 0;
    l.forEach(function (s) {
      var e = eff(s); sv += VEKT[s.v] || 1;
      if (e !== 'begrep') { v += VEKT[s.v] || 1; tanke++; }
      if (e === 'riktig') { rett++; if (s.tid != null && s.forv && s.tid <= s.forv) fort++; }
      if (s.ki && s.ki.vurdering && s.ki.vurdering !== 'uklar') ki++;
    });
    return { n: l.length, f: v / sv, p: tanke ? rett / tanke : null, h: rett ? fort / rett : null, ki: ki };
  }
  var mineSvar = function (t, u) { return T.svar.filter(function (s) { return s.nettsted === NETTSTED && s.tema === t && (!u || s.undertema === u); }); };
  // Kunnskapsprofilen som trekant (som et radardiagram): Forståelse øverst, Presisjon nede til høyre, Hurtighet nede til venstre.
  // Rutenett ved 25/50/75/100 %, fylt trekant for studentens skår. stor = false gir en liten utgave (undertemaer).
  function trekant(s, stor) {
    var W = stor === false ? 180 : 270, H = stor === false ? 170 : 255, cx = W / 2, cy = H * .55, R = H * .36;
    var akser = [{ v: s.f, kl: 'f', navn: 'Forståelse', a: -90 }, { v: s.p, kl: 'p', navn: 'Presisjon', a: 30 }, { v: s.h, kl: 'h', navn: 'Hurtighet', a: 150 }];
    var pkt = function (a, r) { var t = a * Math.PI / 180; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; };
    var poly = function (f) { return akser.map(function (x) { return pkt(x.a, R * f(x)).map(function (n) { return n.toFixed(1); }).join(','); }).join(' '); };
    var o = '<svg class="st-trekant' + (stor === false ? ' liten' : '') + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Forståelse ' + pst(s.f) + ', presisjon ' + pst(s.p) + ', hurtighet ' + pst(s.h) + '">';
    [.25, .5, .75, 1].forEach(function (g) { o += '<polygon class="nett" points="' + poly(function () { return g; }) + '"/>'; });
    akser.forEach(function (x) { var p = pkt(x.a, R); o += '<line class="akse" x1="' + cx + '" y1="' + cy + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '"/>'; });
    o += '<polygon class="skar" points="' + poly(function (x) { return x.v == null ? 0 : Math.max(.03, x.v); }) + '"/>';
    akser.forEach(function (x) {
      var p = pkt(x.a, R * (x.v == null ? 0 : Math.max(.03, x.v))), l = pkt(x.a, R + (stor === false ? 13 : 18));
      o += '<circle class="prikk ' + x.kl + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (stor === false ? 3 : 4.5) + '"/>';
      var anker = x.a === -90 ? 'middle' : x.a === 30 ? 'end' : 'start', dy = x.a === -90 ? -2 : 14;
      if (x.a !== -90) l = [x.a === 30 ? W - 4 : 4, cy + R * .5 + 6];
      var ty = l[1] + (x.a === -90 ? -16 : dy), lh = stor === false ? 11 : 14;
      o += '<text class="navn ' + x.kl + '" x="' + l[0].toFixed(1) + '" y="' + ty.toFixed(1) + '" text-anchor="' + anker + '">' + x.navn + '</text>' +
        '<text class="pst" x="' + l[0].toFixed(1) + '" y="' + (ty + lh).toFixed(1) + '" text-anchor="' + anker + '">' + pst(x.v) + '</text>';
    });
    return '<div class="st-trekant-ramme">' + o + '</svg></div>';
  }
  // Liten trekant uten tekst (tabellen over studentene), med prosentene ved siden av i fargene.
  function trekantMini(s) {
    var W = 64, H = 58, cx = W / 2, cy = H * .58, R = H * .42;
    var akser = [{ v: s.f, kl: 'f', a: -90 }, { v: s.p, kl: 'p', a: 30 }, { v: s.h, kl: 'h', a: 150 }];
    var pkt = function (a, r2) { var t = a * Math.PI / 180; return [cx + r2 * Math.cos(t), cy + r2 * Math.sin(t)]; };
    var poly = function (f) { return akser.map(function (x) { return pkt(x.a, R * f(x)).map(function (n) { return n.toFixed(1); }).join(','); }).join(' '); };
    var o = '<svg class="st-trekant mini" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">';
    [.5, 1].forEach(function (g) { o += '<polygon class="nett" points="' + poly(function () { return g; }) + '"/>'; });
    o += '<polygon class="skar" points="' + poly(function (x) { return x.v == null ? 0 : Math.max(.03, x.v); }) + '"/>';
    akser.forEach(function (x) { var p = pkt(x.a, R * (x.v == null ? 0 : Math.max(.03, x.v))); o += '<circle class="prikk ' + x.kl + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2.5"/>'; });
    return '<div class="st-minitrekant" role="img" aria-label="Forståelse ' + pst(s.f) + ', presisjon ' + pst(s.p) + ', hurtighet ' + pst(s.h) + '">' + o + '</svg>' +
      '<span class="st-sm"><span class="st-ord f">' + pst(s.f) + '</span><br><span class="st-ord p">' + pst(s.p) + '</span><br><span class="st-ord h">' + pst(s.h) + '</span></span></div>';
  }
  function profilRader() {
    var r = [];
    valgt().forEach(function (t) { Object.keys(S[t].undertemaer).forEach(function (u) { var s = skar(mineSvar(t, u)); if (s) r.push({ t: t, u: u, s: s }); }); });
    return r;
  }
  // Råd om eksamensforberedelse: tre kort i fast rekkefølge (forståelse → presisjon → hurtighet), hvert med undertemaene
  // det gjelder (lenket til stoffet), konkrete tiltak og eventuelt en nøkkelformel. Samme visning for enkle regler og KI.
  var RAD_DELER = [
    { k: 'forstaelse', kl: 'f', navn: 'Forståelse', merk: 'Viktigst', tom: 'Ingenting å jobbe med her nå' },
    { k: 'presisjon', kl: 'p', navn: 'Presisjon', merk: '', tom: 'Ingenting å jobbe med her nå' },
    { k: 'hurtighet', kl: 'h', navn: 'Hurtighet', merk: 'Minst viktig, men gir bedre tid på eksamen', tom: 'Ingenting å jobbe med her nå' },
  ];
  function undertemaLenke(x) {
    var url = temaUrl(x.t, x.u), sider = (FINNES && FINNES['/tema/' + S[x.t].omrade + '/' + x.t + '/' + x.u + '.html']) || [];
    if (appModus()) return '<div class="st-rad-ut"><a href="' + (lesUrl(x.t, x.u) || lesUrl(x.t, Object.keys(S[x.t].undertemaer)[0]) || '#') + '">' + esc(S[x.t].undertemaer[x.u]) + '</a>' + (url ? '' : '<span class="st-sm"> (lærestoff kommer)</span>') + '</div>';
    return '<div class="st-rad-ut"><a href="' + (url || temaUrl(x.t)) + '">' + esc(S[x.t].undertemaer[x.u]) + '</a>' +
      (sider.length ? '<span class="st-sm"> Les: ' + sider.slice(0, 2).map(function (y) { return '<a href="' + y.url + '">' + esc(y.tittel || 'side') + '</a>'; }).join(' · ') + '</span>'
        : url ? '' : '<span class="st-sm"> (lærestoff kommer)</span>') + '</div>';
  }
  function radKort(r) {
    return '<div class="st-rad-kort">' + RAD_DELER.map(function (d, i) {
      var x = r[d.k] || {}, ut = x.undertemaer || [], tiltak = x.tiltak || [];
      var tom = !ut.length && !tiltak.length;
      return '<div class="st-rad-del ' + d.kl + (tom ? ' tom' : '') + '"><div class="st-rad-hode"><span class="st-rad-nr">' + (i + 1) + '</span><b class="st-ord ' + d.kl + '">' + d.navn + '</b>' +
        (d.merk ? '<span class="st-sm">' + d.merk + '</span>' : '') + '</div>' +
        (tom ? '<p class="st-sm">' + (x.ingenData ? 'Ikke nok svar ennå' : '✓ ' + d.tom) + '</p>' :
          ut.map(undertemaLenke).join('') +
          (tiltak.length ? '<ul>' + tiltak.map(function (t) { return '<li>' + txLinje(t) + '</li>'; }).join('') + '</ul>' : '') +
          (x.formel ? '<div class="st-formel">' + mat(x.formel) + '</div>' : '')) + '</div>';
    }).join('<div class="st-rad-pil" aria-hidden="true">↓</div>') + '</div>';
  }
  // Anslått prosent av poengene på eksamen (hint-tjener/eksamen.js: /eksamen/anslag). Regnes ut fra svarene, ikke av KI,
  // og vises alltid med usikkerhetsintervall og forbehold.
  function eksamenAnslagHtml() {
    var a = T.anslag, o = '<h2>Eksamenstrening</h2><div class="st-kort st-anslag">';
    if (a && a.prosent != null) {
      o += '<p class="st-sm">Anslått resultat på eksamen</p><p class="st-anslag-tall">' + a.lav + '–' + a.hoy + ' %</p>' +
        '<div class="st-anslag-bar"><i style="left:' + a.lav + '%;width:' + Math.max(2, a.hoy - a.lav) + '%"></i><s style="left:' + a.prosent + '%"></s></div>' +
        '<p class="st-sm">Mest sannsynlig rundt ' + a.prosent + ' % av poengene. Bygger på ' + a.grunnlag + ' svar (' + a.eksamenssvar + ' på eksamensoppgaver)' + (a.nok ? '' : '. Det er for lite til et sikkert anslag, så intervallet er bredt') + '.</p>' +
        '<p class="st-forbehold">Dette er en KI-vurdering ut fra svarene dine, ikke en fasit. Eksamen kan gå både bedre og dårligere.</p>' +
        (a.temaer && a.temaer.length ? '<details><summary class="st-sm">Per tema</summary>' + a.temaer.map(function (t) {
          return '<div class="st-rad st-sm"><span>' + esc(tittel(t.tema)) + ' <i>(' + t.vekt + ' % av eksamen)</i></span><span>' + t.andel + ' % · ' + t.svar + ' svar</span></div>'; }).join('') + '</details>' : '');
    } else if (a && a.feil) o += '<p class="st-feil">' + esc(a.feil) + '</p>';
    else o += '<p class="st-sm">Tren på tidligere eksamensoppgaver med Dashman i eksamensmodus. Ut fra svarene dine kan du få et anslag på hvor mange prosent av poengene du kan regne med på eksamen.</p>';
    return o + '<div class="st-knapperad"><button type="button" class="st-btn o" data-h="eksamenstrening">Tren med Dashman</button>' +
      '<button type="button" class="st-btn g" data-h="anslag"' + (a && a.venter ? ' disabled' : '') + '>' + (a && a.venter ? 'Regner …' : a && a.prosent != null ? 'Regn ut på nytt' : 'Anslå eksamensresultat') + '</button></div></div>';
  }
  function regelRad() {
    var r = profilRader();
    if (!r.length) return '<p class="st-ind">Ta en quiz, så får du råd her.</p>';
    function min(kk, g) { return r.filter(function (x) { return x.s[kk] != null && x.s[kk] < g; }).sort(function (a, b) { return a.s[kk] - b.s[kk]; }).slice(0, 2); }
    var f = min('f', 0.7), p = min('p', 0.7), h = min('h', 0.6);
    var ingen = function (kk) { return !r.some(function (x) { return x.s[kk] != null; }); };
    return radKort({
      forstaelse: { undertemaer: f, tiltak: f.length ? ['Les teorien og se videoen før du regner mer.', 'Forklar med egne ord hvorfor fasiten blir som den blir.'] : [] },
      presisjon: { undertemaer: p, ingenData: ingen('p'), tiltak: p.length ? ['Skriv alle mellomregninger og enheter.', 'Gjør et overslag og sjekk at svaret er rimelig.'] : [] },
      hurtighet: { undertemaer: h, ingenData: ingen('h'), tiltak: h.length ? ['Regn oppgaver med tidtaking.'] : [] },
    });
  }
  // KI svarer med navnene på undertemaene. Finn dem igjen i profilen, så de kan lenkes.
  function fraKi(rad) {
    var rader = profilRader(), ut = {};
    RAD_DELER.forEach(function (d) {
      var x = rad[d.k] || {};
      ut[d.k] = { tiltak: x.tiltak || [], formel: x.formel || '', undertemaer: (x.undertemaer || []).map(function (navn) {
        var n = String(navn).trim().toLowerCase();
        return rader.find(function (y) { return S[y.t].undertemaer[y.u].toLowerCase() === n; }) || null;
      }).filter(Boolean) };
    });
    return ut;
  }

  // ---------------------------------------------------------------- quiz
  var idag = function () { return new Date().toISOString().slice(0, 10); };
  function iDag(t) { return T.svar.filter(function (s) { return s.nettsted === NETTSTED && s.tema === t && !s.rep && String(s.dato || '').slice(0, 10) === idag(); }).length; }
  function denneUken(t) { var g = Date.now() - 7 * 864e5; return T.svar.filter(function (s) { return s.nettsted === NETTSTED && s.tema === t && !s.rep && Date.parse(s.dato) >= g; }).length; }

  // To riktige på rad gir ett nivå opp, begrepsfeil ett ned, regnefeil beholder nivået (tanken var riktig).
  function velgNeste(t, brukt, ut) {
    var n = niva(t), rek = [n, n - 1, n + 1, n - 2, n + 2];
    for (var i = 0; i < rek.length; i++) {
      if (rek[i] < 0 || rek[i] > 2) continue;
      var l = Q.filter(function (x) { return x.vanskelighet === NIV[rek[i]] && brukt.indexOf(x.id) < 0 && (ut && ut.length ? ut.indexOf(x.tema + '/' + x.undertema) >= 0 : x.tema === t); });
      if (!l.length) continue;
      var usett = l.filter(function (x) { return !T.svar.some(function (s) { return s.id === x.id; }); });
      var u = usett.length ? usett : l;
      return u[Math.floor(Math.random() * u.length)];
    }
    return null;
  }
  function repSp(q) {
    var andre = T.svar.filter(function (s) { return s.nettsted === NETTSTED && s.tema !== q.tema && q.brukt.indexOf(s.id) < 0; });
    var feil = andre.filter(function (s) { return eff(s) !== 'riktig'; });
    var kilde = feil.length ? feil : andre;
    for (var i = 0; i < 10 && kilde.length; i++) {
      var s = kilde[Math.floor(Math.random() * kilde.length)], x = Q.find(function (y) { return y.id === s.id; });
      if (x) return x;
    }
    return null;
  }
  // Obligatorisk øving: godkjent når en quiz for øvingen har minst «krav» riktige innen fristen.
  // Godkjent: én gjennomføring med nok riktige, eller (egne spørsmål) nok grønne/oransje spørsmål til sammen over flere forsøk.
  function godkjentSamlet(o) {
    if (o.kilde !== 'egne' || !(o.sporsmal || []).length || (o.frist && Date.now() > Date.parse(o.frist))) return false;
    var l = ovStatus(o); return l.filter(function (x) { return x.status === 'ok' || x.status === 'kanskje'; }).length >= Math.min(o.krav, l.length);
  }
  function frivillig(o) { return +o.krav === 0; }
  function godkjent(o) { if (frivillig(o)) return false; return godkjentSamlet(o) || (T.quizer || []).some(function (q) { return q.ovelse === o.id && q.riktige >= Math.min(o.krav, q.antall || o.krav) && (!o.frist || Date.parse(q.fullfort) <= Date.parse(o.frist)); }); }
  function mineOvelser() { var a = aktivtKurs(), mine = a ? (a === 'egen' ? [] : [a.kurs]) : T.deltar.map(function (d) { return d.kurs; }); return (T.ovelser || []).filter(function (o) { return mine.indexOf(o.kurs) >= 0; }); }
  // Spørsmål i arbeidskrav ordnes etter delkapitlenes rekkefølge (temaenes og undertemaenes rekkefølge på nettstedet),
  // så studentene jobber sekvensielt. Innenfor et delkapittel beholdes rekkefølgen underviseren har.
  function delkapRang(x, tFall) {
    var tu = String(x.undertema || '').split('/'), tt = tu.length > 1 ? tu[0] : tFall, uu = tu.length > 1 ? tu[1] : tu[0];
    var kt = K[tt] || S[tt] || {}, ti = Object.keys(K).indexOf(tt), ui = Object.keys(kt.undertemaer || {}).indexOf(uu);
    return (ti < 0 ? 999 : ti) * 1000 + (ui < 0 ? 999 : ui);
  }
  function sorterDelkap(liste, tFall) {
    return liste.map(function (x, i) { return [delkapRang(x, tFall), i, x]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (a) { return a[2]; });
  }
  // Arbeidskravets spørsmål med opprinnelig plass (_i), og automatisk gruppering av tilpasset-tripler uten «gruppe».
  function ovRaa(o) {
    var raw = (o.sporsmal || []).map(function (x, i) { return Object.assign({}, x, { _i: i }); });
    if (raw.length >= 3 && raw.length % 3 === 0 && !raw.some(function (x) { return x.gruppe != null; }) && raw.every(function (x, j) {
      var a = raw[j - j % 3], tre = raw.slice(j - j % 3, j - j % 3 + 3);
      return x.undertema === a.undertema && tre.map(function (y) { return y.vanskelighet; }).sort().join() === 'lett,middels,vanskelig'; })) gjettGrupper(raw, 'auto');
    return raw;
  }
  // Status per spørsmål i et arbeidskrav, ut fra alle svarene studenten har gitt (siste svar teller):
  // ok (grønt), kanskje (oransje: Dashman i tvil), nei (rødt), ingen (ikke svart).
  function ovStatus(o) {
    var pre = 'ov-' + String(o.id).slice(0, 8) + '-';
    return grupper(ovRaa(o)).map(function (g) {
      var ider = g.map(function (x) { return pre + x._i; }), siste = null;
      (T.svar || []).forEach(function (s) { if (ider.indexOf(s.id) >= 0 && !s.rep) siste = s; });
      // Krever øvingen bilde, er et innskrevet riktig svar ikke nok: utregningen må også være godkjent (rekkefølgen er fri).
      var kiOk = siste && siste.ki && (siste.ki.status === 'godkjent' || siste.ki.status === 'kanskje');
      // Klarte ikke KI-en å vurdere bildet (teknisk feil), venter det på gjennomsyn: oransje, ikke rødt.
      var st = !siste ? 'ingen' : siste.ki && (siste.ki.status === 'kanskje' || (!siste.ki.status && siste.ki.gjennomsyn === 'venter')) ? 'kanskje' : (siste.ki && siste.ki.status === 'godkjent') || (siste.type === 'riktig' && (o.svarform !== 'bilde' || kiOk)) ? 'ok' : 'nei';
      return { tekst: g[0].tekst, ider: ider, status: st };
    });
  }
  var STATUSNAVN = { ok: 'Godkjent', kanskje: 'Under vurdering', nei: 'Ikke godkjent', ingen: 'Ikke svart' };
  function ovOversiktHtml(o, naId) {
    var l = ovStatus(o), n = function (s) { return l.filter(function (x) { return x.status === s; }).length; }, krav = Math.min(o.krav, l.length);
    var ok = n('ok') + n('kanskje') >= krav;
    return '<div class="st-ovoversikt"><div class="st-ovprikker">' + l.map(function (x, i) {
        var kl = 'st-ovprikk ' + x.status + (naId && x.ider.indexOf(naId) >= 0 ? ' na' : ''), tt = (i + 1) + ': ' + STATUSNAVN[x.status];
        return naId ? '<button type="button" class="' + kl + '" data-h="ovGa" data-i="' + i + '" title="' + tt + ' – gå til spørsmålet">' + (i + 1) + '</button>'
          : '<span class="' + kl + '" title="' + tt + '">' + (i + 1) + '</span>'; }).join('') + '</div>' +
      // Bare kravet under tallene. Fargen sier status: grønn godkjent, oransje under vurdering (godkjent hvis «kanskje»-svarene holder), rød ikke godkjent ennå. Forklaring bak (i).
      '<div class="st-ovkrav"><b class="st-ovtotal ' + (n('ok') >= krav ? 'ok' : ok ? 'kanskje' : 'nei') + '">Krav: ' + krav + ' av ' + l.length + '</b>' +
      '<button type="button" class="st-ovinfoknapp" data-h="ovInfo" aria-label="Hva betyr fargene?">i</button></div>' +
      '<div class="st-ovinfo st-sm"><p><span class="st-ovprikk ok">1</span> godkjent · <span class="st-ovprikk kanskje">2</span> under vurdering · <span class="st-ovprikk nei">3</span> ikke godkjent · <span class="st-ovprikk ingen">4</span> ikke svart</p>' +
      '<p>Du har ' + n('ok') + ' godkjent' + (n('kanskje') ? ' og ' + n('kanskje') + ' under vurdering' : '') + '. Kravet er ' + krav + '. Grønt krav: arbeidskravet er godkjent. Oransje: godkjent hvis svarene under vurdering holder. Rødt: ikke godkjent ennå.</p></div></div>';
  }
  function startOvelse(id) {
    var o = T.ovelser.find(function (x) { return x.id === id; }), t = o.tema.split('/')[1];
    if (!K[t] && !S[t]) return varsle('Temaet finnes ikke lenger.', true);
    var ut = kravIder(o).map(function (id) { return id.split('/').slice(1).join('/'); });
    // Egne spørsmål: i delkapitlenes rekkefølge (sekvensielt). Spørsmålsbanken: tilpasset nivået, eventuelt bare valgte undertemaer.
    // Arbeidskrav laget med «Tilpasset nivå» der KI-en glemte «gruppe»: ser spørsmålene ut som lett/middels/vanskelig-tripler
    // om samme undertema, slås de sammen her, så studenten får 12 spørsmål og ikke 36.
    var raw = ovRaa(o);
    if (raw.length >= 3 && raw.length % 3 === 0 && !raw.some(function (x) { return x.gruppe != null; }) && raw.every(function (x, j) {
      var a = raw[j - j % 3], tre = raw.slice(j - j % 3, j - j % 3 + 3);
      return x.undertema === a.undertema && tre.map(function (y) { return y.vanskelighet; }).sort().join() === 'lett,middels,vanskelig'; })) gjettGrupper(raw, 'auto');
    // Tilfeldige tall og rekkefølge er faste for hver student (frø fra bruker og arbeidskrav): samme oppgaver på
    // telefon og PC og neste gang arbeidskravet åpnes, men forskjellige tall fra student til student.
    var fro = (bruker && bruker.id || '') + ':' + o.id, rngR = lagRng(fro + ':rekkefolge');
    var liste = o.kilde === 'egne' ? (o.tilfeldig ? raw.map(function (x) { return [rngR(), x]; }).sort(function (a, b) { return a[0] - b[0]; }).map(function (a) { return a[1]; }) : sorterDelkap(raw, t)).map(function (x) { if (!erMal(x)) return x; try { return Object.assign(lagVariant(x, lagRng(fro + ':' + x._i)), { gruppe: x.gruppe, _i: x._i }); } catch (e) { return null; } }).map(function (x, i) {
      if (!x) return null;
      var tu = String(x.undertema || ut[0] || '').split('/'), tt = tu.length > 1 ? tu[0] : t, uu = tu.length > 1 ? tu[1] : tu[0];
      return Object.assign({}, x, { id: 'ov-' + o.id.slice(0, 8) + '-' + (x._i != null ? x._i : i), tema: K[tt] || S[tt] ? tt : t, undertema: uu || '', vanskelighet: x.vanskelighet || 'middels', forventet_tid_s: x.forventet_tid_s || 90, forklaring: x.forklaring || '' });
    }).filter(Boolean) : null;
    if (liste) liste = grupper(liste);   // tilpasset nivå: varianter av samme spørsmål samles, nesteSp velger én
    var n = liste ? liste.length : o.antall;
    if (!n) return varsle('Arbeidskravet har ingen spørsmål ennå.', true);
    T.q = { tema: t, nr: 0, hoved: n, antall: n, brukt: [], res: [], hovedRes: [], rekke: 0, ovelse: o, liste: liste, ut: ut, forsok: nyUuid() };
    // Fortsett der du slapp: spørsmål som allerede er godkjent (eller under vurdering) fra før, hoppes over.
    // Svarene ligger i databasen, så dette virker også på en annen enhet og etter at appen er lukket.
    if (liste && o.kilde === 'egne') {
      var nOk = ovStatus(o).filter(function (g) { return g.status === 'ok' || g.status === 'kanskje'; }).length;
      T.q.hoppOk = true;
      if (nOk) { varsle(nOk === n ? 'Alle spørsmålene er allerede godkjent.' : 'Du fortsetter der du slapp. ' + nOk + ' av ' + n + ' spørsmål er allerede godkjent.'); }
    }
    nesteSp();
    if (T.q.ferdig) { avsluttQuiz(); return ga('resultat'); }
    ga('quiz');
  }
  // Lagres når quizen er ferdig. Øvingsquizer teller mot godkjenning.
  function avsluttQuiz() {
    var q = T.q; if (q.lagret) return; q.lagret = true;
    // Arbeidskrav: antallet er det planlagte (overhoppede spørsmål teller som ikke riktige), så kravet ikke kan omgås.
    var antall = q.ovelse ? Math.max(q.hoved, q.hovedRes.length) : q.hovedRes.length; if (!q.hovedRes.length) return;
    var riktige = q.hovedRes.filter(function (x) { return x === 'riktig'; }).length;
    if (q.ovelse && q.ovelse.kilde === 'egne' && (q.ovelse.sporsmal || []).length) riktige = ovStatus(q.ovelse).filter(function (x) { return x.status === 'ok' || x.status === 'kanskje'; }).length;
    var rad = { nettsted: NETTSTED, tema: q.tema, ovelse: q.ovelse ? q.ovelse.id : null, antall: antall, riktige: riktige };
    if (q.gjennomsyn) rad.forsok = q.forsok;   // et bilde i forsøket venter på gjennomsyn: avvises det, slettes forsøket
    T.quizer.push(Object.assign({ fullfort: new Date().toISOString() }, rad));
    k.from('studie_quiz').insert(rad).then(function (r) {
      // Er ikke databasen oppdatert med kolonnen «forsok» ennå, lagres resultatet uten den.
      if (r.error && rad.forsok && /forsok/.test(r.error.message || '')) { delete rad.forsok; return k.from('studie_quiz').insert(rad); }
      return r;
    }).then(sjekk).then(function () { try { if (window.parent !== window) window.parent.postMessage({ type: 'fh-quiz', ovelse: rad.ovelse }, location.origin); } catch (e) {} })
      .catch(function (e) { varsle('Resultatet ble ikke lagret: ' + feilmelding(e), true); });
  }
  // ---------------------------------------------------------------- Min quiz (studenten designer selv, Bens beslutning 18. nov. 2026)
  // Quizen er frivillig hjelp gjennom semesteret, ikke noe faglæreren lager. Studenten velger hvor mange spørsmål om
  // dagen og hva de skal handle om (denne ukas tema + repetisjon fra tidligere uker), eller lar Dashman velge ut fra
  // kunnskapsprofilen (svake temaer og det som er lenge siden). Lagres i studie_innstillinger.niva._quiz.
  function mq() { var q = (T.inn.niva || {})._quiz; return q && typeof q === 'object' ? q : null; }
  function settMq(q) { T.inn.niva = Object.assign({}, T.inn.niva, { _quiz: Object.assign({}, mq() || {}, q) }); lagreInn(); }
  function dagensSvar() { var d = idag(); return T.svar.filter(function (s) { return s.nettsted === NETTSTED && !s.rep && String(s.id).indexOf('ov-') !== 0 && String(s.dato || '').slice(0, 10) === d; }).length; }
  function svakhet(t) {
    var l = mineSvar(t).slice(-12); if (!l.length) return 0.5;
    var feil = l.filter(function (s) { return eff(s) !== 'riktig'; }).length / l.length;
    var sist = Date.parse(l[l.length - 1].dato) || 0, dager = (Date.now() - sist) / 864e5;
    return feil + Math.min(0.5, dager / 28);   // feil teller mest; lenge siden gir litt ekstra (repetisjon med mellomrom)
  }
  function dagensTemaer(n) {
    var v = loypeTemaer().filter(function (t) { return S[t]; }), uke = ukensTema(), i = v.indexOf(uke), q = mq() || {};
    var tidligere = v.slice(0, Math.max(0, i)), ut = [];
    if (q.dashman) {
      var veid = tidligere.map(function (t) { return [svakhet(t) + Math.random() * 0.2, t]; }).sort(function (a, b) { return b[0] - a[0]; }).map(function (a) { return a[1]; });
      for (var k2 = 0; k2 < n; k2++) ut.push(k2 % 2 === 0 && S[uke] ? uke : (veid[(k2 >> 1) % Math.max(1, veid.length)] || uke));
    } else {
      var bak = q.bakover === 'alle' ? tidligere : tidligere.slice(Math.max(0, tidligere.length - (+q.bakover || 0)));
      var nRep = bak.length ? Math.round(n * (q.bakover && q.bakover !== '0' ? 0.4 : 0)) : 0;
      for (var j = 0; j < n - nRep; j++) ut.push(S[uke] ? uke : bak[j % bak.length]);
      for (var r = 0; r < nRep; r++) ut.push(bak[Math.floor(Math.random() * bak.length)]);
    }
    return ut.filter(Boolean);
  }
  function startDagensQuiz(flere) {
    var q = mq() || {}, n = +q.antall || 1, igjen = flere ? n : Math.max(0, n - dagensSvar());
    if (!igjen) return ga('ferdigIdag', { t: ukensTema() });
    var tm = dagensTemaer(igjen), brukt = [], liste = [];
    tm.forEach(function (t) { var x = velgNeste(t, brukt.concat(T.svar.filter(function (s) { return String(s.dato || '').slice(0, 10) === idag(); }).map(function (s) { return s.id; }))); if (x) { brukt.push(x.id); liste.push([x]); } });
    if (!liste.length) return varsle('Fant ingen spørsmål til dagens quiz. Velg temaer under «Design din løype».', true);
    T.q = { tema: tm[0], nr: 0, hoved: liste.length, antall: liste.length, brukt: [], res: [], hovedRes: [], rekke: 0, liste: liste, dagens: true, forsok: nyUuid() };
    nesteSp(); ga('quiz');
  }
  function minQuizValg() {
    var q = mq() || {}, pa = q.pa !== false && mq() !== null, r = function (navn, verdi, tekst, valgt) { return '<label class="st-valg"><input type="radio" name="' + navn + '" value="' + verdi + '"' + (valgt ? ' checked' : '') + '> ' + tekst + '</label>'; };
    return '<h2>Min quiz</h2><p class="st-sm">Frivillig hjelp gjennom semesteret: noen spørsmål hver dag fra temaet du jobber med nå, og repetisjon av det du har hatt. Du bestemmer selv, eller lar Dashman velge.</p>' +
      r('st-mq-antall', '0', 'Ingen daglig quiz', !pa) + r('st-mq-antall', '1', 'Ett spørsmål om dagen', pa && (+q.antall || 1) === 1) + r('st-mq-antall', '3', 'Tre spørsmål om dagen', pa && +q.antall === 3) + r('st-mq-antall', '5', 'Fem spørsmål om dagen', pa && +q.antall === 5) +
      (pa ? '<h3>Hva skal spørsmålene handle om?</h3>' +
        r('st-mq-hva', 'dashman', 'La Dashman velge: denne ukas tema, og repetisjon av det du sliter med eller ikke har sett på en stund', !!q.dashman) +
        r('st-mq-hva', 'selv', 'Jeg velger selv:', !q.dashman) +
        (!q.dashman ? '<label class="st-sm" style="margin-left:1.6rem">Repetisjon fra tidligere uker <select data-mq="bakover">' + [['0', 'ingen, bare denne uka'], ['1', 'forrige uke'], ['2', 'de to siste ukene'], ['4', 'de fire siste ukene'], ['alle', 'alle tidligere uker']].map(function (o) { return '<option value="' + o[0] + '"' + (String(q.bakover || '0') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' : '') : '') +
      '<p class="st-sm">Vil du øve mer på ett tema, åpner du uka i Ukeplanen min og trykker «Øv på temaet».</p>';
  }
  function startQuiz(t, flere) {
    var dag = false;   // «Øv på temaet»: alltid et helt sett; den daglige quizen er startDagensQuiz
    var hoved = dag ? Math.max(0, PER_DAG - iDag(t)) : OKT;
    if (!hoved) return ga('ferdigIdag', { t: t });
    // Repetisjon bare når det finnes svar fra andre temaer å repetere.
    var kandidater = {}; T.svar.forEach(function (s) { if (s.nettsted === NETTSTED && s.tema !== t && Q.some(function (x) { return x.id === s.id; })) kandidater[s.id] = 1; });
    var rep = T.inn.repetisjon ? Math.min(dag ? 1 : REP, Object.keys(kandidater).length) : 0;
    T.q = { tema: t, nr: 0, hoved: hoved, antall: hoved + rep, brukt: [], res: [], hovedRes: [], rekke: 0, forsok: nyUuid() };
    nesteSp();
    ga('quiz');
  }
  // ---------------------------------------------------------------- tallsvar (arbeidskrav uten flervalg)
  // Studenten skriver tall med enhet. Appen gjør om dekadiske prefikser (mC ↔ C), sjekker verdien og antall gjeldende
  // siffer. Riktig verdi med feil antall siffer, eller svar som er nesten riktige (avrundet underveis), gir et spørsmål om å
  // sjekke svaret i stedet for «feil». Andre gang godtas sifferavvik; et avrundingsavvik teller da som feil.
  var PREFIKS = { p: -12, n: -9, u: -6, m: -3, c: -2, d: -1, k: 3, M: 6, G: 9 };
  function lesTall(r) {
    var t = String(r == null ? '' : r).replace(/\$/g, '').replace(/\\(?:mathrm|text|mathit)\{([^}]*)\}/g, '$1').replace(/\\[,;: ]|~/g, ' ')
      .replace(/\\cdot|\\times|·|×/g, '*').replace(/−/g, '-').replace(/\\mu\s*|μ|µ/g, 'u').replace(/\\Omega|Ω/g, 'ohm').replace(/[{}]/g, '');
    if (t.lastIndexOf('=') >= 0) t = t.slice(t.lastIndexOf('=') + 1);
    // Brøk: «3/4», «-1/2 A» eller \frac{3}{4}. En brøk er eksakt, så alle antall siffer godtas.
    var br = /^\s*([-+]?)\s*\\[dt]?frac\s*(\d+(?:[.,]\d+)?)\s*(\d+(?:[.,]\d+)?)|^\s*([-+]?)\s*\(?\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*\)?(?![\d.,^])/.exec(t);
    if (br) {
      var bt = +(br[2] || br[5]).replace(',', '.'), bn = +(br[3] || br[6]).replace(',', '.');
      if (bn) return { v: ((br[1] || br[4]) === '-' ? -1 : 1) * bt / bn, sMin: 1, sMax: 99, enhet: t.slice(br.index + br[0].length).replace(/^\s*\*?\s*/, '').replace(/\s+/g, '').replace(/[.]$/, ''), brok: true };
    }
    var m = /([-+]?\s*\d+(?:[.,]\d+)?|[-+]?\s*[.,]\d+)(?:\s*[eE]\s*([-+]?\d+)|\s*\*\s*10\s*\^\s*\(?\s*([-+]?\d+)\s*\)?)?/.exec(t);
    if (!m) return null;
    var mant = m[1].replace(/\s/g, '').replace(',', '.'), eks = +(m[2] || m[3] || 0);
    var sifre = mant.replace(/^[-+]/, ''), harPunkt = sifre.indexOf('.') >= 0, d = sifre.replace('.', '').replace(/^0+/, '');
    var sMax = Math.max(1, d.length), sMin = harPunkt ? sMax : Math.max(1, d.replace(/0+$/, '').length);
    var enhet = t.slice(m.index + m[0].length).replace(/^\s*\*?\s*/, '').replace(/\s+/g, '').replace(/[.]$/, '');
    return { v: parseFloat(mant) * Math.pow(10, eks), sMin: sMin, sMax: sMax, enhet: enhet };
  }
  function enhetFaktor(su, fu) {
    if (su === fu) return 1;
    var deler = function (u) { var l = [[0, u]]; if (u.length > 1 && PREFIKS[u[0]] != null) l.push([PREFIKS[u[0]], u.slice(1)]); return l; };
    var a = deler(su), b = deler(fu);
    for (var i = 0; i < a.length; i++) for (var j = 0; j < b.length; j++) if (a[i][1] === b[j][1]) return Math.pow(10, a[i][0] - b[j][0]);
    return NaN;
  }
  function rundSig(x, n) { return x === 0 ? 0 : +x.toPrecision(n); }
  // Gjeldende siffer i svaret = det minst nøyaktige måltallet i oppgaveteksten (NOTASJON.md, hovedregel 1). Måltall er tall med
  // enhet eller tierpotens (6·10^10 elektroner = 1 siffer, 2.50 m = 3). Eksponenter, indekser (q_1) og små heltall foran ord
  // («2 ladninger») teller ikke.
  function minSiffer(tekst) {
    var t = String(tekst || '').replace(/\$/g, ' ').replace(/\\(?:mathrm|text|mathit|operatorname)\{([^}]*)\}/g, '$1').replace(/\\[,;: ]|~/g, ' ')
      .replace(/\\cdot|\\times|·|×/g, '*').replace(/−/g, '-').replace(/\\mu\s*|μ|µ/g, 'u').replace(/\\Omega|Ω/g, 'ohm').replace(/[{}]/g, '');
    var re = /(^|[^\w.^_])(\d+(?:[.,]\d+)?)(\s*(?:[eE]\s*[-+]?\d+|\*\s*10\s*\^\s*\(?\s*[-+]?\d+\s*\)?))?(\s*)([a-zA-ZæøåÆØÅ°%/]*)/g, m, best = 0;
    while ((m = re.exec(t))) {
      var mant = m[2].replace(',', '.'), eks = !!m[3], ord = m[5], punkt = mant.indexOf('.') >= 0;
      if (!eks && !ord) continue;                                         // tall uten enhet: ikke et måltall
      if (!eks && !punkt && mant.length === 1 && ord.length > 3) continue; // «2 ladninger», «3 elektroner»: telletall
      if (+mant === 0) continue;                                          // «x = 0», «0 V»: nullpunkt, ikke måltall
      var d = mant.replace('.', '').replace(/^0+/, ''), n = Math.max(1, d.length);   // 300 m regnes som 3 (tvetydig, rund ikke unødig hardt)
      if (!best || n < best) best = n;
    }
    return best || null;
  }
  // Kravet til antall siffer for et tallsvar: minst nøyaktige måltall i teksten, ellers sifrene i fasiten (eller malens siffer).
  function sifferKrav(x, f) {
    var n0 = x.verdi != null ? (+x.siffer || 3) : f.sMax, nt = minSiffer(x.tekst);
    return nt ? (x.verdi != null ? nt : Math.min(nt, n0)) : n0;
  }
  // Fasiten som vises (og sendes til Dashman/KI) skrives med riktig antall siffer etter hovedregelen.
  function sifTekst(y, n) {
    if (!isFinite(y)) return '?'; if (y === 0) return '0';
    var ex = Math.floor(Math.log10(Math.abs(+y.toPrecision(n))));
    if (ex >= 5 || ex <= -4 || (ex >= n && n < ex + 1)) return '$' + (y / Math.pow(10, ex)).toPrecision(n) + ' \\cdot 10^{' + ex + '}$';
    return y.toPrecision(n);
  }
  function sifferFasit(x) {
    var f = lesTall(x.riktig); if (!f) return;
    var n = sifferKrav(x, f), v = x.verdi != null ? x.verdi : f.v;
    x.fasitSiffer = x.verdi != null ? 12 : f.sMax;
    if (x.verdi == null && n >= f.sMax) return;
    x.verdi = v; x.siffer = n; x.riktig = sifTekst(v, n) + (f.enhet ? ' ' + f.enhet.replace(/^u/, 'µ').replace(/ohm/, 'Ω') : '');
  }
  function vurderTall(x, inn, gjentatt) {
    var f = lesTall(x.riktig); if (!f) return { type: 'riktig' };   // fasit uten tall: kan ikke sjekkes, godtas
    var fv = x.verdi != null ? x.verdi : f.v, fu = f.enhet, n = sifferKrav(x, f);
    var st = lesTall(inn);
    if (!st || !isFinite(st.v)) return { sporsmal: 'Skriv svaret som et tall, gjerne med enhet, f.eks. «4.5 mC» eller «2.1e-3 N».' };
    var fak = 1;
    if (fu && !st.enhet) { if (gjentatt !== 'enhet') return { sporsmal: 'Husk enheten! Skriv svaret med enhet (her: ' + fu.replace(/^u/, 'µ') + ' eller en annen med prefiks).', igjen: 'enhet' }; }
    else if (st.enhet && fu) { fak = enhetFaktor(st.enhet, fu); if (!isFinite(fak)) return { type: 'begrep', melding: 'Enheten «' + st.enhet + '» passer ikke her.' }; }
    var sv = st.v * fak, lik = function (m) { return Math.abs(rundSig(sv, m) - rundSig(fv, m)) <= Math.abs(rundSig(fv, m)) * 1e-9 + 1e-300; };
    // Brøk: eksakt svar. Har oppgaven måltall (endelig antall gjeldende siffer), skal svaret skrives som desimaltall:
    // riktig verdi godkjennes da med en kommentar, som for feil antall siffer.
    if (st.brok && lik(n)) return minSiffer(x.tekst) ? { type: 'riktig', melding: 'Godkjent, men skriv svaret som desimaltall med ' + n +
      ' gjeldende siffer (like mange som det minst nøyaktige måltallet i oppgaven), ikke som brøk.' } : { type: 'riktig' };
    if (lik(n) && n >= st.sMin && n <= st.sMax) return { type: 'riktig' };
    // Riktig verdi med feil antall gjeldende siffer: godkjent, men med en kommentar (Bens regel 17. november 2026).
    // Verdien sjekkes med studentens egne siffer (men ikke flere enn fasiten er kjent med).
    var m = Math.min(st.sMax, x.fasitSiffer || (x.verdi != null ? 12 : f.sMax));
    if (lik(m) || (lik(n) && Math.abs(rundSig(sv, n) - sv) <= Math.abs(sv) * 1e-9 + 1e-300)) {   // «-1.0e-8» når 1 siffer er riktig
      var har = st.sMin === st.sMax ? st.sMax : st.sMin + '–' + st.sMax;
      return { type: 'riktig', melding: 'Godkjent, men feil antall gjeldende siffer: svaret ditt har ' + har + ', og her skal det ha ' + n +
        ' (like mange som det minst nøyaktige måltallet i oppgaven).' };
    }
    // Riktig tallverdi, men feil fortegn (f.eks. ladningen til et legeme med overskudd av elektroner): si det, og gi ett forsøk til.
    if (fv !== 0 && sv !== 0 && (sv < 0) !== (fv < 0) && Math.abs(Math.abs(sv) - Math.abs(fv)) / Math.abs(fv) < 0.03) {
      if (gjentatt === 'fortegn') return { type: 'regnefeil', melding: 'Tallverdien er riktig, men fortegnet er feil.' };
      return { sporsmal: 'Tallverdien ser riktig ut, men sjekk fortegnet. Skal svaret være positivt eller negativt?', igjen: 'fortegn' };
    }
    if (fv !== 0 && Math.abs(sv - fv) / Math.abs(fv) < 0.03) {
      if (gjentatt === 'avrunding') return { type: 'regnefeil', melding: 'Svaret er nær, men ikke riktig. Kanskje du rundet av for tidlig underveis?' };
      return { sporsmal: 'Svaret ditt er veldig nær, men ikke helt riktig. Har du rundet av underveis i utregningen? Regn med flere siffer til slutt, og sjekk svaret.', igjen: 'avrunding' };
    }
    return { type: 'regnefeil' };
  }
  // Retter et svar som ikke er godkjent: forrige forsøk tas ut av resultatet (det står igjen i statistikken), og det nye vurderes.
  function nullstillSvar(q) {
    var x = q.na; if (q.svart == null) return;
    q.res.pop(); if (!x.rep && !x.omvei) q.hovedRes.pop();
    q.svart = null; q.kiSvar = null; q.kiBilde = false; q.kiGodkjent = false; q.sporLagre = false;
  }
  function oppdaterTall() {
    var q = T.q, el = document.getElementById('st-tallsvar'), inn = el ? el.value.trim() : '';
    if (!inn) return varsle('Skriv svaret ditt først.', true);
    if (q.svart != null) nullstillSvar(q);
    tallSvar();
  }
  function tallSvar() {
    var q = T.q, x = q.na, el = document.getElementById('st-tallsvar'), inn = el ? el.value.trim() : '';
    if (!inn) return varsle('Skriv svaret ditt først.', true);
    x.tallInn = inn;
    var r = vurderTall(x, inn, x.tallSist);
    if (r.sporsmal) { x.tallMelding = r.sporsmal; x.tallSist = r.igjen || x.tallSist; return tegn(); }
    x.tallMelding = r.melding || null;
    if (r.type === 'riktig') return svar(0);
    x.alt.push({ svar: inn, type: r.type }); svar(x.alt.length - 1);
  }
  function nesteSp() {
    var q = T.q, x = null, rep = false;
    // Arbeidskrav: godkjente spørsmål fra tidligere økter telles som riktige og hoppes over.
    // (Også spørsmål du har fått godkjent via en «omvei» tidligere i økta.)
    if (q.hoppOk && q.liste) {
      var okIder = {}; ovStatus(q.ovelse).forEach(function (g) { if (g.status === 'ok' || g.status === 'kanskje') g.ider.forEach(function (id) { okIder[id] = true; }); });
      while (q.nr < q.hoved && q.liste[q.nr].some(function (y) { return okIder[y.id]; })) { q.res.push('riktig'); q.hovedRes.push('riktig'); q.nr++; }
      if (q.nr >= q.hoved) { q.ferdig = true; return; }
    }
    if (q.nr >= q.hoved) { x = repSp(q); rep = !!x; }
    if (!x && q.nr < q.hoved) x = q.liste ? velgVariant(q.liste[q.nr]) : velgNeste(q.tema, q.brukt, q.ut);
    if (!x) { q.ferdig = true; return; }
    q.brukt.push(x.id);
    lagNa(q, x, rep);
  }
  function lagNa(q, x, rep, omvei) {
    var alt = x.tall ? [{ svar: x.riktig, type: 'riktig' }] : [{ svar: x.riktig, type: 'riktig' }].concat(x.feil || []).map(function (a) { return [Math.random(), a]; }).sort(function (a, b) { return a[0] - b[0]; }).map(function (a) { return a[1]; });
    stoppTale();
    q.na = Object.assign({}, x, { alt: alt, rep: rep, omvei: !!omvei, start: performance.now() }); q.svart = null;
    if (x.tall) sifferFasit(q.na);
    if (q.forstatt && q.forstatt.id !== x.id) q.forstatt = null; q.kiGodkjent = false; q.kiSvar = null; q.kiBilde = false; q.bilde = null; q.tekst = '';
  }
  function svar(i) {
    var q = T.q, x = q.na, a = x.alt[i], tid = (performance.now() - x.start) / 1000;
    if (q.svart != null) return;
    q.svart = i;
    var s = { id: x.id, nettsted: NETTSTED, tema: x.tema, undertema: x.undertema, v: x.vanskelighet, type: a.type, tid: tid, forv: x.forventet_tid_s, rep: x.rep, ki: null, dato: new Date().toISOString() };
    T.svar.push(s); q.res.push(a.type); if (!x.rep && !x.omvei) q.hovedRes.push(a.type); q.sist = s;
    var fs = q.forstatt && q.forstatt.id === x.id ? q.forstatt : null;
    if (fs && a.type === 'riktig') {
      // Bildet fra et tidligere forsøk viste forståelse; nå er svaret riktig, så spørsmålet er godkjent uten nytt bilde.
      godkjennSp(q, fs.gjs || fs.d.sikkerhet === 'lav'); q.kiSvar = fs.d; q.kiBilde = true;
      s.ki = { vurdering: fs.d.vurdering, sikkerhet: fs.d.sikkerhet, tilbakemelding: fs.d.tilbakemelding, kilde: 'bilde', status: q.kiGodkjent === 'kanskje' ? 'kanskje' : 'godkjent' };
    }
    var rad = { nettsted: NETTSTED, sporsmal: x.id, tema: x.tema, undertema: x.undertema, vanskelighet: x.vanskelighet, type: a.type,
      tid_s: Math.round(tid * 10) / 10, forventet_s: x.forventet_tid_s, repetisjon: x.rep, valgt: a.type === 'riktig' ? null : String(a.svar || '').slice(0, 300) };
    // Feilsvaret (valgt) brukes i ukas innsikt for underviseren. Mangler kolonnen (SQL ikke kjørt), lagres svaret uten.
    var settInn = function (r0) { return k.from('studie_svar').insert(r0).select('id').single(); };
    s.lagret = settInn(rad).then(function (r) { if (r.error && /valgt/.test(r.error.message || '')) { delete rad.valgt; return settInn(rad); } return r; })
      .then(function (r) { s.dbid = sjekk(r).id; if (s.ki) k.from('studie_svar').update({ ki: s.ki }).eq('id', s.dbid).then(function () {}); return s.dbid; })
      .catch(function (e) { varsle('Svaret ble ikke lagret: ' + feilmelding(e), true); });
    if (!x.rep) {
      var t = x.tema, n = niva(t);
      if (a.type === 'riktig') { q.rekke++; if (q.rekke >= 2) { n = Math.min(2, n + 1); q.rekke = 0; } }
      else { q.rekke = 0; if (a.type === 'begrep') n = Math.max(0, n - 1); }
      if (n !== niva(t)) { T.inn.niva = Object.assign({}, T.inn.niva); T.inn.niva[nokkel(t)] = n; lagreInn(); }
    }
    tegn();
  }
  // Arbeidskrav: trykk på et nummer for å gå til det spørsmålet. Et senere spørsmål flyttes fram og tas nå.
  // Et spørsmål du har vært på, åpnes som en «omvei»: svaret lagres (og kan gjøre spørsmålet godkjent),
  // og «Tilbake» tar deg til spørsmålet du var på.
  var OMVEI_FELT = ['na', 'svart', 'kiGodkjent', 'kiSvar', 'kiBilde', 'bilde', 'tekst', 'forstatt', 'sist'];
  function gaTilSp(gi) {
    var q = T.q; if (!q || !q.liste || !q.ovelse) return;
    var gs = ovStatus(q.ovelse)[gi] || {}, erOk = gs.status === 'ok' || gs.status === 'kanskje', ider = gs.ider || [], li = q.liste.findIndex(function (g) { return g.some(function (y) { return ider.indexOf(y.id) >= 0; }); });
    if (li < 0) return;
    if (q.omvei) { tilbakeFraOmvei(); if (li === q.nr) return tegn(); }
    if (li === q.nr) return;
    stoppTale();
    if (li > q.nr && q.svart == null && !erOk) {
      q.brukt.pop(); q.liste.splice(q.nr, 0, q.liste.splice(li, 1)[0]); nesteSp(); return tegn();
    }
    var lagret = {}; OMVEI_FELT.forEach(function (f) { lagret[f] = q[f]; });
    q.omvei = { lagret: lagret, nr: li };
    // Et godkjent spørsmål kan øves på igjen uten at godkjenningen forsvinner (svaret lagres som repetisjon).
    lagNa(q, velgVariant(q.liste[li]), erOk, true);
    if (erOk) varsle('Spørsmål ' + (gi + 1) + ' er allerede godkjent. Du kan øve på det igjen uten at godkjenningen forsvinner.');
    tegn(); scrollTo(0, rot.getBoundingClientRect().top + scrollY - 80);
  }
  function tilbakeFraOmvei() {
    var q = T.q; if (!q || !q.omvei) return;
    stoppTale(); OMVEI_FELT.forEach(function (f) { q[f] = q.omvei.lagret[f]; }); q.omvei = null;
  }
  function videre() {
    var q = T.q;
    if (q.omvei) { tilbakeFraOmvei(); tegn(); return scrollTo(0, rot.getBoundingClientRect().top + scrollY - 80); }
    q.nr++;
    if (q.nr >= q.antall) { avsluttQuiz(); return ga('resultat'); }
    nesteSp(); if (q.ferdig) { avsluttQuiz(); return ga('resultat'); }
    tegn(); scrollTo(0, rot.getBoundingClientRect().top + scrollY - 80);
  }

  // ---------------------------------------------------------------- KI: tale, bilde, vurdering, råd
  var Tale = window.SpeechRecognition || window.webkitSpeechRecognition;
  var lytter = null;
  // Stopp talegjenkjenningen før noe nytt vises, så den ikke skriver inn i neste spørsmål.
  function stoppTale() { if (lytter) { var l = lytter; lytter = null; l.onresult = null; try { l.abort(); } catch (e) {} } }
  // Tale blir til tekst PÅ ENHETEN (processLocally). Lyden sendes aldri til noen tjeneste og lagres ikke; bare teksten brukes.
  // Kan ikke nettleseren gjøre det lokalt på norsk, startes ikke mikrofonen (vi faller aldri tilbake til en nettjeneste).
  var TALE_SPRAK = 'nb-NO', taleKlar = null, taleNei = false;
  function lokalTale() {
    if (taleKlar) return taleKlar;
    var opt = { langs: [TALE_SPRAK], processLocally: true };
    taleKlar = (typeof Tale.available !== 'function' ? Promise.resolve('unavailable') : Tale.available(opt)).then(function (st) {
      if (st === 'available') return true;
      if ((st === 'downloadable' || st === 'downloading') && typeof Tale.install === 'function') {
        varsle('Laster ned norsk talegjenkjenning til enheten din (bare første gang) …');
        return Tale.install(opt).then(function (ok) { return !!ok; });
      }
      return false;
    }).catch(function () { return false; });
    taleKlar.then(function (ok) { if (!ok) taleKlar = null; });
    return taleKlar;
  }
  var IKKE_LOKAL = 'Nettleseren din kan ikke gjøre om tale til tekst på enheten. Bruk dikteringsknappen på tastaturet i stedet, eller skriv svaret.';
  function tale(knapp) {
    if (lytter) { lytter.stop(); return; }
    knapp.disabled = true;
    lokalTale().then(function (ok) {
      knapp.disabled = false;
      if (!ok) { taleNei = true; knapp.style.display = 'none'; return varsle(IKKE_LOKAL, true); }
      var felt = document.getElementById('st-forklaring');
      if (!felt || !knapp.isConnected) return;
      lytter = new Tale(); lytter.lang = TALE_SPRAK; lytter.processLocally = true; lytter.continuous = true; lytter.interimResults = false;
      lytter.onresult = function (ev) { for (var i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) felt.value += (felt.value && !/\s$/.test(felt.value) ? ' ' : '') + ev.results[i][0].transcript; };
      var denne = lytter;
      lytter.onend = function () { if (lytter === denne) lytter = null; if (knapp.isConnected) { knapp.textContent = '🎤 Snakk'; knapp.classList.remove('pa'); } };
      lytter.onerror = function (e) {
        varsle(e.error === 'not-allowed' ? 'Gi nettleseren lov til å bruke mikrofonen.' : e.error === 'language-not-supported' ? IKKE_LOKAL : 'Talegjenkjenningen stoppet.', true);
      };
      lytter.start(); knapp.textContent = '■ Stopp'; knapp.classList.add('pa');
    });
  }
  // Bildet skaleres ned til høyst 1600 px før det sendes. Det lagres ikke noe sted.
  function lesBilde(fil) {
    return new Promise(function (ok, nei) {
      if (!fil || !/^image\//.test(fil.type)) return nei(new Error('Velg et bilde.'));
      var r = new FileReader();
      r.onload = function () {
        var img = new Image();
        img.onload = function () {
          var m = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
          c.width = Math.round(img.width * m); c.height = Math.round(img.height * m);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = function () { nei(new Error('Klarte ikke å lese bildet. Prøv JPEG eller PNG.')); };
        img.src = r.result;
      };
      r.onerror = nei; r.readAsDataURL(fil);
    });
  }
  function ki(sti, body, sek, igjen) {
    if (!API) return Promise.reject(new Error('KI-tjenesten er ikke satt opp ennå.'));
    // Svarer ikke KI innen rimelig tid, avbrytes forespørselen med en tydelig melding.
    var styr = window.AbortController ? new AbortController() : null, tid = styr && setTimeout(function () { styr.abort(); }, (sek || 60) * 1000);
    // 401 betyr som regel at innloggingen (tokenet) er gått ut, f.eks. når mobilen har ligget i lomma. Da fornyes den, og
    // forespørselen sendes én gang til.
    var hent = igjen ? k.auth.refreshSession().then(function (r) { return r.data && r.data.session ? r : k.auth.getSession(); }) : k.auth.getSession();
    return hent.then(function (r) {
      var tok = r.data.session && r.data.session.access_token;
      return fetch(API + sti, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body), signal: styr ? styr.signal : undefined });
    }).then(function (r) { clearTimeout(tid); return r; }, function (e) { clearTimeout(tid); throw e && e.name === 'AbortError' ? new Error('KI brukte for lang tid på å svare. Prøv igjen om litt.') : e; }).then(function (r) {
      if (r.status === 401 && !igjen) return ki(sti, body, sek, true);
      return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) throw new Error(r.status === 401 ? 'Innloggingen din er gått ut. Last siden på nytt og logg inn igjen.' : (d.feil || 'KI-tjenesten svarte ikke (' + r.status + ').')); return d; }); });
  }
  function vurder() {
    var q = T.q, x = q.na, s = q.sist, fel = document.getElementById('st-forklaring'), tekst = (fel ? fel.value : q.tekst || '').trim();
    stoppTale();
    if (!tekst && !q.bilde) return varsle('Skriv, snakk eller last opp et bilde først.', true);
    if (q.ovelse && q.ovelse.svarform === 'bilde' && !q.bilde) return varsle('Ta bilde av utregningen først.', true);
    q.venter = true; tegn();
    ki('/vurder', { sporsmal: { id: x.oppgave || undefined, tekst: x.tekst, riktig: x.riktig + (x.tall && x.siffer ? ' (krav: ' + x.siffer + ' gjeldende siffer, regnet ut av appen)' : ''), forklaring: x.forklaring }, valgt: x.tall ? (x.tallInn || '') : x.alt[q.svart].svar, forklaring: tekst, bilde: q.bilde })
      .then(function (d) {
        // Bildet må være studentens egen håndskrevne løsning. Nei: godkjennes ikke. Usikker: spør om bildet kan lagres for gjennomsyn.
        if (q.bilde && d.handskrift === 'nei') { q.kiSvar = { feil: IKKE_HAND }; q.kiBilde = false; return; }
        if (q.bilde && d.handskrift === 'usikker') { q.sporLagre = d; return; }
        return godtaKi(q, s, d);
      })
      .catch(function (e) { q.kiSvar = { feil: feilmelding(e) }; })
      .then(function () { q.venter = false; q.tekst = tekst; tegn(); });
  }
  var IKKE_HAND = 'Dette ser ikke ut som din egen håndskrevne løsning (for eksempel en skjermdump, utskrift eller tekst fra en KI-chat). Skriv løsningen for hånd og ta et nytt bilde.';
  var NEI_LAGRE = 'Da kan jeg ikke godkjenne bildet. Skriv løsningen for hånd, ta et tydelig bilde, og prøv igjen.';
  // NB: egen navn – nyId() lenger ned (korte id-er til moduler) overstyrte denne, og forsøk-id-en ble ikke en gyldig uuid.
  function nyUuid() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, function () { return (Math.random() * 16 | 0).toString(16); });
  }
  function godkjennSp(q, tvil) {
    q.res[q.res.length - 1] = 'riktig'; if (!q.na.rep && !q.na.omvei && q.hovedRes.length) q.hovedRes[q.hovedRes.length - 1] = 'riktig';
    // Grønt = godkjent, oransje = kanskje (Dashman i tvil: lav sikkerhet eller usikker håndskrift), rødt = ikke godkjent.
    q.kiGodkjent = tvil ? 'kanskje' : 'ja'; q.kanskje = (q.kanskje || 0) + (tvil ? 1 : 0);
  }
  function godtaKi(q, s, d, gjs) {
    // Viser den håndskrevne utregningen riktig fysikk og riktig regning, er spørsmålet godkjent, også om det
    // innskrevne svaret ble vurdert som feil (f.eks. feil format). Bens regel 17. november 2026.
    // Godkjent = riktig svar + bilde som viser tilstrekkelig forståelse, med to streker under svaret. Rekkefølgen er fri:
    // svaret kan stå riktig i bildet, eller skrives inn i appen før eller etter at bildet er lastet opp (Bens regel 17. november 2026).
    var skrevetRiktig = q.res.length && q.res[q.res.length - 1] === 'riktig' && !(q.na.alt[q.svart] || {}).bilde;
    var forstatt = q.bilde && d.forstaelse === 'ja' && d.streker === 'ja';
    if (q.bilde && forstatt) q.forstatt = { id: q.na.id, d: d, gjs: gjs };
    if (q.bilde && q.res.length && (d.vurdering === 'riktig' || (forstatt && skrevetRiktig))) godkjennSp(q, gjs || d.sikkerhet === 'lav');
    q.kiSvar = d; q.kiBilde = !!q.bilde; s.ki = { vurdering: d.vurdering, sikkerhet: d.sikkerhet, tilbakemelding: d.tilbakemelding, kilde: q.bilde ? 'bilde' : 'tekst' };
    if (q.kiGodkjent) s.ki.status = q.kiGodkjent === 'kanskje' ? 'kanskje' : 'godkjent';
    if (gjs) s.ki.gjennomsyn = 'venter';
    return Promise.resolve(s.lagret).then(function (id) { if (id) return k.from('studie_svar').update({ ki: s.ki }).eq('id', id).then(sjekk); });
  }
  // Lagrer bildet til gjennomsyn (studenten har sagt ja) og varsler administratoren (Min side, og e-post hvis satt opp).
  function lagreGjennomsyn(rad) {
    rad.nettsted = NETTSTED;
    // Robot-elevene i den fiktive klassen (verktoy/fiktiv_klasse) merkes, så admin kan rydde dem bort samlet.
    if (bruker && bruker.user_metadata && bruker.user_metadata.fiktiv) rad.kilde = ('🤖 Fiktiv elev · ' + (rad.kilde || '')).slice(0, 200);
    return k.from('gjennomsyn').insert(rad).then(sjekk).then(function () { ki('/gjennomsyn', {}, 20).catch(function () {}); });
  }
  function svarLagre(ja) {
    var q = T.q, s = q.sist, d = q.sporLagre, x = q.na; q.sporLagre = null;
    if (!ja) { q.kiSvar = { feil: NEI_LAGRE }; q.kiBilde = false; return tegn(); }
    q.venter = true; tegn();
    lagreGjennomsyn({ kilde: q.ovelse ? 'Arbeidskrav: ' + q.ovelse.tittel : 'Quiz: ' + tittel(q.tema), ovelse: q.ovelse ? q.ovelse.id : null, forsok: q.forsok,
      oppgave: String(x.tekst || '').slice(0, 3000), bilde: q.bilde, ki: { vurdering: d.vurdering, sikkerhet: d.sikkerhet, tilbakemelding: d.tilbakemelding, bildebeskrivelse: d.bildebeskrivelse || '' } })
      .then(function () { q.gjennomsyn = true; return godtaKi(q, s, d, true); })
      .catch(function (e) { q.kiSvar = { feil: 'Bildet ble ikke lagret (' + feilmelding(e) + '). ' + NEI_LAGRE }; q.kiBilde = false; })
      .then(function () { q.venter = false; tegn(); });
  }
  function samtykkeHtml(h) {
    return '<div class="st-fb r"><b>Er dette håndskrevet?</b><p>Jeg er ikke sikker på om bildet viser din egen håndskrevne løsning. Får jeg lagre bildet, så en lærer kan se på det? ' +
      'Lærerens svar, med en kort beskrivelse av hvordan bildet er laget (ikke selve bildet), brukes til å gjøre Dashman flinkere til å se forskjell. Bildet slettes når læreren har sett på det.</p>' +
      '<p class="st-sm">Sier du nei, kan jeg ikke godkjenne bildet. Da kan du skrive løsningen for hånd og prøve igjen.</p>' +
      '<div class="st-knapperad"><button type="button" class="st-btn" data-h="' + h + '" data-v="ja">Ja, lagre for gjennomsyn</button><button type="button" class="st-btn g" data-h="' + h + '" data-v="nei">Nei</button></div></div>';
  }
  function hentRad() {
    var r = profilRader().map(function (x) { return { tema: tittel(x.t), undertema: S[x.t].undertemaer[x.u], f: x.s.f, p: x.s.p, h: x.s.h, n: x.s.n }; });
    T.kiRad = { venter: true }; tegn();
    ki('/rad', { profil: r }).then(function (d) { if (!d.rad || typeof d.rad !== 'object') throw new Error('Fikk ikke noe råd fra KI denne gangen. Prøv igjen om litt.'); T.kiRad = { rad: d.rad }; }).catch(function (e) { T.kiRad = { feil: feilmelding(e) }; }).then(tegn);
  }

  // ---------------------------------------------------------------- fag (tabellen kurs)
  var erUnderviser = function () { return T.rolle === 'underviser' || T.rolle === 'admin'; };
  // Lærer i minst ett kurs: underviser, eller med i et lærerteam (f.eks. en hjelpelærer med studentkonto).
  var erLarer = function () { return erUnderviser() || (T.mine || []).length > 0; };
  // Rollen i et kurs: eieren og faglærere styrer teamet; hovedhjelpelærere får også beskjeder og opplegg; hjelpelærere
  // ser studentene og statistikken og tar oppmøte (supabase/oppsett.sql: er_kursansvarlig, er_kursredaktor, er_kurseier).
  var ROLLER = [['faglarer', 'Faglærer', 'Faglærere'], ['hovedhjelpelarer', 'Hovedhjelpelærer', 'Hovedhjelpelærere'], ['hjelpelarer', 'Hjelpelærer', 'Hjelpelærere']];
  function rollenavn(r) { var x = ROLLER.find(function (y) { return y[0] === r; }); return x ? x[1] : 'Lærer'; }
  function minKursrolle(c) { return !c ? 'hjelpelarer' : c.eier === bruker.id ? 'faglarer' : ((T.kursroller || {})[c.id] || (T.kursroller ? 'hjelpelarer' : 'faglarer')); }
  function kanRedigereKurs(c) { return minKursrolle(c) !== 'hjelpelarer'; }
  function styrerTeam(c) { return minKursrolle(c) === 'faglarer'; }
  function lagKode() { var a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', s = ''; for (var i = 0; i < 6; i++) s += a[Math.floor(Math.random() * a.length)]; return s; }
  function lagKurs() {
    var navn = document.getElementById('st-kursnavn').value.trim(), krev = document.getElementById('st-kurskrev').checked;
    if (!navn) return varsle('Gi kurset et navn.', true);
    (function prov(n) {
      k.from('kurs').insert({ navn: navn, kode: lagKode(), krev_innsyn: krev, temaer: [], status: 'pabegynt', ramme: STD_RAMME(), elementer: STD_ELEM, moduler: [] }).select('*').single().then(function (r) {
        if (r.error && r.error.code === '23505' && n < 5) return prov(n + 1);
        var c = sjekk(r); c.antall = 0; T.mine.push(c); varsle('Kurset er laget som utkast. Det lagres automatisk mens du jobber.'); apneKurs(c.id, 'design');
      }).catch(function (e) { varsle(feilmelding(e), true); });
    })(0);
  }
  function finnKurs(fraLenke) {
    var kode = typeof fraLenke === 'string' ? fraLenke : document.getElementById('st-kode').value.trim();
    if (!kode) return;
    k.rpc('finn_kurs', { k: kode }).then(sjekk).then(function (d) {
      if (!d || !d.length) return varsle('Fant ikke noe kurs med den koden.', true);
      if (T.deltar.some(function (x) { return x.kurs === d[0].id; })) return varsle('Du er allerede påmeldt ' + d[0].navn + '.');
      ga('pamelding', { kurs: d[0] });
    }).catch(function (e) { varsle(feilmelding(e), true); });
  }
  // Fagets temaer blir studentens løype (temaer fra andre nettsteder beholdes).
  function brukFagetsLoype(temaer) {
    var andre = (T.inn.valgt || []).filter(function (x) { return x.indexOf(NETTSTED + '/') !== 0; });
    T.inn.valgt = andre.concat((temaer || []).filter(function (x) { return x.indexOf(NETTSTED + '/') === 0 && S[x.slice(NETTSTED.length + 1)]; }));
    return lagreInn();
  }
  function meldPa() {
    var c = T.kurs;
    k.from('kurs_deltaker').insert({ kurs: c.id, student: bruker.id, samtykke_innsyn: !!c.krev_innsyn }).then(sjekk).then(function () {
      return hentAlt();
    }).then(function () {
      var d = T.deltar.find(function (x) { return x.kurs === c.id; }), tm = d && d.kursinfo && d.kursinfo.temaer;
      if (tm && tm.length) return brukFagetsLoype(tm).then(function () { varsle('Du er påmeldt ' + c.navn + ', og løypa di følger nå kurset.'); ga('hjem'); });
      varsle('Du er påmeldt ' + c.navn + '.'); ga('kurs');
    }).catch(function (e) { varsle(feilmelding(e), true); });
  }
  function meldAv(id) {
    k.from('kurs_deltaker').delete().eq('kurs', id).eq('student', bruker.id).then(sjekk).then(function () {
      T.deltar = T.deltar.filter(function (x) { return x.kurs !== id; }); varsle('Du er meldt av.'); tegn();
    }).catch(function (e) { varsle(feilmelding(e), true); });
  }
  function apneKurs(id, fane) {
    var c = T.mine.find(function (x) { return x.id === id; });
    if (!c) return ga('kurs');
    var samme = T.fag && T.fag.c.id === id;
    var u0 = fraFag(c);
    var fane0 = fane || (samme ? T.fag.fane : 'design');
    if (!kanRedigereKurs(c) && (fane0 === 'design' || fane0 === 'ovinger')) fane0 = 'oppmote';   // hjelpelærer
    T.fag = { c: c, fane: fane0, u: u0, steg: samme ? T.fag.steg : (u0.moduler.length ? 'moduler' : 'start'), laster: true };
    ga('fag');
    Promise.all([k.rpc('kurs_oversikt', { k: id }).then(sjekk), k.rpc('kurs_statistikk', { k: id }).then(sjekk),
                 c.krev_innsyn ? k.rpc('kurs_deltakere', { k: id }).then(sjekk) : Promise.resolve([]),
                 k.rpc('kurs_godkjenning', { k: id }).then(sjekk),
                 k.from('kurs_notat').select('notater').eq('kurs', id).maybeSingle().then(function (r) { return (r && r.data && r.data.notater) || {}; }, function () { return {}; }),
                 k.from('kurs_materiale').select('*').eq('kurs', id).then(function (r) { var o = {}; ((r && r.data) || []).forEach(function (x) { o[x.nokkel] = x; }); return o; }, function () { return {}; })])
      .then(function (r) { Object.assign(T.fag, { laster: false, oversikt: r[0] || [], statistikk: r[1] || [], deltakere: r[2] || [], godkjenning: r[3] || [], notater: r[4] || {}, mat: r[5] || {} });
        if (T.fag.apneMat) { var nk = T.fag.apneMat; T.fag.apneMat = null; T.fag.u.moduler.forEach(function (m, mi) { m.uker.forEach(function (w, wi) { for (var s = 1; s <= 7; s++) if (matNokkel(m, w, s) === nk) T.fag.matRed0 = [mi, wi, s]; }); }); } })
      .catch(function (e) { Object.assign(T.fag, { laster: false, feil: feilmelding(e) }); }).then(function () { var a = T.fag.matRed0; if (a) { T.fag.matRed0 = null; T.fag.fane = 'design'; T.fag.steg = 'moduler'; apneMat(a[0], a[1], a[2]); } else tegn(); });
  }
  // ---------------------------------------------------------------- kursbyggeren
  // Et fag bygges av moduler (bokser nedover). Hver modul har uker, og hver uke undertemaer fra katalogen (alle temaer på
  // nettsiden). Alt lagres fortløpende som utkast («påbegynt»). «Publiser» gjør faget synlig og setter studentenes løype.
  function isoUke(d) { var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), dag = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - dag); var a = new Date(Date.UTC(t.getUTCFullYear(), 0, 1)); return Math.ceil(((t - a) / 864e5 + 1) / 7); }
  var STD_RAMME = function () { return { uker: 14, form: 'forelesninger', samlinger: 2, lengde: 90, startuke: isoUke(new Date()) }; };
  // Dashman-fasene (se hint-tjener/dashman-instruks.md). Faget har én fase; hver uke kan overstyre den (w.fase).
  var DMFASER = [[1, '1 Oppstart', 'Kartlegger forkunnskaper og tetter hull. Mye støtte.', '#7fc3b4'], [2, '2 Øving', 'Læringspartner i øvingene. Støtten trappes ned etter hvert.', '#8fcf86'],
    [3, '3 Arbeidskrav', 'Innleveringsuker: tilbakemelding på forståelse og utkast, aldri på selve besvarelsen.', '#e6d98a'], [4, '4 Selvstendig', 'Repetisjon og eksamen: åpne, sammensatte problemer, nesten ingen hint.', '#e39d63'], [0, 'Av', 'Dashman har pause (f.eks. under en prøve).', '#9a9a9a']];
  var dmFase = function (n) { return DMFASER.find(function (x) { return x[0] === +n; }); };
  var STD_ELEM = { moduler: true, arbeidskrav: true, samlinger: true, tidslinje: true };
  // Økter: en uke kan deles i to økter (f.eks. før og etter lunsj). w.deling = indeksen i w.undertemaer der økt 2 starter,
  // w.okttitler = [tittel på økt 1, tittel på økt 2] (valgfritt). Uten deling er hele uka én økt.
  function okter(w) { var u = w.undertemaer || [], d = +w.deling; return d > 0 && d < u.length ? [u.slice(0, d), u.slice(d)] : [u]; }
  // Undertemaene i samling s (1, 2, …) når uka er delt i økter og kurset har like mange samlinger; ellers hele uka.
  function samlingUt(w, s) { var o = okter(w); return o.length > 1 && s >= 1 && s <= o.length ? o[s - 1] : w.undertemaer; }
  function oktNavn(w, i) { var t = (w.okttitler || [])[i]; return 'Økt ' + (i + 1) + (t ? ': ' + t : ''); }
  var utNavn = function (id) { var p = id.split('/'), t = K[p[1]]; return t ? (t.undertemaer[p[2]] || p[2]) : p[2]; };
  var utTema = function (id) { var t = K[id.split('/')[1]]; return t ? t.tittel : id.split('/')[1]; };
  function nyId() { return Math.random().toString(36).slice(2, 10); }
  // Hver modul har en fast id (for notater) og en liste med beskjeder [{tekst, tid}]. Gammelt felt «beskjed» gjøres om.
  function medId(l) { (l || []).forEach(function (m) { if (!m.id) m.id = nyId(); if (!Array.isArray(m.beskjeder)) m.beskjeder = []; (m.uker || []).forEach(function (w) { if (!w.id) { w.id = nyId(); T.idNye = true; } }); if ((m.beskjed || '').trim()) m.beskjeder.push({ tekst: m.beskjed, tid: '' }); delete m.beskjed; }); return l; }
  function alleBeskjeder(m) { var l = (m.beskjeder || []).slice(); if ((m.beskjed || '').trim()) l.push({ tekst: m.beskjed, tid: '' }); return l.sort(function (a, b) { return (b.tid || '').localeCompare(a.tid || ''); }); }
  function klokke(d) { return d.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }); }
  function sendBeskjed(mi) {
    var f = T.fag, m = f.u.moduler[mi], t = ((f.nyBeskjed || {})[m.id] || '').trim();
    if (!t) return varsle('Skriv beskjeden først.', true);
    m.beskjeder = m.beskjeder || []; m.beskjeder.push({ tekst: t, tid: new Date().toISOString() }); f.nyBeskjed[m.id] = '';
    clearTimeout(f.tid); tegn();
    lagreUtkast().then(function () { if (!f.lagreFeil) varsle(f.c.status === 'publisert' ? 'Beskjeden er publisert. Studentene ser den nå.' : 'Beskjeden er lagret. Studentene ser den når kurset er publisert.'); tegn(); });
  }
  function slettBeskjed(mi, i) {
    var f = T.fag, n = mi + ':' + i;
    if (f.slettBesk !== n) { f.slettBesk = n; return tegn(); }
    f.slettBesk = null; var m = f.u.moduler[mi], l = alleBeskjeder(m), x = l[i];
    m.beskjeder = (m.beskjeder || []).filter(function (y) { return y !== x; }); tegn();
    lagreUtkast().then(function () { if (!f.lagreFeil) varsle('Beskjeden er slettet.'); });
  }
  function fraFag(c) {
    return { navn: c.navn, emnebeskrivelse: c.emnebeskrivelse || '', laringsutbytte: c.laringsutbytte || '', ramme: Object.assign(STD_RAMME(), c.ramme || {}),
      elementer: Object.assign({}, STD_ELEM, c.elementer || {}), moduler: medId((c.moduler || []).length ? JSON.parse(JSON.stringify(c.moduler)) : fraTemaer(c.temaer || [])),
      dashman_fase: c.dashman_fase == null ? 2 : c.dashman_fase, dashman_instruks: c.dashman_instruks || '' };
  }
  // Fag laget før kursbyggeren har bare en temaliste. Den gjøres om til moduler: én modul per tema, én uke per tema.
  function fraTemaer(l) {
    return l.map(function (x) { var t = x.split('/')[1], kt = K[t]; if (!kt || x.indexOf(NETTSTED + '/') !== 0) return null;
      return { navn: kt.tittel, uker: [{ undertemaer: Object.keys(kt.undertemaer).slice(0, 4).map(function (u) { return x + '/' + u; }), notat: '' }] }; }).filter(Boolean);
  }
  // Private notater (bare fageieren) lagres i kurs_notat, adskilt fra fagraden som studentene kan lese.
  function notStatus(tekst, feil) {
    T.fag.notStatus = { t: tekst, feil: !!feil };
    document.querySelectorAll('.st-notstatus').forEach(function (el) { el.textContent = tekst; el.classList.toggle('st-feil', !!feil); });
  }
  function lagreNotater(naa) {
    var f = T.fag; clearTimeout(f.notTid); notStatus('Lagrer …');
    f.notTid = setTimeout(function () {
      k.from('kurs_notat').upsert({ kurs: f.c.id, notater: f.notater || {}, endret: new Date().toISOString() }).then(sjekk)
        .then(function () { notStatus('Lagret kl. ' + klokke(new Date()) + ' ✓'); if (naa) varsle('Notatet er lagret.'); })
        .catch(function (e) { notStatus('Ikke lagret!', true); varsle('Notatet ble ikke lagret: ' + feilmelding(e), true); });
    }, naa ? 0 : 1000);
  }
  function planlagreFag() {
    var f = T.fag; f.lagrer = true; clearTimeout(f.tid);
    var el = document.getElementById('st-lagret'); if (el) el.textContent = 'Lagrer …';
    f.tid = setTimeout(lagreUtkast, 1200);
  }
  function lagreUtkast() {
    var f = T.fag, u = f.u; if (!u) return Promise.resolve();
    medId(u.moduler);
    var rad = { navn: (u.navn || '').trim() || f.c.navn, emnebeskrivelse: u.emnebeskrivelse, laringsutbytte: u.laringsutbytte, ramme: u.ramme, elementer: u.elementer, moduler: u.moduler, endret: new Date().toISOString() };
    if ('dashman_fase' in f.c) { rad.dashman_fase = Math.max(0, Math.min(4, +u.dashman_fase || 0)); rad.dashman_instruks = String(u.dashman_instruks || '').slice(0, 2000); }   // når databasen har feltene
    return k.from('kurs').update(rad).eq('id', f.c.id).then(sjekk).then(function () {
      Object.assign(f.c, rad); f.lagrer = false; f.lagreFeil = null; f.lagret = new Date();
      var el = document.getElementById('st-lagret'); if (el) el.textContent = 'Lagret ' + f.lagret.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' });
    }).catch(function (e) {
      f.lagrer = false; f.lagreFeil = feilmelding(e);
      var el = document.getElementById('st-lagret'); if (el) { el.textContent = 'Ikke lagret!'; el.className = 'st-feil'; }
      varsle('Fikk ikke lagret endringene: ' + f.lagreFeil, true);
    });
  }
  // Løypene med ukeplan (f.eks. TRES0312), så KI kan bruke nøyaktig undertemaene i en løype når underviseren viser til den.
  function loypeListe() { return LOYPER.map(function (L) { return { id: L.id, tittel: L.tittel, uker: L.uker.map(function (k) { return { uke: k.uke, tittel: k.tittel, undertemaer: k.undertemaer.map(function (x) { return NETTSTED + '/' + x; }) }; }) }; }); }
  function katalogListe() { var l = []; Object.keys(K).forEach(function (t) { Object.keys(K[t].undertemaer).forEach(function (u) { l.push({ id: NETTSTED + '/' + t + '/' + u, tittel: K[t].tittel + ': ' + K[t].undertemaer[u] }); }); }); return l; }
  // KI-sparring om fagoppsettet: underviseren kan skrive ønsker eller lime inn/laste opp en tidligere plan (tekst, bilde, PDF).
  // «endre» = KI får det nåværende oppsettet og gjør bare endringene det blir bedt om. Forrige oppsett kan hentes tilbake.
  function kiSpar() { var f = T.fag; if (!f.spar) f.spar = { tekst: '', vedlegg: null, filnavn: '' }; return f.spar; }
  function kiOppsett(endre) {
    var f = T.fag, u = f.u, sp = kiSpar();
    if (endre && !sp.tekst.trim() && !sp.vedlegg && !(sp.ulest || []).length) return varsle('Skriv hva KI skal endre.', true);
    if (!endre && u.moduler.length && f.bekreftKi !== true) { f.bekreftKi = true; return tegn(); }
    f.bekreftKi = false; f.kiVenter = endre ? 'endre' : 'nytt'; tegn();
    ki('/fagforslag', { navn: u.navn, emnebeskrivelse: u.emnebeskrivelse, laringsutbytte: u.laringsutbytte, ramme: u.ramme, katalog: katalogListe(), loyper: loypeListe(),
      onske: sp.tekst, vedlegg: sp.vedlegg, filnavn: sp.filnavn, ulest: sp.ulest || [], navarende: endre ? u.moduler : null }, 240)
      .then(function (d) { f.forrige = JSON.parse(JSON.stringify(u.moduler)); u.moduler = medId(d.moduler); f.kiKommentar = kiTekst(d, d.kommentar); f.steg = 'moduler'; sp.tekst = ''; sp.vedlegg = null; sp.filnavn = ''; sp.ulest = []; return lagreUtkast(); })
      .catch(function (e) { varsle(feilmelding(e), true); })
      .then(function () { f.kiVenter = false; tegn(); });
  }
  // «Bygg etter løype»: ukeplanen i løypa (f.eks. TRES0312) blir moduler og uker, nøyaktig i løypas rekkefølge, uten KI.
  // Ett kapittel = én modul. «36–37» = to uker; undertemaene fordeles jevnt på ukene. Moduler og uker som ligger i
  // de samme kalenderukene som før, beholder id-ene sine, så materiale og beskjeder blir med.
  function ukerAv(t) { var m = /(\d+)\s*[–-]\s*(\d+)/.exec(t || ''), a = parseInt(t, 10); return m ? { fra: +m[1], n: Math.max(1, (+m[2] - +m[1] + 52) % 52 + 1) } : { fra: isNaN(a) ? null : a, n: 1 }; }
  function fraLoype(id) {
    var f = T.fag, u = f.u, L = LOYPER.find(function (x) { return x.id === id; });
    if (!L) return;
    var gamle = [], st = +u.ramme.startuke || 0, n0 = 0;
    u.moduler.forEach(function (m) { m.uker.forEach(function (w) { n0++; gamle.push({ m: m, w: w, kal: st ? ((st + n0 - 2) % 52) + 1 : null }); }); });
    var forste = ukerAv(L.uker[0].uke).fra, brukteM = {}, mods = [], uke = 0, kravPlan = [];
    L.uker.forEach(function (k) {
      var ut = k.undertemaer.map(function (x) { return NETTSTED + '/' + x; }).filter(function (x) { var p = x.split('/'); return K[p[1]] && K[p[1]].undertemaer[p[2]]; });
      var n = ukerAv(k.uke).n, per = Math.ceil(ut.length / n), uker = [];
      // Løypa kan dele uka i økter (okter: [{tittel, undertemaer}, …]). Da blir første økt starten av lista og w.deling skillet.
      var okt = n === 1 && Array.isArray(k.okter) && k.okter.length > 1 ? k.okter.map(function (o) { return { tittel: o.tittel || '', ut: (o.undertemaer || []).map(function (x) { return NETTSTED + '/' + x; }).filter(function (x) { return ut.indexOf(x) >= 0; }) }; }) : null;
      if (okt) { var a1 = okt[0].ut, a2 = []; okt.slice(1).forEach(function (o) { o.ut.forEach(function (x) { if (a1.indexOf(x) < 0 && a2.indexOf(x) < 0) a2.push(x); }); }); ut = a1.concat(a2); per = ut.length; }
      for (var i = 0; i < n; i++) { uke++; uker.push({ undertemaer: per ? ut.slice(i * per, (i + 1) * per) : [], notat: i ? '' : (k.tittel + (k.tekst ? ' · ' + k.tekst.replace(/\*\*/g, '').replace(/\s+/g, ' ') : '')).slice(0, 200), kal: forste ? ((forste + uke - 2) % 52) + 1 : null }); }
      var treff = gamle.filter(function (g) { return g.kal && uker.some(function (w) { return w.kal === g.kal; }) && !brukteM[g.m.id]; })[0];
      var m = { navn: k.tittel.slice(0, 60), uker: uker };
      if (treff) { brukteM[treff.m.id] = 1; m.id = treff.m.id; m.beskjeder = treff.m.beskjeder || [];
        uker.forEach(function (w) { var g = gamle.find(function (x) { return x.m === treff.m && x.kal === w.kal; }); if (g) w.id = g.w.id; }); }
      if (okt) k.okter.forEach(function (o, oi) { if ((o.arbeidskrav || []).length) kravPlan.push({ uke: uke - n + 1, kal: uker[0].kal, okt: oi + 1, okttittel: o.tittel || '', modul: k.tittel, ut: okt[oi] ? okt[oi].ut : [], oppgaver: o.arbeidskrav }); });
      if (okt && okt[0].ut.length && okt[0].ut.length < ut.length) { uker[0].deling = okt[0].ut.length; uker[0].okttitler = okt.slice(0, 2).map(function (o) { return o.tittel.slice(0, 120); }); }
      uker.forEach(function (w) { delete w.kal; });
      mods.push(m);
    });
    f.forrige = JSON.parse(JSON.stringify(u.moduler));
    u.moduler = medId(mods); u.ramme.uker = uke; if (forste) u.ramme.startuke = forste;
    f.kiKommentar = 'Bygd etter løypa ' + L.tittel + ': ' + mods.length + ' moduler, ' + uke + ' uker' + (forste ? ' fra kalenderuke ' + forste : '') + ', i samme rekkefølge som løypa. Dra modulene eller bruk pilene for å endre rekkefølgen.';
    // Løypas nivå blir kursets nivå (f.eks. ingeniør), så lenkene går til riktig lærebok i stedet for «alle nivåer».
    if (L.niva && NIVANAVN[L.niva]) { f.u.ramme = f.u.ramme || {}; f.u.ramme.niva = L.niva; }
    f.steg = 'moduler'; f.bekreftLoype = null; planlagreFag(); tegn();
    if (kravPlan.length) kravFraLoype(L, kravPlan);
  }
  // Arbeidskrav per økt fra løypa (Bens beslutning 3. des. 2026): 1–4 oppgaver fra lærebøkene som studenten løser på papir
  // og sender bilde av. Hver oppgave blir et spørsmål med fasit, og oppgavens id gjør at KI vurderer mot løsningsforslaget
  // (hint-tjener/worker.js: losningFor). Frist: tirsdag kveld uka etter (før neste undervisningsdag). Arbeidskrav som
  // allerede finnes i kurset med samme tittel, lages ikke på nytt.
  function hentOppgaverP() {
    if (Array.isArray(T.oppg)) return Promise.resolve(T.oppg);
    return fetch('../oppgaver.json').then(function (r) { return r.ok ? r.json() : { oppgaver: [] }; }).catch(function () { return { oppgaver: [] }; })
      .then(function (d) { T.oppg = d.oppgaver || []; return T.oppg; });
  }
  function kravFraLoype(L, plan) {
    var f = T.fag, c = f.c, naa = new Date(), aar = naa.getFullYear();
    hentOppgaverP().then(function (alle) {
      var finnes = {}; (T.ovelser || []).forEach(function (o) { if (o.kurs === c.id) finnes[o.tittel] = 1; });
      var rader = [], mangler = [];
      plan.forEach(function (p) {
        var sp = p.oppgaver.map(function (ref) {
          var o = alle.filter(function (x) { return x.id.split('#')[0] === ref.url && x.tittel === ref.tittel; })[0];
          if (!o) { mangler.push(ref.tittel); return null; }
          var ut = o.tema && o.undertema ? NETTSTED + '/' + o.tema + '/' + o.undertema : (p.ut[0] || '');
          return { tekst: o.oppgave, riktig: o.fasit || '(se løsningsforslaget)', forklaring: '', oppgave: o.id, undertema: ut.split('/').slice(1).join('/'), vanskelighet: 'middels', tall: true, feil: [] };
        }).filter(Boolean);
        if (!sp.length) return;
        var tittel = ('Uke ' + (p.kal || p.uke) + ', økt ' + p.okt + ': ' + (p.okttittel || p.modul)).slice(0, 120);   // kalenderuka, som i løypa og timeplanen
        if (finnes[tittel]) return;
        var kal = p.kal, fr = null;
        if (kal) { var a = kal < isoUke(naa) - 26 ? aar + 1 : aar; fr = mandag(a, kal); fr.setUTCDate(fr.getUTCDate() + 8); fr.setUTCHours(22, 59, 0, 0); }
        var ider = p.ut.length ? p.ut.slice(0, 20) : sp.map(function (x) { return NETTSTED + '/' + x.undertema; }).slice(0, 20);
        rader.push({ kurs: c.id, tittel: tittel, tema: ider[0].split('/').slice(0, 2).join('/'), undertemaer: ider, kilde: 'egne', sporsmal: sp, svarform: 'bilde', tilfeldig: false,
          antall: sp.length, krav: sp.length, frist: fr ? fr.toISOString() : null,
          beskrivelse: 'Løs oppgavene på papir, og ta bilde av hver løsning. Fra løypa ' + L.tittel + '.' });
      });
      if (!rader.length) { if (mangler.length) varsle('Fant ikke disse oppgavene i lærebøkene: ' + mangler.slice(0, 4).join(', ') + (mangler.length > 4 ? ' …' : ''), true); return; }
      return k.from('ovelser').insert(rader).select('*').then(sjekk).then(function (nye) {
        T.ovelser = (T.ovelser || []).concat(nye || []);
        varsle(rader.length + ' arbeidskrav er laget, to per uke' + (mangler.length ? '. Fant ikke ' + mangler.length + ' oppgaver: ' + mangler.slice(0, 3).join(', ') : '') + '.');
        tegn();
      });
    }).catch(function (e) { varsle('Arbeidskravene ble ikke laget: ' + feilmelding(e), true); });
  }
  // Dashman (assets/js/dashman.js) får faget som er åpent i kursbyggeren, og kan sende tilbake et nytt oppsett.
  window.fhDashmanFag = function () {
    var f = T.fag; if (!f || !f.u || !erUnderviser() || T.eksempel || !document.querySelector('.st-bygg-topp')) return null;
    return { navn: f.u.navn, ramme: { uker: f.u.ramme.uker, startuke: f.u.ramme.startuke, form: f.u.ramme.form, samlinger: f.u.ramme.samlinger },
      moduler: f.u.moduler.map(function (m) { return { id: m.id, navn: m.navn, uker: m.uker.map(function (w) { return { id: w.id, undertemaer: w.undertemaer, deling: w.deling, okttitler: w.okttitler, notat: w.notat || '', fase: w.fase }; }) }; }),
      katalog: katalogListe() };
  };
  window.fhDashmanBruk = function (d) {
    var f = T.fag; if (!f || !f.u || !Array.isArray(d.moduler) || !d.moduler.length) return '';
    var gml = {}, uk = {};
    f.u.moduler.forEach(function (m) { gml[m.id] = m; m.uker.forEach(function (w) { uk[w.id] = w; }); });
    f.forrige = JSON.parse(JSON.stringify(f.u.moduler));
    f.u.moduler = medId(d.moduler.map(function (m) {
      var g = m.id && gml[m.id];
      return { id: g ? m.id : undefined, navn: m.navn, beskjeder: g ? g.beskjeder : [], uker: m.uker.map(function (w) { var gw = w.id && uk[w.id];
        return Object.assign(gw ? { id: w.id, niva: gw.niva, fase: gw.fase } : {}, { undertemaer: w.undertemaer, notat: w.notat }, +w.deling ? { deling: +w.deling, okttitler: w.okttitler } : {}, w.fase === 0 || w.fase ? { fase: w.fase } : {}); }) };
    }));
    if (d.ramme) { if (d.ramme.uker) f.u.ramme.uker = d.ramme.uker; if (d.ramme.startuke) f.u.ramme.startuke = d.ramme.startuke; }
    f.kiKommentar = 'Dashman har endret oppsettet.'; f.steg = 'moduler'; f.fane = 'design';
    planlagreFag(); tegn();
    return '(Endringen er lagt inn i kursbyggeren. Trykk «Angre» der hvis du vil ha det gamle oppsettet tilbake.)';
  };
  // QR-koder. Fagets kode åpner studieappen med ?kode=…: studenten logger inn eller registrerer seg, blir meldt på faget
  // og får tilbud om å installere appen. «Bare appen» åpner studieappen uten fag.
  function paameldingslenke(kode) { return location.origin + '/studie/index.html' + (kode ? '?kode=' + encodeURIComponent(kode) : ''); }
  var qrLaster = false;
  function lastQr() { if (window.qrcode || qrLaster) return; qrLaster = true; var s = document.createElement('script'); s.src = '../assets/js/qrcode.js'; s.onload = function () { tegn(); if (T.uv) try { visSlide(); } catch (e) {} }; document.head.appendChild(s); }
  function qrSvg(tekst) {
    if (!window.qrcode) return '';
    var q = window.qrcode(0, 'M'); q.addData(tekst); q.make();
    return q.createSvgTag({ cellSize: 8, margin: 4, scalable: true });
  }
  function qrVis(c) {
    var start = function () { T.qr = { c: c, valg: c && c.status === 'publisert' ? 'fag' : 'app' }; tegnQr(); };
    if (window.qrcode) return start();
    var s = document.createElement('script'); s.src = '../assets/js/qrcode.js'; s.onload = start; s.onerror = function () { varsle('Fikk ikke laget QR-koden.', true); }; document.head.appendChild(s);
  }
  function tegnQr() {
    var g = document.getElementById('st-qr'); if (g) g.remove();
    var q = T.qr; if (!q) return;
    var c = q.c, fag = q.valg === 'fag' && c, lenke = paameldingslenke(fag ? c.kode : '');
    var d = document.createElement('div'); d.id = 'st-qr'; d.className = 'st-qr'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'QR-kode');
    d.innerHTML = '<div class="st-qr-boks">' +
      (c ? '<div class="st-piller" role="radiogroup">' + [['fag', 'Dette kurset'], ['app', 'Bare appen']].map(function (x) { return '<button type="button" class="st-btn liten' + (q.valg === x[0] ? '' : ' g') + '" data-qrvalg="' + x[0] + '">' + x[1] + '</button>'; }).join(' ') + '</div>' : '') +
      '<h2>' + (fag ? esc(c.navn) : 'Studieappen') + '</h2>' +
      (fag && c.status !== 'publisert' ? '<p class="st-feil">Kurset er ikke publisert ennå. Koden virker først når du har publisert det.</p>' : '') +
      '<div class="st-qr-kode">' + qrSvg(lenke) + '</div>' +
      '<p class="st-qr-tekst">' + (fag ? 'Skann for å få appen, lage bruker og bli med i faget.<br>Kode: <b class="st-kode">' + esc(c.kode) + '</b>' : 'Skann for å åpne studieappen og installere den på telefonen.') + '</p>' +
      '<p class="st-sm st-qr-lenke">' + esc(lenke.replace(/^https?:\/\//, '')) + '</p>' +
      hjemskjermHjelp(!fag) +
      '<p><button type="button" class="st-btn g liten" data-qr="kopier">Kopier lenken</button> <button type="button" class="st-btn liten" data-qr="lukk">Lukk</button></p></div>';
    d.addEventListener('click', function (e) {
      var v = e.target.getAttribute('data-qrvalg'), h = e.target.getAttribute('data-qr');
      if (v) { q.valg = v; return tegnQr(); }
      if (h === 'kopier') { (navigator.clipboard ? navigator.clipboard.writeText(lenke) : Promise.reject()).then(function () { varsle('Lenken er kopiert.'); }, function () { varsle(lenke); }); return; }
      if (h === 'lukk' || e.target === d) { T.qr = null; d.remove(); }
    });
    document.body.appendChild(d);
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && T.qr) { T.qr = null; var g = document.getElementById('st-qr'); if (g) g.remove(); } });
  function loypeKnapper() {
    var f = T.fag;
    if (!LOYPER.length) return '';
    return LOYPER.map(function (L) {
      var a = L.uker[0].uke, b = L.uker[L.uker.length - 1].uke, spor = f.bekreftLoype === L.id;
      return '<button type="button" class="st-stor' + (spor ? ' fylt' : '') + '" data-h="fraLoype" data-id="' + esc(L.id) + '"><b>' + (spor ? 'Ja, erstatt oppsettet med ' + esc(L.tittel) : 'Bygg etter løypa ' + esc(L.tittel)) + '</b><span>' +
        (spor ? 'Forrige oppsett kan hentes tilbake med «Angre». Materiale og beskjeder i de samme kalenderukene blir med.' : 'Nøyaktig ukeplanen fra løypa (uke ' + esc(String(a).split(/[–-]/)[0]) + '–' + esc(String(b).split(/[–-]/).pop()) + ', ' + L.uker.length + ' kapitler), uten KI' + (L.uker.some(function (k2) { return (k2.okter || []).some(function (o) { return (o.arbeidskrav || []).length; }); }) ? ', med et lite arbeidskrav til hver økt' : '') + '. Du kan endre alt etterpå.') + '</span></button>';
    }).join('');
  }
  function angreKi() { var f = T.fag; if (!f.forrige) return; f.u.moduler = f.forrige; f.forrige = null; f.kiKommentar = ''; planlagreFag(); tegn(); varsle('Forrige oppsett er hentet tilbake.'); }
  function sparBoks(endre) {
    var f = T.fag, sp = kiSpar(), v = f.kiVenter === (endre ? 'endre' : 'nytt');
    return '<div class="st-kibox"><b>' + (endre ? 'Spør KI om endringer' : 'Ønsker eller en tidligere plan (valgfritt)') + '</b><p class="st-sm" style="margin:.2rem 0">' +
      (endre ? 'F.eks. «Slå sammen de to første modulene», «Legg energi før bevegelsesmengde» eller «Bruk planen i filen, men med 12 uker». KI får det nåværende oppsettet og endrer bare det du ber om. Du kan også åpne Dashman (nede til høyre) og sparre med ham: han ser kurset og kan gjøre endringene rett her.'
        : 'Skriv hva du ønsker, eller lim inn/last opp en plan du har brukt før (tekst, bilde eller PDF), så bygger KI oppsettet ut fra den. Filen sendes bare til KI og lagres ikke.') + '</p>' +
      '<textarea class="st-felt" rows="3" data-spar="tekst" placeholder="' + (endre ? 'Hva skal endres?' : 'F.eks. «Følg planen fra i fjor» eller lim inn planen her …') + '">' + esc(sp.tekst) + '</textarea>' +
      '<div class="st-vedlegg"><label class="st-btn g liten">📎 ' + (sp.filnavn ? esc(sp.filnavn) : 'Last opp plan') + '<input type="file" class="st-spar-fil" accept="image/*,application/pdf,.txt,.md,.tex"></label>' +
      (sp.filnavn ? '<button type="button" class="st-btn g liten" data-h="sparFjernFil">Fjern fil</button>' : '') +
      (endre ? '<button type="button" class="st-btn liten" data-h="kiEndre"' + (f.kiVenter ? ' disabled' : '') + '>' + (v ? 'KI jobber … (kan ta opptil et minutt)' : 'Send til KI') + '</button>' : '') + '</div></div>';
  }
  function byggSelv() { var f = T.fag; if (!f.u.moduler.length) f.u.moduler = [{ id: nyId(), navn: 'Modul 1', uker: [{ undertemaer: [], notat: '' }] }]; f.steg = 'moduler'; planlagreFag(); tegn(); }
  function publiserFag() {
    var f = T.fag, u = f.u, tm = [];
    u.moduler.forEach(function (m) { m.uker.forEach(function (w) { w.undertemaer.forEach(function (id) { var x = id.split('/').slice(0, 2).join('/'); if (tm.indexOf(x) < 0) tm.push(x); }); }); });
    if (!tm.length) return varsle('Legg til minst ett undertema før du publiserer.', true);
    clearTimeout(f.tid);
    lagreUtkast().then(function () { return k.from('kurs').update({ status: 'publisert', temaer: tm }).eq('id', f.c.id).then(sjekk); })
      .then(function () { f.c.status = 'publisert'; f.c.temaer = tm; varsle('Kurset er publisert. Studentene kan melde seg på med koden ' + f.c.kode + '.'); tegn(); })
      .catch(function (e) { varsle(feilmelding(e), true); });
  }
  // Arbeidskrav (øvinger) med frist vises i uken fristen faller i.
  function kravIUke(nr) {
    var f = T.fag, start = +f.u.ramme.startuke || 0; if (!start) return [];
    return (T.ovelser || []).filter(function (o) { if (o.kurs !== f.c.id || !o.frist) return false; var w = isoUke(new Date(o.frist)) - start + 1; if (w < 1) w += 52; return w === nr; });
  }
  function samlingTekst(r, el) {
    if (!el.samlinger || r.form === 'ingen' || !(+r.samlinger)) return '';
    var n = +r.samlinger; return n + ' ' + (r.form === 'omvendt' ? (n === 1 ? 'samling' : 'samlinger') : (n === 1 ? 'forelesning' : 'forelesninger')) + ' à ' + (+r.lengde || 90) + ' min';
  }
  // Rammen (antall uker) styrer ikke innholdet direkte. Er det flere uker i modulene enn rammen tillater, får underviseren velge.
  function ukerBrukt(u) { return u.moduler.reduce(function (a, m) { return a + m.uker.length; }, 0); }
  function forMangeUker() {
    var u = T.fag.u, b = ukerBrukt(u), r = +u.ramme.uker || 0;
    if (!r || b <= r) return '';
    return '<div class="st-fb r"><b>Modulene har ' + b + ' uker, men rammen er ' + r + ' uker.</b>' +
      '<p>Endringen i antall uker fjerner ikke innhold av seg selv. Velg hva du vil gjøre:</p>' +
      '<p><button type="button" class="st-btn liten" data-h="kuttUker">Fjern ukene etter uke ' + r + '</button> ' +
      '<button type="button" class="st-btn g liten" data-h="kiOppsett" data-v="ja">La KI lage nytt oppsett for ' + r + ' uker</button></p>' +
      '<p class="st-sm">Eller fjern uker selv med ✕ i modulene.</p></div>';
  }
  function kuttUker() {
    var u = T.fag.u, igjen = +u.ramme.uker || 0;
    u.moduler = u.moduler.map(function (m) { var w = m.uker.slice(0, Math.max(0, igjen)); igjen -= w.length; return Object.assign({}, m, { uker: w }); }).filter(function (m) { return m.uker.length; });
    planlagreFag(); varsle('Ukene etter uke ' + u.ramme.uker + ' er fjernet.'); tegn();
  }
  var MODFARGE = ['var(--st-f)', 'var(--st-p)', '#e6d98a', 'var(--st-h)', '#c792ea', '#ff8a8f'];
  function byggerHtml() {
    var f = T.fag, u = f.u, c = f.c, r = u.ramme, el = u.elementer;
    medId(u.moduler);
    var topp = '<div class="st-rad st-bygg-topp"><span class="st-sm">' + (c.status === 'publisert' ? '<b class="st-ord f">Publisert</b> · studentene kan melde seg på med koden ' + esc(c.kode) + ' og ser opplegget' : '<b style="color:#e6d98a">Påbegynt</b> · studentene finner ikke kurset før du publiserer det') + '</span>' +
      '<span class="' + (f.lagreFeil ? 'st-feil' : 'st-sm') + '" id="st-lagret">' + (f.lagreFeil ? 'Ikke lagret!' : f.lagret ? 'Lagret ' + f.lagret.toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }) : 'Lagres automatisk') + '</span></div>';
    if (f.steg === 'start') {
      var radio = function (v, navn) { return '<label class="st-valg st-pille"><input type="radio" name="st-form" value="' + v + '"' + (r.form === v ? ' checked' : '') + '> ' + navn + '</label>'; };
      var tall = function (felt, navn, b) { return '<label class="st-sm st-tall">' + navn + '<input class="st-felt" data-felt="ramme.' + felt + '" inputmode="numeric" value="' + esc(r[felt]) + '" style="width:' + (b || 70) + 'px"></label>'; };
      var boks = function (felt, navn) { return '<label class="st-valg"><input type="checkbox" data-elem="' + felt + '"' + (el[felt] ? ' checked' : '') + '> ' + navn + '</label>'; };
      return topp +
        '<label class="st-sm" for="st-fn">Navn på kurset</label><input id="st-fn" class="st-felt" data-felt="navn" maxlength="120" value="' + esc(u.navn) + '">' +
        '<div class="st-to"><label class="st-sm">Emnebeskrivelse (valgfri)<textarea data-felt="emnebeskrivelse" maxlength="20000" placeholder="Lim inn teksten fra emnebeskrivelsen">' + esc(u.emnebeskrivelse) + '</textarea></label>' +
        '<label class="st-sm">Læringsutbytte (valgfritt, ett per linje)<textarea data-felt="laringsutbytte" maxlength="5000">' + esc(u.laringsutbytte) + '</textarea></label></div>' +
        '<fieldset class="st-feltsett"><legend>Ramme og undervisningsform</legend><div class="st-piller" role="radiogroup" aria-label="Undervisningsform">' +
        radio('forelesninger', 'Forelesninger') + radio('omvendt', 'Omvendt klasserom') + radio('ingen', 'Ingen faste samlinger') + '</div>' +
        '<div class="st-tallrad">' + tall('uker', 'Uker') + tall('samlinger', 'Samlinger per uke') + tall('lengde', 'Lengde (min)') + tall('startuke', 'Første kalenderuke', 90) + '</div>' +
        '<p class="st-sm">Slides kan lages fra opplegget uansett form, også uten faste forelesninger.</p></fieldset>' +
        '<fieldset class="st-feltsett"><legend>Nivå</legend><div class="st-piller" role="radiogroup" aria-label="Nivå">' +
        [['', 'Alle nivåer']].concat(NIVAER).map(function (n) { return '<label class="st-valg st-pille"><input type="radio" name="st-niva" value="' + n[0] + '"' + ((r.niva || '') === n[0] ? ' checked' : '') + '> ' + n[1] + '</label>'; }).join('') + '</div>' +
        '<p class="st-sm">Lenkene i tidslinjen, fokusvisningen og undervisningsmodus går rett til sidene på dette nivået når de finnes. I modulene kan du velge et annet nivå for enkelte undertemaer.</p></fieldset>' +
        ('dashman_fase' in f.c ? '<fieldset class="st-feltsett"><legend>Dashman, KI-læringspartneren</legend>' +
          '<p class="st-sm">Dashman veileder studentene etter LRI (load reduction instruction): hint og spørsmål, aldri fasit. Fasen sier hvor mye støtte han gir. Velg fasen for kurset her; i modulene kan du sette en annen fase for enkeltuker (fargekode, bare du ser den). Dashman justerer i tillegg for hver student ut fra quizer og arbeidskrav: sliter studenten, får hen mer støtte, og går det lett, mindre.</p><div class="st-piller" role="radiogroup" aria-label="Dashman-fase">' +
          DMFASER.map(function (x) { return '<label class="st-valg st-pille" title="' + esc(x[2]) + '" style="border-color:' + x[3] + '"><input type="radio" name="st-dmfase" value="' + x[0] + '"' + (+u.dashman_fase === x[0] ? ' checked' : '') + '> ' + x[1] + '</label>'; }).join('') + '</div>' +
          '<ul class="st-sm st-faseliste">' + DMFASER.map(function (x) { return '<li><b style="color:' + x[3] + '">' + x[1] + ':</b> ' + esc(x[2]) + '</li>'; }).join('') + '</ul>' +
          '<label class="st-sm">Dine instrukser til Dashman (valgfritt): fokus nå, vanlige misoppfatninger, hva han ikke skal hjelpe med<textarea data-felt="dashman_instruks" maxlength="2000" placeholder="F.eks. «Denne uka: kraftdiagram. Mange glemmer normalkraften på skråplan. Ikke hjelp med arbeidskrav 2 før fristen.»">' + esc(u.dashman_instruks) + '</textarea></label></fieldset>' : '') +
        '<fieldset class="st-feltsett"><legend>Dette skal kurset ha</legend><div class="st-to">' + boks('moduler', 'Moduler') + boks('arbeidskrav', 'Arbeidskrav') + boks('samlinger', 'Samlinger og slides') + boks('tidslinje', 'Tidslinje') + '</div>' +
          '<label class="st-sm">Formelark (det studentene har med på eksamen, vises i fokusmodus) <select class="st-felt" data-elemvalg="formelhefte" style="width:auto">' +
          [['', 'Ingen'], ['tres0312', 'TRES0312']].map(function (x) { var v = el.formelhefte === undefined ? (/tres0312/i.test(u.navn || '') ? 'tres0312' : '') : el.formelhefte; return '<option value="' + x[0] + '"' + (v === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></label></fieldset>' +
        forMangeUker() +
        (f.bekreftKi ? '<div class="st-fb r"><b>Erstatte oppsettet?</b><p>Kurset har allerede ' + u.moduler.length + ' moduler. Et nytt forslag fra KI erstatter dem.</p><p><button type="button" class="st-btn" data-h="kiOppsett">Ja, lag nytt forslag</button> <button type="button" class="st-btn g" data-h="avbrytKi">Avbryt</button></p></div>' : '') +
        sparBoks(false) +
        '<div class="st-to st-valgkort">' +
        '<button type="button" class="st-stor fylt" data-h="kiOppsett"' + (f.kiVenter ? ' disabled' : '') + '><b>' + (f.kiVenter ? 'KI lager forslaget … (kan ta opptil et minutt)' : 'La KI foreslå oppsett') + '</b><span>Moduler og temaer per uke ut fra beskrivelsen, læringsutbyttet og det du har skrevet eller lastet opp over. Du kan endre alt etterpå.</span></button>' +
        '<button type="button" class="st-stor" data-h="byggSelv"><b>' + (u.moduler.length ? 'Gå til modulene' : 'Bygg selv') + '</b><span>' + (u.moduler.length ? u.moduler.length + ' moduler i utkastet.' : 'Start med én tom modul og legg til temaer selv.') + '</span></button>' + loypeKnapper() + '</div>';
    }
    // moduler
    var nr = 0, valg = '<option value="">+ undertema …</option>' + Object.keys(K).map(function (t) {
      return '<optgroup label="' + esc(K[t].tittel) + '">' + Object.keys(K[t].undertemaer).map(function (x) { return '<option value="' + NETTSTED + '/' + t + '/' + x + '">' + esc(K[t].undertemaer[x]) + '</option>'; }).join('') + '</optgroup>'; }).join('');
    var brukt = u.moduler.reduce(function (a, m) { return a + m.uker.length; }, 0);
    var o = topp + '<div class="st-rad"><button type="button" class="st-tilbake" data-h="tilStart">← Beskrivelse og ramme</button><span class="st-sm' + (brukt > r.uker ? ' st-feil' : '') + '">' + brukt + ' av ' + r.uker + ' uker brukt</span></div>';
    // Forklaring av Dashman-fasene (samme som under Beskrivelse og ramme), så fargene på ukene er lette å lese
    if ('dashman_fase' in f.c) o += '<details class="st-kort st-faseforklaring"><summary><b>Dashman-fasene</b> <span class="st-sm">(fargene på ukene, bare du ser dem)</span></summary>' +
      '<p class="st-sm">Fasen sier hvor mye støtte Dashman gir studentene. Kurset har én fase (velges under Beskrivelse og ramme), og hver uke kan få en annen i nedtrekkslista på uka. Dashman justerer i tillegg for hver student ut fra quizer og arbeidskrav.</p>' +
      '<ul class="st-sm st-faseliste">' + DMFASER.map(function (x) { return '<li><b style="color:' + x[3] + '">' + x[1] + ':</b> ' + esc(x[2]) + '</li>'; }).join('') + '</ul></details>';
    o += forMangeUker();
    if (f.kiKommentar || f.forrige) o += '<div class="st-fb ki"><b>KI-forslag</b>' + (f.kiKommentar ? '<div class="st-avsnitt">' + txLinje(f.kiKommentar) + '</div>' : '') +
      (f.forrige ? '<p><button type="button" class="st-btn g liten" data-h="angreKi">Angre: hent tilbake forrige oppsett</button></p>' : '') + '</div>';
    o += sparBoks(true);
    o += '<div class="st-rad st-visning"><p class="st-sm" style="margin:0">Temaer og undertemaer er nettstedets faste innhold. Moduler er din egen inndeling av kurset i uker, og en modul kan hente undertemaer fra flere temaer.</p>' +
      '<span class="st-knapper"><label class="st-sm st-nivavalg">Nivå <select data-felt="fagNiva">' + [['', 'Alle nivåer']].concat(NIVAER).map(function (n) { return '<option value="' + n[0] + '"' + ((r.niva || '') === n[0] ? ' selected' : '') + '>' + n[1] + '</option>'; }).join('') + '</select></label> ' +
      '<button type="button" class="st-btn g liten" data-h="tidslinje">Vis som tidslinje</button> ' +
      '<a class="st-btn liten" href="index.html#undervis-' + encodeURIComponent(c.id) + '" target="_blank" rel="noopener" data-h="ingen">🎓 Undervisningsmodus</a></span></div>';
    if (f.tidslinje) return topp + '<div class="st-rad st-visning"><b>Tidslinje</b><button type="button" class="st-btn g liten" data-h="tidslinje">Tilbake til redigering</button></div>' +
      '<p class="st-sm">Slik ser studentene tidslinjen. Studentene kan også åpne kurset i fokusvisning; vil du se den, gå til «Se kurset som student».</p>' +
      tidslinjeHtml(u.moduler, r, el.arbeidskrav ? (T.ovelser || []).filter(function (x) { return x.kurs === c.id; }) : [], null, el);
    var mineKrav = el.arbeidskrav ? (T.ovelser || []).filter(function (x) { return x.kurs === c.id; }) : [];
    o += '<p class="st-sm" id="st-kravuten"></p><div class="st-lerret" id="st-lerret">' + (mineKrav.length ? '<div class="st-kravkol" id="st-kravkol" aria-label="Arbeidskrav"></div>' : '') + '<div class="st-modkol">';
    o += u.moduler.map(function (m, mi) {
      var fra = nr + 1; nr += m.uker.length;
      var farge = MODFARGE[mi % MODFARGE.length];
      return '<div class="st-modrad" data-mi="' + mi + '"><section class="st-modul" style="border-color:' + farge + '"><header>' + (u.moduler.length > 1 ? '<span class="st-dra" data-dra="' + mi + '" title="Dra modulen opp eller ned" aria-hidden="true">⠿</span>' : '') + '<span class="st-modnr" style="color:' + farge + '">Modul ' + (mi + 1) + '</span>' +
        '<input class="st-modnavn" data-felt="mod" data-m="' + mi + '" value="' + esc(m.navn) + '" aria-label="Navn på modul ' + (mi + 1) + '" maxlength="60">' +
        '<span class="st-sm">' + (m.uker.length ? 'Uke ' + fra + (m.uker.length > 1 ? '–' + nr : '') : 'Ingen uker') + '</span>' +
        '<span class="st-knapper"><button type="button" class="st-ikon" data-h="flyttModul" data-m="' + mi + '" data-r="-1"' + (mi ? '' : ' disabled') + ' aria-label="Flytt modulen opp">↑</button>' +
        '<button type="button" class="st-ikon" data-h="flyttModul" data-m="' + mi + '" data-r="1"' + (mi < u.moduler.length - 1 ? '' : ' disabled') + ' aria-label="Flytt modulen ned">↓</button>' +
        '<button type="button" class="st-ikon" data-h="slettModul" data-m="' + mi + '" aria-label="Slett modulen">' + (f.slettMod === mi ? 'Slett?' : '✕') + '</button></span></header>' +
        m.uker.map(function (w, wi) {
          var uke = fra + wi, kal = (+r.startuke || 0) ? ((+r.startuke + uke - 2) % 52) + 1 : null, krav = el.arbeidskrav ? kravIUke(uke) : [], st = samlingTekst(r, el);
          var harFase = 'dashman_fase' in f.c, wf = w.fase === 0 || w.fase ? dmFase(w.fase) : null, ff = dmFase(u.dashman_fase == null ? 2 : u.dashman_fase) || DMFASER[1], vis = wf || ff;
          var chip = function (id, ti, nv, egen) {
            return '<span class="st-chip" data-ut="' + esc(id) + '" title="' + esc(utTema(id)) + '">' + esc(utNavn(id)) +
              (nv.length > 1 || (egen && nv.length) ? '<select class="st-chipniva" data-felt="utNiva" data-m="' + mi + '" data-u="' + wi + '" data-id="' + esc(id) + '" aria-label="Nivå for ' + esc(utNavn(id)) + '"><option value="">' + (r.niva ? NIVANAVN[r.niva] + ' (kurset)' : 'alle nivåer') + '</option>' +
                nv.map(function (n) { return '<option value="' + n[0] + '"' + (egen === n[0] ? ' selected' : '') + '>' + n[1] + '</option>'; }).join('') + '</select>' : '') + '<button type="button" data-h="fjernUT" data-m="' + mi + '" data-u="' + wi + '" data-i="' + ti + '" aria-label="Fjern ' + esc(utNavn(id)) + '">×</button></span>'; };
          return '<div class="st-uke"' + (kal ? ' data-kal="' + kal + '"' : '') + (harFase ? ' style="box-shadow: inset 5px 0 0 ' + vis[3] + (wf ? '' : '66') + '"' : '') + '><div class="st-ukenr">Uke ' + uke + (kal ? '<span class="st-sm">kal.uke ' + kal + '</span>' : '') +
            (harFase ? '<select class="st-ukefase" data-felt="ukeFase" data-m="' + mi + '" data-u="' + wi + '" title="Dashman denne uka (bare du ser dette): ' + esc(vis[2]) + '" aria-label="Dashman-fase i uke ' + uke + '" style="border-color:' + vis[3] + '">' +
              '<option value="">Kurs: ' + esc(ff[1]) + '</option>' + DMFASER.map(function (x) { return '<option value="' + x[0] + '"' + (wf && wf[0] === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' : '') + '</div><div class="st-ukeinn">' +
            '<div class="st-chips">' + w.undertemaer.map(function (id, ti) { var nv = utNivaer(id), egen = (w.niva || {})[id] || '';
              var okt = okter(w).length > 1 && (ti === 0 || ti === +w.deling) ? '<span class="st-okt-merke">' + esc(oktNavn(w, ti ? 1 : 0)) + '</span>' : '';
              return okt + chip(id, ti, nv, egen); }).join('') +
            '<select class="st-leggut" data-felt="leggUT" data-m="' + mi + '" data-u="' + wi + '" aria-label="Legg til undertema i uke ' + uke + '">' + valg + '</select></div>' +
            (w.undertemaer.length > 1 ? '<label class="st-sm st-deling">To økter: <select data-felt="deling" data-m="' + mi + '" data-u="' + wi + '" aria-label="Del uke ' + uke + ' i to økter"><option value="">nei, én økt</option>' +
              w.undertemaer.slice(1).map(function (id, i) { return '<option value="' + (i + 1) + '"' + (+w.deling === i + 1 ? ' selected' : '') + '>økt 2 starter med ' + esc(utNavn(id)) + '</option>'; }).join('') + '</select></label>' : '') +
            '<input class="st-notat" data-felt="notat" data-m="' + mi + '" data-u="' + wi + '" value="' + esc(w.notat || '') + '" placeholder="Notat (valgfritt)' + (r.form === 'omvendt' ? ', f.eks. hva studentene forbereder' : '') + '" maxlength="200">' +
            (st ? '<span class="st-sm">' + st + '</span>' : '') +
            krav.map(function (x) { return '<span class="st-kravmerke">' + esc(x.tittel) + ' · frist ' + dato(x.frist) + '</span>'; }).join('') + '</div>' +
            '<button type="button" class="st-ikon" data-h="slettUke" data-m="' + mi + '" data-u="' + wi + '" aria-label="Slett uke ' + uke + '">✕</button></div>';
        }).join('') +
        '<div class="st-modfot"><button type="button" class="st-btn g liten" data-h="nyUke" data-m="' + mi + '">+ Uke</button></div></section>' +
        '<div class="st-sidenotat"><div class="st-sideboks"><b class="st-sm">📣 Beskjeder til studentene</b>' +
        alleBeskjeder(m).map(function (b, bi) { return '<div class="st-besk"><span class="st-sm">' + (b.tid ? dato(b.tid) + ' kl. ' + klokke(new Date(b.tid)) : '') + '</span><div>' + esc(b.tekst) + '</div>' +
          '<button type="button" class="st-lenke st-sm" data-h="slettBeskjed" data-m="' + mi + '" data-i="' + bi + '">' + (f.slettBesk === mi + ':' + bi ? 'Bekreft sletting' : 'Slett') + '</button></div>'; }).join('') +
        '<textarea class="st-felt" rows="2" data-nybeskjed="' + esc(m.id) + '" maxlength="500" placeholder="Ny beskjed …">' + esc((f.nyBeskjed || {})[m.id] || '') + '</textarea>' +
        '<button type="button" class="st-btn liten" data-h="sendBeskjed" data-m="' + mi + '">' + (c.status === 'publisert' ? 'Publiser beskjed' : 'Lagre beskjed') + '</button></div>' +
        '<div class="st-sideboks"><b class="st-sm">🔒 Notat (bare lærerne i kurset ser det)</b><textarea class="st-felt" rows="3" data-notat="' + esc(m.id) + '" maxlength="2000" placeholder="Egne notater til modulen">' + esc((f.notater || {})[m.id] || '') + '</textarea>' +
        '<div class="st-rad"><span class="st-sm st-notstatus' + (f.notStatus && f.notStatus.feil ? ' st-feil' : '') + '">' + (f.notStatus ? f.notStatus.t : 'Lagres automatisk') + '</span><button type="button" class="st-btn g liten" data-h="lagreNotat">Lagre</button></div></div></div>' + matKolonne(m, mi, fra) + '</div>' +
        '<div class="st-pil" aria-hidden="true">↓</div>';
    }).join('');
    o += '<button type="button" class="st-nymodul" data-h="nyModul">+ Ny modul</button> <button type="button" class="st-nymodul" data-h="nyEksamenModul" title="To uker på slutten der Dashman er i fase 4 (selvstendig) og studentene trener på tidligere eksamensoppgaver i eksamensmodus">+ Eksamenstrening (nivå 4)</button></div></div>';
    o += '<div class="st-bygg-bunn">' + (c.status === 'publisert' ? '<p class="st-sm">Kurset er publisert. Endringer lagres og vises for studentene med en gang. Løypa oppdateres når du trykker «Publiser» på nytt.</p><button type="button" class="st-btn g" data-h="publiser">Oppdater løypa</button>'
      : '<button type="button" class="st-btn" data-h="publiser">Publiser for studentene</button><p class="st-sm">Til da er kurset et utkast, og studentene finner det ikke med koden.</p>') + '</div>';
    o += '<div class="st-kort"><label class="st-valg"><input type="checkbox" data-h="apenKursValg"' + (c.apen ? ' checked' : '') + (c.status === 'publisert' ? '' : ' disabled') + '> <b>Åpent kurs</b>: vises i lista over åpne kurs i studieappen, og alle kan melde seg på uten kode</label>' +
      (c.status === 'publisert' ? '' : '<p class="st-sm">Publiser kurset først.</p>') + '</div>';
    if (c.eier === bruker.id) o += '<p><button type="button" class="st-btn g liten" data-h="slettKurs" data-id="' + c.id + '">' + (T.slett === c.id ? 'Bekreft: slett kurset for godt' : 'Slett kurset') + '</button></p>';
    if (f.matRed) o += matRedigerer();
    return o;
  }
  // Lærerteam (egen underfane): strukturen (faglærer → hovedhjelpelærere → hjelpelærere) og, for faglærer, å legge til,
  // endre rolle og fjerne. Har personen ikke konto, blir hen invitert på e-post (supabase/oppsett.sql: kurs_legg_til_larer,
  // kurs_team, kurs_sett_rolle, kurs_fjern_larer, kurs_fjern_invitasjon; workeren: /kurs/inviter).
  function teamHtml(c, f) {
    if (f.team === undefined) {
      f.team = null;
      k.rpc('kurs_team', { k: c.id }).then(sjekk).then(function (l) { f.team = l || []; tegn(); }).catch(function (e) { f.team = false; f.teamFeil = feilmelding(e); tegn(); });
    }
    var styr = styrerTeam(c), o = '<h3>Lærerteam</h3>';
    o += '<p class="st-sm">Du er <b>' + rollenavn(minKursrolle(c)).toLowerCase() + '</b> i kurset. ' +
      '<b>Faglærer</b>: alt, også å styre teamet (bare den som opprettet kurset, kan slette det). <b>Hovedhjelpelærer</b>: beskjeder og opplegg (moduler, arbeidskrav, materiale), og det samme som hjelpelærer. <b>Hjelpelærer</b>: ser studentene og statistikken, og tar oppmøte. Studentene ser hvem som er i teamet.</p>';
    if (f.team === false) return o + '<p class="st-feil">Fikk ikke hentet teamet' + (f.teamFeil ? ': ' + esc(f.teamFeil) : '') + '. Er SQL-en for lærerteam kjørt?</p>';
    if (!f.team) return o + '<p class="st-ind">Henter …</p>';
    var medlem = function (x) {
      var kan = x.invitert ? styr : (styr ? !x.eier : x.larer === bruker.id);
      var id = x.invitert ? 'inv:' + x.epost : x.larer;
      return '<li><span>' + (x.invitert ? '✉️ ' + esc(x.epost) + ' <span class="st-sm">(invitert, har ikke laget konto ennå)</span>' :
          esc(studentNavn(x)) + (x.navn ? ' <span class="st-sm">' + esc(x.epost) + '</span>' : '') + (x.eier ? ' <span class="st-sm">(opprettet kurset)</span>' : '') + (x.larer === bruker.id ? ' <span class="st-sm">(deg)</span>' : '')) + '</span>' +
        (styr && !x.eier && !x.invitert ? ' <select class="st-felt st-team-rolle" data-teamrolle="' + x.larer + '" aria-label="Rolle">' + ROLLER.map(function (y) { return '<option value="' + y[0] + '"' + (y[0] === x.rolle ? ' selected' : '') + '>' + y[1] + '</option>'; }).join('') + '</select>' : '') +
        (kan ? ' <button type="button" class="st-lenke st-sm" data-h="fjernLarer" data-id="' + esc(id) + '">' + (f.fjernLarer === id ? 'Bekreft' : x.invitert ? 'Trekk tilbake' : (x.larer === bruker.id ? 'Forlat teamet' : 'Fjern')) + '</button>' : '') + '</li>';
    };
    o += '<div class="st-team-tre">' + ROLLER.map(function (y, i) {
      var l = f.team.filter(function (x) { return (x.rolle || 'hjelpelarer') === y[0]; });
      if (!l.length && i !== 0) return '';
      return '<div class="st-kort st-team-niva st-team-' + y[0] + '"><b>' + (l.length > 1 ? y[2] : y[1]) + '</b><ul class="st-team">' + l.map(medlem).join('') + '</ul></div>';
    }).join('<div class="st-pil" aria-hidden="true">↓</div>') + '</div>';
    if (styr) o += '<div class="st-kort"><b>Legg til i teamet</b><div class="st-rad" style="flex-wrap:wrap"><input class="st-felt" type="email" data-nylarer placeholder="E-postadresse" value="' + esc(f.nyLarer || '') + '">' +
      '<select class="st-felt" data-nyrolle style="width:auto">' + ROLLER.map(function (y) { return '<option value="' + y[0] + '"' + (y[0] === (f.nyRolle || 'hjelpelarer') ? ' selected' : '') + '>' + y[1] + '</option>'; }).join('') + '</select>' +
      '<button type="button" class="st-btn liten" data-h="leggTilLarer">Legg til</button></div>' +
      '<p class="st-sm">Har personen ikke konto, får hen en invitasjon på e-post og havner i teamet når kontoen er laget med den e-postadressen.</p>' +
      (f.invLenke ? '<p class="st-sm">E-posten ble ikke sendt. Send denne lenken selv: <code>' + esc(f.invLenke) + '</code></p>' : '') + '</div>';
    return o;
  }
  // Studentenes visning av lærerteamet i et kurs (supabase/oppsett.sql: kurs_larerteam).
  function larerteamLinje(kursId) {
    T.larerteam = T.larerteam || {};
    if (T.larerteam[kursId] === undefined) {
      T.larerteam[kursId] = null;
      k.rpc('kurs_larerteam', { k: kursId }).then(sjekk).then(function (l) { T.larerteam[kursId] = l || []; tegn(); }).catch(function () { T.larerteam[kursId] = []; });
    }
    var l = T.larerteam[kursId];
    if (!l || !l.length) return '';
    return '<p class="st-sm st-team-student">👥 ' + ROLLER.map(function (y) {
      var n = l.filter(function (x) { return (x.rolle || 'hjelpelarer') === y[0]; }).map(function (x) { return esc(x.navn); });
      return n.length ? '<b>' + (n.length > 1 ? y[2] : y[1]) + ':</b> ' + n.join(', ') : '';
    }).filter(Boolean).join(' · ') + '</p>';
  }
  function settTeamRolle(l, rolle) {
    var f = T.fag;
    k.rpc('kurs_sett_rolle', { k: f.c.id, l: l, rolle: rolle }).then(sjekk).then(function () { f.team = undefined; varsle('Rollen er endret til ' + rollenavn(rolle).toLowerCase() + '.'); tegn(); })
      .catch(function (er) { varsle(feilmelding(er), true); f.team = undefined; tegn(); });
  }
  function studentNavn(x) { return (x.navn || '').trim() || x.epost; }
  // Den fiktive klassen (bare admin) er en kopi av kurset som robot-elevene bruker (verktoy/fiktiv_klasse). Den står ikke
  // i kursoversikten; man kommer hit med «🤖 Fiktiv klasse» i det ekte kurset, og herfra starter man robotene.
  function fiktivBanner(c, ekte) {
    var fra = c.ramme.fiktivFra;
    return '<div class="st-kort st-fiktiv"><div class="st-rad" style="flex-wrap:wrap;justify-content:space-between">' +
      '<button type="button" class="st-tilbake" data-h="apneKurs" data-id="' + fra + '" style="margin:0">← Tilbake til ' + esc(ekte ? ekte.navn : 'kurset') + '</button>' +
      '<a class="st-sm" href="https://github.com/Realfagsambassaden/Plattform/issues?q=label%3Afiktiv-klasse+OR+%22Fiktiv+klasse%22" target="_blank" rel="noopener" data-h="ingen">Rapportene →</a></div>' +
      '<p><b>🤖 Fiktiv klasse.</b> Ti robot-elever (Arnt, svakest … Julie, sterkest) bruker denne kopien av kurset: de svarer på arbeidskravene, laster opp utregninger, laster siden på nytt, snakker med Dashman og skriver tilbakemeldinger. Alt som går galt, havner i en rapport. Studentene ser ikke denne kopien. Endringer i det ekte kurset blir med neste gang robotene kjører.</p>' +
      '<div class="st-rad" style="flex-wrap:wrap"><label class="st-sm">Runder <select class="st-felt" id="st-fiktiv-runder" style="width:auto">' + [1, 2, 3, 5, 10].map(function (n) { return '<option' + (n === 3 ? ' selected' : '') + '>' + n + '</option>'; }).join('') + '</select></label>' +
      '<label class="st-valg st-sm"><input type="checkbox" id="st-fiktiv-null"> Start robotene på nytt (slett svarene deres)</label>' +
      '<button type="button" class="st-btn" data-h="fiktivKlasse" data-id="' + fra + '"' + (T.fiktivVenter ? ' disabled' : '') + '>' + (T.fiktivVenter ? 'Starter …' : 'Kjør fiktiv klasse') + '</button></div></div>';
  }
  function visStudent(id, epost) {
    T.fag.student = { id: id, epost: epost, laster: true }; tegn();
    k.from('studie_svar').select('*').eq('eier', id).limit(5000).then(sjekk)
      .then(function (d) { T.fag.student = { id: id, epost: epost, svar: d.map(fraRad) }; })
      .catch(function (e) { T.fag.student = { id: id, epost: epost, feil: feilmelding(e) }; }).then(tegn);
  }
  function slettKurs(id) {
    if (T.slett !== id) { T.slett = id; return tegn(); }
    k.from('kurs').delete().eq('id', id).then(sjekk).then(function () { T.mine = T.mine.filter(function (x) { return x.id !== id; }); T.slett = null; varsle('Kurset er slettet.'); ga('kurs'); })
      .catch(function (e) { varsle(feilmelding(e), true); });
  }
  // ---------------------------------------------------------------- mitt materiale (plan for dagen og slides per samling)
  // Lagres i kurs_materiale, én rad per samling, med nøkkel «modul-id/uke-id/samling». Bare fageieren kan lese og skrive.
  // Slides er enkel tekst: en linje som begynner med «- » er et punkt, formler skrives med $…$ eller $$…$$.
  function antSamlinger(r, el) { return el.samlinger && r.form !== 'ingen' && +r.samlinger > 0 ? Math.min(7, +r.samlinger) : 1; }
  function samlingNavn(r, el, s) { if (!(el.samlinger && r.form !== 'ingen' && +r.samlinger > 0)) return 'Uka'; return (r.form === 'omvendt' ? 'Samling ' : 'Forelesning ') + s; }
  function matNokkel(m, w, s) { return m.id + '/' + w.id + '/' + s; }
  function matStatus(x) { var l = []; if ((x.plan || []).length) l.push('plan'); if ((x.slides || []).length) l.push(x.slides.length + ' slides'); return (x.tittel ? esc(x.tittel) + (l.length ? ' · ' : '') : '') + (l.join(' · ') || 'tomt'); }
  // Alle samlinger i faget i rekkefølge, med uke og nøkkel.
  function samlingListe(u) {
    var l = [], nr = 0, n = antSamlinger(u.ramme, u.elementer);
    (u.moduler || []).forEach(function (m, mi) { m.uker.forEach(function (w, wi) { nr++; for (var s = 1; s <= n; s++) l.push({ m: m, mi: mi, w: w, wi: wi, uke: nr, s: s, nokkel: m.id && w.id ? matNokkel(m, w, s) : '' }); }); });
    return l;
  }
  function matKolonne(m, mi, fra) {
    var f = T.fag, r = f.u.ramme, el = f.u.elementer, n = antSamlinger(r, el), l = [];
    for (var s = 1; s <= n; s++) l.push(s);
    return '<div class="st-matkol"><div class="st-sideboks"><b class="st-sm">🎓 Mitt materiale</b><span class="st-sm">Plan for dagen og slides. Bare du ser dem.</span>' +
      m.uker.map(function (w, wi) {
        return '<div class="st-matuke"><span class="st-sm">Uke ' + (fra + wi) + '</span>' + l.map(function (s) {
          var nk = matNokkel(m, w, s), x = (f.mat || {})[nk];
          return '<button type="button" class="st-matknapp' + (x ? ' har' : '') + (f.matRed && f.matRed.nokkel === nk ? ' pa' : '') + '" data-h="apneMat" data-m="' + mi + '" data-u="' + wi + '" data-s="' + s + '"><b>' + samlingNavn(r, el, s) + '</b><span class="st-sm">' + (x ? matStatus(x) : '+ Lag plan og slides') + '</span></button>';
        }).join('') + '</div>';
      }).join('') + '</div></div>';
  }
  function slideHtml(sl, medLos) {
    var o = '', run = [], kul = [];
    function tomRun() { var t = run.join('\n').trim(); if (t) o += t.split(/\n\s*\n/).map(function (a) { return '<div class="uv-avsn">' + tx(a) + '</div>'; }).join(''); run = []; }
    function tomKul() { if (kul.length) o += '<ul>' + kul.map(function (x) { return '<li>' + txLinje(x) + '</li>'; }).join('') + '</ul>'; kul = []; }
    // {{kode}} = kurskoden, {{qr}} alene på en linje = QR-kode til påmelding i kurset (samme som «📱 QR-kode»).
    var kc = (T.uv && T.uv.c) || (T.fag && T.fag.c) || null, kode = kc ? kc.kode || '' : '';
    String((sl && sl.tekst) || '').replace(/\{\{\s*kode\s*\}\}/gi, kode).split('\n').forEach(function (x) {
      if (/^\s*\{\{\s*qr\s*\}\}\s*$/i.test(x)) { tomRun(); tomKul(); var ln = paameldingslenke(kode); if (!window.qrcode) lastQr(); o += '<div class="uv-qr">' + (window.qrcode ? qrSvg(ln) : '') + '<div class="st-sm">' + esc(ln.replace(/^https?:\/\//, '')) + '</div></div>'; return; }
      var m = /^\s*[-*•]\s+(.*)$/.exec(x); if (m) { tomRun(); kul.push(m[1]); } else { tomKul(); run.push(x); } });
    tomRun(); tomKul();
    return '<div class="uv-sinn"><h2 class="uv-stittel">' + txLinje((sl && sl.tittel) || '') + '</h2><div class="uv-skropp">' + o + '</div>' +
      (medLos && sl.losning ? '<div class="uv-losning"><b>Løsning</b>' + tx(sl.losning) + '</div>' : '') + '</div>';
  }
  function apneMat(mi, wi, s) {
    var f = T.fag; medId(f.u.moduler);
    var m = f.u.moduler[mi], w = m && m.uker[wi]; if (!w) return;
    var nk = matNokkel(m, w, s), x = (f.mat || {})[nk] || {};
    f.matRed = { nokkel: nk, mi: mi, wi: wi, s: s, tittel: x.tittel || '', plan: JSON.parse(JSON.stringify(x.plan || [])), slides: JSON.parse(JSON.stringify(x.slides || [])), ki: { tekst: '', vedlegg: null, filnavn: '', hva: 'begge' } };
    tegn();
  }
  function matStatusTekst(t, feil) { if (T.fag.matRed) T.fag.matRed.status = { t: t, feil: !!feil }; document.querySelectorAll('.st-matstatus').forEach(function (el) { el.textContent = t; el.classList.toggle('st-feil', !!feil); }); }
  function lagreMat(naa) {
    var f = T.fag, v = f.matRed; if (!v) return Promise.resolve();
    clearTimeout(f.matTid); matStatusTekst('Lagrer …');
    return new Promise(function (ok) {
      f.matTid = setTimeout(function () {
        // Nye uke-id-er må lagres i faget før materialet kan finnes igjen.
        var forst = f.lagrer || T.idNye ? (T.idNye = false, clearTimeout(f.tid), lagreUtkast()) : Promise.resolve();
        var rad = { kurs: f.c.id, nokkel: v.nokkel, tittel: (v.tittel || '').slice(0, 200), plan: v.plan, slides: v.slides, endret: new Date().toISOString() };
        forst.then(function () { return k.from('kurs_materiale').upsert(rad).then(sjekk); })
          .then(function () { f.mat = f.mat || {}; f.mat[v.nokkel] = JSON.parse(JSON.stringify(rad)); matStatusTekst('Lagret kl. ' + klokke(new Date()) + ' ✓'); var b = document.querySelector('.st-matknapp.pa .st-sm'); if (b) b.innerHTML = matStatus(rad); ok(); })
          .catch(function (e) { matStatusTekst('Ikke lagret!', true); varsle('Materialet ble ikke lagret: ' + feilmelding(e), true); ok(); });
      }, naa ? 0 : 1200);
    });
  }
  function slettMat() {
    var f = T.fag, v = f.matRed; if (!v) return;
    if (f.slettMat !== v.nokkel) { f.slettMat = v.nokkel; return tegn(); }
    k.from('kurs_materiale').delete().eq('kurs', f.c.id).eq('nokkel', v.nokkel).then(sjekk)
      .then(function () { delete (f.mat || {})[v.nokkel]; f.matRed = null; f.slettMat = null; varsle('Materialet er slettet.'); tegn(); })
      .catch(function (e) { varsle(feilmelding(e), true); });
  }
  function kiMat(endre) {
    var f = T.fag, v = f.matRed, u = f.u, r = u.ramme, el = u.elementer, m = u.moduler[v.mi], w = m.uker[v.wi], ki0 = v.ki;
    if (endre && !ki0.tekst.trim() && !ki0.vedlegg) return varsle('Skriv hva KI skal endre.', true);
    var uke = 0; u.moduler.forEach(function (mm, i) { if (i < v.mi) uke += mm.uker.length; }); uke += v.wi + 1;
    var krav = el.arbeidskrav ? (T.ovelser || []).filter(function (o) { return o.kurs === f.c.id && kravIder(o).some(function (id) { return w.undertemaer.indexOf(id) >= 0; }); }).map(function (o) { return { tittel: o.tittel, frist: o.frist ? o.frist.slice(0, 10) : '' }; }) : [];
    v.kiVenter = true; tegn();
    ki('/materiale', { fag: u.navn, ramme: { form: r.form, lengde: +r.lengde || 90, samlinger: antSamlinger(r, el) }, niva: NIVANAVN[r.niva] || '', modul: m.navn, uke: uke, samling: v.s,
      undertemaer: samlingUt(w, v.s).map(function (id) { var url = utLenke(id, nivaFor(w, id, r)); return { id: id, tittel: utTema(id) + ': ' + utNavn(id), url: url ? url.replace(/^\.\./, '') : '', niva: NIVANAVN[nivaFor(w, id, r)] || '' }; }),
      notat: w.notat || '', arbeidskrav: krav, kurs: { kode: f.c.kode, lenke: paameldingslenke(f.c.kode) }, onske: ki0.tekst, vedlegg: ki0.vedlegg, filnavn: ki0.filnavn, ulest: ki0.ulest || [], hva: ki0.hva, navarende: endre ? { tittel: v.tittel, plan: v.plan, slides: v.slides } : null }, 150)
      .then(function (d) {
        v.forrige = JSON.parse(JSON.stringify({ tittel: v.tittel, plan: v.plan, slides: v.slides }));
        if (d.tittel && (!v.tittel || endre)) v.tittel = d.tittel;
        if (ki0.hva !== 'slides' && Array.isArray(d.plan)) v.plan = d.plan;
        if (ki0.hva !== 'plan' && Array.isArray(d.slides)) v.slides = d.slides;
        v.kiKommentar = kiTekst(d, d.kommentar); ki0.tekst = ''; ki0.vedlegg = null; ki0.filnavn = ''; ki0.ulest = [];
        return lagreMat(true);
      })
      .catch(function (e) { varsle(feilmelding(e), true); })
      .then(function () { v.kiVenter = false; tegn(); });
  }
  function matRedigerer() {
    var f = T.fag, v = f.matRed, u = f.u, r = u.ramme, el = u.elementer, m = u.moduler[v.mi], w = m && m.uker[v.wi];
    if (!w) return '';
    var uke = 0; u.moduler.forEach(function (mm, i) { if (i < v.mi) uke += mm.uker.length; }); uke += v.wi + 1;
    var sum = v.plan.reduce(function (a, x) { return a + (+x.min || 0); }, 0), lengde = +r.lengde || 0, har = v.plan.length || v.slides.length;
    var knapp = function (h, i, tegnet, navn, av) { return '<button type="button" class="st-ikon" data-h="' + h + '" data-i="' + i + '"' + (av ? ' disabled' : '') + ' aria-label="' + navn + '">' + tegnet + '</button>'; };
    return '<div class="st-matpanel" role="dialog" aria-label="Mitt materiale"><div class="st-matpanel-hode"><div><b>Uke ' + uke + ' · ' + samlingNavn(r, el, v.s) + '</b><br><span class="st-sm">Modul ' + (v.mi + 1) + ': ' + esc(m.navn) + '</span></div>' +
      '<button type="button" class="st-ikon" data-h="lukkMat" aria-label="Lukk">✕</button></div><div class="st-matrull">' +
      (w.undertemaer.length ? '<div class="st-matut">' + samlingUt(w, v.s).map(function (id) { var url = utLenke(id, nivaFor(w, id, r)); return url ? '<a class="st-tl-ut" href="' + url + '" target="_blank" rel="noopener">' + esc(utNavn(id)) + '</a>' : '<span class="st-tl-ut">' + esc(utNavn(id)) + '</span>'; }).join('') + '</div>' : '<p class="st-sm">Uka har ingen undertemaer.</p>') +
      '<label class="st-sm">Tittel på samlingen<input class="st-felt" data-mat="tittel" maxlength="200" value="' + esc(v.tittel) + '" placeholder="F.eks. Newtons andre lov"></label>' +
      '<div class="st-kibox"><b>KI</b><p class="st-sm" style="margin:.2rem 0">' + (har ? 'Be om endringer, f.eks. «Flere eksempler», «Kortere plan» eller «Lag et konseptspørsmål til salen». KI får det du har og endrer bare det du ber om.' : 'KI lager plan for dagen og slides ut fra undertemaene, lærestoffet på nettstedet og lengden på samlingen. Skriv ønsker eller last opp et gammelt opplegg (tekst, bilde eller PDF) om du vil.') + ' Filen sendes bare til KI og lagres ikke.</p>' +
      '<textarea class="st-felt" rows="2" data-matki="tekst" placeholder="' + (har ? 'Hva skal endres?' : 'Ønsker (valgfritt)') + '">' + esc(v.ki.tekst) + '</textarea>' +
      '<div class="st-vedlegg"><select data-matki="hva" style="width:auto">' + [['begge', 'Plan og slides'], ['plan', 'Bare plan'], ['slides', 'Bare slides']].map(function (x) { return '<option value="' + x[0] + '"' + (v.ki.hva === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' +
      '<label class="st-btn g liten">📎 ' + (v.ki.filnavn ? esc(v.ki.filnavn) : 'Last opp') + '<input type="file" class="st-mat-fil" accept="image/*,application/pdf,.txt,.md,.tex"></label>' +
      (v.ki.filnavn ? '<button type="button" class="st-btn g liten" data-h="matFjernFil">Fjern fil</button>' : '') +
      (har ? '<button type="button" class="st-btn liten" data-h="kiMat" data-v="endre"' + (v.kiVenter ? ' disabled' : '') + '>' + (v.kiVenter ? 'KI jobber …' : 'Send til KI') + '</button><button type="button" class="st-btn g liten" data-h="kiMat"' + (v.kiVenter ? ' disabled' : '') + '>Lag nytt</button>'
        : '<button type="button" class="st-btn liten" data-h="kiMat"' + (v.kiVenter ? ' disabled' : '') + '>' + (v.kiVenter ? 'KI lager materialet … (opptil et par minutter)' : 'La KI lage forslag') + '</button>') + '</div>' +
      (v.kiKommentar ? '<div class="st-avsnitt st-sm">' + txLinje(v.kiKommentar) + '</div>' : '') + (v.forrige ? '<button type="button" class="st-btn g liten" data-h="angreMatKi">Angre: hent tilbake det du hadde</button>' : '') + '</div>' +
      '<h4>Plan for dagen</h4>' + v.plan.map(function (x, i) {
        return '<div class="st-planrad"><input class="st-felt st-planmin" data-matplan="' + i + '.min" inputmode="numeric" value="' + esc(x.min) + '" aria-label="Minutter"><span class="st-sm">min</span>' +
          '<textarea class="st-felt" rows="1" data-matplan="' + i + '.tekst" maxlength="600" placeholder="Aktivitet">' + esc(x.tekst) + '</textarea>' +
          knapp('matPlanFlytt', i + ':-1', '↑', 'Flytt opp', !i) + knapp('matPlanSlett', i, '✕', 'Fjern punktet') + '</div>';
      }).join('') +
      '<div class="st-rad"><button type="button" class="st-btn g liten" data-h="matPlanNy">+ Punkt</button><span class="st-sm' + (lengde && sum > lengde ? ' st-feil' : '') + '" id="st-plansum">' + (v.plan.length ? 'Sum ' + sum + (lengde ? ' av ' + lengde : '') + ' min' : '') + '</span></div>' +
      '<h4>Slides (' + v.slides.length + ')</h4><p class="st-sm">En linje som begynner med «- » blir et punkt. Formler: $F = ma$ i teksten eller $$…$$ på egen linje. Skriv {{qr}} alene på en linje for QR-koden til kurset, og {{kode}} for kurskoden. Notatet og løsningsforslaget ser bare du (i undervisningsmodus), men løsningen kan vises på skjermen når du vil.</p>' +
      v.slides.map(function (x, i) {
        return '<div class="st-matslide"><div class="st-rad"><b class="st-sm">' + (i + 1) + '</b><input class="st-felt" data-matslide="' + i + '.tittel" maxlength="200" value="' + esc(x.tittel) + '" placeholder="Tittel">' +
          knapp('matSlideFlytt', i + ':-1', '↑', 'Flytt opp', !i) + knapp('matSlideFlytt', i + ':1', '↓', 'Flytt ned', i === v.slides.length - 1) + knapp('matSlideSlett', i, '✕', 'Slett sliden') + '</div>' +
          '<textarea class="st-felt" rows="4" data-matslide="' + i + '.tekst" maxlength="3000" placeholder="- Et punkt&#10;- $F = ma$">' + esc(x.tekst) + '</textarea>' +
          '<textarea class="st-felt st-sm" rows="1" data-matslide="' + i + '.notat" maxlength="2000" placeholder="Notat til deg (vises ikke på skjermen)">' + esc(x.notat) + '</textarea>' +
          '<textarea class="st-felt st-sm" rows="' + (x.losning ? 3 : 1) + '" data-matslide="' + i + '.losning" maxlength="3000" placeholder="Løsningsforslag (du ser det på din skjerm, og kan vise det på storskjermen)">' + esc(x.losning) + '</textarea>' +
          '<div class="uv-slide liten" id="st-sv-' + i + '">' + slideHtml(x, true) + '</div></div>';
      }).join('') +
      '<button type="button" class="st-btn g liten" data-h="matSlideNy">+ Slide</button></div>' +
      '<div class="st-matpanel-fot"><span class="st-sm st-matstatus' + (v.status && v.status.feil ? ' st-feil' : '') + '">' + (v.status ? v.status.t : (f.mat || {})[v.nokkel] ? 'Lagret' : 'Lagres automatisk') + '</span>' +
      '<a class="st-btn liten" href="index.html#undervis-' + encodeURIComponent(f.c.id) + '@' + encodeURIComponent(v.nokkel) + '" target="_blank" rel="noopener" data-h="ingen">Vis i undervisningsmodus</a>' +
      ((f.mat || {})[v.nokkel] ? '<button type="button" class="st-btn g liten" data-h="slettMat">' + (f.slettMat === v.nokkel ? 'Bekreft sletting' : 'Slett') + '</button>' : '') + '</div></div>';
  }
  function flytt(l, i, r) { var j = i + r; if (j < 0 || j >= l.length) return; var x = l[i]; l[i] = l[j]; l[j] = x; }

  // ---------------------------------------------------------------- undervisningsmodus
  // Tidslinjen med samlingene til venstre. Velg en samling, så får du plan for dagen og slidene. Piltastene (og fjernkontroller
  // som sender PageUp/PageDown) blar i slidene, F gir fullskjerm og N viser notatene dine.
  function apneUndervis(id, nk) {
    var c = T.mine.find(function (x) { return x.id === id; }); if (!c) return false;
    var u = fraFag(c); medId(u.moduler);
    var st = ''; try { st = localStorage.getItem('uv-start-' + id) || ''; } catch (e) {}
    T.uv = { c: c, u: u, valgt: nk || '', i: 0, laster: true, mat: {}, start: st, tid: true, plan: true, notat: false };
    T.vis = 'undervis'; document.documentElement.classList.add('st-uv-aktiv'); document.title = c.navn + ' – undervisning';
    oppmoteHent();
    k.from('kurs_materiale').select('*').eq('kurs', id).then(sjekk)
      .then(function (d) { (d || []).forEach(function (x) { T.uv.mat[x.nokkel] = x; }); }, function (e) { T.uv.feil = feilmelding(e); })
      .then(function () {
        var v = T.uv, l = samlingListe(v.u), r = v.u.ramme;
        if (!l.some(function (x) { return x.nokkel === v.valgt; })) {
          var start = +r.startuke || 0, naa = start ? isoUke(new Date()) - start + 1 : 0; if (start && naa < -26) naa += 52;
          var x = l.find(function (y) { return y.uke === naa; }) || l.find(function (y) { return v.mat[y.nokkel]; }) || l[0];
          v.valgt = x ? x.nokkel : '';
        }
        v.laster = false; tegn();
      });
    tegn(); return true;
  }
  // Bytter innholdet i sliden, men lar tavlepennens lerret og tavle ligge (de har tegningene).
  function settSlide(el, html) {
    Array.prototype.slice.call(el.children).forEach(function (c) { if (!/(^| )tp-/.test(c.className)) c.remove(); });
    el.insertAdjacentHTML('afterbegin', html);
  }
  // Tavlepenn (assets/js/tavlepenn.js): tegn på slidene med Apple Pencil, finger eller mus. Lages på nytt hver gang siden tegnes.
  function uvPenn() {
    var v = T.uv, ramme = document.getElementById('uv-ramme'), sl = document.getElementById('uv-slide');
    if (!v || !ramme || !sl) return;
    var lag = function () {
      var linje = ramme.querySelector('.uv-pennlinje');
      if (!window.Tavlepenn || !ramme.isConnected || !linje) return;
      T.uvTp = window.Tavlepenn(ramme, sl, 'tavlepenn:uv:' + v.c.id);
      linje.insertBefore(T.uvTp.verktoy, linje.firstChild);
      T.uvTp.slide(v.valgt + ':' + v.i);
      if (v.pennPa) T.uvTp.penn(true);
      var pe = v.pop && !v.pop.closed && v.pop.document.getElementById('uv-slide'); if (pe && T.uvTp.speil) T.uvTp.speil(pe);
    };
    if (window.Tavlepenn) lag();
    else if (!T.uvPennLaster) {
      T.uvPennLaster = true;
      var s = document.createElement('script'); var rs = document.querySelector('script[src*="site_libs/"]'); s.src = (rs ? rs.getAttribute('src').split('site_libs/')[0] : '../') + 'assets/js/tavlepenn.js';
      s.onload = function () { if (T.vis === 'undervis') uvPenn(); }; document.body.appendChild(s);
    }
  }
  function uvSlides() { var v = T.uv, x = v && v.mat[v.valgt]; return (x && x.slides) || []; }
  // Skalerer ned teksten til sliden får plass (lange slides skal ikke kuttes).
  function passInn(el) {
    var s = el && el.querySelector('.uv-sinn'); if (!s) return;
    s.style.fontSize = ''; var f = 100;
    while (s.scrollHeight > s.clientHeight + 1 && f > 45) { f -= 5; s.style.fontSize = f + '%'; }
  }
  function projisert(sl, medLos) {
    return sl ? slideHtml(sl, medLos) : '<div class="uv-sinn"><p class="uv-tom">Ingen slides for denne samlingen ennå.</p></div>';
  }
  // ---- Oppmøte med stikkprøver (supabase/oppsett.sql: oppmote_*). Koden står nede til venstre på sliden, også på projektoren.
  function oppmoteHent() {
    var v = T.uv; if (!v || T.vis !== 'undervis') return;
    k.rpc('oppmote_kode', { k: v.c.id }).then(function (r) { v.opm = r.error ? null : r.data; v.opmFeil = r.error ? feilmelding(r.error) : ''; oppmoteTegn(); var b = document.querySelector('[data-h=oppmote]'); if (b && !!b.classList.contains('pa2') !== !!v.opm) tegn(); });
  }
  function oppmoteTegn() {
    var v = T.uv; if (!v) return;
    var dok = [document]; if (v.pop && !v.pop.closed) dok.push(v.pop.document);
    dok.forEach(function (d) {
      var r = d.getElementById('uv-ramme'); if (!r) return;
      var el = r.querySelector('.uv-opm');
      if (!v.opm) { if (el) el.remove(); return; }
      if (!el) { el = d.createElement('div'); el.className = 'uv-opm'; el.style.cssText = 'position:absolute;left:1.2%;bottom:2%;z-index:6;background:rgba(10,10,10,.82);color:#eee462;border:2px solid #eee462;border-radius:12px;padding:.25em .6em;font:700 clamp(16px,2.6vw,44px)/1.15 ui-monospace,monospace;pointer-events:none'; r.appendChild(el); }
      var s = Math.max(0, Math.round((Date.parse(v.opm.slutter) - Date.now()) / 1000));
      el.innerHTML = '<span style="font:600 .45em system-ui;display:block;color:#f6f4e8">Oppmøtekode</span>' + v.opm.kode + '<span style="font:600 .45em system-ui;color:#f6f4e8"> ' + Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2) + '</span>';
      if (s <= 0) oppmoteHent();
    });
  }
  setInterval(function () { if (T.vis === 'undervis' && T.uv && T.uv.opm) oppmoteTegn(); }, 1000);
  setInterval(function () { if (T.vis === 'undervis' && !document.hidden) oppmoteHent(); }, 30000);
  function visSlide() {
    var v = T.uv, l = uvSlides(), el = document.getElementById('uv-slide'); if (!el) return;
    setTimeout(oppmoteTegn, 0);
    var ny = Math.max(0, Math.min(l.length - 1, v.i)); if (ny !== v.forrigeI) { v.visLos = false; v.forrigeI = ny; } v.i = ny;
    var sl = l[v.i];
    settSlide(el, projisert(sl, v.visLos)); passInn(el);
    if (T.uvTp) T.uvTp.slide(v.valgt + ':' + v.i);
    // Andre skjerm: sliden byttes uten å fjerne pennens lerret, og tegningene fra denne skjermen (iPad) speiles dit.
    if (v.pop && !v.pop.closed) { var pe = v.pop.document.getElementById('uv-slide'); if (pe) { settSlide(pe, projisert(sl, v.visLos)); passInn(pe); if (T.uvTp && T.uvTp.speil) T.uvTp.speil(pe); } }
    var pt = planTrekk(); document.querySelectorAll('.uv-trekk-innhold').forEach(function (e) { e.innerHTML = pt; });
    if (v.pop && !v.pop.closed) v.pop.document.querySelectorAll('.uv-trekk-innhold').forEach(function (e) { e.innerHTML = pt; });
    var p = document.getElementById('uv-pos'); if (p) p.textContent = l.length ? (v.i + 1) + ' / ' + l.length : '';
    var nb = document.getElementById('uv-nesteslide'); if (nb) { nb.innerHTML = l[v.i + 1] ? slideHtml(l[v.i + 1]) : '<div class="uv-sinn"><p class="uv-tom">Siste slide</p></div>'; passInn(nb); }
    var n = document.getElementById('uv-notat'); if (n) n.innerHTML = sl && sl.notat ? tx(sl.notat) : '<span class="st-sm">Ingen notat til denne sliden.</span>';
    var ls = document.getElementById('uv-los'); if (ls) ls.innerHTML = sl && sl.losning ? tx(sl.losning) : '<span class="st-sm">Ingen løsningsforslag til denne sliden.</span>';
    var lk = document.getElementById('uv-losknapp'); if (lk) { lk.disabled = !(sl && sl.losning); lk.textContent = v.visLos ? 'Skjul løsningen på skjermen (L)' : 'Vis løsningen på skjermen (L)'; }
    document.querySelectorAll('[data-h=uvForrige]').forEach(function (b) { b.disabled = v.i <= 0; });
    document.querySelectorAll('[data-h=uvNeste]').forEach(function (b) { b.disabled = v.i >= l.length - 1; });
  }
  // Plan for dagen som uttrekksmeny i fullskjerm og i vinduet på den andre skjermen: pek helt til venstre, så kommer den fram.
  function planTrekk() {
    var v = T.uv, mt = v && v.mat[v.valgt], plan = (mt && mt.plan) || [], t0 = 0;
    return '<b>Plan for dagen</b>' + (plan.length ? '<ol class="uv-planliste">' + plan.map(function (p) { var fra = t0; t0 += +p.min || 0; return '<li><span class="uv-tid">' + (v.start ? klokkeTil(v.start, fra) : fra + '–' + t0 + ' min') + '</span><span>' + txLinje(p.tekst || '') + '</span></li>'; }).join('') + '</ol>' : '<p>Ingen plan for denne samlingen.</p>');
  }
  function trekkHtml() { return '<div class="uv-trekk" aria-hidden="true"><span class="uv-trekk-flik">Plan</span><div class="uv-trekk-innhold"></div></div>'; }
  function klokkeTil(start, min) { var m = /^(\d{1,2}):(\d{2})$/.exec(start || ''); if (!m) return ''; var t = +m[1] * 60 + +m[2] + min; return String(Math.floor(t / 60) % 24).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
  function undervisHtml() {
    var v = T.uv, c = v.c, u = v.u, r = u.ramme, el = u.elementer, l = samlingListe(u), x = l.find(function (y) { return y.nokkel === v.valgt; });
    var start = +r.startuke || 0, naa = start ? isoUke(new Date()) - start + 1 : 0; if (start && naa < -26) naa += 52;
    var krav = el.arbeidskrav ? (T.ovelser || []).filter(function (o) { return o.kurs === c.id; }) : [];
    var tid = '', forrigeM = -1, forrigeU = -1, to = !!(v.pop && !v.pop.closed);
    l.forEach(function (y) {
      if (y.mi !== forrigeM) { forrigeM = y.mi; tid += '<div class="uv-mod" style="color:' + MODFARGE[y.mi % MODFARGE.length] + '">Modul ' + (y.mi + 1) + ': ' + esc(y.m.navn) + '</div>'; }
      if (y.uke !== forrigeU) {
        forrigeU = y.uke;
        var kal = start ? ((start + y.uke - 2) % 52) + 1 : null, fr = krav.filter(function (o) { if (!o.frist || !start) return false; var w = isoUke(new Date(o.frist)) - start + 1; if (w < 1) w += 52; return w === y.uke; });
        tid += '<div class="uv-uke' + (y.uke === naa ? ' naa' : '') + '"><b>Uke ' + y.uke + '</b>' + (kal ? ' <span class="st-sm">kal.uke ' + kal + '</span>' : '') + (y.uke === naa ? ' <span class="uv-naa">denne uka</span>' : '') +
          (y.w.undertemaer.length ? '<div>' + y.w.undertemaer.map(function (id) { var url = utLenke(id, nivaFor(y.w, id, r)); return url ? '<a class="st-tl-ut" href="' + url + '" target="_blank" rel="noopener">' + esc(utNavnKort(id)) + '</a>' : '<span class="st-tl-ut">' + esc(utNavnKort(id)) + '</span>'; }).join('') + '</div>' : '') +
          fr.map(function (o) { return '<div class="uv-krav" style="color:' + kravFarge(o) + '">🚩 ' + esc(o.tittel) + ' · frist ' + dato(o.frist) + '</div>'; }).join('') + '</div>';
      }
      var mt = v.mat[y.nokkel];
      tid += '<button type="button" class="uv-samling' + (y.nokkel === v.valgt ? ' pa' : '') + (mt ? ' har' : '') + '" data-h="uvVelg" data-k="' + esc(y.nokkel) + '"><b>' + samlingNavn(r, el, y.s) + '</b><span class="st-sm">' + (mt ? matStatus(mt) : 'ingen plan eller slides') + '</span></button>';
    });
    var mt = x && v.mat[x.nokkel], plan = (mt && mt.plan) || [], t0 = 0;
    var planHtml = '<div class="uv-planhode"><b>Plan for dagen</b><label class="st-sm">Starter kl. <input type="time" data-uv="start" value="' + esc(v.start) + '"></label></div>' +
      (plan.length ? '<ol class="uv-planliste">' + plan.map(function (p) { var fra = t0; t0 += +p.min || 0; return '<li><span class="uv-tid">' + (v.start ? klokkeTil(v.start, fra) : fra + '–' + t0 + ' min') + '</span><span>' + txLinje(p.tekst || '') + '</span></li>'; }).join('') + '</ol>' +
        '<p class="st-sm">Til sammen ' + t0 + (r.lengde ? ' av ' + r.lengde : '') + ' min' + (v.start ? ', ferdig kl. ' + klokkeTil(v.start, t0) : '') + '.</p>' : '<p class="st-sm">Ingen plan for denne samlingen.</p>') +
      (x ? '<p><a class="st-btn g liten" href="index.html#fag-' + encodeURIComponent(c.id) + '@' + encodeURIComponent(x.nokkel) + '" target="_blank" rel="noopener" data-h="ingen">✎ Rediger i Utforming</a></p>' : '');
    var sl = uvSlides(), notater = to || v.notat;
    // Talerinfo: notat og løsningsforslag. Vises alltid med to skjermer, ellers bare når du slår det på (skjermen kan være speilet).
    var taler = '<div class="uv-taler"' + (notater ? '' : ' hidden') + '>' +
      (to ? '<div class="uv-klokke" id="uv-klokke"></div><div class="st-sm">Neste slide</div><div class="uv-slide liten" id="uv-nesteslide"></div>' : '') +
      '<div class="uv-boks"><b class="st-sm">Notat</b><div id="uv-notat"></div></div>' +
      '<div class="uv-boks los"><b class="st-sm">Løsningsforslag</b><div id="uv-los"></div><button type="button" class="st-btn g liten" id="uv-losknapp" data-h="uvLos">Vis løsningen på skjermen (L)</button></div></div>';
    return '<div class="uv' + (to ? ' to-skjermer' : '') + '"><div class="uv-topp"><a class="uv-ut" href="index.html#fag-' + encodeURIComponent(c.id) + '" title="Avslutt undervisningsmodus" data-h="uvUt">✕</a><b>' + esc(c.navn) + '</b>' +
      '<span class="uv-her">' + (x ? 'Uke ' + x.uke + ' · ' + samlingNavn(r, el, x.s) + (mt && mt.tittel ? ': ' + esc(mt.tittel) : '') : '') + '</span>' +
      '<span class="uv-knapper"><button type="button" class="st-btn g liten' + (v.tid ? ' pa2' : '') + '" data-h="uvTid">☰ Tidslinje</button><button type="button" class="st-btn g liten' + (v.plan ? ' pa2' : '') + '" data-h="uvPlan">📋 Plan</button>' +
        '<button type="button" class="st-btn g liten' + (v.salen ? ' pa2' : '') + '" data-h="salen" title="Spørsmål fra studentene og hva klassen strever med">🙋 Salen' + (erLive(c) ? ' 🟢' : '') + '</button>' +
        '<button type="button" class="st-btn g liten' + (v.opm ? ' pa2' : '') + '" data-h="oppmote" title="Oppmøte med stikkprøver: tilfeldige studenter må skrive inn koden på sliden (skifter hvert 10. minutt)">🧾 ' + (v.opm ? 'Stopp oppmøte' : 'Oppmøte') + '</button>' +
      (to ? '' : '<button type="button" class="st-btn g liten' + (v.notat ? ' pa2' : '') + '" data-h="uvNotat" title="Notater og løsningsforslag (N)">🗒 Notater</button>') +
      '<button type="button" class="st-btn g liten' + (to ? ' pa2' : '') + '" data-h="uvTo" title="Slides på den andre skjermen, notater og løsningsforslag her">🖥 ' + (to ? 'Lukk andre skjerm' : 'To skjermer') + '</button>' +
      (to ? '' : '<button type="button" class="st-btn liten" data-h="uvFull"' + (sl.length ? '' : ' disabled') + '>⛶ Fullskjerm</button>') + '</span></div>' +
      '<div class="uv-kropp' + (v.tid ? '' : ' uten-tid') + (v.plan || notater || v.salen ? '' : ' uten-side') + '">' +
      '<div class="uv-tidslinje" role="navigation" aria-label="Tidslinje">' + (v.laster ? '<p class="st-ind">Laster …</p>' : v.feil ? '<p class="st-feil">' + esc(v.feil) + '</p>' : tid || '<p class="st-ind">Kurset har ingen moduler ennå.</p>') + '</div>' +
      '<div class="uv-scene" id="uv-scene"><div class="uv-ramme" id="uv-ramme"><div class="uv-slide" id="uv-slide"></div>' + trekkHtml() +
        (sl.length ? '<div class="uv-pennlinje"><button type="button" data-h="penn" aria-pressed="false" title="Tegn på sliden (P)">✎ Penn</button><button type="button" data-h="tavle" title="Tom tavle (B)">Tavle</button>' +
        '<button type="button" class="uv-fsnav" data-h="uvForrige" aria-label="Forrige slide">←</button><button type="button" class="uv-fsnav" data-h="uvNeste" aria-label="Neste slide">→</button><button type="button" class="uv-fsnav" data-h="uvFull" aria-label="Avslutt fullskjerm" title="Avslutt fullskjerm (F)">✕</button></div>' : '') + '</div>' +
      '<div class="uv-kontroll"><button type="button" class="st-btn g liten" data-h="uvForrige" aria-label="Forrige slide">←</button><span id="uv-pos" class="st-sm"></span><button type="button" class="st-btn g liten" data-h="uvNeste" aria-label="Neste slide">→</button></div>' +
      (!sl.length && x && !v.laster ? '<p class="st-sm" style="text-align:center">Lag slides under Utforming → Mitt materiale, eller <a href="index.html#fag-' + encodeURIComponent(c.id) + '@' + encodeURIComponent(x.nokkel) + '" target="_blank" rel="noopener" data-h="ingen">åpne denne samlingen der</a>.</p>' : '') +
      '</div><div class="uv-side">' + (v.salen ? '<div class="uv-salen" id="uv-salen">' + salenHtml() + '</div>' : '') + taler + (v.plan ? '<div class="uv-plan">' + planHtml + '</div>' : '') + '</div></div></div>';
  }
  function uvTast(ev) {
    var t = (ev.target && ev.target.tagName) || '';
    if (T.vis !== 'undervis' || !T.uv || /^(INPUT|TEXTAREA|SELECT)$/.test(t)) return;
    var v = T.uv;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown' || ev.key === 'PageDown' || ev.key === ' ') { ev.preventDefault(); v.i++; visSlide(); }
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp' || ev.key === 'PageUp') { ev.preventDefault(); v.i--; visSlide(); }
    else if (ev.key === 'f' || ev.key === 'F') uvFull(ev.view && ev.view !== window ? ev.view : null);
    else if (ev.key === 'n' || ev.key === 'N') { if (!(v.pop && !v.pop.closed)) { v.notat = !v.notat; tegn(); } }
    else if (ev.key === 'l' || ev.key === 'L') uvLos();
  }
  document.addEventListener('keydown', uvTast);
  window.addEventListener('resize', function () { if (T.vis === 'undervis') { passInn(document.getElementById('uv-slide')); passInn(document.getElementById('uv-nesteslide')); } });
  function uvLos() { var v = T.uv, sl = uvSlides()[v.i]; if (!sl || !sl.losning) return; v.visLos = !v.visLos; visSlide(); }
  function uvFull(vindu) {
    var d = (vindu || window).document, s = d.getElementById('uv-ramme'); if (!s) return;
    // iPad: ekte fullskjerm gir en advarsel fra Safari når man skriver med Pencil, så der dekker vi bare hele vinduet.
    if (!vindu && window.Tavlepenn && window.Tavlepenn.ios) {
      T.uv.fast = !s.classList.contains('uv-fast'); s.classList.toggle('uv-fast', T.uv.fast);
      document.documentElement.classList.toggle('uv-fast-aktiv', T.uv.fast);
      setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 30); return;
    }
    if (d.fullscreenElement) d.exitFullscreen(); else if (d.webkitFullscreenElement) d.webkitExitFullscreen();
    else if (s.requestFullscreen) s.requestFullscreen().catch(function () { varsle('Nettleseren tillot ikke fullskjerm.', true); });
    else if (s.webkitRequestFullscreen) s.webkitRequestFullscreen();
    else varsle('Denne nettleseren har ikke fullskjerm for slidene. På iPad: Del → Legg til på Hjem-skjerm gir mer plass.', true);
  }
  // To skjermer: slidene i et eget vindu (dras til projektoren, eller plasseres der automatisk i Chrome/Edge), mens dette
  // vinduet viser notater, løsningsforslag, neste slide og klokke. Vinduet styres herfra (samme opphav, ingen ekstra lasting).
  function uvTo() {
    var v = T.uv;
    if (v.pop && !v.pop.closed) { v.pop.close(); v.pop = null; tegn(); return; }
    var apne = function (skjerm) {
      var mal = skjerm ? 'left=' + skjerm.availLeft + ',top=' + skjerm.availTop + ',width=' + skjerm.availWidth + ',height=' + skjerm.availHeight : 'width=1280,height=720';
      var w = window.open('', 'uv-skjerm', 'popup,' + mal);
      if (!w) return varsle('Nettleseren stoppet det nye vinduet. Tillat sprettoppvinduer for fysikkhjelp.no og prøv igjen.', true);
      var stil = Array.prototype.map.call(document.querySelectorAll('link[rel=stylesheet], style'), function (e) { return e.tagName === 'LINK' ? '<link rel="stylesheet" href="' + esc(e.href) + '">' : '<style>' + e.textContent + '</style>'; }).join('');
      w.document.open();
      w.document.write('<!DOCTYPE html><html lang="nb" data-bs-theme="dark"><head><meta charset="utf-8"><title>' + esc(v.c.navn) + ' – slides</title>' + stil +
        '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}.studie.uv-pop{max-width:none;margin:0;padding:0;height:100%}.uv-pop .uv-ramme{position:fixed;inset:0}' +
        '.uv-pop .uv-slide{border:0;border-radius:0}#uv-fs{position:fixed;left:50%;bottom:1.2rem;transform:translateX(-50%);z-index:5;font:600 1rem system-ui;padding:.6rem 1.1rem;border-radius:10px;border:0;background:#2b6;color:#000;cursor:pointer}' +
        ':fullscreen #uv-fs{display:none}</style></head><body><div class="studie uv-pop"><div class="uv-ramme" id="uv-ramme"><div class="uv-slide" id="uv-slide"></div>' + trekkHtml() + '</div>' +
        '<button id="uv-fs">Klikk her for fullskjerm (F)</button></div></body></html>');
      w.document.close();
      w.document.addEventListener('keydown', uvTast);
      w.document.getElementById('uv-fs').addEventListener('click', function () { uvFull(w); });
      w.addEventListener('resize', function () { passInn(w.document.getElementById('uv-slide')); });
      w.addEventListener('pagehide', function () { setTimeout(function () { if (T.uv && T.uv.pop === w && w.closed) { T.uv.pop = null; tegn(); } }, 300); });
      v.pop = w; v.t0 = Date.now(); tegn(); setTimeout(visSlide, 200);
      if (!skjerm) varsle('Dra det nye vinduet over til projektoren og klikk «fullskjerm» der. Her ser du notater og løsningsforslag.');
    };
    // Window Management API (Chrome/Edge): finn den andre skjermen og legg vinduet der.
    if (window.getScreenDetails) {
      window.getScreenDetails().then(function (d) {
        var annen = d.screens.find(function (s) { return s !== d.currentScreen; }); apne(annen || null);
      }).catch(function () { apne(null); });
    } else apne(null);
  }
  setInterval(function () {
    var el = document.getElementById('uv-klokke'), v = T.uv; if (!el || !v) return;
    var n = new Date(), s = Math.floor((Date.now() - (v.t0 || Date.now())) / 1000);
    el.textContent = klokke(n) + ' · ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') + ' brukt';
    if (v.pop && v.pop.closed) { v.pop = null; tegn(); }
  }, 1000);
  // ---------------------------------------------------------------- varierende tall i egne spørsmål
  // Et spørsmål med "variabler" er en oppgavemal: hver student (og hvert forsøk) får egne tall, og fasit og gale svar regnes ut
  // her i nettleseren fra uttrykk (f.eks. "0.5*a*t^2"). Én mal = én oppgave, så studenten får aldri to like med bare nye tall.
  // Uttrykk: + - * / ^, parenteser, tall, variabler, pi, e og sqrt, sin, cos, tan (radianer), sind, cosd, tand (grader),
  // asin, acos, atan, asind, acosd, atand, ln, log (tierlogaritme), exp, abs.
  var FUNK_R = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, ln: Math.log, log: Math.log10, exp: Math.exp, abs: Math.abs,
    sind: function (x) { return Math.sin(x * Math.PI / 180); }, cosd: function (x) { return Math.cos(x * Math.PI / 180); }, tand: function (x) { return Math.tan(x * Math.PI / 180); },
    asind: function (x) { return Math.asin(x) * 180 / Math.PI; }, acosd: function (x) { return Math.acos(x) * 180 / Math.PI; }, atand: function (x) { return Math.atan(x) * 180 / Math.PI; } };
  function regn(uttr, v) {
    var t = String(uttr).replace(/\s+/g, '').replace(/·|×/g, '*').replace(/,/g, '.').match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-zA-Z_]\w*|[-+*/^()]/g) || [], i = 0;
    if (t.join('') !== String(uttr).replace(/\s+/g, '').replace(/·|×/g, '*').replace(/,/g, '.')) throw new Error('Ugyldige tegn i «' + uttr + '»');
    function sum() { var x = prod(); while (t[i] === '+' || t[i] === '-') { var o = t[i++], y = prod(); x = o === '+' ? x + y : x - y; } return x; }
    function prod() { var x = pot(); while (t[i] === '*' || t[i] === '/') { var o = t[i++], y = pot(); x = o === '*' ? x * y : x / y; } return x; }
    function pot() { var x = fortegn(); if (t[i] === '^') { i++; x = Math.pow(x, pot()); } return x; }
    function fortegn() { if (t[i] === '-') { i++; return -pot(); } if (t[i] === '+') { i++; return pot(); } return enkel(); }
    function enkel() {
      var a = t[i++];
      if (a === '(') { var x = sum(); if (t[i++] !== ')') throw new Error('Mangler «)» i «' + uttr + '»'); return x; }
      if (a == null) throw new Error('Uttrykket «' + uttr + '» slutter for tidlig');
      if (/^[\d.]/.test(a)) return parseFloat(a);
      if (FUNK_R[a]) { if (t[i++] !== '(') throw new Error(a + ' må ha parentes'); var y = sum(); if (t[i++] !== ')') throw new Error('Mangler «)» i «' + uttr + '»'); return FUNK_R[a](y); }
      if (a === 'pi') return Math.PI; if (a === 'e') return Math.E;
      if (v && Object.prototype.hasOwnProperty.call(v, a)) return v[a];
      throw new Error('Ukjent navn «' + a + '» i «' + uttr + '»');
    }
    var r = sum(); if (i < t.length) throw new Error('Kunne ikke lese «' + uttr + '»'); return r;
  }
  // Tall med n gjeldende siffer; store og små tall på standardform.
  function tallTekst(x, n) {
    if (!isFinite(x)) return '?';
    var y = +x.toPrecision(n || 3); if (y === 0) return '0';
    var ex = Math.floor(Math.log10(Math.abs(y)));
    if (ex >= 5 || ex <= -4) { var m = +(y / Math.pow(10, ex)).toPrecision(n || 3); return '$' + m + ' \\cdot 10^{' + ex + '}$'; }
    return String(y);
  }
  function erMal(x) { return !!(x && x.variabler && x.variabler.length); }
  function settInn(tekst, v, n) {
    // Står {{…}} allerede inne i en formel ($ … $), settes tallet inn uten egne $ (ellers blir formelen ødelagt).
    var t = String(tekst || '');
    return t.replace(/\{\{([^{}]+)\}\}/g, function (_, u, pos) {
      u = u.trim(); var iFormel = (t.slice(0, pos).split('$').length - 1) % 2 === 1;
      var ut = Object.prototype.hasOwnProperty.call(v, u) && u !== 'svar' ? String(+v[u].toPrecision(12)) : tallTekst(regn(u, v), n);
      return iFormel ? ut.replace(/^\$|\$$/g, '') : ut;
    });
  }
  // Tallgenerator med frø (mulberry32 med en enkel tekst-hash), så samme frø alltid gir samme tall.
  function lagRng(frø) {
    var h = 1779033703 ^ String(frø).length;
    for (var i = 0; i < String(frø).length; i++) { h = Math.imul(h ^ String(frø).charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; }
    var a = h >>> 0;
    return function () { a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function lagVariant(x, rng) {
    rng = rng || Math.random;
    var n = +x.siffer || 3, enh = x.enhet ? ' ' + String(x.enhet).replace(/\^-?\d/g, function (m) { return m.slice(1).split('').map(function (c) { return '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(c)]; }).join(''); }) : '';
    if (!String(x.svar || '').trim()) throw new Error('Skriv fasit som et uttrykk, f.eks. m*a.');
    x.variabler.forEach(function (a) { if (!/^[a-zA-Z_]\w*$/.test(a.navn || '') || FUNK_R[a.navn] || a.navn === 'pi' || a.navn === 'e' || a.navn === 'svar') throw new Error('Ugyldig variabelnavn «' + (a.navn || '') + '». Bruk bokstaver, f.eks. m eller v0.');
      if (!isFinite(+a.min) || !isFinite(+a.maks) || +a.maks < +a.min || !(+a.steg > 0)) throw new Error('Sjekk fra/til/steg for ' + a.navn + '.'); });
    for (var forsok = 0; forsok < 30; forsok++) {
      var v = {};
      x.variabler.forEach(function (a) { var mi = +a.min, ma = +a.maks, st = +a.steg || 1, k = Math.floor((ma - mi) / st + 1e-9) + 1; v[a.navn] = +(mi + Math.floor(rng() * Math.max(1, k)) * st).toPrecision(12); });
      var svar = regn(x.svar, v); if (!isFinite(svar)) continue;
      v.svar = svar;
      var riktig = tallTekst(svar, n) + enh, sett = [riktig];
      var feil = (x.feil || []).map(function (f) { var s2 = f.uttrykk ? (function () { try { var y = regn(f.uttrykk, v); return isFinite(y) ? tallTekst(y, n) + enh : ''; } catch (e) { return ''; } })() : settInn(f.svar, v, n); return { svar: s2, type: f.type }; })
        .filter(function (f) { if (!f.svar || sett.indexOf(f.svar) >= 0) return false; sett.push(f.svar); return true; });
      if (!x.tall && feil.length < 2) continue;
      return { tall: !!x.tall, verdi: svar, siffer: n, tekst: settInn(x.tekst, v, n), riktig: riktig, feil: feil, forklaring: settInn(x.forklaring, v, n), undertema: x.undertema, vanskelighet: x.vanskelighet, forventet_tid_s: x.forventet_tid_s };
    }
    throw new Error('Fant ingen tall der fasit og gale svar blir forskjellige. Sjekk uttrykkene og variablene.');
  }
  function eksHtml(pv) {
    return '<div class="st-rad"><span class="st-sm">' + (pv.feil ? '<span class="st-feil">' + esc(pv.feil) + '</span>' : 'Eksempel med tilfeldige tall:') + '</span><button type="button" class="st-btn g liten" data-h="nyeTall">Prøv nye tall</button></div>' +
      (pv.ok ? '<div class="st-eks"><p class="st-sporsmal">' + tx(pv.ok.tekst) + '</p><p class="st-sm">Riktig: <b>' + tx(pv.ok.riktig) + '</b> · Gale: ' + pv.ok.feil.map(function (y) { return tx(y.svar); }).join(' · ') + '</p></div>' : '');
  }
  function provVariant(x) { try { return { ok: lagVariant(x) }; } catch (e) { return { feil: e.message }; } }

  // ---------------------------------------------------------------- arbeidskrav (kursbyggeren steg 2)
  // Et arbeidskrav er en quiz: fra spørsmålsbanken (6 spørsmål, kan avgrenses til undertemaer) eller fagets egne spørsmål
  // (skrevet av underviseren eller laget av KI, eventuelt ut fra underviserens egne oppgaver). Svarformen sier om studenten
  // må forklare svaret skriftlig, muntlig eller ett av delene.
  var SVARFORM = { bilde: 'Må laste opp bilde av utregningen (bruk mobilen)', valgfri: 'Bare velge svar (forklaring er valgfri)', skriftlig: 'Må forklare skriftlig (tekst eller bilde av utregning)', muntlig: 'Må forklare muntlig (tale blir tekst på enheten)', begge: 'Må forklare, skriftlig eller muntlig' };
  var SVARFORM_KORT = { bilde: 'bilde av utregningen', valgfri: '', skriftlig: 'skriftlig forklaring', muntlig: 'muntlig forklaring', begge: 'forklaring (skriftlig eller muntlig)' };
  function fagTemaer() {
    // Temaene i fagets moduler (i rekkefølge), ellers fagets temaer, ellers alle.
    var l = [];
    (T.fag.u.moduler || []).forEach(function (m) { m.uker.forEach(function (w) { w.undertemaer.forEach(function (id) { var x = id.split('/').slice(0, 2).join('/'); if (x.indexOf(NETTSTED + '/') === 0 && l.indexOf(x) < 0) l.push(x); }); }); });
    (T.fag.c.temaer || []).forEach(function (x) { if (l.indexOf(x) < 0) l.push(x); });
    return l.length ? l : Object.keys(K).map(nokkel);
  }
  // Et arbeidskrav dekker undertemaer («nettsted/tema/undertema»), gjerne fra flere temaer og moduler.
  function bankAntall(ids) { return Q.filter(function (x) { return ids.indexOf(NETTSTED + '/' + x.tema + '/' + x.undertema) >= 0; }).length; }
  function kravIder(o) { if ((o.undertemaer || []).length) return o.undertemaer; var t = (o.tema || '').split('/')[1]; return K[t] ? Object.keys(K[t].undertemaer).map(function (u) { return o.tema + '/' + u; }) : []; }
  function utNavnKort(id) { var p = id.split('/'); return (K[p[1]] && K[p[1]].undertemaer[p[2]]) || p[2]; }
  function dekkerTekst(o) { var l = kravIder(o).map(utNavnKort); return l.length <= 3 ? l.join(', ') : l.slice(0, 3).join(', ') + ' + ' + (l.length - 3) + ' til'; }
  function fagUtIder() { var l = []; (T.fag.u.moduler || []).forEach(function (m) { m.uker.forEach(function (w) { w.undertemaer.forEach(function (id) { if (l.indexOf(id) < 0) l.push(id); }); }); }); return l; }
  function tomtSp() { return { tekst: '', riktig: '', feil: [{ svar: '', type: 'regnefeil' }, { svar: '', type: 'begrep' }, { svar: '', type: 'begrep' }], forklaring: '', undertema: '', vanskelighet: 'middels' }; }
  function nyttKrav(o) {
    var f = T.fag, t = fagTemaer()[0] || '';
    f.ov = o ? JSON.parse(JSON.stringify({ id: o.id, tittel: o.tittel, ut: kravIder(o), kilde: o.kilde || 'bank', sporsmal: o.sporsmal || [], svarform: o.svarform || 'valgfri', rekkefolge: o.tilfeldig ? 'tilfeldig' : 'kapittel', flervalg: !((o.sporsmal || []).length && (o.sporsmal || []).every(function (x) { return x.tall; })), krav: o.krav, antall: o.antall, frist: o.frist ? o.frist.slice(0, 10) : '', beskrivelse: o.beskrivelse || '' }))
      : { tittel: 'Arbeidskrav ' + ((T.ovelser || []).filter(function (x) { return x.kurs === f.c.id; }).length + 1), ut: [], kilde: 'egne', sporsmal: [], flervalg: false, svarform: 'bilde', rekkefolge: 'kapittel', krav: 4, antall: 6, frist: '', beskrivelse: '' };
    f.kiKviss = { antall: 6, vanskelighet: 'blandet', grunnlag: '', vedlegg: null, filnavn: '' };
    tegn();
  }
  // Tilpasset nivå: spørsmål med samme «gruppe» er varianter (lett/middels/vanskelig) av samme idé. Studenten får én av dem.
  function spAntall(liste) { var g = {}, n = 0; (liste || []).forEach(function (x) { if (x.gruppe == null) n++; else if (!g[x.gruppe]) { g[x.gruppe] = 1; n++; } }); return n; }
  function grupper(liste) {
    var ut = [], ix = {};
    liste.forEach(function (x) { if (x.gruppe == null) return ut.push([x]); if (ix[x.gruppe] == null) { ix[x.gruppe] = ut.length; ut.push([]); } ut[ix[x.gruppe]].push(x); });
    return ut;
  }
  // KI-en glemmer av og til «gruppe». Da grupperes variantene etter rekkefølgen: et nytt spørsmål starter når
  // undertemaet skifter, eller når en vanskelighet gjentar seg (lett, middels, vanskelig, lett, …).
  function gjettGrupper(liste, stempel) {
    var g = null, nr = 0;
    liste.forEach(function (x) {
      if (x.gruppe != null) { g = null; return; }
      if (!g || g.ut !== (x.undertema || '') || g.niv[x.vanskelighet] || g.n >= 3) { nr++; g = { ut: x.undertema || '', niv: {}, n: 0 }; }
      g.niv[x.vanskelighet] = 1; g.n++; x.gruppe = stempel + '-g' + nr;
    });
    return liste;
  }
  function velgVariant(g) {
    if (!g || g.length < 2) return g && g[0];
    // Har studenten svart på en av variantene før, brukes den (samme oppgave på alle enheter og neste gang).
    var ider = g.map(function (x) { return x.id; }), tidl = null;
    (T.svar || []).forEach(function (s) { if (ider.indexOf(s.id) >= 0) tidl = s.id; });
    if (tidl) return g[ider.indexOf(tidl)];
    var n = niva(g[0].tema);
    return g.slice().sort(function (a, b) { return Math.abs(NIV.indexOf(a.vanskelighet) - n) - Math.abs(NIV.indexOf(b.vanskelighet) - n); })[0];
  }
  function kravAntall(v) { return v.kilde === 'egne' ? spAntall(v.sporsmal) : Math.max(1, Math.min(20, +v.antall || 6)); }
  function lagreKrav() {
    var f = T.fag, v = f.ov, n = kravAntall(v);
    if (!v.tittel.trim()) return varsle('Gi arbeidskravet en tittel.', true);
    if (!v.ut.length) return varsle('Velg hvilke undertemaer arbeidskravet dekker.', true);
    if (v.kilde === 'bank' && bankAntall(v.ut) < 1) return varsle('Spørsmålsbanken har ingen spørsmål her ennå. Velg «Egne spørsmål».', true);
    if (v.kilde === 'egne') {
      if (!n) return varsle('Legg til minst ett spørsmål.', true);
      if (n > 20) return varsle('Et arbeidskrav kan ha høyst 20 spørsmål.', true);
      for (var i = 0; i < v.sporsmal.length; i++) { var x = v.sporsmal[i];
        x.tall = !v.flervalg;
        if (erMal(x)) { var pv = provVariant(x); if (pv.feil) return varsle('Spørsmål ' + (i + 1) + ': ' + pv.feil, true); continue; }
        if (x.tall) { if (!x.tekst.trim() || !lesTall(x.riktig)) return varsle('Spørsmål ' + (i + 1) + ' mangler tekst eller et riktig svar med tall (f.eks. «4.5 mC»).', true); continue; }
        if (!x.tekst.trim() || !x.riktig.trim() || x.feil.filter(function (y) { return y.svar.trim(); }).length < 2) return varsle('Spørsmål ' + (i + 1) + ' mangler tekst, riktig svar eller minst to gale svar.', true); }
    }
    if (v.kilde === 'egne' && v.rekkefolge !== 'tilfeldig') v.sporsmal = sorterDelkap(v.sporsmal, (v.ut[0] || '').split('/')[1]);
    var krav = String(v.krav) === '0' ? 0 : Math.max(1, Math.min(n, +v.krav || 1));   // 0 = ingen krav (frivillig)
    var rad = { kurs: f.c.id, tittel: v.tittel.trim(), tema: v.ut[0].split('/').slice(0, 2).join('/'), undertemaer: v.ut, kilde: v.kilde,
      sporsmal: v.kilde === 'egne' ? v.sporsmal.map(function (x) { var y = Object.assign({}, x, { feil: x.feil.filter(function (z) { return (z.svar || '').trim() || (erMal(x) && (z.uttrykk || '').trim()); }) }); if (!erMal(y)) { delete y.variabler; delete y.svar; } return y; }) : [],
      svarform: v.svarform, tilfeldig: v.kilde === 'egne' && v.rekkefolge === 'tilfeldig', antall: n, krav: krav, frist: v.frist ? new Date(v.frist + 'T23:59:59').toISOString() : null, beskrivelse: v.beskrivelse.trim() };
    var lagre = function (r) { return v.id ? k.from('ovelser').update(r).eq('id', v.id).select('*').single() : k.from('ovelser').insert(r).select('*').single(); };
    // Mangler kolonnen «tilfeldig» i databasen ennå, lagres arbeidskravet uten den (rekkefølgen blir da delkapitlenes).
    var sp = lagre(rad).then(function (r) { if (r.error && /tilfeldig/.test(r.error.message || '')) { delete rad.tilfeldig; return lagre(rad); } return r; });
    f.ovLagrer = true; tegn();
    sp.then(sjekk).then(function (o) {
      T.ovelser = (T.ovelser || []).filter(function (x) { return x.id !== o.id; }).concat([o]);
      f.ov = null; f.ovLagrer = false; varsle(v.id ? 'Arbeidskravet er oppdatert.' : 'Arbeidskravet er laget.'); tegn();
    }).catch(function (e) { f.ovLagrer = false; tegn(); varsle(feilmelding(e), true); });
  }
  function lesVedlegg(fil) {
    if (/^image\//.test(fil.type)) return lesBilde(fil).then(function (url) { return { vedlegg: url }; });
    if (fil.type === 'application/pdf') return new Promise(function (ok, nei) {
      if (fil.size > 4e6) return ok({ ulest: '«' + fil.name + '» (PDF-en er ' + (fil.size / 1e6).toFixed(1) + ' MB, høyst 4 MB går an)' });
      var r = new FileReader(); r.onload = function () { ok({ vedlegg: r.result }); }; r.onerror = nei; r.readAsDataURL(fil);
    });
    if (/^text\//.test(fil.type) || /\.(txt|md|tex)$/i.test(fil.name)) return fil.text().then(function (t) { return { tekst: t.slice(0, 8000) }; });
    return Promise.resolve({ ulest: '«' + fil.name + '» (filtypen kan ikke leses; bruk bilde, PDF eller tekst)' });
  }
  // Filer som ikke kunne leses, sendes med som navn, så KI-svaret sier tydelig fra om dem.
  function merkUlest(x, r) { if (r.ulest) { x.ulest = (x.ulest || []).concat([r.ulest]); varsle('Kunne ikke lese ' + r.ulest + '. Du kan fortsatt be om forslag; svaret sier fra om hva som ikke ble lest.', true); } }
  function kiTekst(d, t) { return [d && d.vedlegg ? '📎 ' + d.vedlegg : '', t || ''].filter(Boolean).join(' '); }
  function kiKviss() {
    var f = T.fag, v = f.ov, kk = f.kiKviss;
    if (spAntall(v.sporsmal) >= 20) return varsle('Et arbeidskrav kan ha høyst 20 spørsmål.', true);
    if (!v.ut.length) return varsle('Velg først hvilke undertemaer arbeidskravet dekker.', true);
    var temaNavn = [], ut = v.ut.map(function (id) { var p = id.split('/'), kt = K[p[1]] || { tittel: p[1], undertemaer: {} }; if (temaNavn.indexOf(kt.tittel) < 0) temaNavn.push(kt.tittel); return { id: p[1] + '/' + p[2], tittel: kt.tittel + ': ' + (kt.undertemaer[p[2]] || p[2]) }; });
    kk.venter = true; tegn();
    ki('/kvisslag', { tema: temaNavn.join(', '), undertemaer: ut, antall: Math.min(+kk.antall || 6, 20 - spAntall(v.sporsmal), kk.vanskelighet === 'tilpasset' ? 7 : 20), vanskelighet: kk.vanskelighet, grunnlag: kk.grunnlag, vedlegg: kk.vedlegg, filnavn: kk.filnavn, ulest: kk.ulest || [] }, kk.vanskelighet === 'tilpasset' ? 300 : 120)
      .then(function (d) {
        var l = (d.sporsmal || []).map(function (x) { var y = Object.assign(tomtSp(), x); y.riktig = y.riktig || ''; while (y.feil.length < 3) y.feil.push({ svar: '', uttrykk: '', type: 'begrep' }); return y; });
        if (!l.length) throw new Error('Fikk ingen spørsmål fra KI denne gangen. Prøv igjen.');
        var stempel = Date.now().toString(36);   // gruppene fra KI (1, 2, …) gjøres unike i arbeidskravet
        l.forEach(function (y) { if (y.gruppe != null) y.gruppe = stempel + '-' + y.gruppe; });
        if (kk.vanskelighet === 'tilpasset' && l.some(function (y) { return y.gruppe == null; })) gjettGrupper(l, stempel);
        v.sporsmal = v.rekkefolge === 'tilfeldig' ? v.sporsmal.concat(l) : sorterDelkap(v.sporsmal.concat(l), (v.ut[0] || '').split('/')[1]); v.kilde = 'egne'; if (v.krav > spAntall(v.sporsmal)) v.krav = spAntall(v.sporsmal);
        var ng = spAntall(l), nSjekk = l.filter(function (y) { return y.kontroll && !y.kontroll.ok; }).length;
        if (nSjekk) setTimeout(function () { varsle('KI-kontrollen er uenig med fasiten eller fant problemer i ' + nSjekk + ' av ' + l.length + ' spørsmål. De er merket ⚠ – se over dem før du lagrer.', true); }, 4500);
        varsle((ng < l.length ? ng + ' spørsmål i tre varianter hver (' + l.length + ' i alt) lagt til. Studenten får variant etter nivået sitt.' : l.length + ' spørsmål lagt til.') + ' Sjekk fasiten før du lagrer.' + (d.vedlegg ? ' ' + d.vedlegg : '')); kk.ulest = [];
      })
      .catch(function (e) { varsle(feilmelding(e), true); })
      .then(function () { kk.venter = false; tegn(); });
  }
  function dekkerVelger(v) {
    var mods = T.fag.u.moduler || [], iMod = fagUtIder();
    var boks = function (id) { return '<label class="st-valg st-dekk"><input type="checkbox" data-dekk="' + esc(id) + '"' + (v.ut.indexOf(id) >= 0 ? ' checked' : '') + '> ' + esc(utNavnKort(id)) + '</label>'; };
    var o = '<fieldset class="st-feltsett"><legend>Dekker</legend><p class="st-sm" style="margin-top:0">Kryss av undertemaene arbeidskravet skal dekke. De kan ligge i flere moduler og temaer.' + (v.ut.length ? ' <b>' + v.ut.length + ' valgt.</b>' : '') + '</p>';
    o += mods.map(function (m, mi) {
      var ids = []; m.uker.forEach(function (w) { w.undertemaer.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); }); });
      if (!ids.length) return '';
      var alle = ids.every(function (id) { return v.ut.indexOf(id) >= 0; });
      return '<div class="st-dekkmod" style="border-color:' + MODFARGE[mi % MODFARGE.length] + '"><label class="st-valg"><input type="checkbox" data-dekkmod="' + mi + '"' + (alle ? ' checked' : '') + '> <b>Modul ' + (mi + 1) + ': ' + esc(m.navn) + '</b> <span class="st-sm">(hele modulen)</span></label><div class="st-to">' + ids.map(boks).join('') + '</div></div>';
    }).join('');
    var andre = Object.keys(K).map(function (t) {
      var ids = Object.keys(K[t].undertemaer).map(function (u) { return NETTSTED + '/' + t + '/' + u; }).filter(function (id) { return iMod.indexOf(id) < 0; });
      if (!ids.length) return '';
      var n = ids.filter(function (id) { return v.ut.indexOf(id) >= 0; }).length;
      return '<details' + (n ? ' open' : '') + '><summary>' + esc(K[t].tittel) + (n ? ' <span class="st-sm">(' + n + ' valgt)</span>' : '') + '</summary><div class="st-to">' + ids.map(boks).join('') + '</div></details>';
    }).join('');
    o += mods.length ? '<details class="st-andre"' + (v.ut.some(function (id) { return iMod.indexOf(id) < 0; }) ? ' open' : '') + '><summary class="st-sm">Undertemaer som ikke er i modulene</summary>' + andre + '</details>' : andre;
    return o + '</fieldset>';
  }
  function kravRedigerer() {
    var f = T.fag, v = f.ov, kk = f.kiKviss, n = kravAntall(v), iBank = bankAntall(v.ut);
    var opt = function (verdi, navn, valgt) { return '<option value="' + esc(verdi) + '"' + (valgt ? ' selected' : '') + '>' + esc(navn) + '</option>'; };
    var o = '<div class="st-kort st-kravred"><h3 style="margin-top:0">' + (v.id ? 'Rediger arbeidskrav' : 'Nytt arbeidskrav') + '</h3>' +
      '<label class="st-sm" for="st-ov-tittel">Tittel</label><input id="st-ov-tittel" class="st-felt" maxlength="120" data-ov="tittel" value="' + esc(v.tittel) + '">' +
      dekkerVelger(v) +
      '<fieldset class="st-feltsett"><legend>Spørsmål</legend>' +
      '<label class="st-valg"><input type="radio" name="st-ov-kilde" value="bank"' + (v.kilde === 'bank' ? ' checked' : '') + (iBank ? '' : ' disabled') + '> Fra spørsmålsbanken: tilfeldige spørsmål tilpasset studentens nivå' + (iBank ? ' <span class="st-sm">(' + iBank + ' å velge mellom)</span>' : ' <span class="st-sm">(ingen spørsmål her ennå)</span>') + '</label>' +
      '<label class="st-valg"><input type="radio" name="st-ov-kilde" value="egne"' + (v.kilde === 'egne' ? ' checked' : '') + '> Egne spørsmål for dette kurset (skriv selv eller la KI lage dem)</label>';
    if (v.kilde === 'bank') o += '<label class="st-sm">Antall spørsmål <select data-ovvalg="antall">' + [4, 5, 6, 8, 10, 12, 15, 20].map(function (x) { return opt(x, x, +v.antall === x); }).join('') + '</select></label>' +
      (iBank && iBank < n ? '<p class="st-sm st-feil">Bare ' + iBank + ' spørsmål å velge mellom. Studentene får da færre enn ' + n + ' spørsmål.</p>' : '');
    if (v.kilde === 'egne') {
      o += '<div class="st-kibox"><b>La KI lage spørsmål</b><p class="st-sm">KI lager spørsmål med fasit (og typiske feilsvar, som brukes ved flervalg). Har du egne oppgaver, kan du lime dem inn eller laste dem opp (bilde, PDF eller tekst), så lages spørsmålene ut fra dem. Filen sendes bare til KI og lagres ikke.</p>' +
        '<div class="st-rad" style="gap:1rem;flex-wrap:wrap"><label class="st-sm">Antall <select data-kk="antall">' + [3, 4, 5, 6, 8, 10, 12, 15].map(function (x) { return opt(x, x, +kk.antall === x); }).join('') + '</select></label>' +
        '<label class="st-sm">Vanskelighet <select data-kk="vanskelighet">' + [['blandet', 'Blandet'], ['lett', 'Lett'], ['middels', 'Middels'], ['vanskelig', 'Vanskelig'], ['tilpasset', 'Tilpasset studentens nivå']].map(function (x) { return opt(x[0], x[1], kk.vanskelighet === x[0]); }).join('') + '</select></label></div>' +
        '<textarea class="st-felt" data-kk="grunnlag" rows="3" placeholder="Lim inn egne oppgaver (valgfritt) …">' + esc(kk.grunnlag) + '</textarea>' +
        '<div class="st-vedlegg"><label class="st-btn g liten">📎 ' + (kk.filnavn ? esc(kk.filnavn) : 'Last opp oppgaver') + '<input type="file" id="st-kk-fil" accept="image/*,application/pdf,.txt,.md,.tex"></label>' +
        (kk.filnavn ? '<button type="button" class="st-btn g liten" data-h="kkFjernFil">Fjern fil</button>' : '') +
        '<button type="button" class="st-btn liten" data-h="kiKviss"' + (kk.venter ? ' disabled' : '') + '>' + (kk.venter ? 'KI lager spørsmål … (kan ta ' + (kk.vanskelighet === 'tilpasset' ? 'et par minutter' : 'opptil et minutt') + ')' : 'Lag spørsmål') + '</button></div></div>';
      var gnr = {}, gn = 0; v.sporsmal.forEach(function (x, i) { var k0 = x.gruppe != null ? 'g' + x.gruppe : 'i' + i; if (!gnr[k0]) gnr[k0] = ++gn; });
      o += v.sporsmal.map(function (x, i) {
        var mal = !!x.variabler, nr = gnr[x.gruppe != null ? 'g' + x.gruppe : 'i' + i];
        var ff = function (j) { if (!v.flervalg) return ''; var y = x.feil[j] || { svar: '', type: 'begrep' };
          return '<div class="st-rad" style="gap:.5rem"><input class="st-felt" data-ovsp="' + i + '.feil.' + j + '.' + (mal ? 'uttrykk' : 'svar') + '" value="' + esc(mal ? (y.uttrykk || '') : y.svar) + '" placeholder="' + (mal ? 'Galt svar ' + (j + 1) + ' som uttrykk, f.eks. m+a' : 'Galt svar ' + (j + 1)) + '" style="flex:1">' +
            '<select data-ovspv="' + i + '.feil.' + j + '.type">' + opt('regnefeil', 'regnefeil', y.type === 'regnefeil') + opt('begrep', 'feil fysikk', y.type !== 'regnefeil') + '</select></div>'; };
        var hode = '<div class="st-rad"><b>Spørsmål ' + nr + (x.gruppe != null ? ' <span class="st-sm">(variant: ' + esc(x.vanskelighet) + ')</span>' : '') + '</b><span>' +
          '<select data-ovspv="' + i + '.vanskelighet">' + NIV.map(function (z) { return opt(z, z, x.vanskelighet === z); }).join('') + '</select> ' +
          (v.ut.length ? '<select data-ovspv="' + i + '.undertema">' + opt('', '(undertema)', !x.undertema) + v.ut.map(function (id) { var kort = id.split('/').slice(1).join('/'); return opt(kort, utNavnKort(id), x.undertema === kort || x.undertema === id.split('/')[2]); }).join('') + '</select> ' : '') +
          '<button type="button" class="st-btn g liten" data-h="slettSp" data-i="' + i + '">Fjern</button></span></div>' +
          // Selvkontrollen (en uavhengig KI har løst spørsmålet bare fra teksten): grønt = enig med fasiten, oransje = sjekk.
          (x.kontroll ? '<div class="st-fb ' + (x.kontroll.ok ? '' : 'kanskje') + '" style="margin:.3rem 0"><b>' + (x.kontroll.ok ? '✓ KI-kontroll: enig med fasiten' : x.kontroll.ok === false ? '⚠ Sjekk dette spørsmålet' : 'KI-kontroll: usikker') + '</b>' +
            (x.kontroll.ok ? '' : '<p class="st-sm">' + esc(x.kontroll.merknad || '') + (x.kontroll.ki ? ' KI fikk: ' + esc(x.kontroll.ki) + (x.kontroll.fasit ? ' (fasit for eksempelet: ' + esc(x.kontroll.fasit) + ')' : '') + '.' : '') +
              ' Rett spørsmålet, eller trykk «Godta» hvis fasiten er riktig.</p><p><button type="button" class="st-btn g liten" data-h="godtaKontroll" data-i="' + i + '">Godta</button></p>') + '</div>' : '') +
          '<label class="st-valg st-sm"><input type="checkbox" data-ovmal="' + i + '"' + (mal ? ' checked' : '') + '> Varierende tall (hver student får egne tall)</label>';
        if (!mal) return '<div class="st-spred">' + hode +
          '<textarea class="st-felt" rows="2" data-ovsp="' + i + '.tekst" placeholder="Oppgavetekst. Formler mellom $ … $">' + esc(x.tekst) + '</textarea>' +
          '<input class="st-felt st-riktig" data-ovsp="' + i + '.riktig" value="' + esc(x.riktig) + '" placeholder="' + (v.flervalg ? 'Riktig svar' : 'Riktig svar med enhet og riktig antall gjeldende siffer, f.eks. 4.5 mC') + '">' + ff(0) + ff(1) + ff(2) +
          '<textarea class="st-felt" rows="2" data-ovsp="' + i + '.forklaring" placeholder="Løsning som vises etter svaret (valgfritt)">' + esc(x.forklaring) + '</textarea>' +
          (x.tekst ? '<details><summary class="st-sm">Forhåndsvisning</summary><p class="st-sporsmal">' + tx(x.tekst) + '</p><p class="st-sm">Riktig: ' + tx(x.riktig) + '</p></details>' : '') + '</div>';
        var pv = provVariant(x);
        return '<div class="st-spred">' + hode +
          '<p class="st-sm" style="margin:0">Skriv tall som skal variere som {{navn}}, f.eks. «En kloss på {{m}} kg …». Også uttrykk går: {{0.5*m}}.</p>' +
          '<textarea class="st-felt" rows="2" data-ovsp="' + i + '.tekst" placeholder="Oppgavetekst med {{variabler}}">' + esc(x.tekst) + '</textarea>' +
          '<div class="st-varrad st-sm"><b>Variabler</b>' + x.variabler.map(function (a, j) {
            var fe = function (k2, ph, w) { return '<input class="st-felt" data-ovsp="' + i + '.variabler.' + j + '.' + k2 + '" value="' + esc(a[k2] == null ? '' : a[k2]) + '" placeholder="' + ph + '" style="width:' + w + 'px">'; };
            return '<span class="st-var">' + fe('navn', 'navn', 70) + ' fra ' + fe('min', 'min', 70) + ' til ' + fe('maks', 'maks', 70) + ' steg ' + fe('steg', 'steg', 60) +
              ' <button type="button" class="st-btn g liten" data-h="slettVar" data-i="' + i + '" data-j="' + j + '">×</button></span>'; }).join('') +
          '<button type="button" class="st-btn g liten" data-h="nyVar" data-i="' + i + '">+ variabel</button></div>' +
          '<div class="st-rad" style="gap:.5rem"><input class="st-felt st-riktig" data-ovsp="' + i + '.svar" value="' + esc(x.svar || '') + '" placeholder="Fasit som uttrykk, f.eks. m*a" style="flex:2">' +
          '<input class="st-felt" data-ovsp="' + i + '.enhet" value="' + esc(x.enhet || '') + '" placeholder="enhet" style="flex:1"></div>' + ff(0) + ff(1) + ff(2) +
          '<textarea class="st-felt" rows="2" data-ovsp="' + i + '.forklaring" placeholder="Løsning, f.eks. $F = ma$ = {{svar}}">' + esc(x.forklaring) + '</textarea>' +
          '<div id="st-eks-' + i + '">' + eksHtml(pv) + '</div></div>';
      }).join('') + '<p><button type="button" class="st-btn g liten" data-h="nyttSp">+ Skriv spørsmål selv</button>' +
        (v.sporsmal.length > spAntall(v.sporsmal) || !v.sporsmal.length ? '' : ' <button type="button" class="st-btn g liten" data-h="grupperVarianter" title="For spørsmål laget med «Tilpasset studentens nivå» der variantene ikke ble slått sammen">Slå sammen lett/middels/vanskelig til varianter</button>') + '</p>';
    }
    o += '</fieldset>' + (v.kilde === 'egne' ? '<label class="st-valg"><input type="checkbox" id="st-ov-flervalg"' + (v.flervalg ? ' checked' : '') + '> <b>Flervalg</b>: studenten velger blant alternativer. Uten flervalg skriver studenten svaret selv (tall med enhet), og appen sjekker verdi, enhet og gjeldende siffer.</label>' : '') +
      (v.kilde === 'egne' ? '<label class="st-sm" for="st-ov-rekke">Rekkefølge på spørsmålene</label><select id="st-ov-rekke" data-ovvalg="rekkefolge">' +
      opt('kapittel', 'Som i undervisningen (delkapittel for delkapittel)', v.rekkefolge !== 'tilfeldig') + opt('tilfeldig', 'Tilfeldig for hver student', v.rekkefolge === 'tilfeldig') + '</select>' : '') +
      '<label class="st-sm" for="st-ov-form">Svarform</label><select id="st-ov-form" data-ovvalg="svarform">' + Object.keys(SVARFORM).map(function (x) { return opt(x, SVARFORM[x], v.svarform === x); }).join('') + '</select>' +
      (v.svarform !== 'valgfri' ? '<p class="st-sm">Studenten må forklare hvert svar og få det vurdert av KI før neste spørsmål. Lyd lagres aldri; tale blir tekst på studentens enhet.</p>' : '') +
      '<label class="st-sm" for="st-ov-besk">Beskjed til studentene (valgfri)</label><textarea id="st-ov-besk" class="st-felt" rows="2" data-ov="beskrivelse" maxlength="2000" placeholder="F.eks. «Bruk formelarket. Vis utregningen.»">' + esc(v.beskrivelse) + '</textarea>' +
      '<div class="st-rad" style="gap:1rem"><span style="flex:1"><label class="st-sm" for="st-ov-krav">Krav for godkjent</label><select id="st-ov-krav" data-ovvalg="krav">' +
      (n ? opt(0, 'ingen krav (frivillig)', String(v.krav) === '0') + Array.apply(null, { length: n }).map(function (_, i) { return opt(i + 1, 'minst ' + (i + 1) + ' av ' + n + ' riktige', +v.krav === i + 1 || (+v.krav > n && i + 1 === n)); }).join('') : '<option>legg til spørsmål først</option>') + '</select></span>' +
      '<span style="flex:1"><label class="st-sm" for="st-ov-frist">Frist (valgfri)</label><input id="st-ov-frist" class="st-felt" type="date" data-ov="frist" value="' + esc(v.frist) + '"></span></div>' +
      '<p style="margin-top:1rem"><button type="button" class="st-btn" data-h="lagreKrav"' + (f.ovLagrer ? ' disabled' : '') + '>' + (f.ovLagrer ? 'Lagrer …' : v.id ? 'Lagre endringene' : 'Lagre arbeidskravet') + '</button> <button type="button" class="st-btn g" data-h="avbrytKrav">Avbryt</button></p></div>';
    return o;
  }
  function slettOvelse(id) {
    if (T.slettOv !== id) { T.slettOv = id; return tegn(); }
    k.from('ovelser').delete().eq('id', id).then(sjekk).then(function () { T.ovelser = T.ovelser.filter(function (x) { return x.id !== id; }); T.slettOv = null; varsle('Øvingen er slettet.'); apneKurs(T.fag.c.id, 'ovinger'); })
      .catch(function (e) { varsle(feilmelding(e), true); });
  }
  // Excel-ark (.xlsx) med godkjenning: én rad per student (assets/js/xlsx-lite.js, ingen eksterne biblioteker).
  // ---- Oppmøte-fanen: andel beståtte stikkprøver per student, med overstyring per økt og Excel.
  var OPM_KRAV = 0.5;
  function oppmoteLast() {
    var f = T.fag; f.opm = { laster: true }; tegn();
    k.rpc('oppmote_oversikt', { k: f.c.id }).then(sjekk).then(function (l) { f.opm = { liste: l || [] }; }, function (e) { f.opm = { feil: /oppmote_/.test(feilmelding(e)) ? 'SQL-en for oppmøte er ikke kjørt i Supabase ennå (supabase/oppsett.sql).' : feilmelding(e) }; }).then(tegn);
  }
  function oppmoteHtml() {
    var f = T.fag, m = f.opm;
    if (!m) { setTimeout(oppmoteLast, 0); return '<p class="st-ind">Laster …</p>'; }
    if (m.laster) return '<p class="st-ind">Laster …</p>';
    if (m.feil) return '<p class="st-feil">' + esc(m.feil) + '</p>';
    var l = m.liste.slice().sort(function (a, b) { return studentNavn(a).localeCompare(studentNavn(b), 'nb'); });
    var o = '<h3>Oppmøte</h3><p class="st-sm">Start oppmøte i undervisningsmodus (🧾 Oppmøte). Koden står på sliden og skifter hvert 10. minutt. I hver periode plukkes hver student ut med 50 % sannsynlighet og må skrive inn koden. ' +
      'Oppmøtet er andelen beståtte sjekker over hele semesteret; kravet er ' + Math.round(OPM_KRAV * 100) + ' %. Du kan overstyre en hel økt for en student (f.eks. uten telefon).</p>';
    if (!l.length) return o + '<p class="st-ind">Ingen økter med oppmøte ennå.</p>';
    return o + '<p><button type="button" class="st-btn g liten" data-h="oppmoteExcel">Last ned Excel-ark</button> <button type="button" class="st-btn g liten" data-h="oppmoteLast">Oppdater</button></p><div class="st-tabell-ramme"><table class="st-tabell"><thead><tr><th>Student</th><th>Sjekker</th><th>Bestått</th><th>Oppmøte</th><th>Økter</th></tr></thead><tbody>' +
      l.map(function (r) {
        var a = r.sjekker ? r.bestatt / r.sjekker : null;
        return '<tr><td>' + esc(studentNavn(r)) + (r.navn ? '<br><span class="st-sm">' + esc(r.epost) + '</span>' : '') + '</td><td>' + r.sjekker + '</td><td>' + r.bestatt + '</td>' +
          '<td><span class="st-status ' + (a == null ? '' : a >= OPM_KRAV ? 'ok' : 'nei') + '">' + (a == null ? '–' : Math.round(a * 100) + ' %') + '</span></td><td><details><summary class="st-sm">' + (r.okter || []).length + ' økter</summary>' +
          (r.okter || []).map(function (x) {
            var knapp = function (v, t) { return '<button type="button" class="st-btn g liten' + (String(x.overstyrt) === v ? ' pa2' : '') + '" data-h="oppmoteOverstyr" data-o="' + x.okt + '" data-s="' + r.student + '" data-v="' + v + '">' + t + '</button>'; };
            return '<div class="st-sm" style="margin:.3rem 0">' + new Date(x.start).toLocaleString('nb-NO', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ': ' + x.bestatt + ' av ' + x.sjekker + (x.overstyrt != null ? ' (overstyrt)' : '') +
              '<br>' + knapp('true', 'Møtt') + ' ' + knapp('false', 'Ikke møtt') + ' ' + knapp('null', 'Automatisk') + '</div>';
          }).join('') + '</details></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function oppmoteExcel() {
    var f = T.fag, l = ((f.opm && f.opm.liste) || []).slice().sort(function (a, b) { return studentNavn(a).localeCompare(studentNavn(b), 'nb'); });
    if (!window.fhXlsx) return varsle('Fikk ikke laget Excel-arket. Last siden på nytt.', true);
    var hode = ['Navn', 'E-post', 'Sjekker', 'Bestått', 'Oppmøte (%)', 'Krav oppfylt'];
    fhXlsx.last_ned((f.c.navn.replace(/[^\wæøåÆØÅ -]+/g, '').trim() || 'fag') + ' – oppmøte ' + new Date().toISOString().slice(0, 10) + '.xlsx', [
      { navn: 'Oppmøte', rader: [hode].concat(l.map(function (r) { var a = r.sjekker ? r.bestatt / r.sjekker : null; return [r.navn || '', r.epost || '', r.sjekker, r.bestatt, a == null ? '' : Math.round(a * 100), a == null ? '' : a >= OPM_KRAV ? 'Ja' : 'Nei']; })), bredder: [30, 34, 10, 10, 14, 14] },
    ]);
  }
  function lastNedExcel() {
    var c = T.fag.c, ol = T.ovelser.filter(function (x) { return x.kurs === c.id; }), g = T.fag.godkjenning || [], studenter = [];
    if (!window.fhXlsx) return varsle('Fikk ikke laget Excel-arket. Last siden på nytt.', true);
    g.forEach(function (x) { if (!studenter.some(function (y) { return y.id === x.student; })) studenter.push({ id: x.student, epost: x.epost, navn: x.navn }); });
    studenter.sort(function (a, b) { return studentNavn(a).localeCompare(studentNavn(b), 'nb'); });
    var hode = ['Navn', 'E-post'].concat(ol.map(function (x) { return x.tittel; })).concat(['Antall godkjent', 'Av']);
    var rader = studenter.map(function (st) {
      var r = ol.map(function (x) { var y = g.find(function (z) { return z.student === st.id && z.ovelse === x.id; }); return y && y.godkjent ? 'Godkjent' : 'Ikke godkjent'; });
      return [st.navn || '', st.epost].concat(r).concat([r.filter(function (v) { return v === 'Godkjent'; }).length, ol.length]);
    });
    var info = [['Øving', 'Krav'], ['Kurs: ' + c.navn, 'Kode ' + c.kode + ', laget ' + new Date().toLocaleString('nb-NO')]].concat(ol.map(function (x) {
      return [x.tittel, dekkerTekst(x) + ', minst ' + x.krav + ' av ' + x.antall + ' riktige' + (x.frist ? ', frist ' + new Date(x.frist).toLocaleDateString('nb-NO') : '')]; }));
    fhXlsx.last_ned((c.navn.replace(/[^\wæøåÆØÅ -]+/g, '').trim() || 'fag') + ' – godkjenning ' + new Date().toISOString().slice(0, 10) + '.xlsx', [
      { navn: 'Godkjenning', rader: [hode].concat(rader), bredder: hode.map(function (h, i) { return i ? Math.max(12, h.length + 2) : 34; }) },
      { navn: 'Øvinger', rader: info, bredder: [30, 60] },
    ]);
  }
  var dato = function (d) { return d ? new Date(d).toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' }) : '–'; };
  var tal = function (v) { return v == null ? null : +v; };
  // Profil for én student (faglærers innsyn): per tema, med undertemaer.
  function studentProfil(svar, temaer) {
    var rek = (temaer || []).map(function (x) { return x.split('/')[1]; });
    svar.forEach(function (s) { if (s.nettsted === NETTSTED && rek.indexOf(s.tema) < 0) rek.push(s.tema); });
    var kort = rek.filter(function (t) { return S[t]; }).map(function (t) {
      var l = svar.filter(function (x) { return x.nettsted === NETTSTED && x.tema === t; }), s = skar(l), u = S[t].undertemaer;
      if (!s) return '<div class="st-kort"><b>' + esc(tittel(t)) + '</b><p class="st-sm">Ingen svar ennå.</p></div>';
      return '<div class="st-kort"><b>' + esc(tittel(t)) + '</b><span class="st-sm"> · ' + s.n + ' svar' + (s.ki ? ', ' + s.ki + ' vurdert av KI' : '') + '</span>' + trekant(s) +
        Object.keys(u).map(function (id) { var d = skar(l.filter(function (x) { return x.undertema === id; })); return d ? '<details><summary class="st-sm">' + esc(u[id]) + ' (' + d.n + ' svar)</summary>' + trekant(d, false) + '</details>' : ''; }).join('') + '</div>';
    });
    // Samlet profil øverst, som studenten selv ser den (trekanten med tre spisser).
    var egne = svar.filter(function (x) { return x.nettsted === NETTSTED; }), alle = skar(egne);
    return kort.length ? (alle ? '<div class="st-kort"><b>Hele kunnskapsprofilen</b><span class="st-sm"> · ' + alle.n + ' svar</span>' + trekant(alle) + '</div>' : '') + kort.join('') : '<p class="st-ind">Ingen svar ennå.</p>';
  }

  // ---------------------------------------------------------------- eksempelmodus
  // Underviseren ser appen som en fiktiv student. Alt ligger i minnet og forsvinner når siden lastes på nytt.
  // Med et fag (studentvisning av faget) blir den fiktive studenten påmeldt faget, med fagets løype og arbeidskrav.
  function eksempelKlient(ekte, fag, ovelser) {
    var db = { studie_innstillinger: [], studie_svar: [], studie_ukevurdering: [], kurs: [], kurs_deltaker: [], ovelser: ovelser || [], studie_quiz: [] }, nr = 1;
    var meg = 'eksempel', fagTemaer = fag ? (fag.temaer || []).filter(function (x) { return S[x.split('/')[1]]; }) : [];
    db.studie_innstillinger.push({ eier: meg, valgt: fagTemaer.length ? fagTemaer : ['kinematikk', 'newtons-lover', 'arbeid-og-energi'].map(nokkel), modus: 'alle', repetisjon: true, varsler: true, niva: {} });
    if (fag) db.kurs_deltaker.push({ kurs: fag.id, student: meg, samtykke_innsyn: !!fag.krev_innsyn, pameldt: new Date().toISOString(), kursinfo: { id: fag.id, navn: fag.navn, krev_innsyn: fag.krev_innsyn, temaer: fag.temaer, beskrivelse: fag.beskrivelse, moduler: fag.moduler, ramme: fag.ramme, elementer: fag.elementer } });
    var planTemaer = fagTemaer.length ? fagTemaer.slice(0, 2).map(function (x) { return x.split('/')[1]; }) : ['kinematikk', 'newtons-lover'];
    var plan = {}, frø = 11; plan[planTemaer[0]] = [0.9, 0.7]; if (planTemaer[1]) plan[planTemaer[1]] = [0.55, 0.6];
    var rnd = function () { frø = frø * 16807 % 2147483647; return frø / 2147483647; };
    Object.keys(plan).forEach(function (t) {
      Q.filter(function (x) { return x.tema === t; }).slice(0, 12).forEach(function (x, i) {
        var forstod = rnd() < plan[t][0], type = !forstod ? 'begrep' : (rnd() < plan[t][1] ? 'riktig' : 'regnefeil');
        db.studie_svar.push({ id: nr++, eier: meg, nettsted: NETTSTED, sporsmal: x.id, tema: t, undertema: x.undertema, vanskelighet: x.vanskelighet, type: type,
          tid_s: x.forventet_tid_s * (rnd() < 0.6 ? 0.7 : 1.6), forventet_s: x.forventet_tid_s, repetisjon: false, ki: null, opprettet: new Date(Date.now() - (20 - i) * 864e5).toISOString() });
      });
    });
    db.studie_ukevurdering.push({ eier: meg, nettsted: NETTSTED, tema: 'newtons-lover', vurdering: 4 });
    function kjor(q) {
      var tab = db[q.t] || [], treff = function (r) { return q.f.every(function (x) { return r[x[0]] === x[1]; }); };
      if (q.op === 'insert') { var r = Object.assign({ id: nr++, eier: meg, opprettet: new Date().toISOString() }, q.rad); tab.push(r); return { data: q.en ? r : [r], error: null }; }
      if (q.op === 'upsert') { var nok = q.t === 'studie_innstillinger' ? ['eier'] : ['eier', 'nettsted', 'tema'], rad = Object.assign({}, q.rad, { eier: meg });
        var g = tab.find(function (x) { return nok.every(function (n) { return x[n] === rad[n]; }); }); if (g) Object.assign(g, rad); else tab.push(rad); return { data: null, error: null }; }
      if (q.op === 'update') { tab.filter(treff).forEach(function (x) { Object.assign(x, q.rad); }); return { data: null, error: null }; }
      if (q.op === 'delete') { db[q.t] = tab.filter(function (x) { return !treff(x); }); return { data: null, error: null }; }
      var rader = tab.filter(function (r) { return q.f.every(function (x) { return x[0] === 'eier' || x[0] === 'student' || r[x[0]] === x[1]; }); }).map(function (r) { return Object.assign({}, r); });
      if (q.kanskje) return { data: rader[0] || null, error: null };
      if (q.en) return { data: rader[0], error: null };
      return { data: rader, error: null };
    }
    return {
      auth: ekte.auth,
      rpc: function () { return Promise.resolve({ data: [], error: null }); },
      from: function (t) {
        var q = { t: t, f: [], op: 'select' }, b = {
          select: function () { return b; }, order: function () { return b; }, limit: function () { return b; },
          neq: function () { return b; }, gte: function () { return b; }, lte: function () { return b; }, gt: function () { return b; }, lt: function () { return b; },
          in: function () { return b; }, is: function () { return b; }, ilike: function () { return b; }, range: function () { return b; },
          eq: function (c, v) { q.f.push([c, v]); return b; },
          maybeSingle: function () { q.kanskje = true; return b; }, single: function () { q.en = true; return b; },
          insert: function (r) { q.op = 'insert'; q.rad = r; return b; }, upsert: function (r) { q.op = 'upsert'; q.rad = r; return b; },
          update: function (r) { q.op = 'update'; q.rad = r; return b; }, delete: function () { q.op = 'delete'; return b; },
          then: function (ok, nei) { return Promise.resolve(kjor(q)).then(ok, nei); },
        };
        return b;
      },
    };
  }

  // ---------------------------------------------------------------- skjermer
  function skala(t) {
    var v = T.ukevurd[t];
    return '<div class="st-skala">' + [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" class="' + (v === n ? 'pa' : '') + '" data-h="vurd" data-t="' + t + '" data-n="' + n + '">' + n + '</button>'; }).join('') +
      '</div><div class="st-rad st-sm"><span>Lett</span><span>Vanskelig</span></div>';
  }
  // ---------------------------------------------------------------- app-skallet for studenter
  // Studentene møter «I dag» (dagens quiz og ukens arbeidskrav), «Skann» (ta bilde av en løsning og få KI-tilbakemelding)
  // og Dashman i en fast bunnlinje. Alt annet (løype, lærestoff, profil, fag, innstillinger) ligger i menyen.
  var DMBILDER = '../assets/img/dashman/';
  var KRITT_D = 'M70 14 C 200 2, 420 6, 548 18 C 596 26, 598 92, 594 160 C 590 236, 570 284, 470 288 C 340 296, 180 294, 92 284 C 60 280, 44 262, 40 236 L 2 252 L 30 204 C 18 150, 14 80, 24 46 C 32 22, 48 16, 70 14 Z';
  var KRITT_UTEN = 'M60 12 C 200 2, 420 6, 548 18 C 596 26, 598 92, 594 160 C 590 236, 570 284, 470 288 C 340 296, 180 294, 92 284 C 40 278, 20 250, 16 200 C 10 140, 8 70, 24 40 C 32 22, 44 14, 60 12 Z';
  function krittboble(inni, hale) {
    return '<div class="st-kritt' + (hale ? ' hale' : '') + '"><svg viewBox="0 0 600 300" preserveAspectRatio="none" aria-hidden="true"><path d="' + (hale ? KRITT_D : KRITT_UTEN) + '"/></svg><div class="st-kritt-inni">' + inni + '</div></div>';
  }
  var IKON = {
    kamera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>', hjem: '<path d="M4 11l8-6 8 6v8h-5v-5h-6v5H4z"/>',
    prat: '<path d="M5 6h14v9H10l-4 3v-3H5z"/>', meny: '<path d="M4 7h16M4 12h16M4 17h16"/>', pil: '<path d="M9 6l6 6-6 6"/>', tilbake: '<path d="M15 6l-6 6 6 6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
    bok: '<path d="M5 5h6a2 2 0 012 2v12a2 2 0 00-2-2H5zM19 5h-6a2 2 0 00-2 2v12a2 2 0 012-2h6z"/>', rute: '<path d="M5 19c3-6 11-2 14-12"/><circle cx="5" cy="19" r="1.6"/><circle cx="19" cy="7" r="1.6"/>',
    graf: '<path d="M5 19V5M5 19h14M8 15l3-4 3 2 4-6"/>', kurs: '<path d="M3 9l9-4 9 4-9 4zM7 11v5c3 2 7 2 10 0v-5"/>',
    bruker: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1-4 4-5 7-5s6 1 7 5"/>', tannhjul: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    klokke: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'
  };
  function ikon(n, st) { return '<svg class="st-svg" width="' + (st || 22) + '" height="' + (st || 22) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + IKON[n] + '</svg>'; }
  // Appvisningen er for studenter. En underviser som eier kurs, får alltid underviservisningen, også om rollen
  // ikke ble hentet (nettverksfeil), ellers forsvinner tilbakemeldingsknappen og kursbyggeren blir smal og skjev.
  function appModus() { return !!T.eksempel || (!erUnderviser() && !(T.mine || []).length); }
  // Ukens tema i løypa: det første som ikke er vurdert ennå (én uke per tema, i valgt rekkefølge).
  // Flere kurs: studenten velger først et kurs (fag) på I dag. Quiz, ukens tema og arbeidskrav gjelder så bare det kurset.
  // Med null eller ett kurs er det som før. Valget huskes på enheten. 'egen' = egen løype uten kurs.
  function flereKurs() { return !T.eksempel && (T.deltar || []).length > 1; }
  function aktivtKurs() {
    if (T.eksempel) return null;
    var id = T.aktivKurs; if (id == null) try { id = T.aktivKurs = localStorage.getItem('fh-aktivt-kurs'); } catch (e) {}
    return id === 'egen' ? 'egen' : ((T.deltar || []).find(function (d) { return d.kurs === id; }) || null);
  }
  function settAktivtKurs(id) { T.aktivKurs = id; try { if (id) localStorage.setItem('fh-aktivt-kurs', id); else localStorage.removeItem('fh-aktivt-kurs'); } catch (e) {} }
  // Alle temaene i kurset, i kursets rekkefølge – også de som ennå ikke har spørsmål i banken (de får lærestoff, men ingen quiz).
  function kursTemaer(d) { return ((d && d.kursinfo && d.kursinfo.temaer) || []).filter(function (x) { return x.indexOf(NETTSTED + '/') === 0; }).map(function (x) { return x.slice(NETTSTED.length + 1); }).filter(function (t) { return S[t] || K[t]; }); }
  // «Løypene mine»: én løype per kurs med temaer, pluss egen løype hvis studenten har valgt temaer selv.
  function mineLoyper() {
    var l = (T.deltar || []).filter(function (d) { return kursTemaer(d).length; }).map(function (d) { return { id: d.kurs, navn: fagnavn(d), tm: kursTemaer(d) }; });
    if (valgt().length) l.push({ id: 'egen', navn: 'Min egen løype', tm: valgt() });
    return l;
  }
  // Tilbake-pila øverst til venstre: hvor den fører fra hver visning (null = ingen pil)
  function tilbakeMal() {
    if (T.vis === 'hjem') return T.loypeApen && mineLoyper().length > 1 ? 'loyper' : 'idag';
    return { uke: 'hjem', fag: 'kurs', pamelding: 'kurs', delta: 'kurs', profil: 'idag', kurs: 'idag', innstillinger: 'idag', skann: 'idag' }[T.vis] || null;
  }
  // Kort fagnavn i appen: uten forklaring i parentes, f.eks. «TRES0312 (ett semester, forkursnivå)» → «TRES0312»
  function fagnavn(d) { var n = (d && d.kursinfo && d.kursinfo.navn) || ''; return n.replace(/\s*\([^)]*\)\s*$/, '').trim() || n; }
  // Hvilket fag hører dette til? (vises på kortene på I dag)
  function fagForTema(t) {
    var a = aktivtKurs(); if (a === 'egen') return 'Min egen løype'; if (a) return fagnavn(a);
    var d = (T.deltar || []).find(function (x) { return kursTemaer(x).indexOf(t) >= 0; });
    return d ? fagnavn(d) : ((T.deltar || []).length ? 'Min egen løype' : '');
  }
  function fagForKrav(x) { var d = (T.deltar || []).find(function (y) { return y.kurs === x.kurs; }); return d ? fagnavn(d) : ''; }
  // Eksamensmodus hos Dashman (assets/js/dashman.js) henter oppgaver fra temaene studenten jobber med. Huskes på enheten,
  // så Dashman på nettsidene også vet det.
  window.fhEksamenTemaer = function () { try { var t = loypeTemaer(); try { localStorage.setItem('fh-eksamen-temaer', JSON.stringify(t)); } catch (e) {} return t; } catch (e) { return []; } };
  function loypeTemaer() { var a = aktivtKurs(); if (a && a !== 'egen') { var kt = kursTemaer(a); if (kt.length) return kt; } return valgt(); }
  // Ukens tema: i et kurs med tidslinje (startuke og moduler) er det temaet faglæreren har satt opp for denne kalenderuka.
  // Ellers (egen løype, kurs uten datoer) neste tema studenten ikke er ferdig med.
  function kursUke(d) {
    var c = d && d.kursinfo, start = c && +((c.ramme || {}).startuke) || 0, uker = [];
    if (!start || !c.moduler) return null;
    c.moduler.forEach(function (m) { (m.uker || []).forEach(function (w) { uker.push(Object.assign({ _modul: m.navn || '' }, w)); }); });
    if (!uker.length) return null;
    var nr = isoUke(new Date()) - start + 1; if (nr < -26) nr += 52;
    nr = Math.max(1, Math.min(uker.length, nr));
    var w = uker[nr - 1], ut = (w.undertemaer || []).filter(function (id) { return id.indexOf(NETTSTED + '/') === 0; });
    return { nr: nr, ut: ut, tema: ut.length ? ut[0].split('/')[1] : null, fase: w.fase, modul: w._modul,
      eksamen: w.fase === 4 || /eksamen/i.test(w._modul || '') };
  }
  // I appen åpnes lærestoff i fokusmodus (✕ øverst fører tilbake til appen), ikke på nettsidene med nettstedets meny.
  function lesUrl(t, u) {
    var url = temaUrl(t, u); if (!url || !appModus()) return url;
    var a = aktivtKurs(); return 'fokus.html#' + (a && a !== 'egen' ? encodeURIComponent(a.kurs) : 'min') + '@' + encodeURIComponent(NETTSTED + '/' + t + '/' + u);
  }
  function ukensTema() {
    var a = aktivtKurs(), ku = a && a !== 'egen' ? kursUke(a) : null;
    if (ku && ku.tema && (S[ku.tema] || K[ku.tema])) return ku.tema;
    var v = loypeTemaer(); return v.filter(function (t) { return !T.ukevurd[t]; })[0] || v[v.length - 1];
  }
  function apneKrav() {
    return mineOvelser().filter(function (o) { if (frivillig(o)) { var st = o.kilde === 'egne' && (o.sporsmal || []).length ? ovStatus(o) : []; if (st.length && st.every(function (x) { return x.status === 'ok' || x.status === 'kanskje'; })) return false; } return !godkjent(o) && (!o.frist || Date.parse(o.frist) > Date.now()); })
      .sort(function (a, b) { return (Date.parse(a.frist) || Infinity) - (Date.parse(b.frist) || Infinity); });
  }
  function besteForsok(o) { return (T.quizer || []).filter(function (q) { return q.ovelse === o.id; }).reduce(function (m, q) { return Math.max(m, q.riktige || 0); }, 0); }
  // Fremdriftsstolpe for et arbeidskrav: fylles gradvis med godkjente spørsmål (av alle). Rød til kravet er nådd,
  // oransje hvis kravet bare nås med svar under vurdering, grønn når arbeidskravet er godkjent. Full stolpe = alle gjort.
  // En liten strek viser hvor kravet ligger.
  function kravStolpe(o) {
    var st = o.kilde === 'egne' && (o.sporsmal || []).length ? ovStatus(o) : null;
    var antall = st ? st.length : (o.antall || 1), krav = Math.min(o.krav || 0, antall);
    var nOk = st ? st.filter(function (x) { return x.status === 'ok'; }).length : besteForsok(o);
    var nK = st ? st.filter(function (x) { return x.status === 'kanskje'; }).length : 0;
    var farge = nOk >= krav ? 'g' : nOk + nK >= krav ? 'o' : 'r';
    return '<div class="st-rad" style="align-items:center"><div class="st-kravbar" title="' + (nOk + nK) + ' av ' + antall + ' godkjent' + (nK ? ' (' + nK + ' under vurdering)' : '') + '">' +
      '<i class="' + farge + '" style="width:' + Math.round((nOk + nK) / antall * 100) + '%"></i>' +
      (krav && krav < antall ? '<s style="left:' + (krav / antall * 100) + '%"></s>' : '') + '</div>' +
      '<span class="st-sm">' + (frivillig(o) ? 'frivillig' : 'Krav: ' + krav + ' av ' + antall) + '</span></div>';
  }
  function fristTekst(f) { if (!f) return ''; return new Date(f).toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'short' }); }
  function appTittel() { if (T.vis === 'hjem') { var a = aktivtKurs(); return T.loypeApen && mineLoyper().length > 1 ? (a && a !== 'egen' ? fagnavn(a) : 'Min egen løype') : 'Ukeplanen min'; } return { skann: 'Skann svaret ditt', uke: 'Ukeplanen min', profil: 'Kunnskapsprofil', kurs: 'Kursløype', fag: 'Kursene mine', pamelding: 'Kursløype', innstillinger: 'Design din løype', resultat: 'Resultat' }[T.vis] || ''; }
  function menyHtml() {
    var rad = function (ik, t, u, v, href) {
      var inni = '<span class="st-mikon">' + ikon(ik) + '</span><span class="st-mtekst">' + t + (u ? '<span class="st-sm">' + u + '</span>' : '') + '</span>' + ikon('pil', 18);
      var her = v && (T.vis === v || ({ uke: 'hjem', fag: 'kurs', pamelding: 'kurs', delta: 'kurs' })[T.vis] === v);
      return href ? '<a class="st-mrad" href="' + href + '">' + inni + '</a>' : '<button type="button" class="st-mrad' + (her ? ' her' : '') + '" data-h="ga" data-v="' + v + '"' + (her ? ' aria-current="page"' : '') + '>' + inni + '</button>';
    };
    return '<div class="st-meny-bak" data-h="lukkMeny"></div><nav class="st-meny" aria-label="Meny"><div class="st-rad"><span class="st-hand" style="font-size:1.5rem">Meny</span>' +
      '<button type="button" class="st-ikonknapp" data-h="lukkMeny" aria-label="Lukk menyen">' + ikon('x') + '</button></div>' +
      rad('hjem', 'I dag', 'Quiz, arbeidskrav og Dashman', 'idag') +
      rad('rute', 'Ukeplanen min', 'Uker, temaer og quiz i kursene dine', 'hjem') +
      rad('bok', 'Gå til ' + NETTSTED + '.no', 'Hele nettstedet. Åpnes utenfor appen', '', '../index.html') +
      rad('graf', 'Kunnskapsprofil', 'Forståelse, presisjon og hurtighet', 'profil') +
      rad('kurs', 'Kursløype', 'Kurs som undervisere tilbyr. Meld deg på eller av', 'kurs') +
      rad('bruker', 'Min side', '', '', '../konto/index.html') +
      rad('tannhjul', 'Design din løype', 'Temaer (også fra en emnebeskrivelse), quiz og påminnelser', 'innstillinger') +
      '<button type="button" class="st-mrad" data-h="tilbakemelding"><span class="st-mikon">' + ikon('prat') + '</span><span class="st-mtekst">Gi tilbakemelding<span class="st-sm">Fant du en feil? Har du et forslag?</span></span>' + ikon('pil', 18) + '</button></nav>';
  }
  function bunnlinje() {
    var f = function (v, ik, t) { return '<button type="button" class="st-fane' + (T.vis === v ? ' pa' : '') + '" data-h="ga" data-v="' + v + '"' + (T.vis === v ? ' aria-current="page"' : '') + '>' + ikon(ik, 24) + '<span>' + t + '</span></button>'; };
    return '<nav class="st-bunn" aria-label="Hovedvalg"><div class="st-bunn-inni">' + f('idag', 'hjem', 'I dag') +
      '<button type="button" class="st-skannknapp' + (T.vis === 'skann' ? ' pa' : '') + '" data-h="ga" data-v="skann" aria-label="Skann svar">' + ikon('kamera', 22) + '<span>Skann</span></button>' +
      '<button type="button" class="st-fane st-dmfane" data-h="dashman" aria-label="Spør Dashman"><span class="st-dmhode"><img src="' + DMBILDER + 'ikon.webp" alt=""><span class="st-dmspor" aria-hidden="true">Spør meg!</span></span><span>Dashman</span></button></div></nav>';
  }
  function apneDashman(forslag) {
    if (window.Dashman && window.Dashman.apne) return window.Dashman.apne(forslag);
    varsle('Dashman er ikke tilgjengelig akkurat nå. Prøv å laste siden på nytt.', true);
  }
  // Oppgavene i lærebøkene (oppgaver.json, laget av verktoy/oppgaver.py ved bygging). Hentes første gang Skann åpnes.
  function hentOppgaver() {
    if (T.oppg) return;
    T.oppg = 'laster';
    fetch('../oppgaver.json').then(function (r) { return r.ok ? r.json() : { oppgaver: [] }; }).catch(function () { return { oppgaver: [] }; })
      .then(function (d) { T.oppg = d.oppgaver || []; var sk = T.skann; if (sk && sk.velg) { sk.valgt = T.oppg.filter(function (o) { return o.id === sk.velg; })[0] || null; sk.velg = null; } if (T.vis === 'skann') tegn(); });
  }
  function oppgRad(o) {
    return '<button type="button" class="st-oppgrad" data-h="velgOppg" data-id="' + esc(o.id) + '" data-sok="' + esc((o.tittel + ' ' + o.side + ' ' + o.oppgave).toLowerCase().slice(0, 400)) + '">' +
      '<span><b>' + esc(o.tittel || 'Oppgave') + '</b>' + (o.niva ? ' <span class="st-mrk">' + esc(o.niva) + '</span>' : '') + '<span class="st-sm">' + esc(o.side) + '</span></span>' + ikon('pil', 18) + '</button>';
  }
  function oppgListe() {
    if (!T.oppg || T.oppg === 'laster') return '<p class="st-ind">Henter oppgavene …</p>';
    var t = ukensTema(), v = valgt(), alle = T.oppg;
    var av = function (tm) { return alle.filter(function (o) { return o.tema === tm; }); };
    var grupper = [], brukt = {};
    if (t && av(t).length) { grupper.push({ navn: 'Ukens tema: ' + tittel(t), l: av(t), apen: true }); brukt[t] = 1; }
    v.forEach(function (tm) { if (!brukt[tm] && av(tm).length) { grupper.push({ navn: tittel(tm), l: av(tm) }); brukt[tm] = 1; } });
    var resten = alle.filter(function (o) { return !brukt[o.tema]; });
    if (resten.length) grupper.push({ navn: grupper.length ? 'Alle andre oppgaver' : 'Alle oppgaver', l: resten, apen: !grupper.length });
    if (!alle.length) return '<p class="st-sm">Fant ingen oppgaver. Velg «Annen oppgave» under.</p>';
    return '<label class="st-sok"><span class="st-sm">Søk etter oppgave</span><input type="search" id="st-oppg-sok" placeholder="F.eks. «skrått kast» eller «kondensator»" autocomplete="off"></label>' +
      grupper.map(function (g) {
        return '<details class="st-oppggruppe"' + (g.apen ? ' open' : '') + '><summary>' + esc(g.navn) + ' <span class="st-sm">(' + g.l.length + ')</span></summary>' + g.l.map(oppgRad).join('') + '</details>';
      }).join('');
  }
  // QR-skanner i appen: kameraet leter etter kurskoden (lenken ?kode=… eller selve koden) og melder studenten på.
  // Bruker nettleserens BarcodeDetector der den finnes, ellers jsQR (lastes ved behov).
  var qrStrom = null;
  function qrStopp() { if (qrStrom) { qrStrom.getTracks().forEach(function (t) { t.stop(); }); qrStrom = null; } }
  function qrKode(tekst) {
    var t = String(tekst || '').trim(), m;
    try { var u = new URL(t); m = u.searchParams.get('kode'); if (m) return m.trim().toUpperCase(); } catch (e) {}
    m = /^[A-Za-z0-9]{6}$/.exec(t); return m ? t.toUpperCase() : '';
  }
  function lastJsQr() {
    if (window.jsQR) return Promise.resolve(window.jsQR);
    return new Promise(function (ok, feil) { var sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'; sc.onload = function () { ok(window.jsQR); }; sc.onerror = function () { feil(new Error('Fikk ikke lastet QR-leseren.')); }; document.head.appendChild(sc); });
  }
  function qrStart() {
    T.skann = { qr: true }; tegn();
    var v = document.getElementById('st-qr-video'), st = document.getElementById('st-qr-status');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { st.textContent = 'Nettleseren gir ikke appen tilgang til kameraet. Skriv inn koden under Kurs i stedet.'; return; }
    var finn = null, lerret = document.createElement('canvas'), ctx = lerret.getContext('2d', { willReadFrequently: true });
    var detektor = ('BarcodeDetector' in window) ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
    (detektor ? Promise.resolve() : lastJsQr()).then(function () {
      finn = detektor ? function () { return detektor.detect(v).then(function (l) { return l.length ? l[0].rawValue : null; }); }
        : function () {
            if (!v.videoWidth) return Promise.resolve(null);
            var b = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * b / v.videoWidth); lerret.width = b; lerret.height = h;
            ctx.drawImage(v, 0, 0, b, h); var r = window.jsQR(ctx.getImageData(0, 0, b, h).data, b, h); return Promise.resolve(r ? r.data : null);
          };
      return navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    }).then(function (strom) {
      qrStrom = strom; v.srcObject = strom; v.play(); st.textContent = 'Leter etter QR-koden …';
      var sist = '';
      (function runde() {
        if (!qrStrom) return;
        if (!document.body.contains(v)) return qrStopp();   // studenten har gått videre
        finn().then(function (tekst) {
          if (!tekst) return setTimeout(runde, 250);
          var kode = qrKode(tekst);
          if (!kode) { if (tekst !== sist) { sist = tekst; st.textContent = 'Det er ikke en QR-kode til et kurs. Prøv igjen.'; } return setTimeout(runde, 400); }
          qrStopp(); if (navigator.vibrate) navigator.vibrate(60);
          T.skann = {}; ga('kurs'); finnKurs(kode);
        }).catch(function () { setTimeout(runde, 400); });
      })();
    }).catch(function (e) {
      st.textContent = (e && e.name === 'NotAllowedError') ? 'Appen fikk ikke bruke kameraet. Gi tilgang i innstillingene, eller skriv inn koden under Kurs.' : 'Kameraet kunne ikke startes (' + feilmelding(e) + '). Skriv inn koden under Kurs i stedet.';
    });
  }
  // Forslag fra lærebøkene mens studenten skriver hvilken oppgave det er (alle ordene må finnes; treff i tittel teller mest).
  function skannForslag(q) {
    var ord = String(q || '').toLowerCase().replace(/[«»"',.:;!?()]/g, ' ').split(/\s+/).filter(function (w) { return w.length > 1 && !/^(oppgave|oppg|nr|fra|i|på|om|og|med)$/.test(w); });
    if (!ord.length || !Array.isArray(T.oppg)) return '';
    var treff = T.oppg.map(function (o) {
      var hoved = ((o.tittel || '') + ' ' + (o.side || '') + ' ' + (o.kilde || '')).toLowerCase(), alt = hoved + ' ' + (o.oppgave || '').toLowerCase().slice(0, 600);
      if (!ord.every(function (w) { return alt.indexOf(w) >= 0; })) return null;
      return { o: o, p: ord.filter(function (w) { return hoved.indexOf(w) >= 0; }).length };
    }).filter(Boolean).sort(function (a, b) { return b.p - a.p; }).slice(0, 5);
    return treff.length ? '<p class="st-sm">Er det en av disse fra lærebøkene? Trykk på den, så får Dashman løsningsforslaget.</p>' + treff.map(function (x) { return oppgRad(x.o); }).join('') : '';
  }
  function skannSend() {
    var sk = T.skann; if (!sk || !sk.bilde) return varsle('Ta bilde av løsningen først.', true);
    var oppg = (document.getElementById('st-skann-oppg') || {}).value || '';
    sk.oppgave = oppg.trim(); sk.venter = true; sk.svar = null; tegn();
    var vo = sk.valgt;
    ki('/vurder', vo ? { sporsmal: { id: vo.id, tekst: vo.oppgave, riktig: vo.fasit || '(se løsningsforslaget)', forklaring: vo.losning || '', varierende: !!vo.varierende }, valgt: '', forklaring: '', bilde: sk.bilde }
      : { sporsmal: { tekst: sk.oppgave || 'Oppgaven står på bildet. Les oppgaven og studentens løsning derfra.', riktig: '(ikke oppgitt: vurder selv om fysikken og regningen i løsningen er riktig)', forklaring: '' }, valgt: '', forklaring: sk.oppgave ? 'Oppgaven: ' + sk.oppgave : '', bilde: sk.bilde })
      .then(function (d) {
        if (d.handskrift === 'nei') sk.svar = { feil: IKKE_HAND };
        else if (d.handskrift === 'usikker') sk.sporLagre = d;
        else sk.svar = d;
      }, function (e) { sk.svar = { feil: feilmelding(e) }; })
      .then(function () { sk.venter = false; tegn(); });
  }
  function skannLagre(ja) {
    var sk = T.skann, d = sk.sporLagre; sk.sporLagre = null;
    if (!ja) { sk.svar = { feil: NEI_LAGRE }; return tegn(); }
    sk.venter = true; tegn();
    lagreGjennomsyn({ kilde: sk.valgt ? 'Skann: ' + (sk.valgt.tittel || sk.valgt.side).slice(0, 180) : 'Skann', oppgave: (sk.valgt ? sk.valgt.oppgave : sk.oppgave || '').slice(0, 3000), bilde: sk.bilde, ki: { vurdering: d.vurdering, sikkerhet: d.sikkerhet, tilbakemelding: d.tilbakemelding, bildebeskrivelse: d.bildebeskrivelse || '' } })
      .then(function () { sk.svar = Object.assign({ gjennomsyn: true }, d); }, function (e) { sk.svar = { feil: 'Bildet ble ikke lagret (' + feilmelding(e) + '). ' + NEI_LAGRE }; })
      .then(function () { sk.venter = false; tegn(); });
  }

  // Hjemskjermen med flere kurs: først «Denne uka» (gjøremål i alle fagene, arbeidskrav etter frist), så fagene du kan gå inn i.
  function kursVelger() {
    var fornavn = (T.navn || '').split(/\s+/)[0], gjore = [];
    var ukeTema = function (tm) { return tm.filter(function (t) { return !T.ukevurd[t]; })[0]; };
    (T.deltar || []).forEach(function (d) {
      var tm = kursTemaer(d), u = ukeTema(tm), navn = fagnavn(d);
      if (u) gjore.push({ frist: Infinity, html: '<button type="button" class="st-gjore" data-h="velgKurs" data-id="' + d.kurs + '"><span class="st-gjore-merke g">Quiz</span><span><b>' + esc(tittel(u)) + '</b><span class="st-sm">' + esc(navn) + ' · ukens tema</span></span>' + ikon('pil', 18) + '</button>' });
      (T.ovelser || []).filter(function (x) { return x.kurs === d.kurs && !godkjent(x) && (!x.frist || Date.parse(x.frist) > Date.now()); }).forEach(function (x) {
        gjore.push({ frist: Date.parse(x.frist) || Infinity - 1, html: '<button type="button" class="st-gjore" data-h="ovelse" data-id="' + x.id + '"><span class="st-gjore-merke o">Arbeidskrav</span><span><b>' + esc(x.tittel) + '</b><span class="st-sm">' + esc(navn) + (x.frist ? ' · frist ' + esc(fristTekst(x.frist)) : '') + '</span></span>' + ikon('pil', 18) + '</button>' });
      });
    });
    if (valgt().length) { var ue = ukeTema(valgt()); if (ue) gjore.push({ frist: Infinity, html: '<button type="button" class="st-gjore" data-h="velgKurs" data-id="egen"><span class="st-gjore-merke">Quiz</span><span><b>' + esc(tittel(ue)) + '</b><span class="st-sm">Min egen løype</span></span>' + ikon('pil', 18) + '</button>' }); }
    gjore.sort(function (a, b) { return a.frist - b.frist; });
    var kort = (T.deltar || []).map(function (d) {
      var tm = kursTemaer(d), u = ukeTema(tm) || tm[tm.length - 1];
      var krav = (T.ovelser || []).filter(function (x) { return x.kurs === d.kurs && !godkjent(x) && (!x.frist || Date.parse(x.frist) > Date.now()); }).length;
      return '<button type="button" class="st-dkort g st-fagvalg" data-h="velgKurs" data-id="' + d.kurs + '"><span class="st-merke">Kurs</span><b class="st-dtittel">' + esc(fagnavn(d)) + '</b>' +
        '<span class="st-sm">' + (u ? 'Denne uka: ' + esc(tittel(u)) : 'Ingen temaer ennå') + (krav ? ' · ' + krav + ' arbeidskrav venter' : '') + '</span></button>';
    }).join('');
    return '<div class="st-hilsen"><span class="st-hand">Hei' + (fornavn ? ', ' + esc(fornavn) : '') + '!</span><span class="st-sm">' + esc(new Date().toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' })) + '</span></div>' + appKort() + varselKort() +
      '<h2 class="st-h2">Denne uka</h2>' + (gjore.length ? '<div class="st-gjoreliste">' + gjore.map(function (g) { return g.html; }).join('') + '</div>' : '<p class="st-ind">Ingenting som venter denne uka. Bra!</p>') +
      '<h2 class="st-h2">Fagene dine</h2>' + kort +
      (valgt().length ? '<button type="button" class="st-dkort st-fagvalg" data-h="velgKurs" data-id="egen"><span class="st-merke">Uten kurs</span><b class="st-dtittel">Min egen løype</b><span class="st-sm">Temaene du har valgt selv</span></button>' : '') +
      '<p class="st-sm">Gå inn i et fag for quiz, arbeidskrav og Dashman i det faget. Du kommer tilbake hit med «Bytt fag».</p>';
  }
  var SKJ = {
    idag: function () {
      if (flereKurs() && !aktivtKurs()) return kursVelger();
      var fornavn = (T.navn || '').split(/\s+/)[0], v = loypeTemaer(), t = ukensTema(), o = '', ak = aktivtKurs();
      var dato = new Date().toLocaleDateString('nb-NO', { weekday: 'long', day: 'numeric', month: 'long' });
      if (T.gjs === undefined) { T.gjs = []; k.from('gjennomsyn').select('id, kilde, status, kommentar, behandlet').neq('status', 'venter').gte('behandlet', new Date(Date.now() - 14 * 864e5).toISOString())
        .then(function (r) { if (!r.error && r.data && r.data.length) { T.gjs = r.data; if (T.vis === 'idag') tegn(); } }, function () {}); }
      var gjsHtml = (T.gjs || []).map(function (g) {
        return '<div class="st-fb' + (g.status === 'avvist' ? ' n' : '') + '"><b>Bildet ditt (' + esc(g.kilde) + ') er ' + (g.status === 'godkjent' ? 'godkjent' : 'ikke godkjent') + ' av en lærer.</b>' +
          (g.kommentar ? '<p>' + esc(g.kommentar) + '</p>' : '') + (g.status === 'avvist' && /^Arbeidskrav/.test(g.kilde) ? '<p class="st-sm">Forsøket teller derfor ikke. Ta arbeidskravet på nytt, med håndskrevne bilder.</p>' : '') + '</div>';
      }).join('');
      if (ak && flereKurs()) o += '<div class="st-kursmerke"><span>' + ikon('bok', 18) + ' <b>' + esc(ak === 'egen' ? 'Min egen løype' : fagnavn(ak)) + '</b></span><button type="button" class="st-btn g liten" data-h="byttKurs">Bytt fag</button></div>';
      o += '<div class="st-hilsen"><span class="st-hand">Hei' + (fornavn ? ', ' + esc(fornavn) : '') + '!</span><span class="st-sm">' + esc(dato.charAt(0).toUpperCase() + dato.slice(1)) + '</span></div>' + gjsHtml + appKort();
      // Fokusmodus øverst: ett trykk inn i faget man holder på med (studentene ville ha dette lett tilgjengelig).
      // Fokusmodus åpner på ukens tema (ikke på starten av faget).
      var fkU = ak && ak !== 'egen' ? kursUke(ak) : null, fkHopp = fkU && fkU.ut[0];
      if (!fkHopp && t && (S[t] || K[t])) { var fkUt = Object.keys((S[t] || K[t]).undertemaer || {})[0]; if (fkUt) fkHopp = NETTSTED + '/' + t + '/' + fkUt; }
      if (!T.eksempel && (ak || v.length)) o += '<a class="st-dkort st-fokusknapp" href="fokus.html#' + (ak && ak !== 'egen' ? encodeURIComponent(ak.kurs) : 'min') + (fkHopp ? '@~' + encodeURIComponent(fkHopp) : '') + '"><span class="st-merke">Fokusmodus</span><b class="st-dtittel">▶ ' + esc(ak && ak !== 'egen' ? fagnavn(ak) : 'Min løype') + '</b><span class="st-sm">Les sidene, se videoene og gjør oppgavene i rekkefølge, uten noe annet på skjermen.</span></a>';
      if (!v.length) o += '<div class="st-dkort g"><span class="st-merke">Kom i gang</span><b class="st-dtittel">Velg hva du skal studere</b><span class="st-sm">Velg temaer, så får du en løype med én uke per tema og en liten quiz hver dag.</span><div><button type="button" class="st-btn" data-h="ga" data-v="innstillinger">Velg temaer</button></div></div>';
      else {
        // Min quiz: studenten har valgt selv (eller ikke ennå). Uten valg spør vi én gang.
        var q0 = mq(), harSp = loypeTemaer().some(function (x) { return S[x]; });
        if (!S[t]) o += '<div class="st-dkort"><span class="st-merke">Denne uka</span><b class="st-dtittel">' + esc(tittel(t)) + '</b><span class="st-sm">Les lærestoffet under, og spør Dashman hvis noe er uklart. Ferdig med uka? Si hvor vanskelig det var:</span>' + skala(t) + '</div>';
        if (harSp && q0 === null) o += '<div class="st-dkort g"><span class="st-merke">Min quiz</span><b class="st-dtittel">Vil du ha en daglig quiz?</b><span class="st-sm">Noen spørsmål hver dag fra temaet du jobber med, og repetisjon av det du har hatt. Du kan endre det når som helst.</span>' +
          '<div class="st-knapperad"><button type="button" class="st-btn" data-h="mqVelg" data-v="1">Ett om dagen</button><button type="button" class="st-btn" data-h="mqVelg" data-v="3">Tre om dagen</button><button type="button" class="st-btn" data-h="mqVelg" data-v="dashman">La Dashman velge</button><button type="button" class="st-btn g" data-h="mqVelg" data-v="0">Nei takk</button></div></div>';
        else if (harSp && q0.pa !== false) {
          var n0 = +q0.antall || 1, tatt = dagensSvar(), ferdig = tatt >= n0;
          o += '<div class="st-dkort g"><span class="st-merke">Dagens quiz' + (q0.dashman ? ' · Dashman velger' : '') + '</span><b class="st-dtittel">' + (ferdig ? 'Ferdig for i dag!' : (n0 - tatt) + ' spørsmål') + '</b>' +
            '<span class="st-sm">' + (ferdig ? 'Bra! Nye spørsmål i morgen.' : 'Fra ' + esc(tittel(t)) + (q0.dashman || (q0.bakover && q0.bakover !== '0') ? ' og repetisjon fra tidligere uker' : '')) + '</span>' +
            '<div>' + (ferdig ? '<button type="button" class="st-btn g" data-h="dagensQuiz" data-v="flere">Ta flere likevel</button>' : '<button type="button" class="st-btn" data-h="dagensQuiz">Start</button>') + ' <button type="button" class="st-btn g liten" data-h="ga" data-v="innstillinger">Endre</button></div></div>';
        }
      }
      // Eksamenstrening (modulen «Eksamenstrening» / nivå 4 selvstendig i kurset): Dashman i eksamensmodus.
      var ekU = ak && ak !== 'egen' ? kursUke(ak) : null;
      if (!T.eksempel && ekU && ekU.eksamen) o += '<div class="st-dkort o"><span class="st-merke">Eksamenstrening</span><b class="st-dtittel">Tren på tidligere eksamensoppgaver</b>' +
        '<span class="st-sm">Dashman gir deg oppgaver fra tidligere eksamener. Du løser dem selv, og får tilbakemelding og forklaring etterpå.</span>' +
        '<div><button type="button" class="st-btn o" data-h="eksamenstrening">Start eksamenstrening</button></div></div>';
      apneKrav().slice(0, 2).forEach(function (x) {
        var beste = besteForsok(x), and = Math.min(1, beste / (x.krav || 1));
        o += '<div class="st-dkort o"><div class="st-rad"><span class="st-merke">Arbeidskrav' + (fagForKrav(x) ? ' · ' + esc(fagForKrav(x)) : '') + '</span>' + (x.frist ? '<span class="st-sm st-frist">' + ikon('klokke', 16) + ' ' + esc(fristTekst(x.frist)) + '</span>' : '') + '</div>' +
          '<b class="st-dtittel">' + esc(x.tittel) + '</b>' +
          kravStolpe(x) +
          '<div><button type="button" class="st-btn o" data-h="ovelse" data-id="' + x.id + '">' + (beste || (x.kilde === 'egne' && ovStatus(x).some(function (y) { return y.status !== 'ingen'; })) ? 'Fortsett' : 'Start') + '</button></div></div>';
      });
      o += '<button type="button" class="st-dmrad" data-h="dashman"><img src="' + DMBILDER + 'noytral.webp" alt="" class="st-dmfigur">' +
        krittboble('Står du fast på noe? Spør meg, så finner vi ut av det sammen.', true) + '</button>';
      return o;
    },
    skann: function () {
      var sk = T.skann || (T.skann = {}), o = '', krav = apneKrav(), vo = sk.valgt;
      hentOppgaver();
      if (sk.qr) return '<h2 class="st-h1">Skann QR-koden til kurset</h2><p class="st-sm">Hold kameraet mot QR-koden faglæreren viser.</p>' +
        '<div class="st-qr-ramme"><video id="st-qr-video" playsinline muted></video><span class="st-qr-sikte" aria-hidden="true"></span></div>' +
        '<p class="st-sm" id="st-qr-status">Starter kameraet …</p><p><button type="button" class="st-btn g" data-h="qrStopp">Avbryt</button></p>';
      if (sk.sporLagre) return samtykkeHtml('lagreSkann') + '<img src="' + sk.bilde + '" alt="Bildet du tok" class="st-skann-forhand">';
      if (sk.svar && !sk.svar.feil) {
        var kt = { riktig: 'Riktig fysikk!', regnefeil: 'Riktig tanke, men se over regningen', begrep: 'Her bør du se på fysikken igjen', uklar: 'Jeg fikk ikke lest løsningen' }[sk.svar.vurdering] || 'Tilbakemelding';
        var fig = { riktig: 'glad', regnefeil: 'tenker', begrep: 'tenker', uklar: 'noytral' }[sk.svar.vurdering] || 'noytral';
        return '<div class="st-skann-svar">' + (vo ? '<p class="st-sm">' + esc(vo.tittel || 'Oppgave') + ' · ' + esc(vo.side) + '</p>' : '') + '<img src="' + sk.bilde + '" alt="Bildet du tok" class="st-skann-mini">' +
          '<div class="st-dmrad stor"><img src="' + DMBILDER + fig + '.webp" alt="" class="st-dmfigur">' + krittboble('<span class="st-hand st-kt">' + kt + '</span><div class="st-avsnitt">' + tx(sk.svar.tilbakemelding) + '</div>', true) + '</div>' +
          '<p class="st-sm">Tilbakemeldingen er laget av KI og kan ta feil. ' + (sk.svar.gjennomsyn ? 'Bildet er sendt til gjennomsyn hos en lærer, og slettes etterpå.' : 'Bildet er ikke lagret.') + '</p>' +
          '<div class="st-knapperad"><button type="button" class="st-btn g" data-h="skannDashman">' + ikon('prat', 18) + ' Snakk med Dashman om dette</button>' +
          '<button type="button" class="st-btn" data-h="skannNy">' + ikon('kamera', 18) + ' Ta nytt bilde</button>' +
          '<button type="button" class="st-btn g" data-h="skannAnnen">Feil oppgave?</button></div></div>';
      }
      if (sk.svar && sk.svar.feil) o += '<p class="st-feil">' + esc(sk.svar.feil) + '</p>';
      // Rekkefølge: 1) ta bilde, 2) Dashman spør hvilken oppgave det er (forslag fra lærebøkene mens man skriver), 3) tilbakemelding.
      // Kommer man fra «Skann løsningen din» i læreboka, er oppgaven valgt fra før.
      if (vo) o += '<div class="st-dkort g"><div class="st-rad"><span class="st-merke">' + esc(vo.kilde) + (vo.niva ? ' · ' + esc(vo.niva) : '') + '</span><button type="button" class="st-btn g liten" data-h="skannAnnen">Bytt oppgave</button></div>' +
        '<b class="st-dtittel">' + esc(vo.tittel || 'Oppgave') + '</b><div class="st-avsnitt">' + tx(vo.oppgave) + '</div>' +
        '<a class="st-sm" href="..' + esc(vo.url) + '">Åpne oppgaven i læreboka (' + esc(vo.side) + ')</a></div>';
      if (!sk.bilde) {
        o += '<label class="st-kamera">' + ikon('kamera', 40) + '<span>Ta bilde av løsningen din</span><span class="st-sm">Løs oppgaven for hånd først. Bildet lagres ikke.</span><input type="file" accept="image/*" capture="environment" id="st-skann-bilde"></label>';
        if (vo) o += '<p class="st-dmhjelp"><button type="button" class="st-btn g liten" data-h="skannDashman">' + ikon('prat', 18) + ' Står du fast? Spør Dashman om oppgaven</button></p>';
        else o += '<button type="button" class="st-oppgrad annen" data-h="qrStart"><span><b>Skann QR-kode til et kurs</b><span class="st-sm">Har faglæreren vist en QR-kode? Skann den her, så blir du meldt på kurset.</span></span>' + ikon('pil', 18) + '</button>';
        if (!vo && krav.length) o += '<h3>Arbeidskrav</h3><p class="st-sm">Arbeidskrav gjør du som en quiz. Der det trengs, tar du bilde av utregningen underveis.</p>' + krav.map(function (x) {
          return '<button type="button" class="st-kort" data-h="ovelse" data-id="' + x.id + '"><div class="st-rad"><b>' + esc(x.tittel) + '</b><span class="st-sm">' + (x.frist ? esc(fristTekst(x.frist)) + ' ' : '') + '→</span></div></button>';
        }).join('');
        return o;
      }
      o += '<div class="st-skann-klar"><img src="' + sk.bilde + '" alt="Bildet du tok" class="st-skann-forhand">';
      if (!vo) {
        o += '<div class="st-dmrad"><img src="' + DMBILDER + 'tenker.webp" alt="" class="st-dmfigur">' +
          krittboble('Hvilken oppgave er dette? Skriv hvor den er fra, f.eks. «skrått kast, oppgave 2», «øving 4, oppgave 3» eller hva oppgaven handler om. Da kan jeg gi deg en mer presis tilbakemelding.', true) + '</div>' +
          '<textarea id="st-skann-oppg" rows="2" placeholder="Hvilken oppgave er det?">' + esc(sk.oppgave || '') + '</textarea>' +
          '<div id="st-skann-forslag" class="st-skann-forslag">' + skannForslag(sk.oppgave || '') + '</div>';
      }
      o += '<div class="st-knapperad"><button type="button" class="st-btn" data-h="skannSend"' + (sk.venter ? ' disabled' : '') + '>' + (sk.venter ? 'Dashman ser på det …' : 'Få tilbakemelding') + '</button>' +
        '<label class="st-btn g">' + ikon('kamera', 18) + ' Ta nytt bilde<input type="file" accept="image/*" capture="environment" id="st-skann-bilde"></label></div>' +
        (vo ? '' : '<p class="st-sm">Står oppgaveteksten på bildet, kan du la feltet stå tomt.</p>') + '</div>';
      return o;
    },
    innstillinger: function () {
      // «Design din løype»: velg temaene selv, eller la Dashman foreslå dem ut fra en emnebeskrivelse.
      return '<h2>Design din løype</h2><div class="st-kort"><label class="st-sm" for="st-emnetekst"><b>Har du en emnebeskrivelse?</b> Lim den inn (eller skriv hva du skal lære), så foreslår Dashman temaene.</label>' +
        '<textarea id="st-emnetekst" class="st-felt" rows="4" maxlength="6000" placeholder="F.eks. læringsutbyttet fra emnesiden, eller «Jeg skal ta eksamen i fysikk 1 og trenger mekanikk og energi»">' + esc(T.emnetekst || '') + '</textarea>' +
        '<p><button type="button" class="st-btn" data-h="loypeforslag"' + (T.loypeVenter ? ' disabled' : '') + '>' + (T.loypeVenter ? 'Dashman tenker …' : 'Foreslå temaer') + '</button></p>' +
        (T.loypeKommentar ? '<p class="st-sm">' + esc(T.loypeKommentar) + '</p>' : '') + '</div>' +
        '<h3>Temaer du studerer</h3><p class="st-sm">Kryss av selv, eller juster forslaget. Rekkefølgen her blir rekkefølgen i løypa, med én uke per tema.</p>' + temavalg() +
        minQuizValg() +
        '<h2>Varsler</h2>' +
        '<label class="st-valg"><input type="checkbox" id="st-varsler"' + (T.inn.varsler && ('Notification' in window) && Notification.permission === 'granted' ? ' checked' : '') + (pushMulig() ? '' : ' disabled') + '> Varsel om nye arbeidskrav, frister og beskjeder fra faglæreren</label>' +
        '<p class="st-sm">' + (pushMulig() ? 'Varslene kommer på denne enheten. Slår du dem på, får du et testvarsel med en gang.'
          : erIos() ? 'På iPhone og iPad kan appen bare gi varsler når den ligger på hjemskjermen. Legg den til (Del → «Legg til på Hjem-skjerm»), åpne den derfra og slå på varsler her.'
          : 'Nettleseren din støtter ikke varsler. Prøv Chrome, Edge eller Firefox, eller appen på telefonen.') + '</p>';
    },
    hjem: function () {
      var lp = mineLoyper();
      // Én plan per kurs du er påmeldt (med faglærer og arbeidskrav) og eventuelt din egen løype. Sveip til venstre for å fjerne.
      if (lp.length > 1 && !T.loypeApen) return '<p class="st-sm">Velg hvilken plan du vil se. Sveip til venstre på en plan for å fjerne den.</p>' + lp.map(function (L) {
        var u = L.tm.filter(function (t) { return !T.ukevurd[t]; })[0], ferdig = L.tm.filter(function (t) { return T.ukevurd[t]; }).length, egen = L.id === 'egen';
        return '<div class="st-sveip"><button type="button" class="st-sveip-slett" data-h="' + (egen ? 'fjernEgen' : 'meldAvSveip') + '" data-id="' + L.id + '">' + (egen ? 'Fjern' : 'Meld av') + '</button>' +
          '<button type="button" class="st-dkort ' + (egen ? '' : 'g ') + 'st-fagvalg" data-h="apneLoype" data-id="' + L.id + '"><span class="st-merke">' + (egen ? 'Din egen løype · uten faglærer' : 'Kurset du er påmeldt · faglærer og arbeidskrav') + '</span><b class="st-dtittel">' + esc(L.navn) + '</b>' +
          '<span class="st-sm">' + ferdig + ' av ' + L.tm.length + ' uker' + (u ? ' · denne uka: ' + esc(tittel(u)) : ' · ferdig!') + '</span></button></div>';
      }).join('');
      var v = loypeTemaer(), alle = skar(T.svar.filter(function (s) { return s.nettsted === NETTSTED && v.indexOf(s.tema) >= 0; }));
      var fornavn = (T.navn || '').split(/\s+/)[0];
      var o = '<p class="st-hand">Hei' + (fornavn ? ', ' + esc(fornavn) : '') + '!</p>' + (!T.navn && !T.eksempel ? '<p class="st-sm">Legg inn navnet ditt på <a href="../konto/index.html">Min side</a>, så ser faglæreren navnet ditt i stedet for e-posten.</p>' : '') + appKort();
      if (!v.length) o += '<div class="st-kort st-viktig"><b>Kom i gang</b><p>Velg temaene du skal studere, så lager vi en løype med én uke per tema.</p></div>';
      else o += '<div class="st-rad" style="align-items:center"><h2>Din løype</h2>' + (T.eksempel ? '' : '<a class="st-btn g liten" href="fokus.html#min">Fokusmodus</a>') + '</div>' + v.map(function (t, i) {
        return '<button type="button" class="st-kort" data-h="uke" data-t="' + t + '"><div class="st-rad"><b>Uke ' + (i + 1) + ': ' + esc(tittel(t)) + '</b><span class="st-sm">' + (T.ukevurd[t] ? 'Vurdert ' + T.ukevurd[t] + '/5' : '→') + '</span></div>' +
          '<span class="st-sm">' + Object.keys((S[t] || K[t]).undertemaer).length + ' undertemaer · ' + (S[t] ? 'nivå: ' + NIV[niva(t)] + ' · ' + Math.min(denneUken(t), OKT) + ' av ' + OKT + ' spørsmål denne uken' : 'lærestoff (quiz kommer)') + '</span></button>';
      }).join('');
      var mo = mineOvelser();
      var akn = aktivtKurs(); if (mo.length && akn && akn !== 'egen') o += '<h2>Arbeidskrav i ' + esc(fagnavn(akn)) + '</h2><button type="button" class="st-kort" data-h="ga" data-v="kurs"><div class="st-rad"><b>' + mo.filter(godkjent).length + ' av ' + mo.length + ' godkjent</b><span class="st-sm">Se øvingene →</span></div></button>';
      if (alle) o += '<h2>Kunnskapsprofil</h2>' + trekant(alle) + '<p><button type="button" class="st-btn g" data-h="ga" data-v="profil">Se hele profilen</button></p>';
      o += appModus() ? '<p><button type="button" class="st-btn g" data-h="ga" data-v="innstillinger">Endre temaer og quiz</button></p>'
        : '<h2>Temaer du studerer</h2><p class="st-sm">Rekkefølgen her blir rekkefølgen i løypa.</p>' + temavalg();
      return o;
    },
    uke: function () {
      var t = T.t, nr = loypeTemaer().indexOf(t) + 1, u = (S[t] || K[t]).undertemaer, dag = T.inn.modus === 'dag';
      if (!S[t]) return '<button type="button" class="st-tilbake" data-h="ga" data-v="hjem">← Løypa</button><h2 class="st-h1">Uke ' + nr + ': ' + esc(tittel(t)) + '</h2><h3>Undertemaer</h3>' + Object.keys(u).map(function (id) {
          var url = lesUrl(t, id);
          return url ? '<a class="st-kort" href="' + url + '"><div class="st-rad"><span>' + esc(u[id]) + '</span><span class="st-sm">Lærestoff og video →</span></div></a>' : '<div class="st-kort st-tom"><div class="st-rad"><span>' + esc(u[id]) + '</span><span class="st-sm">Lærestoff kommer</span></div></div>';
        }).join('') + '<h3>Ukens quiz</h3><p class="st-ind">Det finnes ingen quiz for dette temaet ennå. Les lærestoffet og bruk Dashman.</p>' +
          '<h3>Ferdig med uka?</h3><p class="st-sm">Hvor vanskelig var temaet? Når du har svart, går planen videre til neste uke.</p>' + skala(t);
      return '<button type="button" class="st-tilbake" data-h="ga" data-v="hjem">← Løypa</button><h2 class="st-h1">Uke ' + nr + ': ' + esc(tittel(t)) + '</h2>' +
        '<h3>Undertemaer</h3>' + Object.keys(u).map(function (id) {
          var url = lesUrl(t, id);
          return url ? '<a class="st-kort" href="' + url + '"><div class="st-rad"><span>' + esc(u[id]) + '</span><span class="st-sm">Lærestoff og video →</span></div></a>'
                     : '<div class="st-kort st-tom"><div class="st-rad"><span>' + esc(u[id]) + '</span><span class="st-sm">Lærestoff kommer</span></div></div>';
        }).join('') +
        '<h3>Øv på temaet</h3><p class="st-ind">' + OKT + ' spørsmål fra ' + esc(tittel(t)) + '. Du starter på nivå <b>' + NIV[niva(t)] + '</b>, og nivået følger svarene dine.</p>' +
        '<p><button type="button" class="st-btn" data-h="quiz" data-t="' + t + '">Øv på temaet</button></p>';
    },
    ferdigIdag: function () {
      return '<h2 class="st-h1">Dagens spørsmål er tatt</h2><p>Du har svart på ' + PER_DAG + ' spørsmål i ' + esc(tittel(T.t)) + ' i dag. Kom tilbake i morgen!</p>' +
        '<p><button type="button" class="st-btn g" data-h="quizFlere" data-t="' + T.t + '">Ta flere likevel</button> <button type="button" class="st-btn" data-h="ga" data-v="hjem">Til løypa</button></p>';
    },
    quiz: function () {
      var q = T.q, x = q.na, sv = q.svart, a = sv == null ? null : x.alt[sv], fb = '';
      // Ikke godkjent ennå: svaret kan rettes direkte (skriv nytt svar / velg annet alternativ / last opp nytt bilde) uten å starte på nytt.
      var apen = a && a.type !== 'riktig' && !q.kiGodkjent && !x.rep && !(q.ovelse && q.ovelse.ettForsok) && !q.venter;
      if (a) {
        var kl = a.type === 'riktig' ? '' : (a.type === 'regnefeil' ? 'r' : 'n');
        var ti = a.type === 'riktig' ? 'Riktig!' : a.bilde ? 'Utregningen er levert.' : (a.type === 'regnefeil' ? 'Riktig tanke, men regnefeil.' : 'Ikke riktig.');
        if (a.bilde && q.kiGodkjent) { ti = 'Godkjent!'; kl = q.kiGodkjent === 'kanskje' ? 'kanskje' : ''; } else if (a.bilde) kl = 'kanskje';
        // Feil svar med nye forsøk: verken fasit eller løsning vises. Studenten skal veiledes fram (Prøv igjen, Dashman).
        var skjul = a.type !== 'riktig' && !x.rep && !(q.ovelse && q.ovelse.ettForsok) && !q.kiGodkjent;
        var hjelp = a.bilde ? '<p>' + (q.venter ? 'Dashman ser på utregningen …' : 'Se tilbakemeldingen under.') + '</p>' : '<p>' + (a.type === 'regnefeil' ? 'Tanken ser riktig ut. Se over regningen: fortegn, enheter, tierpotenser og antall gjeldende siffer.' : 'Se på fysikken en gang til.') + ' Rett svaret og trykk «Oppdater», last opp en ny utregning, eller spør Dashman om et hint.</p>';
        fb = '<div class="st-fb ' + kl + '"><b>' + ti + '</b><div class="st-avsnitt">' + (skjul ? hjelp : tx(x.forklaring)) + '</div></div>';
        var kis = q.kiSvar;
        if (q.sporLagre) fb += samtykkeHtml('lagreSvar') + (q.bilde ? '<img class="st-forhand" alt="Bildet ditt" src="' + q.bilde + '">' : '');
        else if (kis && !kis.feil) {
          var kt = { riktig: 'KI: Riktig fysikk og riktig regning.', regnefeil: 'KI: Riktig tankegang, men en regnefeil.', begrep: 'KI: Her bør du se på fysikken igjen.', uklar: 'KI: Klarte ikke å lese besvarelsen.' }[kis.vurdering];
          if (q.kiGodkjent === 'ja') fb += '<div class="st-fb"><b>Godkjent ✓</b><p class="st-sm">Svaret er riktig, og utregningen din viser at du har forstått.</p></div>';
          else if (kis.forstaelse === 'ja' && kis.streker !== 'ja') fb += '<div class="st-fb kanskje"><b>Sett to streker under svaret</b><p class="st-sm">Utregningen ser bra ut, men sluttsvaret må ha to streker under. Ta et nytt bilde.</p></div>';
          else if (q.forstatt && q.forstatt.id === x.id && a.type !== 'riktig') { /* forståelse vist: ingen egen melding, KI-tilbakemeldingen under holder */ }
          else if (q.kiGodkjent === 'kanskje') fb += '<div class="st-fb kanskje"><b>Kanskje godkjent</b><p class="st-sm">Dashman tror utregningen er riktig, men er ikke helt sikker. Spørsmålet teller som riktig inntil faglæreren eventuelt sier noe annet.</p></div>';
          fb += '<div class="st-fb ki"><b>' + kt + '</b><div class="st-avsnitt">' + tx(kis.tilbakemelding) + '</div>' + 
            (q.gjennomsyn && q.sist && q.sist.ki && q.sist.ki.gjennomsyn ? '<p class="st-sm">Bildet er sendt til gjennomsyn hos en lærer. Avvises det, teller ikke forsøket.</p>' : '') +
            (!q.kiGodkjent && !q.venter ? '<p><label class="st-btn g liten">' + ikon('kamera', 18) + ' Last opp ny utregning<input type="file" accept="image/*" capture="environment" id="st-bilde" hidden></label></p>' : '') + '</div>';
        } else {
          var sf = q.ovelse && q.ovelse.svarform && q.ovelse.svarform !== 'valgfri' ? q.ovelse.svarform : '', kanTale = Tale && !taleNei, bareTale = sf === 'muntlig' && kanTale;
          fb += '<h3>Vis hvordan du tenkte' + (sf ? ' <span class="st-pakrevd">påkrevd</span>' : '') + '</h3><p class="st-sm">' +
            (sf === 'bilde' ? 'Løs oppgaven på papir og ta bilde av utregningen med mobilen. KI vurderer om du har forstått fysikken. Bildet lagres ikke. Du kan også skrive en kort forklaring.' : sf === 'muntlig' ? (kanTale ? 'Forklar muntlig: trykk «Snakk» og si hvordan du tenkte. Talen blir gjort om til tekst på enheten din, og lyden lagres aldri. Du kan rette teksten etterpå.' : 'Dette arbeidskravet ber om muntlig forklaring, men nettleseren din kan ikke gjøre tale om til tekst på enheten. Bruk dikteringsknappen på tastaturet, eller skriv forklaringen.')
              : (sf ? 'Du må forklare svaret før du går videre. ' : 'Valgfritt. ') + 'Ta bilde av utregningen eller forklar med egne ord, så vurderer KI om du har forstått fysikken. Bildet lagres ikke. Snakker du, blir talen gjort om til tekst på enheten din, og lyden lagres aldri.') + '</p>' +
            '<textarea id="st-forklaring" placeholder="' + (bareTale ? 'Trykk «Snakk» …' : 'Forklar hvordan du tenkte …') + '">' + esc(q.tekst || '') + '</textarea>' +
            '<div class="st-vedlegg">' + (kanTale && sf !== 'skriftlig' && sf !== 'bilde' ? '<button type="button" class="st-btn g" data-h="tale">🎤 Snakk</button>' : '') +
            (sf === 'muntlig' ? '' : '<label class="st-btn g">📷 ' + (q.bilde ? 'Bytt bilde' : 'Ta bilde') + '<input type="file" accept="image/*" capture="environment" id="st-bilde"></label>') +
            '<button type="button" class="st-btn" data-h="vurder"' + (q.venter ? ' disabled' : '') + '>' + (q.venter ? 'Vurderer …' : 'Få tilbakemelding') + '</button></div>' +
            (q.bilde ? '<img class="st-forhand" alt="Bildet ditt" src="' + q.bilde + '">' : '') +
            (kis && kis.feil ? '<p class="st-feil">' + esc(kis.feil) + '</p>' : '');
        }
        var sfk = q.ovelse && q.ovelse.svarform, mangler = q.sporLagre || q.venter, uGodkj = sfk && sfk !== 'valgfri' && !q.kiGodkjent && (!q.kiSvar || q.kiSvar.feil || (sfk === 'bilde' && !q.kiBilde));
        var igjen = a.type !== 'riktig' && !x.rep && !(q.ovelse && q.ovelse.ettForsok);
        fb += '<p class="st-videre">' + '<button type="button" class="st-btn" data-h="videre"' + (mangler ? ' disabled title="Forklar svaret først"' : '') + '>' + (q.omvei ? 'Tilbake til spørsmålet du var på' : q.nr + 1 >= q.antall ? 'Se resultat' : 'Neste') + '</button>' + (uGodkj && !mangler ? ' <span class="st-sm">' + (sfk === 'bilde' ? 'Ikke godkjent før utregningen er lastet opp. Du kan gå videre og ta spørsmålet igjen senere.' : 'Ikke godkjent før du har forklart svaret. Du kan gå videre og ta spørsmålet igjen senere.') + '</span>' : '') + '</p>';
      }
      var bareBilde = !!(x.tall && q.ovelse && q.ovelse.svarform === 'bilde');
      return '<div class="st-rad st-sm"><span>' + esc(tittel(x.tema)) + (function (n) { return n ? ' · ' + esc(n) : ''; })(((S[x.tema] || K[x.tema] || {}).undertemaer || {})[x.undertema]) + (x.rep ? ' · repetisjon' : '') + '</span><span>' + (q.nr + 1) + ' av ' + q.antall + '</span></div>' +
        '<div class="st-fram"><i style="width:' + (q.nr / q.antall * 100) + '%"></i></div>' + (q.ovelse ? ovOversiktHtml(q.ovelse, x.id) : '') +
        (q.ovelse && q.nr === 0 && q.ovelse.beskrivelse && sv == null ? '<div class="st-fb"><b>' + esc(q.ovelse.tittel) + '</b><p>' + esc(q.ovelse.beskrivelse) + '</p></div>' : '') +
        '<span class="st-mrk ' + x.vanskelighet + '">' + x.vanskelighet + '</span><p class="st-sporsmal">' + tx(x.tekst) + '</p>' +
        // Arbeidskrav med svarform «bilde»: ikke noe felt for tallsvar, bare bilde av utregningen (Bens beslutning 3. des. 2026).
        (bareBilde ? (a ? '<div class="st-alt ' + (q.kiGodkjent ? 'ok' : '') + '">Levert som bilde</div>' : '')
          : x.tall ? (a && apen ? '<div class="st-tallsvar"><input id="st-tallsvar" class="st-felt" inputmode="text" autocomplete="off" placeholder="Rett svaret, f.eks. 4.5 mC" value="' + esc(x.tallInn && x.tallInn !== '(se bildet)' ? x.tallInn : '') + '"><button type="button" class="st-btn" data-h="oppdaterTall">Oppdater</button></div>' +
              (x.tallMelding ? '<div class="st-fb st-tallmelding"><b>Sjekk svaret</b><p>' + esc(x.tallMelding) + '</p></div>' : '')
          : a ? '<div class="st-alt ' + (x.alt[sv].type === 'riktig' || q.kiGodkjent ? 'ok' : x.alt[sv].bilde ? '' : 'nei') + '">Ditt svar: ' + esc(x.tallInn || '') + '</div>' + (x.alt[sv].type === 'riktig' || skjul ? '' : '<div class="st-alt ok">Riktig svar: ' + tx(x.riktig) + '</div>') + (x.tallMelding ? '<p class="st-sm">' + esc(x.tallMelding) + '</p>' : '')
            : '<div class="st-tallsvar"><input id="st-tallsvar" class="st-felt" inputmode="text" autocomplete="off" placeholder="Svaret ditt med enhet, f.eks. 4.5 mC" value="' + esc(x.tallInn || '') + '"><button type="button" class="st-btn" data-h="tallSvar">Svar</button></div>' +
              (x.tallMelding ? '<div class="st-fb st-tallmelding"><b>Sjekk svaret</b><p>' + esc(x.tallMelding) + '</p></div>' : '') +
              '<p class="st-sm">Desimaltegn: punktum eller komma. Tierpotens: 2.1e-3 eller 2.1*10^-3. Prefikser som m, µ (u), k og M går fint.</p>')
          : x.alt.map(function (o, i) { var c = ''; if (a) { if (o.type === 'riktig' && !skjul) c = 'ok'; else if (i === sv) c = 'nei'; } return '<button type="button" class="st-alt ' + c + '"' + (a && !apen ? ' disabled' : '') + ' data-h="' + (a ? 'oppdaterValg' : 'svar') + '" data-i="' + i + '">' + tx(o.svar) + '</button>'; }).join('')) +
        // Levere utregningen er likestilt med å skrive inn svaret: ett trykk, og bildet vurderes med en gang.
        (!a ? '<p class="st-lever"><label class="st-btn">' + ikon('kamera', 18) + ' Lever utregningen (bilde)<input type="file" accept="image/*" capture="environment" id="st-lever" hidden></label>' +
          '<span class="st-sm"> ' + (bareBilde ? 'Løs oppgaven på papir, sett to streker under svaret, og ta bilde.' : 'Svaret med to streker under. Du trenger ikke skrive det inn.') + '</span></p>' : '') +
        // Bilde til Dashman tas inne i Dashman-samtalen (kameraknappen der), ikke med egen knapp her.
        '<p class="st-dmhjelp">' +
        (!a && !x.rep ? '<button type="button" class="st-btn g liten" data-h="hoppOver" title="Gå videre uten å svare. Spørsmålet kommer igjen til slutt.">Hopp over →</button> ' : '') +
        (appModus() || !a ? '<button type="button" class="st-btn g liten st-dmknapp" data-h="quizDashman"><img class="st-dmknapp-ikon" src="' + DMBILDER + 'ikon.webp" alt=""> ' + (a ? 'Snakk med Dashman om dette' : 'Spør Dashman om hjelp') + '</button>' : '') + '</p>' +
        (!a && q.bilde ? '<img class="st-forhand" alt="Utregningen din" src="' + q.bilde + '"><p class="st-sm">Dashman ser på utregningen og gir hint uten å si svaret. Bildet blir med når du har valgt svar.' +
          ' Står svaret med to streker under, kan du også levere bildet som svar.</p><p><button type="button" class="st-btn" data-h="leverBilde">Lever dette bildet som svar</button></p>' : '') + fb;
    },
    resultat: function () {
      var q = T.q, r = q.res, c = function (t) { return r.filter(function (x) { return x === t; }).length; };
      var ov = q.ovelse, kravN = ov ? Math.min(ov.krav, q.hoved) : 0, ok = ov && q.hovedRes.filter(function (x) { return x === 'riktig'; }).length >= kravN;
      if (ov && ok && ov.frist && Date.now() > Date.parse(ov.frist)) ok = false;
      return '<h2 class="st-h1">Quizzen er ferdig</h2><p class="st-hand">' + c('riktig') + ' av ' + r.length + ' riktige</p>' +
        (ov ? '<h3>Oppgavene</h3>' + ovOversiktHtml(ov) + '<ol class="st-ovliste">' + ovStatus(ov).map(function (x) { return '<li class="' + x.status + '"><span class="st-ovprikk ' + x.status + '"></span> ' + txLinje(String(x.tekst || '').replace(/\{\{[^}]*\}\}/g, '…').slice(0, 140)) + ' <span class="st-sm">' + STATUSNAVN[x.status] + '</span></li>'; }).join('') + '</ol>' : '') +
        (q.kanskje ? '<div class="st-fb kanskje"><b>' + q.kanskje + ' av dem er «kanskje»</b><p class="st-sm">Dashman var i tvil om utregningen. De teller som riktige, men faglæreren kan se på dem.</p></div>' : '') +
        (ov ? '<div class="st-fb ' + (ok ? '' : 'n') + '"><b>' + esc(ov.tittel) + ': ' + (ok ? 'Godkjent ✓' : 'Ikke godkjent') + '</b><p>' +
          (ok ? 'Bra jobbet! Øvingen er registrert som godkjent.' : 'Du trenger minst ' + kravN + ' av ' + q.hoved + ' riktige' + (ov.frist && Date.now() > Date.parse(ov.frist) ? ', og fristen har gått ut.' : '. Les på temaet og prøv igjen.')) + '</p></div>' : '') +
        '<div class="st-kort"><div class="st-rad"><span>Riktig</span><b>' + c('riktig') + '</b></div><div class="st-rad"><span>Riktig tanke, regnefeil</span><b>' + c('regnefeil') + '</b></div><div class="st-rad"><span>Må jobbes mer med</span><b>' + c('begrep') + '</b></div></div>' +
        '<p>Neste gang starter du på nivå <b>' + NIV[niva(q.tema)] + '</b>.</p><h3>Hvor vanskelig var dette temaet?</h3>' + skala(q.tema) +
        '<p class="st-sm">Faglæreren din ser bare samletall for kurset, og bare når minst 5 har svart.</p>' +
        '<p style="margin-top:1rem"><button type="button" class="st-btn" data-h="ga" data-v="profil">Se kunnskapsprofilen</button> <button type="button" class="st-btn g" data-h="ga" data-v="hjem">Til løypa</button></p>';
    },
    profil: function () {
      var bl = valgt().map(function (t) {
        var l = mineSvar(t), s = skar(l);
        if (!s) return '<div class="st-kort"><b>' + esc(tittel(t)) + '</b><p class="st-sm">Ingen svar ennå.</p></div>';
        var u = S[t].undertemaer;
        return '<div class="st-kort"><b>' + esc(tittel(t)) + '</b><span class="st-sm"> · ' + s.n + ' svar' + (s.ki ? ', ' + s.ki + ' vurdert av KI' : '') + '</span>' + trekant(s) +
          Object.keys(u).map(function (id) { var d = skar(l.filter(function (x) { return x.undertema === id; })); return d ? '<details><summary class="st-sm">' + esc(u[id]) + ' (' + d.n + ' svar)</summary>' + trekant(d, false) + '</details>' : ''; }).join('') + '</div>';
      }).join('') || '<p class="st-ind">Velg temaer på løypa først.</p>';
      var kr = T.kiRad, radDel = kr && kr.rad
        ? '<p class="st-sm">Personlige råd fra KI' + (kr.rad.bra ? ': ' + txLinje(kr.rad.bra) : '') + '</p>' + radKort(fraKi(kr.rad))
        : regelRad() + (!profilRader().length ? '' : kr && kr.venter ? '<p class="st-ind">KI lager rådene dine …</p>'
          : (kr && kr.feil ? '<p class="st-feil">' + esc(kr.feil) + '</p>' : '') + '<p><button type="button" class="st-btn g" data-h="rad">Få personlige råd fra KI</button></p>');
      return '<h2 class="st-h1">Kunnskapsprofil</h2><p class="st-sm"><b>Forståelse</b> er viktigst. <b>Presisjon</b> viser om du regner riktig når tanken er riktig. <b>Hurtighet</b> er minst viktig, men kan gi deg bedre tid på eksamen.</p>' +
        bl + eksamenAnslagHtml() + '<h2>Slik forbereder du deg til eksamen</h2>' + radDel;
    },
    kurs: function () {
      var o = '<h2 class="st-h1">Kurs</h2>';
      if (erLarer() && !T.eksempel) {
        var synlige = T.mine.filter(function (c) { return !(c.ramme || {}).fiktivFra; });   // fiktive klasser åpnes fra kurset sitt
        o += '<h3>Kursene du underviser</h3>' + (synlige.length ? '<div class="st-tabell-ramme"><table class="st-tabell"><thead><tr><th>Kurs</th><th>Kode</th><th>Studenter</th><th>Temaer</th><th></th></tr></thead><tbody>' +
          synlige.map(function (c) {
            return '<tr class="st-klikk" data-h="apneKurs" data-id="' + c.id + '" tabindex="0"><td><b>' + esc(c.navn) + '</b>' + (c.eier === bruker.id ? '' : ' <span class="st-sm">(' + rollenavn(minKursrolle(c)).toLowerCase() + ')</span>') + (c.status === 'pabegynt' ? ' <span class="st-pabegynt">(påbegynt)</span>' : '') + (c.krev_innsyn ? '' : '<br><span class="st-sm">bare samletall</span>') + '</td><td class="st-kode">' + esc(c.kode) + '</td><td>' + (c.antall == null ? '–' : c.antall) + '</td><td>' + (c.temaer || []).length + '</td><td><a class="st-btn g liten" href="index.html#undervis-' + encodeURIComponent(c.id) + '" target="_blank" rel="noopener" data-h="ingen" title="Tidslinjen med plan for dagen og slides for hver samling">🎓 Undervisningsmodus</a> <button type="button" class="st-btn g liten" data-h="qr" data-id="' + c.id + '" title="QR-kode studentene skanner for å bli med i kurset">📱 QR</button></td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="st-ind">Du har ingen kurs ennå.</p>');
        if (erUnderviser()) o += '<details class="st-kort"' + (T.mine.length ? '' : ' open') + '><summary><b>Lag nytt kurs</b></summary>' +
          '<label class="st-sm" for="st-kursnavn">Navn på kurset</label><input id="st-kursnavn" maxlength="120">' +
          '<label class="st-valg"><input type="checkbox" id="st-kurskrev"> Krev innsyn i studentenes kunnskapsprofil (studentene må godta ved påmelding). Kan ikke endres senere.</label>' +
          '<button type="button" class="st-btn" data-h="lagKurs">Lag kurs</button></details>';
        o += '<div class="st-kort"><b>QR-kode til appen</b><p class="st-sm">Vis den på skjermen, så kan studentene åpne og installere studieappen. Hvert kurs har også sin egen QR-kode (📱 QR i tabellen), som melder studentene rett på kurset.</p><button type="button" class="st-btn g liten" data-h="qr">📱 Vis QR-kode til appen</button></div>';
        o += '<div class="st-kort"><b>Eksempelmodus</b><p class="st-sm">Se studieappen som en fiktiv student med ferdige svar. Ingenting lagres.</p><a class="st-btn g liten" href="#eksempel" data-h="eksempel">Åpne eksempelmodus</a></div>';
        o += '<h3>Kurs du er med i som student</h3>';
      } else o += '<h3>Kurs du er med i</h3>';
      o += T.deltar.length ? T.deltar.map(function (d) {
        var c = d.kursinfo || {}, tm = c.temaer || [];
        var folger = tm.length && tm.every(function (x) { return (T.inn.valgt || []).indexOf(x) >= 0; });
        return '<div class="st-kort"><div class="st-rad"><b>' + esc(c.navn) + '</b><button type="button" class="st-btn g liten" data-h="meldAv" data-id="' + d.kurs + '">Meld av</button></div>' +
          (c.beskrivelse ? '<p>' + esc(c.beskrivelse) + '</p>' : '') + '<span class="st-sm">' +
          (d.samtykke_innsyn ? 'Faglærer ser kunnskapsprofilen din. Meld deg av for å trekke samtykket.' : 'Faglærer ser bare samletall for kurset.') + '</span>' +
          (tm.length && !folger ? '<p><button type="button" class="st-btn liten" data-h="brukLoype" data-id="' + d.kurs + '">Bruk kursets løype (' + tm.length + ' temaer)</button></p>' : '') +
          larerteamLinje(d.kurs) + oppmoteMittHtml(d.kurs) + ovelseListe(d.kurs) + studentFagTillegg(d) + '</div>';
      }).join('') : '<p class="st-ind">Du er ikke med i noe kurs.</p>';
      // Åpne kurs og ferdige løyper vises ikke lenger (Bens beslutning 18. nov. 2026): man melder seg på med koden fra faglæreren.
      o += '<h3 id="st-apne-kurs">Meld deg på et kurs</h3>';
      o += '<div class="st-kort"><label class="st-sm" for="st-kode">Meld deg på med koden fra faglæreren</label><div class="st-rad"><input id="st-kode" maxlength="12" placeholder="F.eks. K7Q2MX" autocomplete="off"><button type="button" class="st-btn" data-h="finnKurs">Finn kurs</button></div></div>';
      if (!erUnderviser() && !T.eksempel) o += '<p class="st-sm">Underviser? Be administratoren om en underviserkode, og legg den inn på <a href="../konto/index.html">Min side</a>.</p>';
      return o;
    },
    // Delta på undervisning: studenten sender spørsmål, ønsker og tempo-signaler mens underviseren har åpnet for det.
    delta: function () {
      var d = T.deltar.find(function (x) { return x.kurs === T.deltaId; }), c = d && d.kursinfo;
      if (!c) return '<p class="st-ind">Fant ikke kurset.</p>';
      var apen = erLive(c), dt = T.delta || {}, mine = (dt.mine || []).slice().reverse();
      var raske = [['saktere', '🐢 Gå litt saktere'], ['eksempel', '💡 Vis et eksempel til'], ['forstar_ikke', '😕 Jeg forstår ikke dette'], ['forstar', '👍 Jeg henger med']];
      var o = '<p><a href="#" data-h="ga" data-v="kurs">← Kursene dine</a></p><h2 class="st-h1">🙋 ' + esc(c.navn) + '</h2>';
      if (!apen) return o + '<div class="st-kort"><p>Undervisningen er ikke åpen for innspill nå. Knappen «Delta på undervisning» dukker opp når underviseren åpner for det.</p></div>' + deltaMineHtml(mine);
      o += '<p class="st-sm">Underviseren ser innspillene dine uten navn, og bruker dem til å vite hva hen bør ta opp. Åpent til kl. ' + klokke(c.undervises_til) + '.</p>';
      o += '<div class="st-kort"><b>Raske signaler</b><div class="st-delta-raske">' + raske.map(function (x) { return '<button type="button" class="st-btn g" data-h="deltaSend" data-type="' + x[0] + '"' + (dt.sendt && dt.sendt[x[0]] && Date.now() - dt.sendt[x[0]] < 120000 ? ' disabled title="Sendt nettopp"' : '') + '>' + x[1] + '</button>'; }).join('') + '</div></div>';
      o += '<div class="st-kort"><label for="st-delta-tekst"><b>Spørsmål eller ønske til underviseren</b></label>' +
        '<div class="st-piller" role="radiogroup" aria-label="Type">' + [['sporsmal', 'Spørsmål'], ['onske', 'Ønske']].map(function (x) { return '<label class="st-valg st-pille"><input type="radio" name="st-delta-type" value="' + x[0] + '"' + ((dt.type || 'sporsmal') === x[0] ? ' checked' : '') + '> ' + x[1] + '</label>'; }).join('') + '</div>' +
        '<textarea id="st-delta-tekst" class="st-felt" rows="3" maxlength="500" placeholder="F.eks. «Hvorfor er strømmen lik overalt i en seriekobling?» eller «Kan du regne et eksempel med to batterier?»"></textarea>' +
        '<p><button type="button" class="st-btn" data-h="deltaSend" data-type="tekst"' + (dt.sender ? ' disabled' : '') + '>Send</button></p></div>';
      return o + deltaMineHtml(mine);
    },
    pamelding: function () {
      var c = T.kurs;
      return '<button type="button" class="st-tilbake" data-h="ga" data-v="kurs">← Kurs</button><h2 class="st-h1">Meld deg på ' + esc(c.navn) + '</h2>' +
        (c.krev_innsyn ? '<div class="st-fb r"><b>Faglærer krever innsyn</b><p>I dette kurset ser faglærer kunnskapsprofilen din: svarene dine og forståelse, presisjon og hurtighet for hvert tema og undertema. Du må godta dette for å melde deg på. Du kan trekke samtykket når som helst ved å melde deg av.</p></div>'
          : '<p>Faglærer ser bare samletall for kurset, aldri profilen din.</p>') +
        '<p class="st-sm">Har kurset obligatoriske øvinger, ser faglærer om du har fått dem godkjent.</p>' +
        '<p style="margin-top:1rem"><button type="button" class="st-btn" data-h="meldPa">' + (c.krev_innsyn ? 'Godta og meld på' : 'Meld på') + '</button> <button type="button" class="st-btn g" data-h="ga" data-v="kurs">Avbryt</button></p>';
    },
    fag: function () {
      var f = T.fag, c = f.c;
      var fra = (c.ramme || {}).fiktivFra, ekte = fra && T.mine.find(function (x) { return x.id === fra; });
      var kopi = !fra && T.rolle === 'admin' && T.mine.find(function (x) { return (x.ramme || {}).fiktivFra === c.id; });
      var o = (fra ? fiktivBanner(c, ekte) : '<button type="button" class="st-tilbake" data-h="ga" data-v="kurs">← Kursene dine</button>') + '<h2 class="st-h1">' + esc(c.navn) + (c.status === 'pabegynt' ? ' <span class="st-pabegynt">(påbegynt)</span>' : '') + '</h2>' +
        '<div class="st-rad" style="flex-wrap:wrap"><p class="st-sm" style="margin:0">Kode til studentene: <b class="st-kode">' + esc(c.kode) + '</b> · ' + (c.krev_innsyn ? 'innsyn i studentenes profil' : 'bare samletall') + '</p>' +
        '<span><button type="button" class="st-btn liten" data-h="qr" data-id="' + c.id + '">📱 QR-kode</button> <a class="st-btn liten" href="index.html#undervis-' + encodeURIComponent(c.id) + '" target="_blank" rel="noopener" data-h="ingen">🎓 Undervisningsmodus</a> <button type="button" class="st-btn g liten" data-h="studentvisning" data-id="' + c.id + '">Se kurset som student</button>' +
          (T.rolle === 'admin' && !fra ? ' <button type="button" class="st-btn g liten" data-h="' + (kopi ? 'apneKurs' : 'fiktivKlasse') + '" data-id="' + (kopi ? kopi.id : c.id) + '" title="Ti robot-elever som tester kurset og appen">🤖 Fiktiv klasse</button>' : '') + '</span></div>' +
        '<nav class="st-underfaner">' + [['design', 'Utforming'], ['ovinger', 'Arbeidskrav'], ['oppmote', 'Oppmøte'], ['studenter', 'Studenter'], ['statistikk', 'Statistikk'], ['team', 'Lærerteam']].filter(function (x) {
          if (!kanRedigereKurs(c) && (x[0] === 'design' || x[0] === 'ovinger')) return false;   // hjelpelærer: ikke opplegget
          return x[0] !== 'ovinger' || f.u.elementer.arbeidskrav; }).map(function (x) {
          return '<button type="button" aria-selected="' + (f.fane === x[0]) + '" data-h="fagFane" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</nav>';
      if (f.fane === 'team') return o + teamHtml(c, f);
      if (f.fane === 'design' && kanRedigereKurs(c)) return o + byggerHtml();
      if (f.laster) return o + '<p class="st-ind">Laster …</p>';
      if (f.feil) return o + '<p class="st-feil">' + esc(f.feil) + '</p>';
      if (f.fane === 'oppmote') return o + oppmoteHtml();
      if (f.fane === 'ovinger') {
        var ol = (T.ovelser || []).filter(function (x) { return x.kurs === c.id; });
        o += '<h3>Arbeidskrav</h3>' + (ol.length ? ol.map(function (x) {

          return '<div class="st-kort"><div class="st-rad"><b>' + esc(x.tittel) + '</b><span><button type="button" class="st-btn g liten" data-h="redigerKrav" data-id="' + x.id + '">Rediger</button> ' +
            '<button type="button" class="st-btn g liten" data-h="slettOvelse" data-id="' + x.id + '">' + (T.slettOv === x.id ? 'Bekreft sletting' : 'Slett') + '</button></span></div>' +
            '<span class="st-sm">' + esc(dekkerTekst(x)) + ' · ' + (x.kilde === 'egne' ? x.antall + ' egne spørsmål' : 'spørsmålsbanken') + ' · minst ' + x.krav + ' av ' + x.antall + ' riktige' +
            (SVARFORM_KORT[x.svarform] ? ' · krever ' + SVARFORM_KORT[x.svarform] : '') + (x.frist ? ' · frist ' + dato(x.frist) : ' · ingen frist') + '</span></div>';
        }).join('') : '<p class="st-ind">Ingen arbeidskrav ennå.</p>') +
          (f.ov ? kravRedigerer() : '<p><button type="button" class="st-btn" data-h="nyttKrav">+ Nytt arbeidskrav</button></p>');
        if (!ol.length) return o;
        var g = f.godkjenning || [], studenter = [];
        g.forEach(function (x) { if (!studenter.some(function (y) { return y.id === x.student; })) studenter.push({ id: x.student, epost: x.epost, navn: x.navn }); });
        studenter.sort(function (a, b) { return studentNavn(a).localeCompare(studentNavn(b), 'nb'); });
        o += '<h3>Godkjenning</h3>';
        if (!studenter.length) return o + '<p class="st-ind">Ingen påmeldte ennå.</p>';
        var finn = function (sid, oid) { return g.find(function (x) { return x.student === sid && x.ovelse === oid; }) || {}; };
        return o + '<p><button type="button" class="st-btn g liten" data-h="excel">Last ned Excel-ark</button></p><div class="st-tabell-ramme"><table class="st-tabell"><thead><tr><th>Student</th>' +
          ol.map(function (x) { return '<th>' + esc(x.tittel) + '</th>'; }).join('') + '<th>Godkjent</th></tr></thead><tbody>' +
          studenter.map(function (st) {
            var n = ol.filter(function (x) { return finn(st.id, x.id).godkjent; }).length;
            return '<tr><td>' + esc(studentNavn(st)) + (st.navn ? '<br><span class="st-sm">' + esc(st.epost) + '</span>' : '') + '</td>' + ol.map(function (x) { var r = finn(st.id, x.id);
              return '<td><span class="st-status ' + (r.godkjent ? 'ok' : 'nei') + '">' + (r.godkjent ? '✓' : '–') + '</span>' + (r.forsok ? '<span class="st-sm"> ' + (r.beste == null ? '' : 'beste ' + r.beste) + '</span>' : '') + '</td>'; }).join('') +
              '<td><b>' + n + ' / ' + ol.length + '</b></td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      if (f.fane === 'studenter') {
        if (!c.krev_innsyn) return o + '<p class="st-ind">Dette kurset krever ikke innsyn, så du ser bare samletall under «Statistikk».</p>';
        var st = f.student;
        if (st) {
          o += '<button type="button" class="st-tilbake" data-h="lukkStudent">← Alle studenter</button><h3>' + esc(st.epost) + '</h3>';
          if (st.laster) return o + '<p class="st-ind">Laster …</p>';
          if (st.feil) return o + '<p class="st-feil">' + esc(st.feil) + '</p>';
          return o + studentProfil(st.svar, c.temaer);
        }
        if (!f.deltakere.length) return o + '<p class="st-ind">Ingen påmeldte ennå. Gi studentene koden <b class="st-kode">' + esc(c.kode) + '</b>.</p>';
        var sort = f.sorter || 'epost';
        var liste = f.deltakere.slice().sort(function (a, b) {
          if (sort === 'epost') return studentNavn(a).localeCompare(studentNavn(b), 'nb');
          var x = a[sort] == null ? 2 : +a[sort], y = b[sort] == null ? 2 : +b[sort];
          return sort === 'sist_aktiv' || sort === 'svar' ? (Date.parse(b[sort]) || +b[sort] || 0) - (Date.parse(a[sort]) || +a[sort] || 0) : x - y;
        });
        var th = function (k2, navn, kl) { return '<th><button type="button" class="st-sorter' + (sort === k2 ? ' pa' : '') + (kl ? ' st-ord ' + kl : '') + '" data-h="sorter" data-v="' + k2 + '">' + navn + '</button></th>'; };
        return o + '<p class="st-sm">' + f.deltakere.length + ' studenter har godtatt innsyn. Klikk på en student for å se hele profilen. Klikk på en overskrift for å sortere (svakest først).</p>' +
          '<div class="st-tabell-ramme"><table class="st-tabell"><thead><tr>' + th('epost', 'Student') + th('svar', 'Svar') + th('sist_aktiv', 'Sist aktiv') + '<th>Kunnskapsprofil<br><span class="st-sm">sorter: ' + ['forstaelse', 'presisjon', 'hurtighet'].map(function (k2, i) {
            var kl = 'fph'[i]; return '<button type="button" class="st-sorter' + (sort === k2 ? ' pa' : '') + ' st-ord ' + kl + '" data-h="sorter" data-v="' + k2 + '">' + ['Forståelse', 'Presisjon', 'Hurtighet'][i] + '</button>'; }).join(' · ') + '</span></th></tr></thead><tbody>' +
          liste.map(function (s) {
            return '<tr class="st-klikk" data-h="visStudent" data-id="' + s.student + '" data-epost="' + esc(studentNavn(s)) + '" tabindex="0"><td>' + esc(studentNavn(s)) + '<br><span class="st-sm">' + (s.navn ? esc(s.epost) + ' · ' : '') + 'påmeldt ' + dato(s.pameldt) + '</span></td><td>' + s.svar + '</td><td>' + dato(s.sist_aktiv) + '</td>' +
              '<td>' + trekantMini({ f: tal(s.forstaelse), p: tal(s.presisjon), h: tal(s.hurtighet) }) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      // statistikk
      var ov = f.oversikt.filter(function (r) { return r.nettsted === NETTSTED; });
      var rader = f.statistikk.filter(function (r) { return r.nettsted === NETTSTED; });
      var synlige = rader.filter(function (r) { return r.forstaelse != null; }).sort(function (a, b) { return a.forstaelse - b.forstaelse; });
      var skjult = rader.length - synlige.length;
      o += '<h3>Hva studentene sliter med</h3><p class="st-sm">Undertemaene med svakest forståelse først. Tall vises bare når minst 5 studenter har svart.</p>';
      o += synlige.length ? synlige.map(function (r) {
        var navn = S[r.tema] ? (S[r.tema].undertemaer[r.undertema] || r.undertema) : r.undertema;
        return '<div class="st-kort"><div class="st-rad"><b>' + esc(navn) + '</b><span class="st-sm">' + esc(tittel(r.tema)) + '</span></div>' + trekant({ f: tal(r.forstaelse), p: tal(r.presisjon), h: tal(r.hurtighet) }, false) +
          '<span class="st-sm">' + r.studenter + ' studenter, ' + r.svar + ' svar</span></div>';
      }).join('') : '<p class="st-ind">Ingen undertemaer har svar fra minst 5 studenter ennå.</p>';
      if (skjult) o += '<p class="st-sm">' + skjult + ' undertemaer har svar fra færre enn 5 studenter og vises ikke.</p>';
      o += '<h3>Hvor vanskelig synes studentene temaene er?</h3>';
      o += ov.length ? ov.map(function (r) {
        return '<div class="st-kort"><div class="st-rad"><span>' + esc(tittel(r.tema)) + '</span>' + (r.vurdering != null ? '<b>' + Number(r.vurdering).toFixed(1) + ' / 5</b>' : '<span class="st-sm">Under 5 svar</span>') + '</div>' +
          (r.vurdering != null ? '<div class="st-bar"><i class="v" style="width:' + (r.vurdering / 5 * 100) + '%"></i></div>' : '') + '<span class="st-sm">' + r.studenter_vurdering + ' anonyme vurderinger</span></div>';
      }).join('') : '<p class="st-ind">Ingen vurderinger ennå.</p>';
      return o;
    },
  };
  // «Få appen på telefonen»: installerbar nettapp. Android/Chrome gir en knapp; iPhone/iPad må bruke Del-menyen.
  // Kort veiledning: legg studieappen på hjemskjermen (Apple og Android, telefon og nettbrett). Brukes i appkortet og ved QR-koden.
  function hjemskjermHjelp(apen) {
    return '<details class="st-hjelp"' + (apen ? ' open' : '') + '><summary>Slik legger du appen på hjemskjermen</summary><div class="st-hjelp-grid">' +
      '<div><b> iPhone og iPad (Safari)</b><ol><li>Trykk <b>Del</b>-knappen (firkant med pil opp): nederst på iPhone, øverst på iPad.</li>' +
      '<li>Bla ned og velg <b>«Legg til på Hjem-skjerm»</b>.</li><li>Trykk <b>«Legg til»</b>.</li></ol>' +
      '<span class="st-sm">Bruker du Chrome på iPhone/iPad: Del-knappen i adressefeltet, så «Legg til på Hjem-skjerm».</span></div>' +
      '<div><b>Android, telefon og nettbrett (Chrome)</b><ol><li>Trykk menyen <b>⋮</b> øverst til høyre.</li>' +
      '<li>Velg <b>«Installer app»</b> eller <b>«Legg til på startskjermen»</b>.</li><li>Trykk <b>«Installer»</b>.</li></ol>' +
      '<span class="st-sm">Samsung Internett: menyen ☰, så «Legg til side på» → «Startskjerm».</span></div>' +
      '</div><p class="st-sm">Appen dukker opp som et ikon på hjemskjermen og åpnes i fullskjerm. Den er gratis og trenger ingen appbutikk.</p></details>';
  }
  // ---------------------------------------------------------------- push-varsler
  // Studenten slår på varsler: nettleseren gir et abonnement, som lagres i push_abonnement. KI-tjeneren sender varsler
  // om nye arbeidskrav, frister og beskjeder (hint-tjener/push.js). På iPhone/iPad virker det bare i appen på hjemskjermen.
  var VAPID = 'BF6VR9S7RsTBPzjxObu_ILs8B1ZYFnGeIWlYFu-fHeqGMm_xYFC-IZG1o3SBtihF3xDY8AnDlaAmFcvDRJV6xXY';
  function erIos() { var ua = navigator.userAgent || ''; return /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1); }
  function frittstaende() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  function pushMulig() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && (!erIos() || frittstaende()); }
  function b64tilBytes(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function slaPaVarsler() {
    if (!pushMulig()) return Promise.reject(new Error(erIos() ? 'På iPhone og iPad må appen ligge på hjemskjermen for å kunne gi varsler.' : 'Nettleseren din støtter ikke varsler.'));
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error('Du sa nei til varsler. Du kan slå dem på i innstillingene på telefonen.');
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (gml) { return gml || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64tilBytes(VAPID) }); });
    }).then(function (sub) {
      var j = sub.toJSON();
      return k.from('push_abonnement').upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, bruker: bruker.id }).then(sjekk);
    }).then(function () { T.inn.varsler = true; lagreInn(); return ki('/push-test', {}).catch(function () {}); });
  }
  function slaAvVarsler() {
    T.inn.varsler = false; lagreInn();
    if (!('serviceWorker' in navigator)) return Promise.resolve();
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      if (!sub) return;
      var e = sub.endpoint; return sub.unsubscribe().then(function () { return k.from('push_abonnement').delete().eq('endpoint', e); });
    }).catch(function () {});
  }
  // Kort på I dag: tilbud om varsler (når det går an og studenten ikke har svart ennå)
  function varselKort() {
    try { if (T.eksempel || !pushMulig() || Notification.permission !== 'default' || localStorage.getItem('fh-varsel-skjul')) return ''; } catch (e) { return ''; }
    return '<div class="st-kort st-appkort"><div class="st-rad"><b>🔔 Få varsel om nye arbeidskrav og frister</b><button type="button" class="st-lenke st-sm" data-h="skjulVarselKort">Ikke nå</button></div>' +
      '<p class="st-sm" style="margin:.2rem 0 .5rem">Du får beskjed når faglæreren legger ut et arbeidskrav, når en frist nærmer seg, og når det kommer en beskjed.</p>' +
      '<button type="button" class="st-btn liten" data-h="slaPaVarsler">Slå på varsler</button></div>';
  }
  function appKort() {
    var a = window.fhApp || {}, ua = navigator.userAgent || '';
    var ios = /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1), mobil = ios || /android|mobile/i.test(ua);
    try { if (a.installert || T.eksempel || localStorage.getItem('fh-app-skjul')) return ''; } catch (e) {}
    if (!a.kanInstallere && !mobil) return '';
    var hjelp = a.kanInstallere ? '<button type="button" class="st-btn liten" data-h="installer">Installer appen</button>'
      : ios ? '<span class="st-sm">I Safari: trykk <b>Del</b>-knappen (firkant med pil opp) og velg <b>«Legg til på Hjem-skjerm»</b>.</span>'
      : '<span class="st-sm">Åpne nettlesermenyen (⋮) og velg <b>«Installer app»</b> eller <b>«Legg til på startskjermen»</b>.</span>';
    return '<div class="st-kort st-appkort"><div class="st-rad"><b>📱 Få appen på telefonen</b><button type="button" class="st-lenke st-sm" data-h="skjulApp">Ikke nå</button></div>' +
      '<p class="st-sm" style="margin:.2rem 0 .5rem">Med appen åpner du løypa, quizene og kursene dine rett fra hjemskjermen, i fullskjerm.</p>' + hjelp + hjemskjermHjelp(false) + '</div>';
  }
  document.addEventListener('fh-app', function () { if (T.svar) tegn(); });
  // Beskjeder fra underviseren og fagets tidslinje for studenten.
  // ---------------------------------------------------------------- delta på undervisning (student) og «Fra salen» (underviser)
  var INNSPILL = { sporsmal: 'Spørsmål', onske: 'Ønske', saktere: '🐢 Gå saktere', eksempel: '💡 Et eksempel til', forstar: '👍 Henger med', forstar_ikke: '😕 Forstår ikke' };
  function erLive(c) { return !!(c && c.undervises_til && new Date(c.undervises_til) > new Date()); }
  function klokke(t) { return new Date(t).toLocaleTimeString('nb-NO', { hour: '2-digit', minute: '2-digit' }); }
  function idag() { var d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }
  function deltaBanner() {
    if (T.eksempel || !T.deltar) return '';
    return T.deltar.filter(function (d) { return erLive(d.kursinfo); }).map(function (d) {
      return '<div class="st-delta-banner"><span><b>' + esc(d.kursinfo.navn) + '</b> undervises nå.</span><button type="button" class="st-btn" data-h="delta" data-id="' + d.kurs + '">🙋 Delta på undervisning</button></div>';
    }).join('');
  }
  function deltaMineHtml(mine) {
    if (!mine.length) return '';
    return '<div class="st-kort"><b>Det du har sendt i dag</b><ul class="st-delta-mine">' + mine.map(function (x) {
      return '<li><span class="st-sm">' + klokke(x.laget) + '</span> ' + (x.tekst ? '<b>' + INNSPILL[x.type] + ':</b> ' + esc(x.tekst) : INNSPILL[x.type]) +
        ' <button type="button" class="st-lenkeknapp st-sm" data-h="deltaSlett" data-id="' + x.id + '" title="Trekk tilbake">Trekk tilbake</button></li>';
    }).join('') + '</ul></div>';
  }
  function deltaApne(id) {
    T.deltaId = id; T.delta = { mine: [], sendt: (T.delta && T.delta.sendt) || {} }; ga('delta');
    k.from('kurs_innspill').select('*').eq('kurs', id).gte('laget', idag()).order('laget').then(sjekk)
      .then(function (l) { T.delta.mine = l || []; if (T.vis === 'delta') tegn(); }, function () {});
  }
  function deltaSend(type) {
    var dt = T.delta, tekst = '';
    if (type === 'tekst') {
      var f = document.getElementById('st-delta-tekst'); tekst = (f && f.value || '').trim();
      var valgt = document.querySelector('input[name=st-delta-type]:checked'); type = valgt ? valgt.value : 'sporsmal'; dt.type = type;
      if (!tekst) return varsle('Skriv spørsmålet eller ønsket først.', true);
    }
    dt.sender = true;
    k.from('kurs_innspill').insert({ kurs: T.deltaId, type: type, tekst: tekst }).select('*').single().then(sjekk)
      .then(function (r) { dt.sender = false; dt.mine.push(r); if (!tekst) dt.sendt[type] = Date.now(); tegn(); varsle(tekst ? 'Sendt. Takk!' : 'Signalet er sendt.'); },
        function (e) { dt.sender = false; tegn(); varsle(/row-level|policy/i.test(feilmelding(e)) ? 'Undervisningen er ikke åpen for innspill nå (eller du har sendt veldig mange). ' : 'Fikk ikke sendt: ' + feilmelding(e), true); });
  }
  // Hent «undervises nå» for kursene studenten er med i, hvert halve minutt mens appen er åpen.
  // Synk mellom enheter: løser studenten arbeidskravet på mobilen mens fokusvisningen (eller appen) er åpen på Mac/PC,
  // hentes nye og oppdaterte svar (også KI-godkjenningen av bildet) hvert 12. sekund, og prikkene og statusen oppdateres.
  // Bare når siden er synlig og studenten er med i et kurs med arbeidskrav. Henter bare svar fra den siste timen.
  function synkSvar() {
    if (!k || !bruker || T.eksempel || document.hidden || !T.svar || !(T.ovelser || []).length || T.vis === 'undervis') return;
    if (T.q && (T.q.venter || T.q.sporLagre)) return;
    var fra = new Date(Date.now() - 3600000).toISOString();
    k.from('studie_svar').select('*').eq('eier', bruker.id).gte('opprettet', fra).order('opprettet').limit(500).then(sjekk).then(function (l) {
      var endret = false, ix = {};
      T.svar.forEach(function (s, i) { if (s.dbid) ix[s.dbid] = i; });
      (l || []).forEach(function (r) {
        var ny = fraRad(r), i = ix[r.id];
        if (i == null) {
          // Svar fra denne enheten som ennå ikke har fått id fra databasen, skal ikke legges inn to ganger.
          var lokal = T.svar.find(function (x) { return !x.dbid && x.id === r.sporsmal && Math.abs(Date.parse(x.dato) - Date.parse(r.opprettet)) < 120000; });
          if (lokal) { lokal.dbid = r.id; return; }
          T.svar.push(ny); endret = true;
        }
        else if (r.ki && JSON.stringify(T.svar[i].ki || null) !== JSON.stringify(r.ki)) { T.svar[i].ki = r.ki; endret = true; }
      });
      if (!endret) return;
      T.svar.sort(function (a, b) { return String(a.dato || '').localeCompare(String(b.dato || '')); });
      var skriver = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (T.vis === 'quiz' && T.q) {
        // Midt i en quiz: bare prikkene oppdateres, så det man holder på med ikke forsvinner.
        var ov = document.querySelector('.st-ovoversikt'); if (ov && T.q.ovelse) ov.outerHTML = ovOversiktHtml(T.q.ovelse, T.q.na && T.q.na.id);
      } else if (!skriver) tegn();
    }, function () {});
  }
  setInterval(synkSvar, 12000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) synkSvar(); });
  function sjekkLive() {
    if (!k || !T.deltar || !T.deltar.length || T.eksempel || document.hidden || T.vis === 'undervis') return;
    var ids = T.deltar.map(function (d) { return d.kurs; });
    k.from('kurs').select('id, undervises_til').in('id', ids).then(sjekk).then(function (l) {
      var endret = false;
      (l || []).forEach(function (x) { var d = T.deltar.find(function (y) { return y.kurs === x.id; }); if (d && d.kursinfo && erLive(d.kursinfo) !== erLive(x)) endret = true; if (d && d.kursinfo) d.kursinfo.undervises_til = x.undervises_til; });
      var skriver = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
      if (endret && !skriver && T.vis !== 'quiz') tegn();
    }, function () {});
  }
  setInterval(sjekkLive, 30000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) sjekkLive(); });

  // Spørsmål fra banken, eller fra et arbeidskrav (id «ov-<8 tegn av øvingens id>-<nr>», se startOvelse).
  function finnSporsmal(id) {
    var q = Q.find(function (y) { return y.id === id; }); if (q) return q;
    var m = /^ov-([0-9a-f-]{8})-(\d+)$/.exec(String(id || '')); if (!m) return null;
    var o = (T.ovelser || []).find(function (x) { return String(x.id).slice(0, 8) === m[1]; }), x = o && (o.sporsmal || [])[+m[2]];
    return x ? { id: id, tekst: x.tekst, riktig: x.riktig || (x.svar ? x.svar + (x.enhet ? ' ' + x.enhet : '') : '') } : null;
  }
  // Underviseren: panelet «Fra salen» i undervisningsmodus.
  function salenUker() {
    var v = T.uv, l = samlingListe(v.u), x = l.find(function (y) { return y.nokkel === v.valgt; });
    return x ? x.w.undertemaer : [];
  }
  function salenHent() {
    var v = T.uv; if (!v || !v.salen) return;
    var sa = v.sa = v.sa || {};
    k.rpc('kurs_innspill_liste', { k: v.c.id, siden: idag() }).then(sjekk)
      .then(function (l) { sa.innspill = l || []; sa.feil = ''; salenTegn(); }, function (e) { sa.feil = feilmelding(e); salenTegn(); });
    var deler = salenUker();
    if (deler.join() !== sa.deler || !sa.innsikt || Date.now() - (sa.innsiktTid || 0) > 120000) {
      sa.deler = deler.join(); sa.innsiktTid = Date.now();
      k.rpc('kurs_innsikt', { k: v.c.id, deler: deler, siden: new Date(Date.now() - 28 * 864e5).toISOString() }).then(sjekk)
        .then(function (l) { sa.innsikt = (l || []).map(function (r) { var q = finnSporsmal(r.sporsmal); return Object.assign({ q: q, andel: r.svar ? r.riktige / r.svar : 1 }, r); }).sort(function (a, b) { return a.andel - b.andel; }); salenTegn(); }, function () { sa.innsikt = []; salenTegn(); });
    }
  }
  function salenHtml() {
    var v = T.uv, c = v.c, sa = v.sa || {}, live = erLive(c), l = sa.innspill || [], ti = Date.now() - 10 * 60000;
    var sig = {}; l.forEach(function (x) { if (!x.tekst && new Date(x.laget) > ti) sig[x.type] = (sig[x.type] || 0) + 1; });
    var tekster = l.filter(function (x) { return x.tekst; }).slice().reverse();
    var o = '<div class="uv-salenhode"><b>🙋 Fra salen</b>' + (live ? '<span class="st-sm">🟢 Åpen til kl. ' + klokke(c.undervises_til) + '</span><button type="button" class="st-btn g liten" data-h="salenLive" data-pa="0">Stopp</button>'
      : '<button type="button" class="st-btn liten" data-h="salenLive" data-pa="1" title="Studentene i kurset får knappen «Delta på undervisning» i appen (i 2 timer)">▶ Åpne for innspill</button>') + '</div>';
    if (sa.feil) o += '<p class="st-feil st-sm">' + esc(sa.feil) + (/function|does not exist|schema cache/i.test(sa.feil) ? ' (SQL-en for «Delta på undervisning» er ikke kjørt i Supabase ennå.)' : '') + '</p>';
    o += '<div class="uv-signaler" title="Siste 10 minutter">' + ['saktere', 'eksempel', 'forstar_ikke', 'forstar'].map(function (t) { return '<span class="uv-signal' + (sig[t] ? ' har' : '') + '">' + INNSPILL[t] + ' <b>' + (sig[t] || 0) + '</b></span>'; }).join('') + '</div>';
    o += '<div class="uv-innspill">' + (tekster.length ? tekster.slice(0, 40).map(function (x) {
      return '<div class="uv-inn' + (x.besvart ? ' besvart' : '') + '"><span class="st-sm">' + klokke(x.laget) + ' · ' + INNSPILL[x.type] + '</span><div>' + esc(x.tekst) + '</div><button type="button" class="st-lenkeknapp st-sm" data-h="salenBesvart" data-id="' + x.id + '">' + (x.besvart ? '↺ Ikke besvart' : '✓ Tatt opp') + '</button></div>';
    }).join('') : '<p class="st-sm">' + (live ? 'Ingen spørsmål ennå. Vis gjerne QR-koden, så studentene kommer inn.' : 'Åpne for innspill, så kan studentene sende spørsmål og ønsker.') + '</p>') + '</div>';
    o += '<p><button type="button" class="st-btn liten" data-h="salenKi"' + (sa.kiLaster ? ' disabled' : '') + '>' + (sa.kiLaster ? 'KI tenker …' : '🤖 Hva bør jeg ta tak i?') + '</button></p>';
    if (sa.ki) o += '<div class="uv-salenki">' + (sa.ki.oppsummering ? '<p>' + txLinje(sa.ki.oppsummering) + '</p>' : '') + '<ol>' + sa.ki.punkter.map(function (p) {
      return '<li><b>' + txLinje(p.tittel) + '</b>' + (p.antall ? ' <span class="st-sm">(' + p.antall + ')</span>' : '') + '<div class="st-sm">' + txLinje(p.hvorfor) + '</div>' + (p.grep ? '<div class="uv-grep">→ ' + txLinje(p.grep) + '</div>' : '') + '</li>';
    }).join('') + '</ol></div>';
    var ins = (sa.innsikt || []).slice(0, 6);
    o += '<div class="uv-innsikt"><b class="st-sm">Ukas temaer: hva er vanskelig?</b>' + (sa.innsikt == null ? '<p class="st-sm">Laster …</p>' : ins.length ? ins.map(function (r) {
      var f = (r.feilsvar || [])[0];
      return '<div class="uv-ins"><div class="uv-insbar"><span style="width:' + Math.round(r.andel * 100) + '%"></span></div><span class="st-sm">' + Math.round(r.andel * 100) + ' % riktig · ' + r.studenter + ' studenter' + (r.begrep ? ' · ' + r.begrep + ' begrepsfeil' : '') + '</span>' +
        '<div>' + (r.q ? txLinje(r.q.tekst) : esc(r.sporsmal)) + '</div>' + (f && f.svar ? '<div class="st-sm">Vanligste feilsvar: <b>' + txLinje(String(f.svar)) + '</b> (' + f.antall + ')' + (r.q ? ' · riktig: ' + txLinje(r.q.riktig) : '') + '</div>' : '') + '</div>';
    }).join('') : '<p class="st-sm">Ingen spørsmål i ukas temaer har svar fra minst 3 studenter ennå.</p>') + '</div>';
    if (!(v.pop && !v.pop.closed)) o += '<p class="st-sm">Tips: med «🖥 To skjermer» ser bare du dette panelet.</p>';
    return o;
  }
  function salenTegn() { var e = document.getElementById('uv-salen'); if (e && T.uv && T.uv.salen) e.innerHTML = salenHtml(); }
  function salenKi() {
    var v = T.uv, sa = v.sa || {}; sa.kiLaster = true; salenTegn();
    var tm = salenUker().map(function (id) { return utNavnKort(id); }).join(', ');
    ki('/salen', { kurs: v.c.navn, temaer: tm, innspill: (sa.innspill || []).map(function (x) { return { type: x.type, tekst: x.tekst, besvart: x.besvart }; }),
      innsikt: (sa.innsikt || []).slice(0, 15).map(function (r) { return { tekst: r.q ? r.q.tekst : r.sporsmal, riktig: r.q ? r.q.riktig : '', svar: r.svar, riktige: r.riktige, studenter: r.studenter, begrep: r.begrep, feilsvar: r.feilsvar, tilbakemeldinger: r.tilbakemeldinger }; }) }, 120)
      .then(function (d) { sa.ki = { oppsummering: d.oppsummering || '', punkter: d.punkter || [] }; }, function (e) { varsle(feilmelding(e), true); })
      .then(function () { sa.kiLaster = false; salenTegn(); });
  }
  setInterval(function () { if (T.vis === 'undervis' && T.uv && T.uv.salen && !document.hidden) salenHent(); }, 15000);

  function studentFagTillegg(d) {
    var c = d.kursinfo || {}, mods = c.moduler || [], o = '';
    var besk = []; mods.forEach(function (m) { alleBeskjeder(m).forEach(function (b) { besk.push({ m: m, b: b }); }); });
    besk.sort(function (x, y) { return (y.b.tid || '').localeCompare(x.b.tid || ''); });
    if (besk.length) o += '<p class="st-sm" style="margin-top:.6rem"><b>Beskjeder fra faglæreren</b></p>' + besk.map(function (x) { return '<div class="st-tl-beskjed">📣 ' + (x.b.tid ? '<span class="st-sm">' + dato(x.b.tid) + ' · </span>' : '') + '<b>' + esc(x.m.navn) + ':</b> ' + esc(x.b.tekst) + '</div>'; }).join('');
    if (mods.length && (c.elementer || {}).tidslinje !== false) {
      var apen = T.tid && T.tid[d.kurs];
      o += '<p><a class="st-btn liten" href="fokus.html#' + encodeURIComponent(d.kurs) + '">▶ Fokusmodus</a> <button type="button" class="st-btn g liten" data-h="tidStudent" data-id="' + d.kurs + '">' + (apen ? 'Skjul tidslinjen' : 'Se tidslinjen for kurset') + '</button></p>';
      if (apen) o += tidslinjeHtml(mods, c.ramme || {}, (T.ovelser || []).filter(function (x) { return x.kurs === d.kurs; }), null, Object.assign({}, STD_ELEM, c.elementer || {}));
    }
    return o;
  }
  // Studentens eget oppmøte i kurset (bare når det har vært økter med oppmøte).
  function oppmoteMittHtml(kursId) {
    T.opmMitt = T.opmMitt || {};
    var m = T.opmMitt[kursId];
    if (m === undefined) { T.opmMitt[kursId] = null; k.rpc('oppmote_mitt', { k: kursId }).then(function (r) { if (!r.error && r.data && r.data.okter) { T.opmMitt[kursId] = r.data; tegn(); } }); return ''; }
    if (!m) return '';
    var a = m.sjekker ? m.bestatt / m.sjekker : null;
    return '<p class="st-sm" style="margin-top:.6rem"><b>Oppmøte:</b> ' + (a == null ? 'ingen sjekker ennå' : m.bestatt + ' av ' + m.sjekker + ' stikkprøver bestått (' + Math.round(a * 100) + ' %)') +
      ' · krav ' + Math.round(OPM_KRAV * 100) + ' %' + (a != null ? ' · <span class="st-status ' + (a >= OPM_KRAV ? 'ok">Oppfylt' : 'nei">Ikke oppfylt ennå') + '</span>' : '') + '</p>';
  }
  function ovelseListe(kursId) {
    var l = (T.ovelser || []).filter(function (o) { return o.kurs === kursId; });
    if (!l.length) return '';
    // Ryddig kort: tittel + status øverst, så hva øvingen dekker, prikkene, og til slutt fremdrift og knapp på én linje.
    return '<p class="st-sm" style="margin-top:.6rem"><b>Arbeidskrav</b></p>' + l.map(function (o) {
      var ok = godkjent(o), ute = o.frist && Date.now() > Date.parse(o.frist), egne = o.kilde === 'egne' && (o.sporsmal || []).length;
      var st = egne ? ovStatus(o) : null, nOk = st ? st.filter(function (x) { return x.status === 'ok' || x.status === 'kanskje'; }).length : 0;
      var nK = st ? st.filter(function (x) { return x.status === 'kanskje'; }).length : 0, begynt = st && st.some(function (x) { return x.status !== 'ingen'; });
      var fv = frivillig(o);
      if (st && !fv) ok = nOk >= Math.min(o.krav, st.length);
      var knapp = (fv ? !(st && nOk === st.length) : !ok) && !ute ? '<button type="button" class="st-btn liten" data-h="ovelse" data-id="' + o.id + '">' + (begynt ? 'Fortsett' : 'Start') + '</button>' : '';
      return '<div class="st-ovkort"><div class="st-ovtopp"><b>' + esc(o.tittel) + '</b><span class="st-status ' + (fv ? '' : ok ? 'ok' : 'nei') + '">' + (fv ? 'Frivillig' : ok ? '✓ Godkjent' : 'Ikke godkjent') + '</span></div>' +
        '<p class="st-sm">' + esc(dekkerTekst(o)) + (fv ? ' · ingen krav' : ' · minst ' + o.krav + ' av ' + o.antall + ' riktige') + (SVARFORM_KORT[o.svarform] ? ' · krever ' + SVARFORM_KORT[o.svarform] : '') + (o.frist ? ' · frist ' + dato(o.frist) : '') + '</p>' +
        (o.beskrivelse ? '<p class="st-sm">' + esc(o.beskrivelse) + '</p>' : '') +
        (st ? '<div class="st-ovprikker">' + st.map(function (x, i) { return '<span class="st-ovprikk ' + x.status + '" title="' + (i + 1) + ': ' + STATUSNAVN[x.status] + '">' + (i + 1) + '</span>'; }).join('') + '</div>' : '') +
        '<div class="st-ovbunn"><span class="st-sm">' + (st ? nOk + ' av ' + st.length + ' godkjent' + (nK ? ' (' + nK + ' kanskje)' : '') + (fv ? '' : ' · krav ' + Math.min(o.krav, st.length)) : '') +
        (!ok && ute ? (st ? ' · ' : '') + 'Fristen har gått ut.' : '') + '</span>' + knapp + '</div></div>';
    }).join('');
  }
  function temavalg() {
    var v = valgt(), gr = {}, rek = [];
    Object.keys(S).forEach(function (id) { var o = S[id].omrade; if (!gr[o]) { gr[o] = []; rek.push(o); } gr[o].push(id); });
    return rek.map(function (o) {
      return '<p class="st-sm" style="margin:.7rem 0 .2rem"><b>' + esc(T.omrader[o] || o) + '</b></p>' + gr[o].map(function (id) {
        return '<label class="st-valg"><input type="checkbox" data-tema="' + id + '"' + (v.indexOf(id) >= 0 ? ' checked' : '') + '> ' + esc(S[id].tittel) + '</label>';
      }).join('') + (o === 'elektromagnetisme' ? '<label class="st-valg av"><input type="checkbox" disabled> Magnetisme og induksjon (kommer)</label>' : '');
    }).join('');
  }

  function ga(v, p) { stoppTale(); if (T.fag && T.fag.lagrer) { clearTimeout(T.fag.tid); lagreUtkast(); } Object.assign(T, { vis: v }, p || {}); if (v !== 'profil') T.kiRad = T.kiRad && T.kiRad.rad ? T.kiRad : null; tegn(); rot.scrollIntoView({ block: 'start' }); }
  function tegn() {
    if (T.uv && T.uvTp) T.uv.pennPa = T.uvTp.erAktiv();
    // Et synlig varsel skal overleve at siden tegnes på nytt.
    var gml = document.getElementById('st-varsel'), vis = gml && !gml.hidden ? { t: gml.textContent, k: gml.className } : null;
    var rull = document.querySelector('.st-matrull'), rullTopp = rull ? rull.scrollTop : 0, tidR = document.querySelector('.uv-tidslinje'), tidTopp = tidR ? tidR.scrollTop : null;
    // Undervisningsmodus skjuler tilbakemeldingsknappen og Dashman. Går man ut av den uten å laste siden på nytt
    // (tilbake-knappen, «Kursene dine»), må klassene fjernes igjen, ellers blir knappene borte.
    if (T.vis !== 'undervis') { document.documentElement.classList.remove('st-uv-aktiv'); document.documentElement.classList.remove('uv-fast-aktiv'); }
    if (T.vis === 'undervis') {
      rot.innerHTML = undervisHtml() + '<p id="st-varsel" class="st-varsel" role="status" hidden></p>';
      if (vis) { var ny0 = document.getElementById('st-varsel'); ny0.textContent = vis.t; ny0.className = vis.k; ny0.hidden = false; }
      var tl = document.querySelector('.uv-tidslinje'); if (tl) { if (tidTopp != null) tl.scrollTop = tidTopp; else { var pa = tl.querySelector('.uv-samling.pa'); if (pa) tl.scrollTop = Math.max(0, pa.offsetTop - 120); } }
      var rm = document.getElementById('uv-ramme'); if (rm && T.uv && T.uv.fast) rm.classList.add('uv-fast');
      T.uvTp = null; uvPenn(); visSlide(); return;
    }
    document.body.classList.toggle('st-app-modus', appModus());
    if (appModus()) {
      var tt = appTittel(), fokus = T.vis === 'quiz';
      rot.innerHTML = (T.eksempel ? '<div class="st-eksempel"><b>Studentvisning.</b> Du ser ' + (T.eksempelFag ? '«' + esc(T.eksempelFag.navn) + '»' : 'appen') + ' som en fiktiv student. Ingenting lagres. <a href="#" data-h="avsluttEksempel">Tilbake til undervisning</a></div>' : '') +
        '<div class="st-topp">' + (T.vis === 'quiz' || T.vis === 'resultat' ? '<button type="button" class="st-ikonknapp" data-h="lukkQuiz" aria-label="' + (T.vis === 'quiz' ? 'Lukk quizen' : 'Lukk') + '">' + ikon('x') + '</button>'
          : tilbakeMal() ? '<button type="button" class="st-ikonknapp st-tilbakepil" data-h="tilbake" aria-label="Tilbake">' + ikon('tilbake', 26) + '</button>' : '') +
        '<span class="st-topptittel">' + esc(tt || (T.vis === 'quiz' && T.q ? (T.q.ovelse ? T.q.ovelse.tittel : 'Quiz') : '')) + '</span><button type="button" class="st-ikonknapp" data-h="meny" aria-label="Meny" aria-expanded="' + !!T.meny + '">' + ikon('meny') + '</button></div>' +
        '<div class="st-innhold">' + (T.vis === 'delta' ? '' : deltaBanner()) + SKJ[T.vis]() + '</div>' + (fokus ? '' : bunnlinje()) + (T.meny ? menyHtml() : '') +
        '<p id="st-varsel" class="st-varsel" role="status" hidden></p>';
      if (vis) { var ny1 = document.getElementById('st-varsel'); ny1.textContent = vis.t; ny1.className = vis.k; ny1.hidden = false; }
      rot.classList.toggle('st-bred', !!document.getElementById('st-lerret') || T.vis === 'fag');
      var rull3 = document.querySelector('.st-matrull'); if (rull3 && rullTopp) rull3.scrollTop = rullTopp;
      tegnKravStolper();
      return;
    }
    var faner = erLarer() && !T.eksempel ? [['kurs', 'Kursene mine'], ['hjem', 'Løype'], ['profil', 'Profil']] : [['hjem', 'Løype'], ['profil', 'Profil'], ['kurs', 'Kurs']];
    var aktiv = { uke: 'hjem', quiz: 'hjem', resultat: 'hjem', ferdigIdag: 'hjem', pamelding: 'kurs', fag: 'kurs', delta: 'kurs' }[T.vis] || T.vis;
    rot.innerHTML = (T.eksempel ? '<div class="st-eksempel"><b>Studentvisning.</b> Du ser ' + (T.eksempelFag ? '«' + esc(T.eksempelFag.navn) + '»' : 'appen') + ' som en fiktiv student. Ingenting lagres. <a href="#" data-h="avsluttEksempel">Tilbake til undervisning</a></div>' : '') + '<nav class="st-faner" role="tablist">' + faner.map(function (f) { return '<button type="button" role="tab" aria-selected="' + (aktiv === f[0]) + '" data-h="ga" data-v="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</nav>' +
      '<div class="st-innhold">' + (T.vis === 'delta' ? '' : deltaBanner()) + SKJ[T.vis]() + '</div><p id="st-varsel" class="st-varsel" role="status" hidden></p>';
    if (vis) { var ny = document.getElementById('st-varsel'); ny.textContent = vis.t; ny.className = vis.k; ny.hidden = false; }
    rot.classList.toggle('st-bred', !!document.getElementById('st-lerret') || T.vis === 'fag');
    var rull2 = document.querySelector('.st-matrull'); if (rull2 && rullTopp) rull2.scrollTop = rullTopp;
    tegnKravStolper();
  }
  // Arbeidskrav som stolper til venstre for modulene: en stolpe går langs de undertemaene den dekker. Dekker den hele modul 3
  // og ett av fire undertemaer i modul 4, går den langs hele modul 3 og en firedel av uka i modul 4. Overlappende stolper
  // legges i hver sin bane.
  // Felles for lerretet og tidslinjene: stolper i baner til venstre. segmenter(o) gir [topp, bunn] (px fra toppen av «ler»).
  // Har arbeidskravet frist, teller bare undertemaer i uker før fristen, og for hvert undertema bare den siste av dem
  // (samme undertema kan komme igjen i flere uker, f.eks. treghetsmoment i rotasjonsdynamikken og i energikapitlet).
  // Da blir stolpen for et lite arbeidskrav til én økt kort, i stedet for å strekke seg over flere uker.
  function kalDato(kal) { var naa = new Date(), aar = naa.getFullYear(); return mandag(kal < isoUke(naa) - 26 ? aar + 1 : aar, kal); }
  function sisteForFrist(o, chips, ukeAv) {
    if (!o.frist) return chips;
    var frist = new Date(o.frist), siste = {};
    chips.forEach(function (ch) { var w = ukeAv(ch), d = w && (w.dataset.dato ? new Date(w.dataset.dato) : +w.dataset.kal ? kalDato(+w.dataset.kal) : null); if (d && d > frist) return; siste[ch.dataset.ut] = ch; });
    var valgt = Object.keys(siste).map(function (k) { return siste[k]; });
    return valgt.length ? valgt : chips;
  }
  function plasserStolper(ler, kol, l, segmenter, handling) {
    var bunn = ler.getBoundingClientRect().top, staver = [], ikke = [];
    l.forEach(function (o) {
      var top = Infinity, slutt = -Infinity;
      segmenter(o, bunn).forEach(function (x) { top = Math.min(top, x[0]); slutt = Math.max(slutt, x[1]); });
      if (top === Infinity) ikke.push(o); else staver.push({ o: o, top: top, slutt: slutt, farge: kravFarge(o) });
    });
    var baner = [];
    staver.sort(function (a, b) { return a.top - b.top; }).forEach(function (x) { for (var b = 0; b < baner.length && baner[b] > x.top + 2; b++); x.bane = b; baner[b] = x.slutt; });
    kol.style.width = (baner.length ? baner.length * 34 : 0) + 'px';
    kol.innerHTML = staver.map(function (x) {
      var t = x.o.tittel + (x.o.frist ? ' · frist ' + dato(x.o.frist) : '');
      return '<button type="button" class="st-kravstolpe" data-h="' + handling + '" data-id="' + x.o.id + '" title="' + esc(t + ' – ' + dekkerTekst(x.o)) + '" style="top:' + x.top + 'px;height:' + Math.max(28, x.slutt - x.top) + 'px;left:' + x.bane * 34 + 'px;border-color:' + x.farge + ';color:' + x.farge + '"><span>' + esc(t) + '</span></button>';
    }).join('');
    return ikke;
  }
  // Samme farge på et arbeidskrav overalt (stolpe og flagg), ut fra rekkefølgen i faget.
  function kravFarge(o) { var l = (T.ovelser || []).filter(function (x) { return x.kurs === o.kurs; }), i = l.indexOf(o); if (i < 0) i = l.findIndex(function (x) { return x.id === o.id; }); return MODFARGE[(Math.max(0, i) + 2) % MODFARGE.length]; }
  function tegnKravStolper() {
    var ler = document.getElementById('st-lerret'), kol = document.getElementById('st-kravkol'), uten = document.getElementById('st-kravuten');
    if (ler && kol && T.fag) {
      var ikke = plasserStolper(ler, kol, (T.ovelser || []).filter(function (x) { return x.kurs === T.fag.c.id; }), function (o, bunn) {
        var ids = kravIder(o), seg = [];
        sisteForFrist(o, Array.prototype.filter.call(ler.querySelectorAll('.st-chip[data-ut]'), function (ch) { return ids.indexOf(ch.dataset.ut) >= 0; }), function (ch) { return ch.closest('.st-uke'); }).forEach(function (ch) {
          var uke = ch.closest('.st-uke'), alle = uke.querySelectorAll('.st-chip'), i = Array.prototype.indexOf.call(alle, ch), n = alle.length, r = uke.getBoundingClientRect();
          seg.push([r.top - bunn + r.height * i / n, r.top - bunn + r.height * (i + 1) / n]);
        });
        return seg;
      }, 'kravStolpe');
      if (uten) uten.textContent = ikke.length ? 'Arbeidskrav som ikke dekker noe i modulene: ' + ikke.map(function (o) { return o.tittel; }).join(', ') + '.' : '';
    }
    // Tidslinjene: stolpen går fra det første til det siste undertemaet arbeidskravet dekker, og ned til flagget.
    rot.querySelectorAll('.st-tl-lerret').forEach(function (tl) {
      var ids0 = (tl.dataset.krav || '').split(',').filter(Boolean), l = (T.ovelser || []).filter(function (o) { return ids0.indexOf(o.id) >= 0; });
      plasserStolper(tl, tl.querySelector('.st-tl-kravkol'), l, function (o, bunn) {
        var ids = kravIder(o), seg = [];
        sisteForFrist(o, Array.prototype.filter.call(tl.querySelectorAll('.st-tl-ut[data-ut]'), function (ch) { return ids.indexOf(ch.dataset.ut) >= 0; }), function (ch) { return ch.closest('.st-tl-uke'); }).forEach(function (ch) { var r = ch.getBoundingClientRect(); seg.push([r.top - bunn - 2, r.bottom - bunn + 2]); });
        tl.querySelectorAll('.st-tl-flagg[data-flagg="' + o.id + '"]').forEach(function (f) { var r = f.getBoundingClientRect(); seg.push([r.top - bunn, r.top - bunn + r.height / 2]); });
        return seg;
      }, tl.dataset.handling || 'ovelse');
    });
  }
  window.addEventListener('resize', function () { clearTimeout(tegnKravStolper.t); tegnKravStolper.t = setTimeout(tegnKravStolper, 150); });

  // ---------------------------------------------------------------- tidslinje
  // Uke for uke: kalenderuke og dato (når første kalenderuke er satt), modul, undertemaer, samlinger, beskjeder, arbeidskrav
  // med frist, og for underviseren egne notater. Brukes både i kursbyggeren og av studentene.
  // Nivå: et fag kan ha ett nivå (ramme.niva), og hvert undertema i en uke kan ha sitt eget (w.niva[id]). Lenkene går da rett
  // til siden på det nivået når den finnes, ellers til undertemasiden (som viser alle nivåene).
  var NIVAER = [['forkurs', 'Forkurs'], ['ingenior', 'Ingeniør'], ['fordypning', 'Fordypning']], NIVANAVN = { forkurs: 'Forkurs', ingenior: 'Ingeniør', fordypning: 'Fordypning' };
  function utSti(id) { var p = id.split('/'), kt = K[p[1]]; return kt && kt.omrade ? '/tema/' + kt.omrade + '/' + p[1] + '/' + p[2] + '.html' : null; }
  function utNivaer(id) { var sti = utSti(id), l = (FINNES && sti && FINNES[sti]) || []; return NIVAER.filter(function (n) { return l.some(function (x) { return x.niva === n[1]; }); }); }
  function nivaFor(w, id, r) { return ((w && w.niva) || {})[id] || (r && r.niva) || ''; }
  function utLenke(id, niva) {
    var sti = utSti(id), l = (FINNES && sti && FINNES[sti]) || [], url = null;
    if (niva) { var x = l.find(function (y) { return y.niva === NIVANAVN[niva]; }); if (x) url = x.url; }
    url = url || utUrlK(id);
    // Studenter i appen leser i fokusmodus (bare kursets temaer, ✕ tilbake til appen), ikke på nettsidene.
    if (url && appModus()) { var a = aktivtKurs(); return 'fokus.html#' + (a && a !== 'egen' ? encodeURIComponent(a.kurs) : 'min') + '@' + encodeURIComponent(id); }
    return url;
  }
  function utUrlK(id) { var p = id.split('/'), kt = K[p[1]]; if (!kt || !kt.omrade) return null; var sti = '/tema/' + kt.omrade + '/' + p[1] + '/' + p[2] + '.html'; return FINNES && !FINNES[sti] ? null : '..' + sti; }
  function mandag(aar, uke) { var j4 = new Date(Date.UTC(aar, 0, 4)), d = (j4.getUTCDay() || 7) - 1; return new Date(Date.UTC(aar, 0, 4 - d + (uke - 1) * 7)); }
  function tidslinjeHtml(moduler, r, krav, notater, el) {
    el = el || STD_ELEM; r = r || {};
    var start = +r.startuke || 0, naa = new Date(), aar = naa.getFullYear(); if (start && start < isoUke(naa) - 26) aar++;
    // Uka der arbeidskravet hører hjemme (siste uke med noe det dekker), for flagget når det ikke har frist.
    var sisteUke = {}, n0 = 0; (moduler || []).forEach(function (m) { m.uker.forEach(function (w) { n0++; krav.forEach(function (o) { var ids = kravIder(o); if (w.undertemaer.some(function (id) { return ids.indexOf(id) >= 0; })) sisteUke[o.id] = n0; }); }); });
    var nr = 0, rader = [], brukt = {}, totalt = (moduler || []).reduce(function (a, m) { return a + m.uker.length; }, 0);
    // Beskjeder står i uka de ble gitt (ut fra datoen). Uten dato eller første kalenderuke: først i modulen.
    var besk = []; (moduler || []).forEach(function (m, mi) { alleBeskjeder(m).forEach(function (b) {
      var w = null; if (b.tid && start) { w = isoUke(new Date(b.tid)) - start + 1; if (w < -26) w += 52; w = Math.max(1, Math.min(totalt, w)); }
      besk.push({ m: m, mi: mi, b: b, uke: w }); }); });
    var beskHtml = function (x) { return '<div class="st-tl-beskjed">📣 ' + (x.b.tid ? '<span class="st-sm">' + dato(x.b.tid) + ' · ' + esc(x.m.navn) + ':</span> ' : '') + esc(x.b.tekst) + '</div>'; };
    var iUke = function (o) { if (!o.frist || !start) return false; var w = isoUke(new Date(o.frist)) - start + 1; if (w < 1) w += 52; return w; };
    (moduler || []).forEach(function (m, mi) {
      var farge = MODFARGE[mi % MODFARGE.length];
      m.uker.forEach(function (w, wi) {
        nr++;
        var dato0 = start ? mandag(aar + (start + nr - 2 >= 52 ? 1 : 0), ((start + nr - 2) % 52) + 1) : null;
        var frister = krav.filter(function (o) { return iUke(o) === nr; }); frister.forEach(function (o) { brukt[o.id] = 1; });
        var dekker = krav.filter(function (o) { var ids = kravIder(o); return w.undertemaer.some(function (id) { return ids.indexOf(id) >= 0; }); });
        var flagg = krav.filter(function (o) { return frister.indexOf(o) < 0 && !o.frist && sisteUke[o.id] === nr; });
        rader.push('<li class="st-tl-uke"' + (dato0 ? ' data-dato="' + dato0.toISOString() + '"' : '') + ' style="border-color:' + farge + '">' +
          '<div class="st-tl-tid"><b>Uke ' + nr + '</b>' + (start ? '<span class="st-sm">kal.uke ' + (((start + nr - 2) % 52) + 1) + ' · ' + dato0.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short', timeZone: 'UTC' }) + '</span>' : '') + '</div>' +
          '<div class="st-tl-inn">' + (wi === 0 ? '<div class="st-tl-modul" style="color:' + farge + '">Modul ' + (mi + 1) + ': ' + esc(m.navn) + '</div>' + besk.filter(function (x) { return x.uke === null && x.mi === mi; }).map(beskHtml).join('') + (notater && notater[m.id] ? '<div class="st-tl-notat">🔒 ' + esc(notater[m.id]) + '</div>' : '') : '') +
          besk.filter(function (x) { return x.uke === nr; }).sort(function (a, b) { return a.b.tid.localeCompare(b.b.tid); }).map(beskHtml).join('') +
          (w.undertemaer.length ? okter(w).map(function (ok, oi, alle) { return '<div' + (alle.length > 1 ? ' class="st-tl-okt"' : '') + '>' + (alle.length > 1 ? '<span class="st-tl-oktnavn">' + esc(oktNavn(w, oi)) + '</span>' : '') + ok.map(function (id) { var url = utLenke(id, nivaFor(w, id, r)); return url ? '<a class="st-tl-ut" data-ut="' + esc(id) + '" href="' + url + '">' + esc(utNavnKort(id)) + '</a>' : '<span class="st-tl-ut" data-ut="' + esc(id) + '" title="Lærestoffet kommer">' + esc(utNavnKort(id)) + '</span>'; }).join('') + '</div>'; }).join('') : '<div class="st-sm">' + (w.notat ? '' : 'Ingen undertemaer') + '</div>') +
          (w.notat ? '<div class="st-sm">' + esc(w.notat) + '</div>' : '') + (samlingTekst(r, el) ? '<div class="st-sm">' + samlingTekst(r, el) + '</div>' : '') +
          frister.concat(flagg).map(function (o) { var ok = godkjent(o); return '<button type="button" class="st-tl-flagg' + (ok ? ' ok' : '') + '" data-h="ovelse" data-id="' + o.id + '" data-flagg="' + o.id + '"' + (ok ? '' : ' style="border-color:' + kravFarge(o) + '"') + '><span class="st-tl-flaggikon">' + (ok ? '✓' : '🚩') + '</span><span><b>Arbeidskrav: ' + esc(o.tittel) + '</b><br><span class="st-sm">' + (o.frist ? 'Frist ' + dato(o.frist) : 'Ingen frist') + ' · minst ' + o.krav + ' av ' + o.antall + ' riktige' + (ok ? ' · godkjent' : '') + '</span></span></button>'; }).join('') + '</div></li>');
      });
    });
    var andre = krav.filter(function (o) { return o.frist && !brukt[o.id]; });
    return '<div class="st-tl-lerret" data-krav="' + krav.map(function (o) { return o.id; }).join(',') + '"><div class="st-tl-kravkol" aria-hidden="true"></div><ol class="st-tidslinje">' + rader.join('') + '</ol></div>' + (andre.length ? '<p class="st-sm">Andre frister: ' + andre.map(function (o) { return esc(o.tittel) + ' ' + dato(o.frist); }).join(', ') + '</p>' : '') +
      (!start ? '<p class="st-sm">Sett «Første kalenderuke» under Beskrivelse og ramme for å få datoer og frister inn i tidslinjen.</p>' : '');
  }

  // Alle klikk og endringer håndteres her (ingen inline-skript i HTML-en).
  rot.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target && ev.target.id === 'st-tallsvar') { ev.preventDefault(); oppdaterTall(); } });
  // Bunnpanelet (I dag / Skann / Dashman) skal ikke dekke innholdet: det skjules mens man skroller nedover og mens man
  // skriver (tastaturet åpent), og kommer tilbake når man skroller opp eller er nederst på siden.
  (function () {
    var sist = window.scrollY || 0;
    function sett(skjul) { document.body.classList.toggle('st-bunn-skjult', !!skjul); }
    window.addEventListener('scroll', function () {
      var y = window.scrollY || 0, bunn = y + window.innerHeight >= document.documentElement.scrollHeight - 40;
      if (Math.abs(y - sist) < 8) return;
      sett(y > sist && y > 80 && !bunn); sist = y;
    }, { passive: true });
    document.addEventListener('focusin', function (e) { if (e.target.closest && e.target.closest('#fh-chat')) return; if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'radio') document.body.classList.add('st-skriver'); });
    document.addEventListener('focusout', function () { setTimeout(function () { var a = document.activeElement || {}; if (!/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || '') || (a.closest && a.closest('#fh-chat'))) document.body.classList.remove('st-skriver'); }, 100); });
  })();
  // Sveip til venstre på en plan (Ukeplanen min) viser «Meld av» / «Fjern» bak kortet.
  var sveip = null;
  rot.addEventListener('touchstart', function (ev) {
    var w = ev.target.closest('.st-sveip'); if (!w || ev.target.closest('.st-sveip-slett')) return;
    rot.querySelectorAll('.st-sveip.apen').forEach(function (x) { if (x !== w) x.classList.remove('apen'); });
    sveip = { w: w, x: ev.touches[0].clientX, y: ev.touches[0].clientY, dx: 0, apen: w.classList.contains('apen') };
  }, { passive: true });
  rot.addEventListener('touchmove', function (ev) {
    if (!sveip) return;
    var dx = ev.touches[0].clientX - sveip.x, dy = ev.touches[0].clientY - sveip.y;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dx) < 12) return;
    sveip.dx = dx; var kort = sveip.w.querySelector('.st-fagvalg');
    kort.style.transition = 'none'; kort.style.transform = 'translateX(' + Math.max(-120, Math.min(0, (sveip.apen ? -110 : 0) + dx)) + 'px)';
  }, { passive: true });
  rot.addEventListener('touchend', function () {
    if (!sveip) return;
    var kort = sveip.w.querySelector('.st-fagvalg'); kort.style.transition = ''; kort.style.transform = '';
    var apne = sveip.apen ? sveip.dx < 40 : sveip.dx < -50;
    sveip.w.classList.toggle('apen', apne);
    if (Math.abs(sveip.dx) > 10) { var w = sveip.w; w.dataset.sveipet = '1'; setTimeout(function () { delete w.dataset.sveipet; }, 350); }
    sveip = null;
  });
  rot.addEventListener('click', function (ev) {
    var sv = ev.target.closest('.st-sveip'); if (sv && sv.dataset.sveipet) { ev.preventDefault(); ev.stopPropagation(); return; }
    if (sv && sv.classList.contains('apen') && !ev.target.closest('.st-sveip-slett')) { sv.classList.remove('apen'); ev.stopPropagation(); return; }
  }, true);
  rot.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-h]'); if (!b || b.disabled) return;
    var d = b.dataset;
    ({
      ga: function () { ga(d.v, { meny: false }); },
      meny: function () { T.meny = true; tegn(); var f = document.querySelector('.st-meny .st-mrad'); if (f) f.focus(); },
      lukkMeny: function () { T.meny = false; tegn(); },
      eksamenstrening: function () { if (window.Dashman && window.Dashman.eksamen) window.Dashman.eksamen(); },
      anslag: function () {
        T.anslag = { venter: true }; tegn();
        ki('/eksamen/anslag', { temaer: loypeTemaer() }, 30)
          .then(function (d) { T.anslag = d; }, function (e) { T.anslag = { feil: (e && e.message) || 'Fikk ikke regnet ut anslaget nå.' }; }).then(tegn);
      },
      ovInfo: function () { var v = b.closest('.st-ovoversikt'); if (v) v.classList.toggle('vis-info'); },
      tilbakemelding: function () { T.meny = false; tegn(); if (window.fhTilbakemelding) window.fhTilbakemelding(); },
      dashman: function () { apneDashman(); },
      ovelse: function () { startOvelse(d.id); },
      skannSend: skannSend,
      lagreSvar: function () { svarLagre(d.v === 'ja'); },
      lagreSkann: function () { skannLagre(d.v === 'ja'); },
      lukkQuiz: function () {
        var q = T.q, halv = q && T.vis === 'quiz' && q.res.length > 0 && !q.lagret;
        stoppTale(); T.q = null; ga('idag');
        if (halv) varsle(q.ovelse ? (q.ovelse.kilde === 'egne' ? 'Svarene dine er lagret. Neste gang fortsetter du der du slapp.' : 'Arbeidskravet er avbrutt. Forsøket teller ikke før du har fullført det.') : 'Quizen er avsluttet. Svarene du har gitt, er lagret i kunnskapsprofilen din.');
      },
      skannNy: function () { var sk = T.skann || {}; T.skann = { valgt: sk.valgt, fri: sk.fri, oppgave: sk.oppgave }; tegn(); },
      skannAnnen: function () { var b = (T.skann || {}).bilde; T.skann = { bilde: b }; tegn(); },
      skannFri: function () { T.skann = { fri: true }; tegn(); },
      slaPaVarsler: function () { slaPaVarsler().then(function () { varsle('Varsler er slått på. Du får et testvarsel nå.'); tegn(); }).catch(function (e) { varsle(feilmelding(e), true); tegn(); }); },
      skjulVarselKort: function () { try { localStorage.setItem('fh-varsel-skjul', '1'); } catch (e) {} tegn(); },
      apneLoype: function () { settAktivtKurs(d.id); T.loypeApen = true; tegn(); },
      tilbake: function () { var m = tilbakeMal(); if (m === 'loyper') { T.loypeApen = false; tegn(); } else if (m) ga(m); },
      velgKurs: function () { settAktivtKurs(d.id); ga('idag'); },
      byttKurs: function () { settAktivtKurs(null); ga('idag'); },
      qrStart: qrStart,
      qrStopp: function () { qrStopp(); T.skann = {}; tegn(); },
      velgOppg: function () { var b = (T.skann || {}).bilde; T.skann = { valgt: (T.oppg || []).filter(function (o) { return o.id === d.id; })[0] || null, bilde: b }; tegn(); rot.scrollIntoView(); },
      leverBilde: function () {
        // Tallsvar levert som bilde: utregningen vurderes, og er svaret riktig med to streker under, er spørsmålet godkjent.
        var q = T.q, x = q.na; if (q.svart != null || !q.bilde) return;
        if (x.tall) x.tallInn = '(se bildet)'; x.tallMelding = ''; x.alt.push({ svar: '(levert som bilde)', type: 'regnefeil', bilde: true }); svar(x.alt.length - 1); vurder();
      },
      oppdaterTall: function () { oppdaterTall(); },
      oppdaterValg: function () { var q = T.q; if (q.svart == null) return svar(+d.i); if (+d.i === q.svart) return; nullstillSvar(q); svar(+d.i); },
      loypeforslag: function () {
        var el = document.getElementById('st-emnetekst'), tekst = el ? el.value.trim() : '';
        T.emnetekst = tekst; if (tekst.length < 15) return varsle('Lim inn emnebeskrivelsen, eller skriv litt om hva du skal lære.', true);
        var kat = Object.keys(S).map(function (id) { return { id: id, tittel: S[id].tittel, omrade: T.omrader[S[id].omrade] || S[id].omrade, undertemaer: Object.keys(S[id].undertemaer || {}).map(function (u) { return String(S[id].undertemaer[u] || u); }) }; });
        T.loypeVenter = true; T.loypeKommentar = ''; tegn();
        ki('/loypeforslag', { tekst: tekst, katalog: kat }, 90).then(function (d) {
          var andre = (T.inn.valgt || []).filter(function (x) { return x.indexOf(NETTSTED + '/') !== 0; });
          var ny = Object.keys(S).filter(function (t) { return d.temaer.indexOf(t) >= 0; });
          T.inn.valgt = andre.concat(ny.map(nokkel)); lagreInn();
          T.loypeKommentar = (d.kommentar ? d.kommentar + ' ' : '') + 'Løypa har nå ' + ny.length + ' temaer. Juster gjerne under.';
        }).catch(function (e) { varsle(feilmelding(e), true); }).then(function () { T.loypeVenter = false; tegn(); });
      },
      provIgjen: function () {
        // Uendelig mange forsøk: siste svar tas bort fra resultatet (det lagrede svaret blir stående i statistikken).
        var q = T.q, x = q.na; if (q.svart == null) return;
        q.res.pop(); if (!x.rep && !x.omvei) q.hovedRes.pop();
        q.svart = null; q.kiSvar = null; q.kiBilde = false; q.kiGodkjent = false; q.sporLagre = false; q.tekst = ''; x.tallInn = ''; x.tallMelding = '';
        x.start = performance.now(); tegn();
      },
      hoppOver: function () {
        // Hopp over: spørsmålet flyttes sist (arbeidskrav) eller hoppes over (quiz fra banken).
        var q = T.q; if (q.omvei) { tilbakeFraOmvei(); return tegn(); }
        if (q.svart != null) return;
        if (q.liste && q.nr < q.liste.length - 1) { q.liste.push(q.liste.splice(q.nr, 1)[0]); q.brukt.pop(); nesteSp(); if (q.ferdig) { avsluttQuiz(); return ga('resultat'); } tegn(); return; }
        if (q.liste) return varsle('Dette er det siste spørsmålet. Svar på det, eller trykk ✕ for å avslutte.', true);
        q.brukt.pop(); q.nr++; if (q.nr >= q.antall) { avsluttQuiz(); return ga('resultat'); } nesteSp(); tegn();
      },
      quizDashman: function () {
        var q = T.q, x = q.na, a = q.svart == null ? null : x.alt[q.svart], bokst = 'ABCDEFG';
        var riktig = x.alt.filter(function (o) { return o.type === 'riktig'; })[0];
        window.dispatchEvent(new CustomEvent('dashman:oppgave', { detail: {
          kilde: 'quiz', tittel: 'Quizspørsmål om ' + tittel(x.tema),
          oppgave: x.tekst + (x.tall ? '' : '\n\nAlternativer:\n' + x.alt.map(function (o, i) { return bokst[i] + ') ' + o.svar; }).join('\n')),   // tallsvar: alternativet er fasiten, så det sendes ikke som «alternativ»
          losning: 'Riktig svar: ' + (riktig ? riktig.svar : x.riktig) + (x.tall && x.siffer ? ' (sluttsvaret skal ha ' + x.siffer + ' gjeldende siffer, regnet ut av appen fra det minst nøyaktige måltallet i oppgaven; stol på dette tallet)' : '') + '\n' + (x.forklaring || ''),
          forsok: (a ? 'Studenten svarte: ' + a.svar + (a.type === 'riktig' ? ' (riktig)' : ' (feil)') + '. ' : 'Studenten har ikke svart ennå. ') + (q.tekst || ''),
          bilde: q.bilde || null,
          startmelding: !a && q.bilde ? 'Her er utregningen min så langt. Er jeg på rett vei? Ikke si svaret, gi meg heller et hint.' : a ? 'Jeg svarte «' + a.svar.slice(0, 120) + '» på dette spørsmålet. Kan du hjelpe meg å forstå det?' : 'Jeg står fast på dette quizspørsmålet. Kan du gi meg et hint uten å si svaret?'
        } }));
        // Reserve: kom ikke Dashman-panelet opp (skriptet ikke lastet eller avvist), åpne Dashman direkte.
        setTimeout(function () { var p = document.querySelector('.dm-panel'); if (!p || p.hidden) apneDashman(); }, 400);
      },
      skannDashman: function () {
        var sk = T.skann || {}, vo = sk.valgt;
        if (vo) return window.dispatchEvent(new CustomEvent('dashman:oppgave', { detail: {
          kilde: 'skann', tittel: vo.tittel, oppgave: vo.oppgave, losning: vo.losning,
          forsok: sk.svar && sk.svar.tilbakemelding ? 'Tilbakemelding fra skanningen: ' + sk.svar.tilbakemelding : '',
          bilde: sk.bilde || null,
          startmelding: sk.svar ? 'Jeg har skannet løsningen min på denne oppgaven. Kan du hjelpe meg videre?' : 'Jeg står fast på denne oppgaven. Kan du hjelpe meg i gang?'
        } }));
        if (window.Dashman && window.Dashman.apne) return window.Dashman.apne('Jeg skannet løsningen min' + (sk.oppgave ? ' på denne oppgaven: ' + sk.oppgave : '') + '. Tilbakemeldingen var: «' + ((sk.svar && sk.svar.tilbakemelding) || '') + '». Kan du hjelpe meg videre?', sk.bilde);
        apneDashman('Jeg skannet løsningen min' + (sk.oppgave ? ' på denne oppgaven: ' + sk.oppgave : '') + '. Tilbakemeldingen var: «' + ((sk.svar && sk.svar.tilbakemelding) || '') + '». Kan du hjelpe meg videre?'); },
      uke: function () { ga('uke', { t: d.t }); },
      quiz: function () { startQuiz(d.t); },
      dagensQuiz: function () { startDagensQuiz(d.v === 'flere'); },
      mqVelg: function () { settMq(d.v === '0' ? { pa: false } : d.v === 'dashman' ? { pa: true, antall: 3, dashman: true } : { pa: true, antall: +d.v, dashman: false, bakover: '2' }); tegn(); },
      quizFlere: function () { startQuiz(d.t, true); },
      svar: function () { svar(+d.i); },
      tallSvar: tallSvar,
      videre: videre,
      fiktivKlasse: function () {
        var rn = document.getElementById('st-fiktiv-runder'), nl = document.getElementById('st-fiktiv-null');
        T.fiktivVenter = true; tegn();
        ki('/fiktiv/start', { kurs: d.id, runder: rn ? +rn.value : 1, nullstill: !!(nl && nl.checked) }, 30)
          .then(function (r) { varsle('Den fiktive klassen er startet. ' + (T.mine.some(function (x) { return (x.ramme || {}).fiktivFra === d.id; }) ? '' : 'Første gang lages kopien av kurset; last siden på nytt om noen minutter, så finner du den under «🤖 Fiktiv klasse». ') + 'Rapporten kommer som et issue i Plattform når robotene er ferdige.'); })
          .catch(function (e) { varsle(feilmelding(e), true); })
          .then(function () { T.fiktivVenter = false; tegn(); });
      },
      ovGa: function () { gaTilSp(+d.i); },
      vurder: vurder,
      tale: function () { tale(b); },
      rad: hentRad,
      vurd: function () {
        T.ukevurd[d.t] = +d.n; tegn();
        k.from('studie_ukevurdering').upsert({ eier: bruker.id, nettsted: NETTSTED, tema: d.t, vurdering: +d.n, endret: new Date().toISOString() }).then(sjekk)
          .catch(function (e) { varsle('Fikk ikke lagret: ' + feilmelding(e), true); });
      },
      finnKurs: finnKurs, meldPa: meldPa, lagKurs: lagKurs,
      apentKurs: function () { var c = (T.apne || []).find(function (x) { return x.id === d.id; }); if (c) ga('pamelding', { kurs: c }); },
      apenKursValg: function () { var f = T.fag, v = !f.c.apen; k.from('kurs').update({ apen: v }).eq('id', f.c.id).then(sjekk).then(function () { f.c.apen = v; varsle(v ? 'Kurset er nå åpent og vises under «Åpne kurs».' : 'Kurset er ikke lenger åpent. Studentene trenger koden.'); tegn(); }).catch(function (e) { varsle(feilmelding(e), true); }); },
      kiOppsett: function () { if (d.v === 'ja') T.fag.bekreftKi = true; kiOppsett(); }, byggSelv: byggSelv, publiser: publiserFag, kuttUker: kuttUker,
      avbrytKi: function () { T.fag.bekreftKi = false; tegn(); },
      kiEndre: function () { kiOppsett(true); }, angreKi: angreKi,
      qr: function () { qrVis(T.mine.find(function (x) { return x.id === d.id; }) || null); },
      fraLoype: function () { var f = T.fag; if (f.u.moduler.length && f.bekreftLoype !== d.id) { f.bekreftLoype = d.id; return tegn(); } fraLoype(d.id); },
      tidslinje: function () { T.fag.tidslinje = !T.fag.tidslinje; tegn(); },
      installer: function () { var a = window.fhApp; if (!a || !a.hendelse) return; a.hendelse.prompt(); a.hendelse.userChoice.then(function (v) { if (v && v.outcome === 'accepted') { a.installert = true; varsle('Appen er installert. Du finner den på hjemskjermen.'); } a.hendelse = null; a.kanInstallere = false; tegn(); }); },
      skjulApp: function () { try { localStorage.setItem('fh-app-skjul', '1'); } catch (e) {} tegn(); },
      sendBeskjed: function () { sendBeskjed(+d.m); }, slettBeskjed: function () { slettBeskjed(+d.m, +d.i); }, lagreNotat: function () { lagreNotater(true); },
      kravStolpe: function () { var o = (T.ovelser || []).find(function (x) { return x.id === d.id; }); T.fag.fane = 'ovinger'; nyttKrav(o); rot.scrollIntoView({ block: 'start' }); },
      tidStudent: function () { T.tid = T.tid || {}; T.tid[d.id] = !T.tid[d.id]; tegn(); },
      sparFjernFil: function () { var sp = kiSpar(); sp.vedlegg = null; sp.filnavn = ''; tegn(); },
      tilStart: function () { T.fag.steg = 'start'; tegn(); },
      nyEksamenModul: function () { var m = T.fag.u.moduler; m.push({ id: nyId(), navn: 'Eksamenstrening', uker: [1, 2].map(function () { return { undertemaer: [], notat: 'Eksamenstrening: tidligere eksamensoppgaver med Dashman i eksamensmodus.', fase: 4 }; }) }); planlagreFag(); tegn(); },
      nyModul: function () { var m = T.fag.u.moduler; m.push({ id: nyId(), navn: 'Modul ' + (m.length + 1), uker: [{ undertemaer: [], notat: '' }] }); planlagreFag(); tegn(); },
      flyttModul: function () { var l = T.fag.u.moduler, i = +d.m, j = i + (+d.r), x = l[i]; l[i] = l[j]; l[j] = x; planlagreFag(); tegn(); },
      slettModul: function () { var f = T.fag, i = +d.m; if (f.slettMod !== i) { f.slettMod = i; return tegn(); } f.slettMod = null; f.u.moduler.splice(i, 1); planlagreFag(); tegn(); },
      nyUke: function () { T.fag.u.moduler[+d.m].uker.push({ undertemaer: [], notat: '' }); planlagreFag(); tegn(); },
      slettUke: function () { T.fag.u.moduler[+d.m].uker.splice(+d.u, 1); planlagreFag(); tegn(); },
      fjernUT: function () { var w = T.fag.u.moduler[+d.m].uker[+d.u]; w.undertemaer.splice(+d.i, 1); if (+w.deling && +d.i < +w.deling) w.deling--; if (!(+w.deling > 0 && +w.deling < w.undertemaer.length)) { delete w.deling; delete w.okttitler; } planlagreFag(); tegn(); },
      meldAv: function () { meldAv(d.id); },
      meldAvSveip: function () {
        if (b.dataset.bekreft !== '1') { b.dataset.bekreft = '1'; b.textContent = 'Bekreft: meld av'; return; }
        meldAv(d.id);
      },
      fjernEgen: function () {
        if (b.dataset.bekreft !== '1') { b.dataset.bekreft = '1'; b.textContent = 'Bekreft: fjern'; return; }
        T.inn.valgt = (T.inn.valgt || []).filter(function (x) { return x.indexOf(NETTSTED + '/') !== 0; }); lagreInn(); if (aktivtKurs() === 'egen') settAktivtKurs(null); varsle('Den egne løypa er fjernet. Du kan lage en ny under «Design din løype».'); tegn();
      },
      apneKurs: function () { apneKurs(d.id); },
      slettKurs: function () { slettKurs(d.id); },
      leggTilLarer: function () {
        var f = T.fag, felt = document.querySelector('[data-nylarer]'), e = felt ? felt.value.trim() : '', rs = document.querySelector('[data-nyrolle]'), rolle = rs ? rs.value : 'hjelpelarer';
        if (!e) return;
        f.nyRolle = rolle; f.invLenke = null;
        k.rpc('kurs_legg_til_larer', { k: f.c.id, epost: e, rolle: rolle }).then(sjekk).then(function (r) {
          f.nyLarer = ''; f.team = undefined;
          if (r === 'deg_selv') { varsle('Det er deg selv: du opprettet kurset og er faglærer.'); tegn(); return; }
          if (r !== 'invitert') { varsle(rollenavn(rolle) + ' er lagt til i teamet.'); tegn(); return; }
          tegn();
          return ki('/kurs/inviter', { kurs: f.c.id, epost: e }, 20).then(function (x) {
            if (x && x.sendt) varsle(e + ' har ikke konto ennå. Vi har sendt en invitasjon på e-post.');
            else { f.invLenke = x && x.lenke; varsle(e + ' har ikke konto ennå. Invitasjonen er lagret, men e-posten kunne ikke sendes. Send lenken under selv.', true); tegn(); }
          }).catch(function () { varsle('Invitasjonen er lagret, men e-posten kunne ikke sendes. Be personen lage en konto med ' + e + '.', true); });
        }).catch(function (er) { f.nyLarer = e; varsle(feilmelding(er), true); tegn(); });
      },
      fjernLarer: function () {
        var f = T.fag;
        if (f.fjernLarer !== d.id) { f.fjernLarer = d.id; tegn(); return; }
        var inv = d.id.indexOf('inv:') === 0;
        (inv ? k.rpc('kurs_fjern_invitasjon', { k: f.c.id, epost: d.id.slice(4) }) : k.rpc('kurs_fjern_larer', { k: f.c.id, l: d.id })).then(sjekk).then(function () {
          f.fjernLarer = null;
          if (d.id === bruker.id) { T.mine = T.mine.filter(function (x) { return x.id !== f.c.id; }); varsle('Du har forlatt lærerteamet.'); ga('kurs'); return; }
          f.team = undefined; varsle(inv ? 'Invitasjonen er trukket tilbake.' : 'Læreren er fjernet fra teamet.'); tegn();
        }).catch(function (er) { varsle(feilmelding(er), true); });
      },
      visStudent: function () { visStudent(d.id, d.epost); },
      lukkStudent: function () { T.fag.student = null; tegn(); },
      fagFane: function () { if (d.v === 'team') T.fag.team = undefined; T.fag.fane = d.v; T.fag.student = null; if (d.v === 'oppmote') T.fag.opm = null; tegn(); },
      sorter: function () { T.fag.sorter = d.v; tegn(); },
      brukLoype: function () { var x = T.deltar.find(function (y) { return y.kurs === d.id; }); brukFagetsLoype(x.kursinfo.temaer).then(function () { varsle('Løypa di følger nå kurset.'); ga('hjem'); }); },
      ovelse: function () { startOvelse(d.id); },
      excel: lastNedExcel, oppmoteExcel: oppmoteExcel, oppmoteLast: oppmoteLast,
      oppmoteOverstyr: function () {
        var v = d.v === 'null' ? null : d.v === 'true';
        k.rpc('oppmote_overstyr', { o_id: +d.o, s: d.s, godkjent: v }).then(sjekk).then(oppmoteLast, function (e) { varsle(feilmelding(e), true); });
      },
      nyttKrav: function () { nyttKrav(); }, redigerKrav: function () { nyttKrav(T.ovelser.find(function (x) { return x.id === d.id; })); },
      avbrytKrav: function () { T.fag.ov = null; tegn(); }, lagreKrav: lagreKrav, kiKviss: kiKviss,
      kkFjernFil: function () { T.fag.kiKviss.vedlegg = null; T.fag.kiKviss.filnavn = ''; tegn(); },
      nyttSp: function () { T.fag.ov.sporsmal.push(tomtSp()); tegn(); },
      nyVar: function () { T.fag.ov.sporsmal[+d.i].variabler.push({ navn: '', min: 1, maks: 10, steg: 1 }); tegn(); },
      slettVar: function () { T.fag.ov.sporsmal[+d.i].variabler.splice(+d.j, 1); tegn(); },
      nyeTall: function () { tegn(); },
      grupperVarianter: function () { var v = T.fag.ov; v.sporsmal.forEach(function (x) { delete x.gruppe; }); gjettGrupper(v.sporsmal, Date.now().toString(36)); if (v.krav > spAntall(v.sporsmal)) v.krav = spAntall(v.sporsmal); varsle(spAntall(v.sporsmal) + ' spørsmål med varianter. Husk å lagre arbeidskravet.'); tegn(); },
      godtaKontroll: function () { var x = T.fag.ov.sporsmal[+d.i]; if (x && x.kontroll) { x.kontroll = { ok: true, godtatt: true }; tegn(); } },
      slettSp: function () { var v = T.fag.ov; v.sporsmal.splice(+d.i, 1); if (v.krav > spAntall(v.sporsmal)) v.krav = Math.max(1, spAntall(v.sporsmal)); tegn(); },
      slettOvelse: function () { slettOvelse(d.id); },
      eksempel: function () { ev.preventDefault(); location.hash = 'eksempel'; location.reload(); },
      avsluttEksempel: function () { ev.preventDefault(); history.replaceState(null, '', location.pathname + (T.eksempelFag ? '#fag-' + T.eksempelFag.id : '')); location.reload(); },
      apneMat: function () { var f = T.fag; if (f.matRed) { clearTimeout(f.matTid); if (f.matRed.status && f.matRed.status.t === 'Lagrer …') lagreMat(true); } apneMat(+d.m, +d.u, +d.s); },
      lukkMat: function () { var f = T.fag; if (f.matTid && f.matRed && f.matRed.status && f.matRed.status.t === 'Lagrer …') lagreMat(true); f.matRed = null; tegn(); },
      matPlanNy: function () { T.fag.matRed.plan.push({ min: 10, tekst: '' }); lagreMat(); tegn(); },
      matPlanSlett: function () { T.fag.matRed.plan.splice(+d.i, 1); lagreMat(); tegn(); },
      matPlanFlytt: function () { var a = d.i.split(':'); flytt(T.fag.matRed.plan, +a[0], +a[1]); lagreMat(); tegn(); },
      matSlideNy: function () { T.fag.matRed.slides.push({ tittel: '', tekst: '', notat: '', losning: '' }); lagreMat(); tegn(); },
      matSlideSlett: function () { T.fag.matRed.slides.splice(+d.i, 1); lagreMat(); tegn(); },
      matSlideFlytt: function () { var a = d.i.split(':'); flytt(T.fag.matRed.slides, +a[0], +a[1]); lagreMat(); tegn(); },
      kiMat: function () { kiMat(d.v === 'endre'); },
      angreMatKi: function () { var v = T.fag.matRed; if (!v.forrige) return; Object.assign(v, v.forrige); v.forrige = null; v.kiKommentar = ''; lagreMat(true); tegn(); varsle('Det du hadde er hentet tilbake.'); },
      matFjernFil: function () { var x = T.fag.matRed.ki; x.vedlegg = null; x.filnavn = ''; tegn(); },
      slettMat: slettMat,
      uvVelg: function () { T.uv.valgt = d.k; T.uv.i = 0; tegn(); if (matchMedia('(max-width: 900px)').matches) { var sc = document.getElementById('uv-scene'); if (sc) sc.scrollIntoView({ block: 'start' }); } },
      uvForrige: function () { T.uv.i--; visSlide(); }, uvNeste: function () { T.uv.i++; visSlide(); },
      uvUt: function () { ev.preventDefault(); document.documentElement.classList.remove('uv-fast-aktiv'); if (document.fullscreenElement) document.exitFullscreen(); location.hash = 'fag-' + T.uv.c.id; location.reload(); },
      penn: function () { if (T.uvTp) { T.uvTp.penn(); T.uv.pennPa = T.uvTp.erAktiv(); } }, tavle: function () { if (T.uvTp) { T.uvTp.tavle(); T.uv.pennPa = T.uvTp.erAktiv(); } },
      uvFull: function () { uvFull(); }, uvNotat: function () { T.uv.notat = !T.uv.notat; tegn(); }, uvTo: uvTo, uvLos: uvLos,
      salen: function () { var v = T.uv; v.salen = !v.salen; tegn(); if (v.salen) salenHent(); },
      oppmote: function () {
        var v = T.uv, pa = !v.opm;
        k.rpc(pa ? 'oppmote_start' : 'oppmote_stopp', pa ? { k: v.c.id, minutter: 10 } : { k: v.c.id }).then(sjekk).then(function () {
          varsle(pa ? 'Oppmøte er startet. Koden står nede til venstre på sliden og skifter hvert 10. minutt. Tilfeldige studenter får beskjed om å skrive den inn.' : 'Oppmøtet er stoppet.');
          if (!pa) { v.opm = null; oppmoteTegn(); tegn(); } else oppmoteHent();
        }, function (e) { varsle(/oppmote_/.test(feilmelding(e)) ? 'SQL-en for oppmøte er ikke kjørt i Supabase ennå (supabase/oppsett.sql).' : feilmelding(e), true); });
      },
      salenLive: function () {
        var v = T.uv, pa = d.pa === '1', til = pa ? new Date(Date.now() + 2 * 3600e3).toISOString() : new Date().toISOString();
        k.from('kurs').update({ undervises_til: til }).eq('id', v.c.id).then(sjekk).then(function () { v.c.undervises_til = til; tegn(); varsle(pa ? 'Studentene i kurset ser nå «Delta på undervisning» (i 2 timer, eller til du stopper).' : 'Stengt for innspill.'); },
          function (e) { varsle(/undervises_til/.test(feilmelding(e)) ? 'SQL-en for «Delta på undervisning» er ikke kjørt i Supabase ennå.' : feilmelding(e), true); });
      },
      salenBesvart: function () { var sa = T.uv.sa || {}, x = (sa.innspill || []).find(function (y) { return String(y.id) === String(d.id); }); if (!x) return; x.besvart = !x.besvart; salenTegn(); k.rpc('kurs_innspill_besvart', { i: x.id, b: x.besvart }).then(sjekk).catch(function (e) { varsle(feilmelding(e), true); }); },
      salenKi: salenKi,
      delta: function () { deltaApne(d.id); },
      deltaSend: function () { deltaSend(d.type); },
      deltaSlett: function () { k.from('kurs_innspill').delete().eq('id', d.id).then(sjekk).then(function () { T.delta.mine = T.delta.mine.filter(function (x) { return String(x.id) !== String(d.id); }); tegn(); }, function (e) { varsle(feilmelding(e), true); }); },
      uvTid: function () { T.uv.tid = !T.uv.tid; tegn(); }, uvPlan: function () { T.uv.plan = !T.uv.plan; tegn(); },
      studentvisning: function () { if (T.fag && T.fag.lagrer) { clearTimeout(T.fag.tid); lagreUtkast(); } location.hash = 'eksempel-' + d.id; location.reload(); },
    }[d.h] || function () {})();
  });
  // Dra en modul opp eller ned (mus, finger eller penn): hold i ⠿ og slipp over en annen modul.
  rot.addEventListener('pointerdown', function (ev) {
    var h = ev.target.closest && ev.target.closest('.st-dra'); if (!h || !T.fag) return;
    ev.preventDefault();
    var fra = +h.dataset.dra, rad = h.closest('.st-modrad'), mal = null;
    rad.classList.add('st-drar');
    function under(e) { var el = document.elementFromPoint(e.clientX, e.clientY); return el && el.closest && el.closest('.st-modrad[data-mi]'); }
    function flytt(e) {
      var r = under(e); if (mal && mal !== r) mal.classList.remove('st-dra-over', 'st-dra-under');
      mal = r && r !== rad ? r : null;
      if (mal) { var ned = +mal.dataset.mi > fra; mal.classList.toggle('st-dra-under', ned); mal.classList.toggle('st-dra-over', !ned); }
      if (e.clientY < 60) window.scrollBy(0, -20); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 20);
    }
    function slipp() {
      document.removeEventListener('pointermove', flytt); document.removeEventListener('pointerup', slipp); document.removeEventListener('pointercancel', slipp);
      rad.classList.remove('st-drar');
      if (!mal) return;
      var til = +mal.dataset.mi, l = T.fag.u.moduler, x = l.splice(fra, 1)[0]; l.splice(til, 0, x);
      planlagreFag(); tegn(); varsle('«' + x.navn + '» er flyttet til plass ' + (til + 1) + '.');
    }
    document.addEventListener('pointermove', flytt); document.addEventListener('pointerup', slipp); document.addEventListener('pointercancel', slipp);
  });
  rot.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el.dataset.teamrolle) { settTeamRolle(el.dataset.teamrolle, el.value); return; }
    if (el.dataset.tema) {
      var id = el.dataset.tema, v = valgt(), ny = el.checked ? Object.keys(S).filter(function (t) { return v.indexOf(t) >= 0 || t === id; }) : v.filter(function (t) { return t !== id; });
      var andre = (T.inn.valgt || []).filter(function (x) { return x.indexOf(NETTSTED + '/') !== 0; });
      T.inn.valgt = andre.concat(ny.map(nokkel)); lagreInn(); tegn();
    } else if (el.name === 'st-modus') { T.inn.modus = el.value; lagreInn(); }
    else if (el.name === 'st-mq-antall') { settMq(el.value === '0' ? { pa: false } : { pa: true, antall: +el.value }); tegn(); }
    else if (el.name === 'st-mq-hva') { settMq({ dashman: el.value === 'dashman' }); tegn(); }
    else if (el.dataset.mq) { var o2 = {}; o2[el.dataset.mq] = el.value; settMq(o2); }
    else if (el.id === 'st-varsler') { (el.checked ? slaPaVarsler().then(function () { varsle('Varsler er slått på. Du får et testvarsel nå.'); }) : slaAvVarsler().then(function () { varsle('Varsler er slått av.'); })).catch(function (e) { el.checked = false; varsle(feilmelding(e), true); }); }
    else if (el.dataset.inn) { T.inn[el.dataset.inn] = el.checked; lagreInn(); }
    else if (el.dataset.felt === 'leggUT' && el.value) { var w = T.fag.u.moduler[+el.dataset.m].uker[+el.dataset.u]; if (w.undertemaer.indexOf(el.value) < 0) w.undertemaer.push(el.value); planlagreFag(); tegn(); }
    else if (el.name === 'st-form') { T.fag.u.ramme.form = el.value; planlagreFag(); }
    else if (el.name === 'st-dmfase' && T.fag) { T.fag.u.dashman_fase = +el.value; planlagreFag(); }
    else if ((el.name === 'st-niva' || el.dataset.felt === 'fagNiva') && T.fag) { T.fag.u.ramme.niva = el.value; planlagreFag(); tegn(); }
    else if (el.dataset.felt === 'deling' && T.fag) { var wd = T.fag.u.moduler[+el.dataset.m].uker[+el.dataset.u]; if (el.value) wd.deling = +el.value; else { delete wd.deling; delete wd.okttitler; } planlagreFag(); tegn(); }
    else if (el.dataset.felt === 'ukeFase' && T.fag) { var wf = T.fag.u.moduler[+el.dataset.m].uker[+el.dataset.u]; if (el.value === '') delete wf.fase; else wf.fase = +el.value; planlagreFag(); tegn(); }
    else if (el.dataset.felt === 'utNiva' && T.fag) { var wn = T.fag.u.moduler[+el.dataset.m].uker[+el.dataset.u]; wn.niva = Object.assign({}, wn.niva); if (el.value) wn.niva[el.dataset.id] = el.value; else delete wn.niva[el.dataset.id]; if (!Object.keys(wn.niva).length) delete wn.niva; planlagreFag(); tegn(); }
    else if (el.dataset.matki === 'hva' && T.fag && T.fag.matRed) { T.fag.matRed.ki.hva = el.value; }
    else if (el.dataset.uv === 'start' && T.uv) { T.uv.start = el.value; try { localStorage.setItem('uv-start-' + T.uv.c.id, el.value); } catch (e) {} tegn(); }
    else if (el.classList.contains('st-mat-fil') && el.files[0] && T.fag && T.fag.matRed) {
      var mf = el.files[0];
      lesVedlegg(mf).then(function (r) { var x = T.fag.matRed.ki; merkUlest(x, r); if (r.ulest) return tegn(); x.vedlegg = r.vedlegg || null; x.filnavn = r.vedlegg ? mf.name : ''; if (r.tekst) x.tekst = (x.tekst ? x.tekst + '\n\n' : '') + r.tekst; tegn(); if (r.tekst) varsle('Teksten fra filen er lagt inn i feltet.'); })
        .catch(function (e) { varsle(feilmelding(e), true); });
    }
    else if (el.dataset.felt && el.dataset.felt.indexOf('ramme.') === 0 && T.fag) { tegn(); }
    else if (el.dataset.elem) { T.fag.u.elementer[el.dataset.elem] = el.checked; planlagreFag(); tegn(); }
    else if (el.dataset.elemvalg && T.fag) { T.fag.u.elementer[el.dataset.elemvalg] = el.value; planlagreFag(); }
    else if (el.id === 'st-ov-flervalg' && T.fag && T.fag.ov) { T.fag.ov.flervalg = el.checked; tegn(); }
    else if (el.dataset.ovvalg && T.fag && T.fag.ov) { T.fag.ov[el.dataset.ovvalg] = el.value; tegn(); }
    else if ((el.dataset.dekk || el.dataset.dekkmod) && T.fag && T.fag.ov) {
      var v = T.fag.ov, ids = el.dataset.dekk ? [el.dataset.dekk] : [];
      if (el.dataset.dekkmod) T.fag.u.moduler[+el.dataset.dekkmod].uker.forEach(function (w) { w.undertemaer.forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); }); });
      ids.forEach(function (id) { var i = v.ut.indexOf(id); if (el.checked && i < 0) v.ut.push(id); if (!el.checked && i >= 0) v.ut.splice(i, 1); });
      var y = scrollY; tegn(); scrollTo(0, y);
    }
    else if (el.name === 'st-ov-kilde' && T.fag && T.fag.ov) { T.fag.ov.kilde = el.value; if (el.value === 'egne' && !T.fag.ov.sporsmal.length) T.fag.ov.krav = 1; tegn(); }
    else if (el.dataset.ovmal && T.fag && T.fag.ov) {
      var sp = T.fag.ov.sporsmal[+el.dataset.ovmal];
      if (el.checked) { sp.variabler = sp.variabler || [{ navn: 'm', min: 1, maks: 5, steg: 0.5 }]; sp.svar = sp.svar || ''; sp.feil.forEach(function (f) { f.uttrykk = f.uttrykk || ''; }); }
      else { sp.variabler = null; }
      tegn();
    }
    else if (el.dataset.ovspv && T.fag && T.fag.ov) { settSti(T.fag.ov.sporsmal, el.dataset.ovspv, el.value); }
    else if (el.dataset.kk && el.tagName === 'SELECT' && T.fag) { T.fag.kiKviss[el.dataset.kk] = el.value; }
    else if (el.classList.contains('st-spar-fil') && el.files[0]) {
      var pf = el.files[0];
      lesVedlegg(pf).then(function (r) { var sp = kiSpar(); merkUlest(sp, r); if (r.ulest) return tegn(); sp.vedlegg = r.vedlegg || null; sp.filnavn = r.vedlegg ? pf.name : ''; if (r.tekst) sp.tekst = (sp.tekst ? sp.tekst + '\n\n' : '') + r.tekst; tegn(); if (r.tekst) varsle('Teksten fra filen er lagt inn i feltet.'); })
        .catch(function (e) { varsle(feilmelding(e), true); });
    }
    else if (el.id === 'st-kk-fil' && el.files[0]) {
      var fil = el.files[0];
      lesVedlegg(fil).then(function (r) { var kk = T.fag.kiKviss; merkUlest(kk, r); if (r.ulest) return tegn(); kk.vedlegg = r.vedlegg || null; if (r.tekst) kk.grunnlag = (kk.grunnlag ? kk.grunnlag + '\n\n' : '') + r.tekst; kk.filnavn = r.vedlegg ? fil.name : ''; tegn(); if (r.tekst) varsle('Teksten fra filen er lagt inn i feltet.'); })
        .catch(function (e) { varsle(feilmelding(e), true); });
    }
    else if (el.id === 'st-skann-bilde' && el.files[0]) {
      var oppg = (document.getElementById('st-skann-oppg') || {}).value;
      lesBilde(el.files[0]).then(function (url) { var gml = T.skann || {}; T.skann = { bilde: url, valgt: gml.valgt, fri: gml.fri, oppgave: oppg || gml.oppgave || '' }; tegn(); }).catch(function (e) { varsle(e.message, true); });
    }
    else if (el.id === 'st-qskann' && el.files[0] && T.q) {
      // Skann i quizen før man svarer: bildet går til Dashman som sparring (hint, ikke svar) og blir med i «Vis hvordan du tenkte».
      lesBilde(el.files[0]).then(function (url) { T.q.bilde = url; tegn(); var kb = rot.querySelector('[data-h=quizDashman]'); if (kb) kb.click(); }).catch(function (e) { varsle(e.message, true); });
    }
    else if (el.id === 'st-lever' && el.files[0] && T.q) {
      lesBilde(el.files[0]).then(function (url) { T.q.bilde = url; tegn(); var kb = rot.querySelector('[data-h=leverBilde]'); if (kb) kb.click(); }).catch(function (e) { varsle(e.message, true); });
    }
    else if (el.id === 'st-bilde' && el.files[0]) {
      var tekst = (document.getElementById('st-forklaring') || {}).value || '';
      // Bildet vurderes med en gang: det holder å laste opp utregningen, ingen tekst trengs.
      lesBilde(el.files[0]).then(function (url) { T.q.bilde = url; T.q.tekst = tekst; tegn(); if (!T.q.venter) vurder(); }).catch(function (e) { varsle(e.message, true); });
    }
  });
  rot.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target.id === 'st-kode') finnKurs();
    else if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.classList.contains('st-klikk')) { ev.preventDefault(); ev.target.click(); }
  });
  // Tekstfelt i kursbyggeren: lagres fortløpende uten å tegne siden på nytt (markøren blir stående).
  function settSti(rotObj, sti, verdi) { var p = sti.split('.'), o = rotObj; for (var i = 0; i < p.length - 1; i++) o = o[p[i]]; o[p[p.length - 1]] = verdi; }
  rot.addEventListener('input', function (ev) {
    var el = ev.target;
    if (el.id === 'st-skann-oppg') { if (T.skann) T.skann.oppgave = el.value; var fb = document.getElementById('st-skann-forslag'); if (fb) fb.innerHTML = skannForslag(el.value); return; }
    if (el.id === 'st-oppg-sok') {
      var ord = el.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
      rot.querySelectorAll('.st-oppggruppe').forEach(function (g) {
        var n = 0;
        g.querySelectorAll('.st-oppgrad').forEach(function (b) { var ok = ord.every(function (w) { return b.dataset.sok.indexOf(w) >= 0; }); b.hidden = !ok; if (ok) n++; });
        g.hidden = !n; if (ord.length) g.open = n > 0 && n <= 40;
      });
      return;
    }
    // Arbeidskrav-redigereren: lagres i minnet til «Lagre», uten å tegne siden på nytt.
    if (T.fag && T.fag.ov && el.dataset) {
      if (el.dataset.ov) { T.fag.ov[el.dataset.ov] = el.value; return; }
      if (el.dataset.ovsp) { var sti = el.dataset.ovsp, tall = /\.variabler\.\d+\.(min|maks|steg)$/.test(sti); settSti(T.fag.ov.sporsmal, sti, tall ? el.value.replace(',', '.') : el.value);
        var si = +sti.split('.')[0], sp = T.fag.ov.sporsmal[si], boks = document.getElementById('st-eks-' + si);
        if (boks && erMal(sp)) { clearTimeout(boks.t); boks.t = setTimeout(function () { boks.innerHTML = eksHtml(provVariant(sp)); }, 400); }
        return; }
      if (el.dataset.kk === 'grunnlag') { T.fag.kiKviss.grunnlag = el.value; return; }
    }
    if (T.fag && el.dataset && el.dataset.spar) { kiSpar().tekst = el.value; return; }
    if (T.fag && T.fag.matRed && el.dataset && (el.dataset.mat || el.dataset.matplan || el.dataset.matslide || el.dataset.matki)) {
      var v = T.fag.matRed;
      if (el.dataset.matki) { if (el.dataset.matki === 'tekst') v.ki.tekst = el.value; return; }
      if (el.dataset.mat) v.tittel = el.value;
      else if (el.dataset.matplan) { var pp = el.dataset.matplan.split('.'); v.plan[+pp[0]][pp[1]] = pp[1] === 'min' ? (parseInt(el.value, 10) || 0) : el.value;
        var sum = v.plan.reduce(function (a, x) { return a + (+x.min || 0); }, 0), lg = +T.fag.u.ramme.lengde || 0, se = document.getElementById('st-plansum'); if (se) { se.textContent = 'Sum ' + sum + (lg ? ' av ' + lg : '') + ' min'; se.classList.toggle('st-feil', !!lg && sum > lg); } }
      else { var ps = el.dataset.matslide.split('.'), sl = v.slides[+ps[0]]; sl[ps[1]] = el.value; var vb = document.getElementById('st-sv-' + ps[0]); if (vb) { clearTimeout(vb.t); vb.t = setTimeout(function () { vb.innerHTML = slideHtml(sl, true); }, 300); } }
      lagreMat(); return;
    }
    if (T.fag && el.dataset && el.dataset.nybeskjed) { T.fag.nyBeskjed = T.fag.nyBeskjed || {}; T.fag.nyBeskjed[el.dataset.nybeskjed] = el.value; return; }
    if (T.fag && el.dataset && el.dataset.notat) { T.fag.notater = T.fag.notater || {}; T.fag.notater[el.dataset.notat] = el.value; lagreNotater(); return; }
    var felt = el.dataset && el.dataset.felt; if (!T.fag || !felt || felt === 'leggUT' || felt === 'fagNiva' || felt === 'utNiva' || felt === 'ukeFase') return;
    var u = T.fag.u;
    if (felt === 'mod') u.moduler[+el.dataset.m].navn = el.value;
    else if (felt === 'notat') u.moduler[+el.dataset.m].uker[+el.dataset.u].notat = el.value;
    else if (felt.indexOf('ramme.') === 0) { var n = parseInt(el.value, 10); u.ramme[felt.slice(6)] = isNaN(n) ? '' : Math.max(0, Math.min(felt === 'ramme.lengde' ? 600 : felt === 'ramme.startuke' ? 53 : 52, n)); }
    else u[felt] = el.value;
    planlagreFag();
  });

  // Ulagrede endringer i kursbyggeren lagres når siden lukkes.
  window.addEventListener('pagehide', function () { if (T.fag && T.fag.lagrer) { clearTimeout(T.fag.tid); lagreUtkast(); } });

  // Undervisere får en side tilpasset dem: egen overskrift og undertekst, og fagene først. Eksempelmodus viser studentens side.
  function settOverskrift() {
    if (!erUnderviser() || T.eksempel) return;
    var h = document.querySelector('#title-block-header .title, header h1.title'), u = document.querySelector('#title-block-header .subtitle, header .subtitle');
    if (h) h.textContent = 'Kurs og undervisning';
    if (u) u.textContent = 'Bygg kurs, lag arbeidskrav og følg studentene. Under «Løype» og «Profil» kan du prøve appen slik studentene ser den.';
    document.title = document.title.replace(/^Test deg selv/, 'Kurs og undervisning');
  }

  // ---------------------------------------------------------------- oppstart
  if (!window.fhKonto || !window.fhKonto.sattOpp) { rot.innerHTML = '<p class="st-ind">Innlogging er ikke satt opp ennå.</p>'; return; }
  Promise.all([
    fetch('sporsmal.json').then(function (r) { if (!r.ok) throw new Error('Fant ikke spørsmålene.'); return r.json(); }),
    fetch('../loyper.json').then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }).then(function (d) {
      if (!d || !d.sider) return;   // uten oversikten lenker vi til alle undertemaer
      var titler = {}; (d.temarekke || []).forEach(function (x) { titler[x.url] = x.tittel; });
      ALLE_LOYPER = d.loyper || [];
      LOYPER = ALLE_LOYPER.filter(function (x) { return x.uker && x.uker.length; }).concat(d.kursmaler || []);   // kursmaler: skjulte løyper, bare til kursbyggeren
      FINNES = {}; Object.keys(d.sider).forEach(function (k) { var u = d.sider[k].undertemaUrl; if (u) (FINNES[u] = FINNES[u] || []).push({ url: '..' + k, tittel: titler[k] || '', niva: d.sider[k].niva || '' }); });
    }),
    window.fhKonto(),
  ]).then(function (r) {
    S = r[0].struktur; K = r[0].katalog || r[0].struktur; Q = r[0].sporsmal; T.omrader = r[0].omrader || {}; k = r[2];
    // Nye spørsmål i banken («godkjenning»: «kreves») vises først når en administrator har godkjent dem (Min side).
    var vent = Q.filter(function (x) { return x.godkjenning === 'kreves'; });
    var gk = !vent.length ? Promise.resolve() : k.from('sporsmal_status').select('id,status').in('id', vent.map(function (x) { return x.id; })).then(function (s) {
      var ok = {}; ((s && s.data) || []).forEach(function (x) { if (x.status === 'godkjent') ok[x.id] = 1; });
      Q = Q.filter(function (x) { return x.godkjenning !== 'kreves' || ok[x.id]; });
    }, function () { Q = Q.filter(function (x) { return x.godkjenning !== 'kreves'; }); });
    return gk.then(function () { return k.auth.getSession(); });
  }).then(function (r) {
    var sesjon = r.data.session;
    // Påmelding fra QR-kode eller lenke (?kode=…): koden huskes gjennom innlogging/registrering.
    var lenkekode = (new URLSearchParams(location.search).get('kode') || '').trim().toUpperCase().slice(0, 12);
    try { if (lenkekode) localStorage.setItem('fh-paamelding', lenkekode); else lenkekode = localStorage.getItem('fh-paamelding') || ''; } catch (e) {}
    T.lenkekode = lenkekode;
    if (!sesjon) {
      rot.innerHTML = '<div class="st-kort st-viktig"><b>Logg inn for å bruke studieappen</b><p>Med en gratis konto får du en løype gjennom temaene, ukentlige quizer tilpasset nivået ditt og en kunnskapsprofil. Samme konto gjelder på alle nettstedene til Realfagsambassaden.</p>' +
        (lenkekode ? '<p><b>Du er på vei inn i et kurs (kode ' + esc(lenkekode) + ').</b> Lag en bruker eller logg inn, så kommer du rett til påmeldingen.</p>' : '') +
        '<p><a class="st-btn" href="../konto/index.html?neste=studie">Logg inn eller registrer deg</a></p></div>' +
        // Kom man hit fra QR-koden: vis med en gang hvordan appen legges på hjemskjermen (ikke når den alt er installert)
        ((window.fhApp && window.fhApp.installert) || matchMedia('(display-mode: standalone)').matches || navigator.standalone ? '' : '<div class="st-kort st-appkort"><b>📱 Få appen på telefonen eller nettbrettet</b>' + hjemskjermHjelp(true) + '</div>');
      return;
    }
    bruker = sesjon.user;
    return k.rpc('min_rolle').then(function (r) { var lagret = null; try { lagret = JSON.parse(localStorage.getItem('fh-rolle') || 'null'); } catch (e) {} T.rolle = r.data || (r.error && lagret && lagret.rolle) || 'student'; }).then(function () {
      var ex = /^#eksempel(?:-(.+))?$/.exec(location.hash);
      if (!ex || !erUnderviser()) return;
      var ekte = k;
      return (ex[1] ? Promise.all([ekte.from('kurs').select('*').eq('id', ex[1]).maybeSingle().then(sjekk), ekte.from('ovelser').select('*').eq('kurs', ex[1]).then(sjekk).catch(function () { return []; })])
        : Promise.resolve([null, []])).then(function (r) {
        T.eksempel = true; T.eksempelFag = r[0]; bruker = { id: 'eksempel', email: 'eksempelstudent' }; k = eksempelKlient(ekte, r[0], r[1]);
        if (r[0]) T.vis = 'kurs';
      });
    }).then(function () {
      settOverskrift();
      return hentAlt();
    }).then(function () {
      var ov = /^#ovelse-(.+)$/.exec(location.hash);
      if (ov && (T.ovelser || []).some(function (x) { return x.id === decodeURIComponent(ov[1]); })) return startOvelse(decodeURIComponent(ov[1]));
      var uv = /^#undervis-([^@]+)(?:@(.+))?$/.exec(location.hash);
      if (uv && erLarer() && !T.eksempel && apneUndervis(decodeURIComponent(uv[1]), uv[2] ? decodeURIComponent(uv[2]) : '')) return;
      var m = /^#fag-([^@]+)(?:@(.+))?$/.exec(location.hash);
      if (m && !T.eksempel && T.mine.some(function (c) { return c.id === m[1]; })) { T.vis = 'kurs'; apneKurs(m[1]); if (m[2]) T.fag.apneMat = decodeURIComponent(m[2]); }
      else if (location.hash === '#kurs' || location.hash === '#apne-kurs') { T.vis = 'kurs'; tegn(); setTimeout(function () { var h = document.getElementById('st-apne-kurs'); if (h) h.scrollIntoView({ block: 'start' }); }, 50); }
      else if (location.hash === '#fag' || (erLarer() && !T.eksempel && !location.hash)) { T.vis = 'kurs'; tegn(); }
      else if (/^#skann=/.test(location.hash)) { T.vis = 'skann'; T.skann = { velg: decodeURIComponent(location.hash.slice(7)) }; history.replaceState(null, '', location.pathname); tegn(); }
      else if (/^#(hjem|skann|profil|innstillinger)$/.test(location.hash)) { T.vis = location.hash.slice(1); tegn(); }
      else if (location.hash === '#dashman') { tegn(); setTimeout(function () { apneDashman(); }, 400); }
      else tegn();
      if (T.ny && !T.eksempel) lagreInn();
      if (T.lenkekode && !T.eksempel) {
        var kode = T.lenkekode; T.lenkekode = '';
        try { localStorage.removeItem('fh-paamelding'); } catch (e) {}
        if (location.search) history.replaceState(null, '', location.pathname + location.hash);
        finnKurs(kode);
      }
    });
  }).catch(function (e) {
    rot.innerHTML = '<p class="st-feil">Fikk ikke startet studieappen: ' + esc(feilmelding(e)) + '</p>';
  });

  // For testene (verktoy/sporsmal/test_studie.js)
  window.__studie = { T: T, mat: mat, tx: tx, skar: skar, get Q() { return Q; } };
}
