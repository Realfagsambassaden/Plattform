#!/usr/bin/env python3
"""Bygger temastrukturen for nettstedet: temasider, områdesider, løyper, sidemeny og toppmeny.
Bruk: python3 tema.py <prosjektmappe>   (kjøres etter meny.py og fag.py)

Grunnmuren er tema.yml (område → temaer → undertemaer). Innholdssider kobles til temaer fra:
  - løyper i loyper/*.yml (gammelt format: kapittel/side → tema)
  - fag fra malen: «tema: <tema-id>» og «undertema: <id>» i toppen av .qmd-fila (se _fag.json fra fag.py).
    De gamle navnene «emne:» og «delemne:» godtas fortsatt.
Ordet «emne» brukes ikke om temaene, fordi det også betyr et kurs (emnekode, emnebeskrivelse).
Løyper er ordnede lister av sider (et kurs, f.eks. TRES0312). Skriver også loyper.json, som
assets/js/loype.js bruker til «Forrige / Neste» og temalenken øverst på hver side."""
import json, re, sys
from html import escape
from pathlib import Path
import yaml

P = Path(sys.argv[1]).resolve()
E = yaml.safe_load((P / 'tema.yml').read_text(encoding='utf-8'))
omrader = E['omrader']
# Navnet på nettstedet (fysikkhjelp.no, matematikkhjelp.no …) hentes fra _quarto.yml, så samme verktøy brukes for alle.
_m = re.search(r'^  title:\s*"?([^"\n]+)"?\s*$', (P / '_quarto.yml').read_text(encoding='utf-8'), re.M)
NETTSTED = _m.group(1) if _m else 'nettstedet'
HAR_DEKNING = (P / 'dekning.qmd').exists()
HAR_LARER = (P / 'larer' / 'index.qmd').exists()
tema_info = {}                       # tema-id → (område, tema)
for o in omrader:
    for e in o['temaer']:
        tema_info[e['id']] = (o, e)
        # Undertemaer: listen i tema.yml + «oppgaver» (sammensatte oppgaver, sist i hvert tema)
        e['undertemaer'] = list(e.get('undertemaer') or e.get('delemner') or []) + [{'id': 'oppgaver', 'tittel': 'Sammensatte oppgaver'}]
NIVAER = [('forkurs', 'Forkurs'), ('ingenior', 'Ingeniør'), ('fordypning', 'Fordypning')]
NIVA_NAVN = dict(NIVAER)
# Undertemasiden: finnes stoffet bare på ett nivå, sendes man rett dit. Ellers må man velge (Bens ønske 2. des. 2026);
# lenker til undertemaer åpner en velg-nivå-boks (assets/js/finn-tema.js). Det sist valgte nivået («fh-niva») er uthevet.
VIDERE = """<script>(function(){try{if(/[?&]alle=1/.test(location.search))return;
var n=document.querySelectorAll('.dl-niva');if(n.length===1){var a=n[0].querySelector('a.dl-kort');if(a)location.replace(a.href);}}catch(e){}})();</script>"""
# Temasiden: bare kolonnen for valgt nivå, med en lenke for å se alle.
BARE_NIVA = """<script>(function(){try{var n=localStorage.getItem('fh-niva'),t=document.querySelector('.niva-tabell');if(!n||!t||!t.querySelector('th[data-nv="'+n+'"]'))return;
t.querySelectorAll('[data-nv]').forEach(function(c){if(c.getAttribute('data-nv')!==n)c.hidden=true;});
var p=document.createElement('p');p.className='niva-vist';p.innerHTML='Viser nivået du har valgt. <a href="#">Vis alle nivåer</a>';
p.querySelector('a').onclick=function(e){e.preventDefault();t.querySelectorAll('[data-nv]').forEach(function(c){c.hidden=false;});p.remove();};
t.parentNode.insertBefore(p,t);}catch(e){}})();</script>"""
def topp(t, felt):
    m = re.search(r'^' + felt + r':\s*"?([\w-]+)"?\s*(#.*)?$', t.split('\n---', 1)[0], re.M)
    return m.group(1) if m else None

sider_per_tema = {eid: [] for eid in tema_info}   # tema → [side]
side_tema = {}                                    # qmd-sti → tema-id
loyper = []
uten_tema = []

def tittel_av(f):
    m = re.search(r'^title:\s*"?(.*?)"?\s*$', f.read_text(encoding='utf-8'), re.M)
    return m.group(1).replace('\\"', '"') if m else f.stem

def koble(sti, tittel, eid, kilde, undertema=None, niva=None):
    if eid not in tema_info:
        print(f'  ADVARSEL: ukjent tema «{eid}» for {sti}'); uten_tema.append((sti, tittel, kilde)); return
    gyldige = {d['id'] for d in tema_info[eid][1]['undertemaer']}
    if undertema and undertema not in gyldige:
        print(f'  ADVARSEL: ukjent undertema «{undertema}» i temaet {eid} for {sti}'); undertema = None
    if niva and niva not in NIVA_NAVN:
        print(f'  ADVARSEL: ukjent nivå «{niva}» for {sti}'); niva = None
    sider_per_tema[eid].append({'qmd': sti, 'tittel': tittel, 'kilde': kilde, 'undertema': undertema, 'niva': niva})
    side_tema[sti] = eid

