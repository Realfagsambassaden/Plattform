// Redigering i nettleseren med forhåndsvisning (Bens ønske 2. des. 2026). Bare for redaktører: administratorer og
// e-postene i REDAKTORER i hint-tjeneren. Lastes av forelesning-knapp.js når «✏️ Rediger siden» trykkes.
// Venstre: kildeteksten (Quarto-markdown) hentet fra lærebokrepoet. Høyre: forhåndsvisning som oppdateres mens du skriver
// (tilnærmet: bokser, formler og bilder vises, men ikke alt Quarto gjør). «Lagre i utkastet» legger endringen i redaktørens
// samle-PR i lærebokrepoet (én per redaktør og repo); alt publiseres samlet når den er merget.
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
      '<input class="rd-melding" type="text" maxlength="120" placeholder="Hva har du endret? (kort)">' +
      '<button type="button" class="btn-chalk rd-send" disabled>Lagre i utkastet</button><button type="button" class="btn-chalk sekundar rd-lukk">Lukk</button></div>' +
      '<p class="rd-status">Henter siden …</p>' +
      '<div class="rd-felt"><textarea class="rd-kilde" spellcheck="true" disabled></textarea><div class="rd-forhand"></div></div>';
    document.body.appendChild(o); document.documentElement.classList.add('rd-aapen');
    var kilde = o.querySelector('.rd-kilde'), forh = o.querySelector('.rd-forhand'), status = o.querySelector('.rd-status'), send = o.querySelector('.rd-send');
    var sha = null, original = '', tid = null;
    function oppdater() {
      try { forh.innerHTML = tilHtml(kilde.value); } catch (e) { forh.textContent = 'Kunne ikke vise forhåndsvisning: ' + e.message; return; }
      if (window.MathJax && MathJax.typesetPromise) { if (MathJax.typesetClear) MathJax.typesetClear([forh]); MathJax.typesetPromise([forh]).catch(function () {}); }
    }
    kilde.addEventListener('input', function () { clearTimeout(tid); tid = setTimeout(oppdater, 350); send.disabled = kilde.value === original; });
    function lukk() {
      if (kilde.value !== original && !confirm('Du har endringer som ikke er sendt. Lukke likevel?')) return;
      o.remove(); document.documentElement.classList.remove('rd-aapen');
    }
    o.querySelector('.rd-lukk').addEventListener('click', lukk);
    Promise.all([post('/rediger/hent', { repo: repo, fil: fil }), lastMarked()]).then(function (r) {
      sha = r[0].sha; original = kilde.value = r[0].innhold; kilde.disabled = false;
      var ut = r[0].utkast;
      status.innerHTML = ut
        ? 'Du har et åpent utkast (<a href="' + esc(ut.url) + '" target="_blank" rel="noopener">forslag #' + ut.nr + '</a>). Teksten her har med endringene dine som ikke er publisert ennå. Nye endringer legges i det samme utkastet.'
        : 'Endringene samles i ett utkast (en pull request) til du merger det. Du kan lagre mange ganger og på flere sider før du publiserer.';
      oppdater();
    }).catch(function (e) { status.textContent = '⚠️ ' + e.message; });
    send.addEventListener('click', function () {
      send.disabled = true; status.textContent = 'Sender …';
      post('/rediger/lagre', { repo: repo, fil: fil, sha: sha, innhold: kilde.value, melding: o.querySelector('.rd-melding').value.trim() || 'Endring fra nettleseren' })
        .then(function (d) {
          original = kilde.value; if (d.sha) sha = d.sha; o.querySelector('.rd-melding').value = '';
          status.innerHTML = '✓ Lagret i utkastet ditt (<a href="' + esc(d.pr) + '" target="_blank" rel="noopener">forslag #' + d.nr + '</a>). Fortsett gjerne her eller på andre sider; alt samles der. Merge det på GitHub når du vil publisere.';
        }).catch(function (e) { status.textContent = '⚠️ ' + e.message; send.disabled = false; });
    });
  }
  window.fhRediger = {
    tilgang: function () { return API ? post('/rediger/tilgang').then(function (d) { return !!d.ok; }).catch(function () { return false; }) : Promise.resolve(false); },
    apne: apne,
  };
})();
