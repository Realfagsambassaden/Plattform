// Redigering i nettleseren med forhåndsvisning (Bens ønske 2. des. 2026). Bare for redaktører: administratorer og
// e-postene i REDAKTORER i hint-tjeneren. Lastes av forelesning-knapp.js når «✏️ Rediger siden» trykkes.
// Venstre: kildeteksten (Quarto-markdown) hentet fra lærebokrepoet. Høyre: forhåndsvisning som oppdateres mens du skriver
// (tilnærmet: bokser, formler og bilder vises, men ikke alt Quarto gjør). «Lagre utkast» (Ctrl/⌘+S) lagrer i redaktørens
// egen gren; «Send forslag» gjør alt som er lagret til én pull request. Lukker man med ulagrede endringer, får man en advarsel.
(function () {
  var API = ((document.querySelector('meta[name="fysikkhjelp-hint-api"]') || {}).content || '').replace(/\/hint\/?$/, '');
  function token() {
    return (window.fhKonto && window.fhKonto.sattOpp ? window.fhKonto().then(function (k) { return k.auth.getSession(); }) : Promise.reject())
      .then(function (r) { return r && r.data && r.data.session ? r.data.session.access_token : null; }).catch(function () { return null; });
  }
  function post(sti, data) {
    return token().then(function (t) {
      if (!t) throw new Error('Du må være logget inn.');
      return fetch(API + sti, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify(data || {}) });
    }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.feil || ('Feil ' + r.status)); return d; }); });
  }
  function lastMarked() {
    if (window.marked) return Promise.resolve();
    return new Promise(function (ok, nei) { var s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/marked@12/marked.min.js'; s.onload = ok; s.onerror = nei; document.head.appendChild(s); });
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // Quarto-markdown → HTML, omtrent som på nettstedet
  function tilHtml(qmd) {
    var t = qmd.replace(/\r/g, ''), tittel = '';
    var fm = t.match(/^---\n([\s\S]*?)\n---\n/);
    if (fm) { var m = fm[1].match(/^title:\s*"?(.*?)"?\s*$/m); tittel = m ? m[1] : ''; t = t.slice(fm[0].length); }
    var formler = [];
    function gjem(s) { formler.push(s); return '\u0000F' + (formler.length - 1) + '\u0000'; }
    t = t.replace(/```\{=html\}\n([\s\S]*?)```/g, function (_, h) { return gjem(h); });
    t = t.replace(/\$\$([\s\S]+?)\$\$/g, function (_, f) { return gjem('\\[' + esc(f) + '\\]'); });
    t = t.replace(/\$([^$\n]+?)\$/g, function (_, f) { return gjem('\\(' + esc(f) + '\\)'); });
    t = t.replace(/\{\{<\s*video\s+(\S+).*?>\}\}/g, function (_, u) { return gjem('<p class="rd-video">🎬 Video: ' + esc(u) + '</p>'); });
    t = t.replace(/<!--[\s\S]*?-->/g, '');
    t = t.replace(/(!\[[^\]]*\]\([^)]*\))\{[^}]*\}/g, '$1');
    t = t.replace(/(\[[^\]]*\]\([^)]*\))\{[^}]*\}/g, '$1');
    // Fenced divs (::: {.klasse tittel="…"})
    t = t.split('\n').map(function (l) {
      var a = l.match(/^\s*:{3,}\s*\{(.*)\}\s*$/);
      if (a) {
        var kl = (a[1].match(/\.([\w-]+)/g) || []).map(function (x) { return x.slice(1); }).join(' ');
        var tit = (a[1].match(/(?:title|tittel)="([^"]*)"/) || [])[1];
        var hode = tit ? '<p class="rd-boks-tittel">' + esc(tit) + '</p>' : /oppgave\b/.test(kl) ? '<p class="rd-boks-tittel">Oppgave</p>' : /fasit|losning/.test(kl) ? '<p class="rd-boks-tittel">' + (/fasit/.test(kl) ? 'Fasit' : 'Løsning') + '</p>' : '';
        return '\n<div class="rd-boks ' + esc(kl) + '">' + hode + '\n';
      }
      if (/^\s*:{3,}\s*$/.test(l)) return '\n</div>\n';
      return l;
    }).join('\n');
    var html = window.marked.parse(t);
    html = html.replace(/\u0000F(\d+)\u0000/g, function (_, i) { return formler[+i]; });
    return (tittel ? '<h1 class="rd-tittel">' + esc(tittel) + '</h1>' : '') + html;
  }

  function apne(repo, fil) {
    var o = document.createElement('div'); o.className = 'rd-overlegg';
    o.innerHTML = '<div class="rd-topp"><strong>✏️ Rediger siden</strong><span class="rd-fil">' + esc(fil) + '</span>' +
      '<input class="rd-melding" type="text" maxlength="120" placeholder="Hva har du endret? (kort, valgfritt)">' +
      '<button type="button" class="btn-chalk sekundar rd-lagre" disabled title="Lagrer i utkastet ditt (Ctrl/⌘+S)">💾 Lagre utkast</button>' +
      '<button type="button" class="btn-chalk rd-send" disabled title="Gjør alt du har lagret om til ett forslag (pull request)">📤 Send forslag</button>' +
      '<button type="button" class="btn-chalk sekundar rd-lukk">Lukk</button></div>' +
      '<p class="rd-status">Henter siden …</p>' +
      '<div class="rd-felt"><textarea class="rd-kilde" spellcheck="true" disabled></textarea><div class="rd-forhand"></div></div>';
    document.body.appendChild(o); document.documentElement.classList.add('rd-aapen');
    var kilde = o.querySelector('.rd-kilde'), forh = o.querySelector('.rd-forhand'), status = o.querySelector('.rd-status');
    var lagreK = o.querySelector('.rd-lagre'), sendK = o.querySelector('.rd-send'), melding = o.querySelector('.rd-melding');
    var sha = null, lagretTekst = '', ut = null, tid = null, opptatt = false;
    function ulagret() { return kilde.value !== lagretTekst; }
    function ikkeSendt() { return ut && !ut.sendt; }
    function knapper() { lagreK.disabled = opptatt || !ulagret(); sendK.disabled = opptatt || (!ulagret() && !ikkeSendt()); }
    function visUtkast(ekstra) {
      var t = '';
      if (ut && ut.sendt) t = 'Forslaget ditt er sendt (<a href="' + esc(ut.url) + '" target="_blank" rel="noopener">#' + ut.nr + '</a>). Det du lagrer nå, legges til i det samme forslaget til det er merget.';
      else if (ut) t = 'Du har et utkast med ' + ut.lagringer + ' lagring' + (ut.lagringer === 1 ? '' : 'er') + ' som ikke er sendt ennå. Lagre så mye du vil (også på andre sider), og trykk «Send forslag» når du er ferdig.';
      else t = 'Lagre underveis med «Lagre utkast» (Ctrl/⌘+S). Når du er ferdig, blir alt du har lagret ett forslag med «Send forslag».';
      if (ut && ut.konflikt) t = '⚠️ Noen har endret de samme linjene i læreboka som du har endret i utkastet ditt. Endringene dine er trygge, men konflikten må løses før forslaget kan merges (be Claude om hjelp). ' + t;
      status.innerHTML = (ekstra ? ekstra + ' ' : '') + t;
    }
    function oppdater() {
      try { forh.innerHTML = tilHtml(kilde.value); } catch (e) { forh.textContent = 'Kunne ikke vise forhåndsvisning: ' + e.message; return; }
      if (window.MathJax && MathJax.typesetPromise) { if (MathJax.typesetClear) MathJax.typesetClear([forh]); MathJax.typesetPromise([forh]).catch(function () {}); }
    }
    kilde.addEventListener('input', function () { clearTimeout(tid); tid = setTimeout(oppdater, 350); knapper(); });
    function lagre() {
      if (!ulagret() || opptatt) return Promise.resolve(true);
      opptatt = true; knapper(); status.textContent = 'Lagrer …';
      var tekst = kilde.value;
      return post('/rediger/lagre', { repo: repo, fil: fil, sha: sha, innhold: tekst, melding: melding.value.trim() })
        .then(function (d) { lagretTekst = tekst; if (d.sha) sha = d.sha; ut = d.utkast; melding.value = ''; opptatt = false; knapper(); visUtkast('✓ Lagret.'); return true; })
        .catch(function (e) { opptatt = false; knapper(); status.textContent = '⚠️ ' + e.message; return false; });
    }
    lagreK.addEventListener('click', lagre);
    sendK.addEventListener('click', function () {
      lagre().then(function (ok) {
        if (!ok) return;
        opptatt = true; knapper(); status.textContent = 'Sender forslaget …';
        return post('/rediger/send', { repo: repo, tittel: melding.value.trim() || undefined }).then(function (d) {
          ut = { sendt: true, url: d.url, nr: d.nr, lagringer: ut ? ut.lagringer : 1 }; opptatt = false; knapper();
          visUtkast('✓ Forslaget er sendt. Merge det på GitHub for å publisere.');
        });
      }).catch(function (e) { opptatt = false; knapper(); status.textContent = '⚠️ ' + e.message; });
    });
    function tasteSnarvei(e) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); lagre(); }
      if (e.key === 'Escape') lukk();
    }
    function forlat(e) { if (ulagret()) { e.preventDefault(); e.returnValue = ''; } }
    document.addEventListener('keydown', tasteSnarvei);
    window.addEventListener('beforeunload', forlat);
    function lukk() {
      // Ulagrede endringer mistes. Lagrede, men ikke sendte endringer tas vare på i utkastet til neste gang.
      if (ulagret() && !confirm('Du har endringer som ikke er lagret. De mistes hvis du lukker nå.\n\nLukke likevel?')) return;
      if (!ulagret() && ikkeSendt() && !confirm('Utkastet ditt er lagret, men ikke sendt som forslag. Det tas vare på og er her neste gang du åpner editoren, men det publiseres ikke før du trykker «Send forslag».\n\nLukke likevel?')) return;
      document.removeEventListener('keydown', tasteSnarvei); window.removeEventListener('beforeunload', forlat);
      o.remove(); document.documentElement.classList.remove('rd-aapen');
    }
    o.querySelector('.rd-lukk').addEventListener('click', lukk);
    Promise.all([post('/rediger/hent', { repo: repo, fil: fil }), lastMarked()]).then(function (r) {
      sha = r[0].sha; lagretTekst = kilde.value = r[0].innhold; kilde.disabled = false; ut = r[0].utkast;
      visUtkast(''); knapper(); oppdater(); kilde.focus();
    }).catch(function (e) { status.textContent = '⚠️ ' + e.message; });
  }
  window.fhRediger = {
    tilgang: function () { return API ? post('/rediger/tilgang').then(function (d) { return !!d.ok; }).catch(function () { return false; }) : Promise.resolve(false); },
    apne: apne,
  };
})();