# ---- løyper (forkurset fra kompendiet)
for lf in sorted((P / 'loyper').glob('*.yml')):
    L = yaml.safe_load(lf.read_text(encoding='utf-8'))
    if L.get('kilde') != 'forkurs': continue
    toc = json.loads((P / 'forkurs' / '_innhold.json').read_text(encoding='utf-8'))
    kob = L.get('temaer') or L.get('emner') or {}
    rekke = []
    for c in toc:
        for s in c['sider']:
            stem = s['fil'][:-4]; sti = f"forkurs/{c['dir']}/{s['fil']}"
            eid = kob.get(f"{c['dir']}/{stem}") or kob.get(c['dir'])
            if eid: koble(sti, s['tittel'], eid, L['tittel'], (L.get('undertemaer') or L.get('delemner') or {}).get(f"{c['dir']}/{stem}"), L.get('niva'))
            else: uten_tema.append((sti, s['tittel'], L['tittel']))
            rekke.append({'qmd': sti, 'tittel': s['tittel'], 'kapittel': c['tittel']})
    struktur = [{'tittel': None, 'kapitler': [{'tittel': c['tittel'], 'href': f"forkurs/{c['dir']}/index.qmd",
                  'sider': [f"forkurs/{c['dir']}/{s['fil']}" for s in c['sider']]} for c in toc]}]
    loyper.append({**{k: L.get(k) for k in ('id', 'tittel', 'institusjon', 'emnekode', 'beskrivelse')},
                   'oversikt': 'forkurs/index.qmd', 'sider': rekke, 'struktur': struktur})

# ---- fag fra malen
fag_f = P / '_fag.json'
fag_liste = json.loads(fag_f.read_text(encoding='utf-8')) if fag_f.exists() else []
for f in fag_liste:
    for k in f['kapitler']:
        for s in k['sider']:
            sti = f"{f['kortnavn']}/kapitler/{k['dir']}/{s['fil']}"
            tekst = (P / sti).read_text(encoding='utf-8')
            tid = topp(tekst, 'tema') or topp(tekst, 'emne')          # «emne:»/«delemne:» er gamle navn, godtas fortsatt
            if tid: koble(sti, s['tittel'], tid, f['tittel'], topp(tekst, 'undertema') or topp(tekst, 'delemne'), topp(tekst, 'niva') or f.get('niva'))
            else: uten_tema.append((sti, s['tittel'], f['tittel']))

# ---- løyper som følger et fag fra malen (kilde: fag, fag: <kortnavn>): sidene i fagets rekkefølge
for lf in sorted((P / 'loyper').glob('*.yml')):
    L = yaml.safe_load(lf.read_text(encoding='utf-8'))
    if L.get('kilde') != 'fag': continue
    f = next((x for x in fag_liste if x['kortnavn'] == L.get('fag')), None)
    if not f: continue
    rekke = [{'qmd': f"{f['kortnavn']}/kapitler/{k['dir']}/{s['fil']}", 'tittel': s['tittel'], 'kapittel': k['tittel']}
             for k in f['kapitler'] for s in k['sider']]
    struktur = []
    for i, k in enumerate(f['kapitler'], 1):
        if not struktur or struktur[-1]['tittel'] != (k.get('del') or None):
            struktur.append({'tittel': k.get('del') or None, 'kapitler': []})
        struktur[-1]['kapitler'].append({'tittel': k['tittel'],
            'href': f"{f['kortnavn']}/kapitler/{k['dir']}/index.qmd" if k.get('har_index') else None,
            'sider': [f"{f['kortnavn']}/kapitler/{k['dir']}/{s['fil']}" for s in k['sider']]})
    loyper.append({**{k: L.get(k) for k in ('id', 'tittel', 'institusjon', 'emnekode', 'beskrivelse')},
                   'oversikt': f"{f['kortnavn']}/index.qmd", 'sider': rekke, 'struktur': struktur, 'niva': L.get('niva') or f.get('niva')})

