#!/usr/bin/env python3
"""Oppgavemaler med varierende tall i lærebøkene (samme regler som assets/js/oppgaver.js).

En oppgave blir en mal når den har attributtet variabler:
  ::: {.oppgave tittel="…" variabler="v=12:30:1 a=4.0:8.0:0.5" avledet="s=v^2/(2*a)" krav="s < 120" siffer="2"}
  … {{v}} … {{a}} …
  ::: {.fasit}
  {{s}} m
  :::
  :::

Brukes av verktoy/oppgaver.py (oppgaver.json får et standardsett med tall) og verktoy/sjekk_maloppgaver.py (kontroll).
"""
import math
import random
import re

KONST = {'g': 9.81, 'ke': 8.99e9, 'eps0': 8.85e-12, 'mu0': 4e-7 * math.pi, 'qe': 1.602e-19, 'me': 9.11e-31,
         'mp': 1.673e-27, 'c': 3.00e8, 'G': 6.67e-11, 'kB': 1.38e-23, 'NA': 6.022e23, 'Rg': 8.314, 'h': 6.626e-34,
         'sigma': 5.67e-8}
def _js(f):
    # Som JavaScript: ugyldige verdier gir NaN i stedet for unntak (oppgaver.js trekker da nye tall).
    def g(x):
        try:
            return f(x)
        except (ValueError, OverflowError, ZeroDivisionError):
            return math.nan
    return g


FUNK = {'sqrt': math.sqrt, 'sin': math.sin, 'cos': math.cos, 'tan': math.tan, 'asin': math.asin, 'acos': math.acos,
        'atan': math.atan, 'ln': math.log, 'log': math.log10, 'exp': math.exp, 'abs': abs,
        'floor': math.floor, 'round': lambda x: math.floor(x + 0.5),
        'sind': lambda x: math.sin(math.radians(x)), 'cosd': lambda x: math.cos(math.radians(x)),
        'tand': lambda x: math.tan(math.radians(x)), 'asind': lambda x: math.degrees(math.asin(x)),
        'acosd': lambda x: math.degrees(math.acos(x)), 'atand': lambda x: math.degrees(math.atan(x))}
FUNK = {k: _js(f) for k, f in FUNK.items()}


def _del(x, y):
    if y == 0:
        return math.nan if x == 0 or math.isnan(x) else math.copysign(math.inf, x)
    return x / y


def _pot(x, y):
    try:
        r = x ** y
        return math.nan if isinstance(r, complex) else r
    except (OverflowError, ZeroDivisionError):
        return math.inf
TOK = re.compile(r'\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-zA-Z_]\w*|<=|>=|[-+*/^()<>]')
UTTR = re.compile(r'\{\{([^{}|]+)(?:\|(\d|h))?\}\}')


def regn(uttr, v):
    ren = re.sub(r'\s+', '', str(uttr)).replace('·', '*').replace('×', '*').replace('−', '-')
    t = TOK.findall(ren)
    if ''.join(t) != ren:
        raise ValueError(f'ugyldige tegn i «{uttr}»')
    i = [0]

    def nes():
        return t[i[0]] if i[0] < len(t) else None

    def ta():
        i[0] += 1
        return t[i[0] - 1] if i[0] - 1 < len(t) else None

    def sml():
        x = summ()
        o = nes()
        if o in ('<', '>', '<=', '>='):
            ta()
            y = summ()
            return 1 if {'<': x < y, '>': x > y, '<=': x <= y, '>=': x >= y}[o] else 0
        return x

    def summ():
        x = prod()
        while nes() in ('+', '-'):
            o = ta(); y = prod(); x = x + y if o == '+' else x - y
        return x

    def prod():
        x = pot()
        while nes() in ('*', '/'):
            o = ta(); y = pot(); x = x * y if o == '*' else _del(x, y)
        return x

    def pot():
        x = fortegn()
        if nes() == '^':
            ta(); x = _pot(x, pot())
        return x

    def fortegn():
        if nes() == '-':
            ta(); return -pot()
        if nes() == '+':
            ta(); return pot()
        return enkel()

    def enkel():
        a = ta()
        if a == '(':
            x = summ()
            if ta() != ')':
                raise ValueError('mangler «)»')
            return x
        if a is None:
            raise ValueError(f'«{uttr}» slutter for tidlig')
        if a[0].isdigit() or a[0] == '.':
            return float(a)
        if a in FUNK and nes() == '(':
            ta(); y = summ()
            if ta() != ')':
                raise ValueError('mangler «)»')
            return FUNK[a](y)
        if a in v:
            return v[a]
        if a == 'pi':
            return math.pi
        if a == 'e':
            return math.e
        if a in KONST:
            return KONST[a]
        raise ValueError(f'ukjent navn «{a}» i «{uttr}»')

    r = sml()
    if i[0] < len(t):
        raise ValueError(f'kunne ikke lese «{uttr}»')
    return r


