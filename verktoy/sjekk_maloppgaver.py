#!/usr/bin/env python3
"""Kontroll av oppgavemaler (oppgaver med varierende tall) i lærebøkene før de publiseres.

Bruk:
  python3 verktoy/sjekk_maloppgaver.py <lærebokmappe eller .qmd> [--vis 3] [--streng]

For hver mal:
  - variablene er gyldige, og alle {{…}} i tekst og fasit kan regnes ut
  - nok tallsett oppfyller kravene (krav="…"), ellers blir tallene for like eller trekningen feiler
  - alle uttrykk er endelige for alle gyldige tallsett (ingen deling på null, ingen sqrt av negative tall)
  - fasitstørrelsene skifter ikke fortegn (tegn på at noen tallsett gir fysisk tull)
  - {{…}} utenfor formler inneholder ikke * eller _ (markdown gjør dem til kursiv)
  - viser spennet (min–maks) for hver utregnet størrelse og noen eksempelsett, så et menneske kan se at tallene er
    fysisk meningsfulle (farter under lysfarten, rimelige masser, vinkler i rett område osv.)
"""
import itertools
import math
import random
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import maloppgave as M  # noqa: E402

APNE = re.compile(r'^(:{3,})\s*\{(.*)\}\s*$')
LUKK = re.compile(r'^(:{3,})\s*$')


def maler(fil):
    ut, stakk = [], []
    for nr, linje in enumerate(fil.read_text(encoding='utf-8').split('\n'), 1):
        a = APNE.match(linje)
        if a:
            stakk.append({'klasse': a.group(2), 'linjer': [], 'fasit': [], 'nr': nr})
            continue
        if LUKK.match(linje) and stakk:
            node = stakk.pop()
            if '.fasit' in node['klasse'] and stakk:
                stakk[-1]['fasit'] += node['linjer']
            elif '.oppgave' in node['klasse'] and 'variabler=' in node['klasse']:
                ut.append(node)
            elif stakk:
                stakk[-1]['linjer'] += node['linjer']
            continue
        if stakk:
            stakk[-1]['linjer'].append(linje)
    return ut


def utenfor_formler(s):
    return ' '.join(re.split(r'\$\$?', s)[::2])


def sjekk(fil, node, vis):
    feil, adv = [], []
    tittel = M.attr(node['klasse'], 'tittel') or f'linje {node["nr"]}'
    try:
        mal = M.les_mal(node['klasse'])
    except ValueError as e:
        return [str(e)], [], tittel, []
    tekst, fasit = '\n'.join(node['linjer']), '\n'.join(node['fasit'])
    uttr = [m.group(1).strip() for m in M.UTTR.finditer(tekst + '\n' + fasit)]
    for m in M.UTTR.finditer(utenfor_formler(tekst + '\n' + fasit)):
        if re.search(r'[*_]', m.group(1)):
            feil.append(f'{{{{{m.group(1)}}}}} utenfor formel inneholder * eller _ (blir kursiv). Legg utregningen i avledet="…".')
    navn = {a['navn'] for a in mal['vars']}
    for n in navn:
        if not re.search(r'\{\{\s*' + n + r'\s*\}\}', tekst):
            adv.append(f'variabelen {n} står ikke i oppgaveteksten')
    if not M.UTTR.search(fasit):
        adv.append('fasiten har ingen {{…}} – den blir lik for alle tallsett')
    # alle kombinasjoner (eller et stort utvalg)
    lister = [M.verdier(a) for a in mal['vars']]
    antall = math.prod(len(x) for x in lister)
    if antall <= 50000:
        sett = itertools.product(*lister)
    else:
        rng = random.Random(1)
        sett = (tuple(rng.choice(x) for x in lister) for _ in range(50000))
    ok, totalt, spenn, eksempler, fortegn = 0, 0, {}, [], {}
    for_lokke = len(feil)
    for s in sett:
        totalt += 1
        v = dict(zip([a['navn'] for a in mal['vars']], s))
        try:
            v = M.avled(mal, v)
            if not M.oppfyller(mal, v):
                continue
        except (ValueError, ZeroDivisionError, OverflowError) as e:
            feil.append(f'avledet/krav kan ikke regnes ut for {v}: {e}')
            break
        ok += 1
        for u in dict.fromkeys(uttr + [n for n, _ in mal['avl']]):
            if u in navn:
                continue
            try:
                x = M.regn(u, v)
            except (ValueError, ZeroDivisionError, OverflowError) as e:
                feil.append(f'«{u}» kan ikke regnes ut for {v}: {e}')
                break
            if isinstance(x, complex) or not math.isfinite(x):
                feil.append(f'«{u}» blir ikke et endelig tall for {v}')
                break
            lo, hi = spenn.get(u, (x, x))
            spenn[u] = (min(lo, x), max(hi, x))
            fortegn.setdefault(u, set()).add(x > 0 if x else None)
        if len(feil) > for_lokke:
            break
        if len(eksempler) < vis and random.Random(ok).random() < 0.3:
            eksempler.append(v)
    if len(feil) == for_lokke:
        if ok == 0:
            feil.append('ingen tallsett oppfyller kravene')
        elif ok / totalt < 0.02:
            adv.append(f'bare {ok} av {totalt} tallsett oppfyller kravene – trekningen kan bli treg')
        elif ok < 20:
            adv.append(f'bare {ok} ulike tallsett – studentene får ofte like tall')
        for u, f in fortegn.items():
            if True in f and False in f:
                adv.append(f'«{u}» skifter fortegn mellom tallsett – sjekk at alle gir mening')
    info = [f'{ok} gyldige tallsett av {totalt}'] + [f'  {u}: {M.tall_tekst(lo, 3)} … {M.tall_tekst(hi, 3)}' for u, (lo, hi) in spenn.items()]
    for v in eksempler:
        try:
            info.append('  eks.: ' + M.sett_inn(re.sub(r'\s+', ' ', fasit).strip(), mal, v) + '   ← ' + ', '.join(f"{a['navn']}={v[a['navn']]:.{a['des']}f}" for a in mal['vars']))
        except Exception as e:  # noqa: BLE001
            feil.append(str(e))
    return feil, adv, tittel, info


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    vis = int(sys.argv[sys.argv.index('--vis') + 1]) if '--vis' in sys.argv else 3
    if '--vis' in sys.argv:
        args.remove(str(vis))
    rot = Path(args[0] if args else '.')
    filer = [rot] if rot.is_file() else sorted(rot.rglob('*.qmd'))
    nf = na = nm = 0
    for f in filer:
        for node in maler(f):
            nm += 1
            feil, adv, tittel, info = sjekk(f, node, vis)
            nf += len(feil); na += len(adv)
            print(f'{"FEIL" if feil else "ADV " if adv else "ok  "} {f}:{node["nr"]} «{tittel}»')
            for x in feil:
                print('     FEIL:', x)
            for x in adv:
                print('     ADVARSEL:', x)
            for x in info:
                print('    ', x)
    print(f'\n{nm} maler, {nf} feil, {na} advarsler')
    if '--streng' in sys.argv and nf:
        sys.exit(1)


if __name__ == '__main__':
    main()