# ---- løyper som plukker sider (kilde: utvalg): et kurs som bruker et utvalg sider, i kursets rekkefølge.
#   kapitler: [{tittel, uke (valgfri), tekst (valgfri), sider: [<kortnavn>/kapitler/<kap>/<side>.qmd, …]}]
# Lager oversiktssiden loyper/<id>.qmd: én overskrift per kapittel med lenker til sidene. Forelesningsknappen
# (assets/js/forelesning-knapp.js) setter en ▶-knapp ved hvert kapittel.
for lf in sorted((P / 'loyper').glob('*.yml')):
    L = yaml.safe_load(lf.read_text(encoding='utf-8'))
    if L.get('kilde') != 'utvalg': continue
    rekke, kaps, uker_kap, q = [], [], [], ['---', f'title: "{L["tittel"]}"']
    if L.get('emnekode') or L.get('institusjon'):
        q.append('subtitle: "' + ' · '.join(x for x in (L.get('institusjon'), L.get('emnekode')) if x) + '"')
    q += ['toc: false', '---', '', '::: {.intro}', '', L.get('beskrivelse', ''), '', ':::', '']
    if L.get('tekst'): q += [L['tekst'].strip(), '']
    for k in L.get('kapitler') or []:
        # En uke kan deles i økter: «okter: [{tittel, sider}, …]» i stedet for «sider». Sidene leses i den rekkefølgen.
        okter = k.get('okter') or []
        if okter: k = {**k, 'sider': [x for o in okter for x in (o.get('sider') or [])]}
        finnes = [x for x in k.get('sider') or [] if (P / x).exists()]
        for x in k.get('sider') or []:
            if x not in finnes: print(f'  ADVARSEL: løypa {L["id"]} viser til {x}, som ikke finnes')
        if not finnes and not k.get('uke'): continue
        # Et kapittel uten sider, men med uke (påske, repetisjon), blir en uke uten undertemaer i kursbyggeren.
        q.append(f'### {k["tittel"]}' + (f' <span class="loype-uke">uke {k["uke"]}</span>' if k.get('uke') else ''))
        q.append('')
        if k.get('tekst'): q += [k['tekst'].strip(), '']
        okt_start = {}
        for i, o in enumerate(okter):
            forste = next((x for x in (o.get('sider') or []) if x in finnes), None)
            if forste and forste not in okt_start: okt_start[forste] = f'Økt {i + 1}' + (f': {o["tittel"]}' if o.get('tittel') else '')
        for x in finnes:
            t = tittel_av(P / x)
            if x in okt_start: q += ['', f'**{okt_start[x]}**', '']
            q.append(f'- [{t}](../{x})')
            rekke.append({'qmd': x, 'tittel': t, 'kapittel': k['tittel']})
        q.append('')
        kaps.append({'tittel': k['tittel'], 'href': None, 'sider': finnes})
        # Undertemaene kapitlet dekker (tema/undertema), i sidenes rekkefølge. Kursbyggeren i appen bruker dem
        # til «Bygg etter løype»: én modul per kapittel, med ukene fra løypa.
        ut = []
        for x in finnes:
            side = next((s for s in sider_per_tema.get(side_tema.get(x), []) if s['qmd'] == x), None)
            if side and side['undertema'] and f"{side_tema[x]}/{side['undertema']}" not in ut: ut.append(f"{side_tema[x]}/{side['undertema']}")
        # Arbeidskrav per økt: «<lærebok>/kapitler/<kap>/<side>.qmd: <oppgavetittel>». Studieappen finner oppgaven i oppgaver.json.
        def krav_av(refs):
            l = []
            for ref in refs:
                sti, _, tit = ref.partition(': ')
                if not (P / sti).exists(): print(f'  ADVARSEL: løypa {L["id"]}: arbeidskrav på {sti}, som ikke finnes'); continue
                if tit.strip() not in (P / sti).read_text(encoding='utf-8'): print(f'  ADVARSEL: løypa {L["id"]}: fant ikke oppgaven «{tit.strip()}» på {sti}')
                l.append({'url': '/' + sti.replace('.qmd', '.html'), 'tittel': tit.strip()})
            return l
        def ut_av(sider):
            l = []
            for x in sider:
                if x not in finnes: continue
                side = next((s for s in sider_per_tema.get(side_tema.get(x), []) if s['qmd'] == x), None)
                if side and side['undertema'] and f"{side_tema[x]}/{side['undertema']}" not in l: l.append(f"{side_tema[x]}/{side['undertema']}")
            return l
        uker_kap.append({'tittel': k['tittel'], 'uke': str(k.get('uke') or ''), 'undertemaer': ut, **({'tekst': k['tekst'].strip()} if k.get('tekst') else {}),
                         **({'okter': [{'tittel': o.get('tittel', ''), 'undertemaer': ut_av(o.get('sider') or []), 'arbeidskrav': krav_av(o.get('arbeidskrav') or [])} for o in okter]} if okter else {})})
    # Skjulte løyper (skjult: true) er kursmaler for en underviser: ingen offentlig side, ikke i lister eller navigasjon.
    # Studentene ser planen bare i kurset de er meldt på (med kode eller QR). Kursbyggeren får dem i loyper.json → kursmaler.
    if L.get('skjult'):
        (P / 'loyper' / f'{L["id"]}.qmd').unlink(missing_ok=True)
    else:
        (P / 'loyper' / f'{L["id"]}.qmd').write_text('\n'.join(q), encoding='utf-8')
    loyper.append({**{k: L.get(k) for k in ('id', 'tittel', 'institusjon', 'emnekode', 'beskrivelse', 'skjult')},
                   'oversikt': f'loyper/{L["id"]}.qmd', 'sider': rekke, 'struktur': [{'tittel': None, 'kapitler': kaps}], 'niva': L.get('niva'), 'uker': uker_kap})

def html(q): return '/' + q.replace('.qmd', '.html')

# ---- generer sider
UT = P / 'tema'
if UT.exists():
    for x in UT.rglob('*.qmd'): x.unlink()
UT.mkdir(exist_ok=True)

def antall(o): return sum(len(sider_per_tema[e['id']]) for e in o['temaer'])

def alias(o, e, under=None):
    """Gamle adresser for en temaside: /emner/… og, når temaet er flyttet fra et annet område (flyttet_fra i tema.yml), /tema/<gammelt område>/…"""
    hale = f'{e["id"]}/{under}.html' if under else f'{e["id"]}.html'
    a = [f'/emner/{x}/{hale}' for x in [o['id'], *(e.get('flyttet_fra') or [])]] + [f'/tema/{x}/{hale}' for x in (e.get('flyttet_fra') or [])]
    return 'aliases: [' + ', '.join(f'"{x}"' for x in a) + ']'