def attr(a, navn):
    m = re.search(r'\b' + navn + r'="([^"]*)"', a)
    return m.group(1) if m else ''


def desimaler(s):
    m = re.search(r'\.(\d+)', s)
    return len(m.group(1)) if m else 0


def les_mal(attributter):
    """Tolker attributtene til en oppgave. None hvis oppgaven ikke er en mal."""
    va = attr(attributter, 'variabler')
    if not va:
        return None
    vars_ = []
    for d in re.split(r'[\s;]+', va.strip()):
        if not d:
            continue
        m = re.match(r'^([a-zA-Z_]\w*)=([^:]+):([^:]+):([^:]+)$', d)
        if not m:
            raise ValueError(f'ugyldig variabel «{d}» (skriv navn=min:maks:steg)')
        vars_.append(dict(navn=m[1], min=float(m[2]), maks=float(m[3]), steg=float(m[4]),
                          des=max(desimaler(m[2]), desimaler(m[3]), desimaler(m[4]))))
    avl = []
    for d in attr(attributter, 'avledet').split(';'):
        if '=' in d:
            n, u = d.split('=', 1)
            avl.append((n.strip(), u.strip()))
    krav = [k.strip() for k in attr(attributter, 'krav').split(';') if k.strip()]
    return dict(vars=vars_, avl=avl, krav=krav, siffer=int(attr(attributter, 'siffer') or 2))


def verdier(a):
    k = int(math.floor((a['maks'] - a['min']) / a['steg'] + 1e-9)) + 1
    return [round(a['min'] + j * a['steg'], a['des'] + 6) for j in range(k)]


def avled(mal, v):
    v = dict(v)
    for n, u in mal['avl']:
        v[n] = regn(u, v)
    return v


def oppfyller(mal, v):
    if any(isinstance(x, float) and not math.isfinite(x) for x in v.values()):
        return False   # som i nettleseren: NaN/uendelig i en hjelpestørrelse gir nytt tallsett
    return all(regn(k, v) == 1 for k in mal['krav'])


def tall_tekst(x, n):
    if not math.isfinite(x):
        return '?'
    y = float(f'{x:.{n}g}')
    if y == 0:
        return '0'
    ex = math.floor(math.log10(abs(y)))
    if ex >= 5 or ex <= -4:
        return f'{y / 10 ** ex:.{max(0, n - 1)}f} \\cdot 10^{{{ex}}}'
    return str(round(y)) if ex >= n - 1 else f'{y:.{n - 1 - ex}f}'


def sett_inn(tekst, mal, v):
    vis = {a['navn']: f"{v[a['navn']]:.{a['des']}f}" for a in mal['vars']}

    def bytt(m):
        u = m.group(1).strip()
        if u in vis:
            return vis[u]
        x = regn(u, v)
        return str(round(x)) if m.group(2) == 'h' else tall_tekst(x, int(m.group(2) or mal['siffer']))
    return UTTR.sub(bytt, tekst)


def standardsett(mal, fro='standard'):
    """Første gyldige tallsett for et fast frø (deterministisk)."""
    rng = random.Random(fro)
    for _ in range(500):
        v = {a['navn']: rng.choice(verdier(a)) for a in mal['vars']}
        try:
            v = avled(mal, v)
            if oppfyller(mal, v):
                return v
        except (ValueError, ZeroDivisionError, OverflowError):
            pass
    return None
