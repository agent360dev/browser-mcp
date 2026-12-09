#!/usr/bin/env python3
"""Daglig vagt: er tal.json laeselig og frisk i de felter, browsermcp.dev bruger?

  python3 scripts/tal-frisk.py             selvtest, hent og doem (exit 1 = roed)
  python3 scripts/tal-frisk.py --selvtest   kun selvtesten, uden net (som butik-npm.py)

Felterne er dem, forsiden og scripts/stjerner.py laeser: maalt, cws, cws_dato, browser.npm_i_alt og
browser.stjerner. Resten af den faelles fil (fx computer.*) hoerer til andre sider og doemmes ikke her.
ISO-datoer regnes fra midnat UTC: maalt hoejst 2 doegn, cws_dato hoejst 4.
Et ukendt svar er roedt. Fejler selvtesten, hentes intet og gives ingen dom.
Hentningen proeves tre gange ved netfejl, HTTP 5xx og 429. Aarsagen staar paa sin egen linje uden ✗: den ses i loggen,
men er ikke en del af fundet, saa et udfald, hvor fejlen skifter (503 -> timeout), ikke giver en ny besked hver gang
(samme rettelse som flader-ens.py fik i #114; review 24/11, S4).
"""
import argparse
import copy
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.request

KILDE = 'https://gustavlouv.com/tal.json'
BROWSER_FELTER = (('npm_i_alt', 1), ('stjerner', 0))   # (felt, mindste gyldige vaerdi)


def dom(data, nu):
    """(roed, fund). nu er datetime med tidszone; fund er stabile paa tvaers af dage."""
    if not isinstance(data, dict):
        return True, ['✗ UMAALT: tal.json er ikke et objekt']
    fund = []
    nu = nu.astimezone(dt.timezone.utc)
    for felt, graense in [('maalt', 2), ('cws_dato', 4)]:
        s = data.get(felt)
        try:
            if not isinstance(s, str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', s):
                raise ValueError()
            dag = dt.date.fromisoformat(s)
        except ValueError:
            fund.append(f'✗ UMAALT: {felt} mangler eller er ikke en gyldig ISO-dato')
            continue
        tid = dt.datetime.combine(dag, dt.time(), dt.timezone.utc)
        if dag > nu.date():
            fund.append(f'✗ {felt} ligger i fremtiden: {s}')
        elif nu - tid > dt.timedelta(days=graense):
            fund.append(f'✗ {felt} er mere end {graense} doegn gammel: {s}')

    def tjek(felt, n, minimum):
        if type(n) is not int or n < minimum:
            fund.append(f'✗ UMAALT: {felt} skal vaere et heltal >= {minimum}')

    tjek('cws', data.get('cws'), 1)
    b = data.get('browser')
    if not isinstance(b, dict):
        fund.append('✗ UMAALT: browser mangler eller er ikke et objekt')
    else:
        for felt, minimum in BROWSER_FELTER:
            tjek(f'browser.{felt}', b.get(felt), minimum)
    return bool(fund), fund or [f'✓ tal.json er frisk og komplet (maalt {data["maalt"]}, Google {data["cws_dato"]})']


def doem_svar(status, svar, nu):
    if status != 200:
        return True, ['✗ UMAALT: tal.json kunne ikke hentes']
    try:
        def afvis_konstant(s):
            raise ValueError(s)
        data = json.loads(svar, parse_constant=afvis_konstant)
    except (ValueError, UnicodeError, TypeError):
        return True, ['✗ UMAALT: tal.json er ikke gyldig JSON']
    return dom(data, nu)


class IngenOmdirigering(urllib.request.HTTPRedirectHandler):
    """HTTP != 200 er roedt, ogsaa hvis en omdirigering ellers ville ende paa 200."""
    def redirect_request(self, *a, **k):
        return None


def hent_en_gang(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'browsermcp-tal-frisk', 'Accept': 'application/json'})
    try:
        with urllib.request.build_opener(IngenOmdirigering).open(req, timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, b''


def hent(url, forsoeg=3, vent=2):
    """(status, svar, aarsag). Proever igen ved netfejl, HTTP 5xx og 429; status er None, hvis intet svar kom."""
    for i in range(forsoeg):
        try:
            status, svar = hent_en_gang(url)
        except Exception as e:   # netfejl, timeout, afbrudt forbindelse
            status, svar, aarsag = None, b'', type(e).__name__
        else:
            aarsag = None if status == 200 else f'HTTP {status}'
            if status == 200 or not (status >= 500 or status == 429):
                return status, svar, aarsag
        if i < forsoeg - 1:
            time.sleep(vent)
    return status, svar, aarsag


def selvtest():
    nu = dt.datetime(2026, 11, 24, tzinfo=dt.timezone.utc)
    god = {'maalt': '2026-11-23', 'cws': 2893, 'cws_dato': '2026-11-21', 'cws_butik': 2000,
           'browser': {'npm_i_alt': 21690, 'npm_30_dage': 4968, 'stjerner': 66, 'forks': 18},
           'computer': {'npm_i_alt': 663, 'npm_30_dage': 290, 'stjerner': 1, 'forks': 0}}
    eksempler = [('god', 200, json.dumps(god), False), ('ikke-JSON', 200, '<html>', True),
                 ('HTTP 500', 500, json.dumps(god), True), ('ukendt', 200, 'null', True)]
    for felt, vaerdi in [('maalt', '2026-11-21'), ('cws_dato', '2026-11-19'), ('cws', 0),
                        ('cws', -1), ('browser', None), ('cws', '2893'), ('cws', True),
                        ('maalt', '2026-02-30')]:
        d = copy.deepcopy(god)
        d[felt] = vaerdi
        eksempler.append((f'{felt}={vaerdi}', 200, json.dumps(d), True))
    for felt, _ in BROWSER_FELTER:
        d = copy.deepcopy(god)
        del d['browser'][felt]
        eksempler.append((f'browser.{felt} mangler', 200, json.dumps(d), True))
    d = copy.deepcopy(god)
    del d['computer']
    d['browser']['ekstra'] = 'fra en anden side'
    eksempler.append(('felter, siden ikke bruger', 200, json.dumps(d), False))
    return [f'{navn}: forkert dom' for navn, status, svar, roed in eksempler
            if doem_svar(status, svar, nu)[0] != roed]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--selvtest', action='store_true')
    p.add_argument('--url', default=KILDE, help='tal.json-adresse; kan pege paa en lokal testattrap')
    a = p.parse_args()
    fejl = selvtest()
    if fejl:
        print('TAL-FRISK · selvtesten fejlede - ingen dom:', *fejl, sep='\n  ✗ ')
        return 1
    if a.selvtest:
        print('TAL-FRISK · selvtest groen')
        return 0
    try:
        status, svar, aarsag = hent(a.url)
        roed, fund = doem_svar(status, svar, dt.datetime.now(dt.timezone.utc))
    except Exception as e:
        roed, fund, aarsag = True, ['✗ UMAALT: tal.json kunne ikke hentes'], type(e).__name__
    if roed and aarsag:
        fund = fund + [f'  aarsag: {aarsag}']   # uden ✗: ses i loggen, men workflowet sender kun ✗-linjerne videre
    print('TAL-FRISK · tal.json (selvtest groen)', *fund, sep='\n  ')
    return 1 if roed else 0


if __name__ == '__main__':
    sys.exit(main())