# Nummer og lærebok for hver side (1.2.1, Ingeniørfysikk), til oversikten for lærere
SIDE_NR = {f'{f["kortnavn"]}/kapitler/{k["dir"]}/{x["fil"]}': (x.get('nr', ''), f['tittel']) for f in fag_liste for k in f['kapitler'] for x in k['sider']}
# tema/index.qmd
# Temasidene er tatt bort for studentene (Bens beslutning 2. des. 2026): alt stoffet leses i lærebøkene. Denne oversikten
# over alle temaene på tvers av nivåene ligger under «For lærere» i Lærebøker-menyen.
q = ['---', 'title: "Oversikt over temaene"', 'aliases: ["/emner/index.html"]', f'subtitle: "For lærere: et kart over hvor hvert tema står i lærebøkene. Alt innhold ligger i lærebøkene."',
     'toc: false', 'page-layout: full', '---', '', '```{=html}', '<div class="omrader">']
for o in omrader:
    n = antall(o); live = n > 0
    q.append(f'<div class="omrade{"" if live else " tomt"}" id="{o["id"]}">')
    q.append(f'  <a class="omr-hode" href="#{o["id"]}">')
    if o.get('bilde'): q.append(f'    <img src="../assets/img/tegninger/{o["bilde"]}.webp" alt="" loading="lazy">')
    q.append(f'    <span class="omr-navn">{o["tittel"]}</span>' + ('' if live else '<em class="pill off">kommer</em>') + '</a>')
    q.append(f'  <p class="omr-beskr">{o.get("beskrivelse", "")}</p><ul>')
    for e in o['temaer']:
        k = len(sider_per_tema[e['id']])
        # Kart, ikke innhold (Bens beslutning 2. des. 2026): hvert undertema lenker rett til sidene i lærebøkene, med
        # lærebok og nummer, så ingen kan være i tvil om hvilken lærebok de havner i.
        ss_e = sider_per_tema[e['id']]
        und = [d for d in e['undertemaer'] if any(x['undertema'] == d['id'] for x in ss_e)]
        def sidelenke(x):
            nr, bok = SIDE_NR.get(x['qmd'], ('', x['kilde']))
            return f'<a class="ov-side" href="../{x["qmd"].replace(".qmd", ".html")}"><span class="ov-bok">{escape(bok)}</span> {nr} {escape(x["tittel"])}</a>'
        q.append(f'    <li><span class="ov-tema{"" if k else " tom"}">{e["tittel"]}</span>'
                 + ('<ul>' + ''.join(f'<li>{escape(d["tittel"])}' + ''.join(sidelenke(x) for x in ss_e if x['undertema'] == d['id']) + '</li>' for d in und) + '</ul>' if und else '') + '</li>')
    q.append('  </ul>\n</div>')
q += ['</div>', '```', '']
(UT / 'index.qmd').write_text('\n'.join(q), encoding='utf-8')

kursmaler = [L for L in loyper if L.get('skjult')]
loyper = [L for L in loyper if not L.get('skjult')]

def i_loyper(sti):
    ut = []
    for L in loyper:
        for i, s in enumerate(L['sider'], 1):
            if s['qmd'] == sti: ut.append((L, i))
    return ut

for o in omrader:
    (UT / o['id']).mkdir(exist_ok=True)
    # Områdesiden finnes bare som videresending til oversikten (gamle lenker og søkemotorer).
    q = ['---', f'title: "{o["tittel"]}"', f'aliases: ["/emner/{o["id"]}/index.html"]', 'toc: false', '---', '',
         f'<meta http-equiv="refresh" content="0; url=../index.html#{o["id"]}">', '',
         f'Siden er flyttet. [Gå til oversikten over temaene](../index.qmd#{o["id"]}).', '']
    (UT / o['id'] / 'index.qmd').write_text('\n'.join(q), encoding='utf-8')
    for e in o['temaer']:
        ss = sider_per_tema[e['id']]
        # Temasiden er en velg-nivå-side: sidene om temaet i hver lærebok (ett nivå → rett dit).
        q = ['---', f'title: "{e["tittel"]}"', alias(o, e), f'subtitle: "{o["tittel"]}"', 'toc: false', '---', '']
        if ss:
            nvt = [(k, t) for k, t in NIVAER if any(x['niva'] == k for x in ss)] + ([(None, 'Annet')] if any(not x['niva'] for x in ss) else [])
            if len(nvt) > 1: q.append('Temaet finnes i flere lærebøker. Velg nivået som passer deg.\n')
            q += ['```{=html}', '<div class="dl-nivaer">']
            for k, t in nvt:
                q.append(f'<section class="dl-niva" data-nv="{k or ""}"><h2>{t}</h2>' + ''.join(
                    f'<a class="dl-kort" href="../../{x["qmd"].replace(".qmd", ".html")}"><span class="dl-tittel">{SIDE_NR.get(x["qmd"], ("", ""))[0]} {escape(x["tittel"])}</span><span class="tema-kilde">Lærebok: {escape(x["kilde"])}</span></a>'
                    for x in ss if x['niva'] == k) + '</section>')
            q += ['</div>', VIDERE, '```', '']
        else:
            q += ['::: {.callout-note title="Kommer"}', 'Vi har ikke stoff om dette temaet ennå.', ':::', '']
        (UT / o['id'] / f'{e["id"]}.qmd').write_text('\n'.join(q), encoding='utf-8')
        # Én side per undertema: velg nivå
        for d in e['undertemaer']:
            dss = [x for x in ss if x['undertema'] == d['id']]
            if not dss: continue
            (UT / o['id'] / e['id']).mkdir(exist_ok=True)
            dq = ['---', f'title: "{d["tittel"]}"', alias(o, e, d['id']), f'subtitle: "{e["tittel"]} · {o["tittel"]}"', 'toc: false', '---', '',
                  ]
            nv = [(k, t) for k, t in NIVAER if any(x['niva'] == k for x in dss)] + ([(None, 'Annet')] if any(not x['niva'] for x in dss) else [])
            if len(dss) > 1: dq.append('Stoffet finnes på flere nivåer. Velg det som passer deg.\n')
            dq += ['```{=html}', '<div class="dl-nivaer">']
            for k, t in nv:
                dq.append(f'<section class="dl-niva" data-nv="{k or ""}"><h2>{t}</h2>' + ''.join(
                    f'<a class="dl-kort" href="../../../{x["qmd"].replace(".qmd", ".html")}"><span class="dl-tittel">{SIDE_NR.get(x["qmd"], ("", ""))[0]} {escape(x["tittel"])}</span><span class="tema-kilde">Lærebok: {escape(x["kilde"])}</span></a>'
                    for x in dss if x['niva'] == k) + '</section>')
            dq += ['</div>', VIDERE, '```', '']
            (UT / o['id'] / e['id'] / f'{d["id"]}.qmd').write_text('\n'.join(dq), encoding='utf-8')

