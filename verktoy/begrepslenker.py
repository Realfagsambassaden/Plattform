#!/usr/bin/env python3
"""Lenker begreper i læreboka til siden der de forklares (Bens beslutning 1. des. 2026).

Hver side kan ha «begreper: [Newtons 2. lov, Newtons andre lov, …]» øverst. Ved bygging (verktoy/fag.py) får første
forekomst av hvert begrep på andre sider i samme lærebok en lenke til siden som forklarer det. Lenkene får en
forhåndsvisning når man holder musa over (assets/js/lenkeboks.js).

Lenker settes ikke i overskrifter, formler, kode, bilder, eksisterende lenker, HTML, div-linjer, tabeller eller
oppgavetekster (der skal studenten selv finne fram), og høyst MAKS lenker per side.
"""
import json
import os
import re
from pathlib import Path

MAKS = 25


def les_begreper(tekst):
    fm = re.match(r'^---\n(.*?)\n---\n', tekst, re.S)
    if not fm:
        return []
    m = re.search(r'^begreper:\s*(\[.*\])\s*$', fm.group(1), re.M)
    if not m:
        return []
    try:
        return [str(x) for x in json.loads(m.group(1))]
    except ValueError:
        return [x.strip().strip('"\'') for x in m.group(1).strip('[]').split(',') if x.strip()]


# Biter av en linje som ikke skal røres: formler, kode, lenker/bilder, HTML-tagger, {{…}}, {…}-attributter, fotnoter
BESKYTT = re.compile(r'\$\$.*?\$\$|\$[^$\n]+\$|`[^`\n]*`|!?\[[^\]]*\]\([^)]*\)|<[^>\n]+>|\{\{.*?\}\}|\{[^}\n]*\}|\[\^[^\]]*\]')


def lenk(filer):
    """filer: liste av Path i samme lærebok. Skriver lenkene inn i filene. Returnerer antall lenker."""
    register = []   # (begrep, mål-fil)
    for f in filer:
        for b in les_begreper(f.read_text(encoding='utf-8')):
            if len(b) >= 3:
                register.append((b, f))
    register.sort(key=lambda x: -len(x[0]))   # lengste først («Newtons 2. lov for rotasjon» før «Newtons 2. lov»)
    if not register:
        return 0
    totalt = 0
    for f in filer:
        tekst = f.read_text(encoding='utf-8')
        fm = re.match(r'^---\n.*?\n---\n', tekst, re.S)
        start = fm.end() if fm else 0
        linjer = tekst[start:].split('\n')
        brukt_mal, brukt_ord, n = {f}, set(), 0
        for lm in re.finditer(r'\]\(([^)#\s]+\.qmd)', tekst):   # sider som alt er lenket til manuelt, lenkes ikke igjen
            brukt_mal.add((f.parent / lm.group(1)).resolve())
        brukt_mal = {Path(x).resolve() for x in brukt_mal}
        i_kode = i_html = i_formel = False
        dybde_oppg = 0
        for i, linje in enumerate(linjer):
            s = linje.strip()
            if s.startswith('```'):
                if i_kode or i_html:
                    i_kode = i_html = False
                elif s.startswith('```{=html}'):
                    i_html = True
                else:
                    i_kode = True
                continue
            if i_kode or i_html:
                continue
            if s.count('$$') % 2 == 1:
                i_formel = not i_formel
                continue
            if i_formel or s.startswith('$$'):
                continue
            m = re.match(r'^(:{3,})\s*\{(.*)\}', s)
            if m:
                if '.oppgave' in m.group(2) or '.oppgaver' in m.group(2):
                    dybde_oppg += 1
                elif dybde_oppg:
                    dybde_oppg += 1
                continue
            if re.match(r'^:{3,}\s*$', s):
                if dybde_oppg:
                    dybde_oppg -= 1
                continue
            if dybde_oppg or not s or s[0] in '#|!<' or s.startswith('<!--') or n >= MAKS:
                continue
            # del linja i beskyttede og frie biter
            biter, pos = [], 0
            for bm in BESKYTT.finditer(linje):
                biter.append((linje[pos:bm.start()], True)); biter.append((bm.group(0), False)); pos = bm.end()
            biter.append((linje[pos:], True))
            for begrep, mal in register:
                if mal.resolve() in brukt_mal or begrep.lower() in brukt_ord or n >= MAKS:
                    continue
                mønster = re.compile(r'(?<![\w-])' + re.escape(begrep) + r'(?![\w-])', re.I)
                for j, (b, fri) in enumerate(biter):
                    if not fri:
                        continue
                    mm = mønster.search(b)
                    if not mm:
                        continue
                    rel = os.path.relpath(mal, f.parent).replace(os.sep, '/')
                    ny = f'[{mm.group(0)}]({rel}){{.begrep}}'
                    biter[j:j + 1] = [(b[:mm.start()], True), (ny, False), (b[mm.end():], True)]
                    brukt_mal.add(mal.resolve()); brukt_ord.add(begrep.lower()); n += 1
                    break
            linjer[i] = ''.join(b for b, _ in biter)
        if n:
            f.write_text(tekst[:start] + '\n'.join(linjer), encoding='utf-8')
            totalt += n
    return totalt


if __name__ == '__main__':
    import sys
    rot = Path(sys.argv[1])
    print(lenk(sorted(rot.rglob('*.qmd'))))