# løyper/index.qmd
LU = P / 'loyper'; LU.mkdir(exist_ok=True)
q = ['---', 'title: "Løyper"', 'subtitle: "En løype er en vei gjennom temaene for et bestemt kurs. Følg en ferdig løype, eller lag din egen."',
     'toc: false', '---', '', '```{=html}', '<div class="loyper">']
for L in loyper:
    meta = ' · '.join(x for x in (L.get('institusjon'), L.get('emnekode'), f'{len(L["sider"])} sider') if x)
    q.append(f'<a class="loype" href="../{L["oversikt"].replace(".qmd", ".html")}"><span class="status">Løype</span><h3>{L["tittel"]}</h3><p class="loype-meta">{meta}</p><p>{L.get("beskrivelse", "")}</p></a>')
if HAR_DEKNING: q.append('<a class="loype egen" href="../dekning.html"><span class="status">Lag din egen</span><h3>Har du et annet kurs?</h3><p>Lim inn emnebeskrivelsen, så finner vi sidene som passer og lager en løype for deg.</p></a>')
q += ['</div>', '```', '']
(LU / 'index.qmd').write_text('\n'.join(q), encoding='utf-8')

# loyper.json for forrige/neste og temalenke
side_info = {}
# Posisjon i læreboka for linja øverst på siden (Ingeniørfysikk › 1 Mekanikk › 1.2 Kinematikk)
bok_pos = {}
for f in fag_liste:
    deler = {x: d for d in (f.get('deler') or []) for x in d['kapitler']}
    for k in f['kapitler']:
        d = deler.get(k['dir'])
        kap_url = f'/{f["kortnavn"]}/kapitler/{k["dir"]}/index.html' if k.get('har_index') else None
        for x in k['sider']:
            bok_pos[f'{f["kortnavn"]}/kapitler/{k["dir"]}/{x["fil"]}'] = {
                'bok': f['tittel'], 'bokUrl': f'/{f["kortnavn"]}/index.html',
                'del': f'{d["nr"]} {d["tittel"]}' if d else None, 'delUrl': f'/{f["kortnavn"]}/del-{d["nr"]}.html' if d else None,
                'kap': f'{k["nr"]} {k["tittel"]}', 'kapUrl': kap_url}
for sti, eid in side_tema.items():
    o, e = tema_info[eid]
    side = next(x for x in sider_per_tema[eid] if x['qmd'] == sti)
    dl = next((d for d in e['undertemaer'] if d['id'] == side['undertema']), None)
    tvillinger = [{'url': html(x['qmd']), 'tittel': x['tittel'], 'kilde': x['kilde'], 'niva': NIVA_NAVN.get(x['niva'], '')}
                  for x in sider_per_tema[eid] if dl and dl['id'] != 'oppgaver' and x['undertema'] == dl['id'] and x['qmd'] != sti]
    side_info[html(sti)] = {'tema': e['tittel'], 'temaUrl': f'/tema/{o["id"]}/{e["id"]}.html', 'omrade': o['tittel'],
                            'undertema': dl['tittel'] if dl else None,
                            'undertemaUrl': f'/tema/{o["id"]}/{e["id"]}/{dl["id"]}.html' if dl else None, 'niva': NIVA_NAVN.get(side['niva'], ''), 'tvillinger': tvillinger, **bok_pos.get(sti, {})}
# Undertema-id (tema/undertema) for hver side, brukt til «krever» på sammensatte oppgaver (assets/js/loype.js)
side_ut = {}
for sti, eid in side_tema.items():
    side = next(x for x in sider_per_tema[eid] if x['qmd'] == sti)
    if side.get('undertema'): side_ut[sti] = f"{eid}/{side['undertema']}"
# Temarekka: alle sider i menyrekkefølge (område → tema → undertema), brukt til forrige/neste på samme nivå
temarekke = []
for o in omrader:
    for e in o['temaer']:
        ss = sider_per_tema[e['id']]
        rekkef = [d['id'] for d in e['undertemaer']] + [None]
        for did in rekkef:
            for x in ss:
                if x['undertema'] == did:
                    temarekke.append({'url': html(x['qmd']), 'tittel': x['tittel'], 'niva': x['niva'] or '', 'omrade': o['tittel'], 'tema': e['tittel']})
# Kursbyggerens katalog (studie/sporsmal.json → katalog) lages på nytt fra tema.yml ved hver bygging, så nye og
# omdøpte undertemaer (f.eks. «Kretser») og «Sammensatte oppgaver» alltid er med. Spørsmålene i fila røres ikke.
_bank = P / 'studie' / 'sporsmal.json'
if _bank.exists():
    try:
        _b = json.loads(_bank.read_text(encoding='utf-8'))
        _b['katalog'] = {e['id']: {'omrade': o['id'], 'tittel': e['tittel'], 'undertemaer': {d['id']: d['tittel'] for d in e['undertemaer']}}
                         for o in omrader for e in o['temaer'] if e.get('undertemaer')}
        _bank.write_text(json.dumps(_b, ensure_ascii=False, indent=0), encoding='utf-8')
    except Exception as _e:
        print('ADVARSEL: fikk ikke oppdatert katalogen i studie/sporsmal.json:', _e)

# ---- tema-sok.json for «Finn tema»: undertemaer, temaer og begreper, med lenke per nivå
sok = []
for o in omrader:
    for e in o['temaer']:
        ss = sider_per_tema[e['id']]
        if not ss: continue
        for d in e['undertemaer']:
            dss = [x for x in ss if x['undertema'] == d['id']]
            if not dss or d['id'] == 'oppgaver': continue
            nv = {}
            for x in dss: nv.setdefault(x['niva'] or 'annet', html(x['qmd']))
            sok.append({'t': d['tittel'], 'hvor': f"{e['tittel']} · {o['tittel']}", 'nv': nv, 'u': f"/tema/{o['id']}/{e['id']}/{d['id']}.html"})
        # Også et helt tema leder inn i en lærebok: første side om temaet på hvert nivå (ingen felles temaside).
        nvt = {}
        for x in ss: nvt.setdefault(x['niva'] or 'annet', html(x['qmd']))
        sok.append({'t': e['tittel'], 'hvor': o['tittel'], 'nv': nvt})
_begrep = {}
for f in fag_liste:
    for k in f['kapitler']:
        for s_ in k['sider']:
            sti = f"{f['kortnavn']}/kapitler/{k['dir']}/{s_['fil']}"
            fm = re.match(r'^---\n(.*?)\n---', (P / sti).read_text(encoding='utf-8'), re.S)
            m = fm and re.search(r'^begreper:\s*(\[.*\])\s*$', fm.group(1), re.M)
            if not m: continue
            try: bl = json.loads(m.group(1))
            except ValueError: continue
            niva = f.get('niva') or 'annet'
            for b_ in bl[:1] + [x for x in bl[1:] if x[0].isupper()]:   # første form + egennavn (unngår bøyningsformer)
                _begrep.setdefault(b_.lower(), {'t': b_, 'hvor': s_['tittel'], 'nv': {}})['nv'].setdefault(niva, html(sti))
sok += list(_begrep.values())
sok.sort(key=lambda x: x['t'].lower())
(P / 'tema-sok.json').write_text(json.dumps({'nivanavn': NIVA_NAVN, 'liste': sok}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')

(P / 'loyper.json').write_text(json.dumps({
    'temarekke': temarekke, 'nivanavn': NIVA_NAVN,
    'loyper': [{'id': L['id'], 'tittel': L['tittel'], 'url': html(L['oversikt']),
                **{k: L[k] for k in ('beskrivelse', 'institusjon', 'emnekode', 'niva') if L.get(k)},
                'sider': [{'url': html(s['qmd']), 'tittel': s['tittel'], **({'ut': side_ut[s['qmd']]} if side_ut.get(s['qmd']) else {})} for s in L['sider']],
                **({'uker': L['uker']} if L.get('uker') else {})} for L in loyper],
    'kursmaler': [{'id': L['id'], 'tittel': L['tittel'], 'niva': L.get('niva'), 'uker': L['uker']} for L in kursmaler if L.get('uker')],
    'sider': side_info}, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')

# ---- sidemeny (én, etter temaer) og toppmeny
# Temadelen (tema_del) brukes ikke lenger i sidemenyen, men bygges fortsatt (lett å ta inn igjen).
sb = []
for o in omrader:
    if not antall(o): continue
    sb += [f'        - section: "{o["tittel"]}"', f'          href: tema/{o["id"]}/index.qmd', '          contents:']
    for e in o['temaer']:
        ss = sider_per_tema[e['id']]
        if not ss: continue
        sb += [f'            - section: "{e["tittel"]}"', f'              href: tema/{o["id"]}/{e["id"]}.qmd', '              contents:']
        for d in e['undertemaer']:
            if any(x['undertema'] == d['id'] for x in ss):
                sb += [f'                - text: "{d["tittel"]}"', f'                  href: tema/{o["id"]}/{e["id"]}/{d["id"]}.qmd']
        sb += [f'                - {s["qmd"]}' for s in ss if not s['undertema']]
if uten_tema:
    sb += ['        - section: "Annet"', '          contents:'] + [f'            - {s}' for s, _, _ in uten_tema]
tema_del = ['        - section: "Temaer"', '          href: tema/index.qmd', '          contents:'] + ['    ' + x for x in sb]
sb = []
# Lærebøkene i sidemenyen, nummerert som i boka (1 Mekanikk → 1.2 Kinematikk → 1.2.1 …). Løypene ligger under Min side
# (Bens beslutning 1. des. 2026): Forkurs og Ingeniørfysikk er lærebøker, ikke løyper.
if fag_liste:
    sb += ['        - section: "Lærebøker"', '          contents:']
    def kap_blokk(f, k, inn):
        b = [f'{inn}- section: "{k["nr"]} {k["tittel"]}"'] + ([f'{inn}  href: {f["kortnavn"]}/kapitler/{k["dir"]}/index.qmd'] if k.get('har_index') else []) + [f'{inn}  contents:']
        return b + [f'{inn}    - {f["kortnavn"]}/kapitler/{k["dir"]}/{x["fil"]}' for x in k['sider']]
    for f in fag_liste:
        sb += [f'            - section: "{f["tittel"]}"', f'              href: {f["kortnavn"]}/index.qmd', '              contents:']
        uten_del = [k for k in f['kapitler'] if not k.get('del')]
        for k in uten_del: sb += kap_blokk(f, k, '                ')
        for d in f.get('deler') or []:
            sb += [f'                - section: "{d["nr"]} {d["tittel"]}"', f'                  href: {f["kortnavn"]}/del-{d["nr"]}.qmd', '                  contents:']
            for k in f['kapitler']:
                if k['dir'] in d['kapitler']: sb += kap_blokk(f, k, '                    ')

meny = ['    left:', '      - text: Lærebøker', '        menu:']
for f in fag_liste:
    meny += [f'          - href: {f["kortnavn"]}/index.qmd', f'            text: "{f["tittel"]}"']
# «Finn tema» (Bens beslutning 1. des. 2026): søk og alfabetisk liste i stedet for en meny med områder.
# assets/js/finn-tema.js åpner panelet; finnes temaet på flere nivåer, velger man nivå i en boks.
meny += ['      - href: "tema/index.qmd#finn-tema"', '        text: "🔍 Finn tema"']
if HAR_LARER: meny[meny.index('      - text: Lærebøker') + 2 + 2 * len(fag_liste):0] = ['          - text: "---"', '          - href: larer/index.qmd', '            text: "For lærere: design din forelesning"', '          - href: tema/index.qmd', '            text: "For lærere: oversikt over temaene"']

yml = (P / '_quarto.yml').read_text(encoding='utf-8')
yml = re.sub(r'\n# >>> fag-sidemeny.*?# <<< fag-sidemeny\n', '\n', yml, flags=re.S)
# Bare lærebøkene i sidemenyen (Bens beslutning 2. des. 2026): temaene finner man med «🔍 Finn tema».
sb = ['  sidebar:', '    - id: tema', '      title: "Lærebøker"', '      style: docked', '      collapse-level: 1', '      contents:'] + [x[4:] for x in sb if x not in ('        - section: "Lærebøker"', '          contents:')]
yml = re.sub(r'  sidebar:\n(?:    +.*\n)*', '\n'.join(sb) + '\n', yml, count=1)
yml = re.sub(r'    left:\n(?:      .*\n|        .*\n|          .*\n|            .*\n)*', '\n'.join(meny) + '\n', yml, count=1)
(P / '_quarto.yml').write_text(yml, encoding='utf-8')

n = sum(len(v) for v in sider_per_tema.values())
print(f'tema: {n} sider koblet til {sum(1 for v in sider_per_tema.values() if v)} temaer, {len(uten_tema)} uten tema, {len(loyper)} løyper')

# ---- forsiden: «Velg nivå!» – kort for temaområdene og løypene på hvert nivå (oppsett i nivaer.yml)
# Skrives inn i index.qmd mellom <!-- >>> nivakort --> og <!-- <<< nivakort --> (bare der merkene finnes).
indeks, nv_f = P / 'index.qmd', P / 'nivaer.yml'
if indeks.exists() and nv_f.exists() and '<!-- >>> nivakort' in indeks.read_text(encoding='utf-8'):
    omr_id = {o['id']: o for o in omrader}
    h = []
    for nv in yaml.safe_load(nv_f.read_text(encoding='utf-8'))['nivaer']:
        k = nv['id']
        def n_sider(o): return sum(1 for e in o['temaer'] for x in sider_per_tema[e['id']] if x['niva'] == k)
        valgt = [o for o in omrader if n_sider(o)] if nv.get('omrader', 'auto') == 'auto' else [omr_id[i] for i in nv['omrader'] if i in omr_id]
        h.append(f'  <section class="niva-panel" id="niva-{k}" data-niva="{k}" data-nv="{k}">')
        h.append(f'    <div class="niva-hode"><h2>{escape(nv.get("overskrift") or nv["navn"])}</h2><p>{escape(nv.get("tekst", ""))}</p></div>')
        h.append('    <div class="niva-innhold">')
        bok = next((f for f in fag_liste if f.get('niva') == k and f.get('status') != 'skjult'), None)
        if bok:
            # Nivået har en lærebok: kortene er bokas kapitler (deler), nummerert, og går rett inn i boka.
            omr_navn = {o['tittel']: o for o in omrader}
            h.append(f'      <div class="niva-temaer"><h3 class="niva-del"><a href="{bok["kortnavn"]}/index.html">Lærebok: {escape(bok["tittel"])}</a></h3>')
            h.append('        <div class="tk-rad">')
            enheter = [(d['nr'], d['tittel'], f'{bok["kortnavn"]}/del-{d["nr"]}.html', sum(len(x['sider']) for x in bok['kapitler'] if x['dir'] in d['kapitler']),
                        (omr_navn.get(d['tittel']) or {}).get('bilde') or next((x.get('tegning') for x in bok['kapitler'] if x['dir'] in d['kapitler'] and x.get('tegning')), None))
                       for d in bok.get('deler') or []] or \
                     [(x['nr'], x['tittel'], f'{bok["kortnavn"]}/kapitler/{x["dir"]}/index.html' if x.get('har_index') else f'{bok["kortnavn"]}/kapitler/{x["dir"]}/{x["sider"][0]["fil"].replace(".qmd", ".html")}',
                       len(x['sider']), x.get('tegning')) for x in bok['kapitler'] if x['sider']]   # kapittelets tegning (som i læreboka)
            for nr, tit, href, n, bilde in enheter:
                h.append(f'          <a class="tk" href="{href}">' + (f'<img src="assets/img/tegninger/{bilde}.webp" alt="" loading="lazy">' if bilde else '')
                         + f'<span class="tk-navn"><span class="tk-nr">{nr}</span> {escape(tit)}</span></a>')
            h.append('        </div>')
            h.append('      </div>')
        else:
          h.append('      <div class="niva-temaer"><h3 class="niva-del">Temaer</h3>')
        if not bok and valgt:
            h.append('        <div class="tk-rad">')
            for o in valgt:
                n = n_sider(o)
                h.append(f'          <a class="tk{"" if n else " tom"}" href="tema/{o["id"]}/index.html">'
                         + (f'<img src="assets/img/tegninger/{o["bilde"]}.webp" alt="" loading="lazy">' if o.get('bilde') else '')
                         + f'<span class="tk-navn">{escape(o["tittel"])}</span>'
                         + ('' if n else '<span class="tk-ant">kommer</span>') + '</a>')
            h.append('        </div>')
        elif not bok:
            h.append('        <p class="niva-tom">Kommer snart.</p>')
        if not bok: h.append('      </div>')
        # Til høyre: «Din vei» i stedet for en liste med løyper (Bens beslutning 17. nov. 2026). Studenten designer sin egen
        # løype i studieappen (gjerne ut fra en emnebeskrivelse), eller finner et kurs en underviser tilbyr.
        h.append('      <div class="niva-loyper"><h3 class="niva-del">Din vei</h3><p class="niva-forkl">Les fritt i temaene, eller følg en plan uke for uke.</p>')
        h.append('        <ul>')
        h.append(f'          <li><a href="studie/index.html#innstillinger"><span class="nl-navn">{escape(nv.get("design") or "Design din løype")}</span><span class="nl-kode">Velg temaene selv, eller lim inn en emnebeskrivelse, så foreslår Dashman dem.</span></a></li>')
        h.append(f'          <li><a href="studie/index.html#apne-kurs"><span class="nl-navn">{escape(nv.get("kurs") or "Kursløype")}</span><span class="nl-kode">Kurs som undervisere tilbyr. Meld deg på med koden fra faglæreren.</span></a></li>')
        h.append('        </ul>')
        h.append('      </div>')
        h.append('    </div>')
        h.append('  </section>')
    t_ = indeks.read_text(encoding='utf-8')
    t_ = re.sub(r'(<!-- >>> nivakort[^\n]*-->\n).*?([ \t]*<!-- <<< nivakort -->)',
                lambda m: m.group(1) + ''.join(x + '\n' for x in h) + m.group(2), t_, count=1, flags=re.S)
    indeks.write_text(t_, encoding='utf-8')
    print('forside: nivåkort skrevet')

# ---- sjekk «krever» på sammensatte oppgaver (::: {.oppgave krever="tema/undertema, …"})
# Ukjente undertemaer er en feil i læreboka; oppgaver som bygger på stoff senere i en løype, skjules der av loype.js.
gyldige_ut = {f"{eid}/{d['id']}" for eid, (o, e) in tema_info.items() for d in e['undertemaer']}
krever_re = re.compile(r'^:::\s*\{\.oppgave\b[^}]*?krever="([^"]*)"', re.M)
krever_per_side = {}
tema_rang = {eid: i for i, eid in enumerate(tema_info)}
for sti in side_tema:
    f = P / sti
    if not f.exists(): continue
    l = [[k for k in re.split(r'[,\s]+', m.group(1)) if k] for m in krever_re.finditer(f.read_text(encoding='utf-8'))]
    if l: krever_per_side[sti] = l
    for kl in l:
        for k in kl:
            if k not in gyldige_ut: print(f'  ADVARSEL: krever="{k}" i {sti} finnes ikke i tema.yml')
            elif side_tema.get(sti) in tema_rang and tema_rang[k.split('/')[0]] > tema_rang[side_tema[sti]]:
                print(f'  ADVARSEL: {sti} (tema {side_tema[sti]}) har en oppgave som krever {k}, som kommer senere i tema.yml')
for L in loyper:
    dekket, skjules = set(), []
    for s in L['sider']:
        if side_ut.get(s['qmd']): dekket.add(side_ut[s['qmd']])
        for kl in krever_per_side.get(s['qmd'], []):
            mangler = [k for k in kl if k not in dekket]
            if mangler: skjules.append((s['qmd'], mangler))
    if skjules:
        print(f'  Løypa «{L["tittel"]}»: {len(skjules)} sammensatte oppgaver skjules fordi de bygger på stoff senere i (eller utenfor) løypa:')
        for sti, m in skjules[:12]: print(f'    {sti}: {", ".join(m)}')
