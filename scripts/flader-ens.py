#!/usr/bin/env python3
"""flader-ens.py - viser alle Browser MCP's offentlige flader den samme version som npm?

Findes fordi (maalt 18-20/11-2026): da butikken var 22 dage bagud, var der intet, der sammenlignede npm med de
andre flader. Butikken mod npm vogtes af butik-npm.py (#112). Denne vagt holder resten op mod npm latest:
MCP-registret, GitHubs seneste udgivelse, browsermcp.dev (softwareVersion i sidens ld+json) og sidens værktøjstal
(«N tools») mod tallet i npm latest's README. Det sidste fandtes ikke 26/11: siden lovede 41 tools (1.33), npm og
butikken havde 40 (1.31.0), og vagten var groen, fordi sidens softwareVersion stadig sagde 1.31.0. Gustav 19/11:
«chrome extension er samme version som npm og alt andet er ens e2e».

  python3 scripts/flader-ens.py            maal og doem (exit 1 = roed)
  python3 scripts/flader-ens.py --selvtest kun selvtesten

Dom:
  * alle flader = npm latest                                 -> groen
  * en flade afviger, og npm latest er hoejst 1 dag gammel   -> groen med note (udgivelsen er i gang: registret
    og siden foelger npm inden for timer)
  * NB: runbrowsermcpupdate.sh laver GitHub-udgivelsen (trin 4) FOER npm publish (trin 5). Rammer den daglige koersel
    netop de minutter, er GitHub foran en gammel npm, og dommen er roed; naeste groenne koersel lukker beskeden igen
  * en flade afviger, og npm latest er mere end 1 dag gammel -> ROED (en flade blev glemt, eller en udgivelse
    stoppede halvvejs - fx siden live foer npm)
  * en kilde kunne ikke laeses                               -> ROED (UMAALT): et ukendt svar er aldrig et groent svar
    (ogsaa: npm-svaret er ikke en version, mangler tidszone eller ligger i fremtiden; siden har ingen gyldig ld+json
    for Browser MCP)
  * er dommen roed, laeses npm igen: skiftede npm, mens fladerne blev laest (en udgivelse midt i maalingen), maales
    fladerne igen mod den nye version, i stedet for at give falsk alarm
"""
import datetime, json, os, re, sys, time, urllib.error, urllib.request

PAKKE = '@agent360/browser-mcp'
REGISTER_NAVN = 'io.github.agent360dev/browser-mcp'
# 29/11-2026: organisationen skiftede navn (Agent360dk -> agent360dev), men registrets post foelger foerst med, naar en
# version udgives under det nye navn. Indtil da staar vi der under det gamle. Det nye navn vinder, saa snart det findes.
REGISTER_NAVN_FOER = 'io.github.Agent360dk/browser-mcp'
REPO = 'agent360dev/browser-mcp'
SIDE = 'https://browsermcp.dev/'
GRAENSE_DAGE = 1
UA = {'User-Agent': 'browsermcp-flader-ens'}
SIDE_NAVN = 'browser mcp'   # navnet paa SoftwareApplication-objektet i sidens ld+json (sammenlignet uden store bogstaver)
LDJSON = re.compile(r'<script\b[^>]*\btype\s*=\s*["\']application/ld\+json["\'][^>]*>(.*?)</script\s*>', re.S | re.I)
FREMTID = datetime.timedelta(hours=1)
VAERKTOEJ = re.compile(r'\b(\d+) tools\b')
TAL_NAVN = 'vaerktoejstal paa browsermcp.dev'
# 11/12-2026 (plan 0.9, kort P2/P6): fire flader mere. GitHub-beskrivelsen og organisationens profil sagde «41 tools», da 1.35.0
# havde 47; pluginets version og Gemini-installationen havde ingen vagt (FUND-S1).
BESKRIVELSE_NAVN = 'vaerktoejstal i GitHub-beskrivelsen'
ORG_NAVN = 'vaerktoejstal i organisationens profil'
ORG_README = 'https://raw.githubusercontent.com/agent360dev/.github/main/profile/README.md'
PLUGIN_NAVN = 'Claude Code-plugin'
PLUGIN_URL = f'https://raw.githubusercontent.com/{REPO}/main/plugin/.claude-plugin/plugin.json'
MARKED_URL = f'https://raw.githubusercontent.com/{REPO}/main/.claude-plugin/marketplace.json'
GEMINI_NAVN = 'Gemini-installationen'
GRUND = {}                  # navn -> hvorfor kilden ikke kunne laeses (fx «HTTP 403»), saa en roed besked siger aarsagen


def ren(v):
    """«v1.33.0» -> «1.33.0». Andet end en version -> None."""
    v = (v or '').strip()
    v = v[1:] if v[:1] in ('v', 'V') else v
    return v if re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?', v) else None


def side_version(html):
    """Versionen i sidens ld+json: et SoftwareApplication-objekt med navnet Browser MCP. Kun gyldig JSON i en
    <script type="application/ld+json">-blok taeller (ikke en kommentar eller brødtekst). En ugyldig blok, intet
    objekt eller to forskellige versioner -> None (UMAALT)."""
    fundet = set()
    for blok in LDJSON.findall(html or ''):
        try:
            data = json.loads(blok)
        except ValueError:
            return None
        stak = [data]
        while stak:
            o = stak.pop()
            if isinstance(o, list):
                stak.extend(o)
            elif isinstance(o, dict):
                typer = o.get('@type') if isinstance(o.get('@type'), list) else [o.get('@type')]
                if 'SoftwareApplication' in typer and str(o.get('name', '')).strip().lower() == SIDE_NAVN \
                        and 'softwareVersion' in o:
                    v = o['softwareVersion']
                    fundet.add(ren(v) if isinstance(v, str) else None)
                stak.extend(o.values())
    return fundet.pop() if len(fundet) == 1 else None


def vaerktoejstal(tekst):
    """Det ene «N tools»-tal i en tekst (siden eller npm-README'en). Intet tal eller flere forskellige -> None (UMAALT).
    Udgivelsens egen fejning (runbrowsermcpupdate.sh, TOOLCOUNT_FILES) bygger paa samme antagelse: hvert «N tools» er produktets tal."""
    tal = set(VAERKTOEJ.findall(tekst or ''))
    return int(tal.pop()) if len(tal) == 1 else None


def org_vaerktoejstal(tekst):
    """Tallet i Browser MCP's raekke i organisationens profil. Profilen har ogsaa Computer MCP's tal, saa kun linjen med
    «[browser-mcp](» taeller. Ingen saadan linje, flere, eller intet entydigt tal i den -> None (UMAALT)."""
    linjer = [l for l in (tekst or '').splitlines() if '[browser-mcp](' in l]
    return vaerktoejstal(linjer[0]) if len(linjer) == 1 else None


def plugin_flade(plugin, marked):
    """Pluginets version, naar plugin.json og markedspladsens raekke for browser-mcp siger det samme. To forskellige -> en
    tekst, som dom() doemmer som en afvigelse. Ulaeseligt eller ingen raekke -> None (UMAALT)."""
    try:
        a = ren(plugin['version'])
        raekker = [p for p in marked['plugins'] if p.get('name') == 'browser-mcp']
        b = ren(raekker[0]['version']) if len(raekker) == 1 else None
    except Exception:
        return None
    if a is None or b is None:
        return None
    return a if a == b else f'plugin.json {a}, markedspladsen {b}'


def gemini_flade(udgivelse):
    """Gemini CLI tager en udgivelse med EN fil som selve udvidelsen og fejler (maalt 11/12-2026 00.29: «Configuration file not
    found ... gemini-extension.json», for zip'en er Chrome-udvidelsen). Med .mcpb-pakken ved siden af tager den kildekoden, hvor
    gemini-extension.json ligger. Versionen, naar browser-mcp-<v>.mcpb staar paa udgivelsen; ellers en tekst (afvigelse);
    ulaeseligt -> None (UMAALT)."""
    try:
        v = ren(udgivelse['tag_name'])
        navne = [a['name'] for a in udgivelse['assets']]
    except Exception:
        return None
    if v is None:
        return None
    if f'browser-mcp-{v}.mcpb' in navne and len(navne) >= 2:
        return v
    return f'{len(navne)} fil(er) paa v{v} uden browser-mcp-{v}.mcpb (Gemini henter den forkerte fil)'


def tal_flade(side_tal, npm_tal, npm):
    """Vaerktoejstallet som en flade for dom(): samme tal som npm latest's README -> npm-versionen (= ens); et andet tal ->
    en tekst, som dom() doemmer som en afvigelse (med samme frist paa 1 dag under en udgivelse). Ukendt -> None (UMAALT)."""
    if side_tal is None or npm_tal is None or ren(npm) is None:
        return None
    return ren(npm) if side_tal == npm_tal else f'{side_tal} tools (npm latest har {npm_tal})'


def dom(npm, npm_tid, flader, nu, grunde=None):
    """(roed, linjer). flader = {navn: version eller None}. npm_tid og nu er datetime med tidszone."""
    grunde = grunde or {}
    # Aarsagen staar paa sin egen linje uden ✗: den ses i koerslens log, men er ikke en del af fundet. Ellers ville et udfald, hvor
    # fejltypen skifter (HTTP 503 -> URLError -> timeout), give en ny besked hver morgen trods dubletfilteret (Opus 20/11, #114 R2).
    hvorfor = lambda navn: [f'    aarsag: {grunde[navn]}'] if grunde.get(navn) else []
    linjer, roed = [], False
    if npm_tid is None or not isinstance(npm, str) or ren(npm) is None or npm_tid.tzinfo is None:
        return True, ['✗ UMAALT: npm latest kunne ikke laeses'] + hvorfor('npm')
    npm = ren(npm)
    if npm_tid > nu + FREMTID:
        return True, [f'✗ UMAALT: npm latest {npm} har udgivelsestidspunktet {npm_tid.isoformat()}, der ligger i fremtiden']
    alder = (nu - npm_tid).total_seconds() / 86400
    for navn, v in flader.items():
        if v is None:
            roed = True
            linjer.append(f'✗ UMAALT: {navn} kunne ikke laeses')
            linjer += hvorfor(navn)
        elif v == npm:
            linjer.append(f'✓ {navn} {v}')
        elif alder > GRAENSE_DAGE:
            roed = True
            linjer.append(f'✗ {navn} viser {v}, men npm latest er {npm} (udgivet {npm_tid.date()}) ({alder:.0f} dage)'
                          f' - en flade blev glemt, eller udgivelsen stoppede halvvejs')
        else:
            linjer.append(f'· {navn} viser {v}, npm latest {npm} er {alder * 24:.0f} timer gammel: foelger med udgivelsen'
                          f' (graense {GRAENSE_DAGE} dag)')
    return roed, linjer


def selvtest():
    nu = datetime.datetime(2026, 11, 20, 12, tzinfo=datetime.timezone.utc)
    t = lambda d, h=12: datetime.datetime(2026, 11, d, h, tzinfo=datetime.timezone.utc)
    alle = lambda v: {'MCP-registret': v, 'GitHub release': v, 'browsermcp.dev': v}
    forventet = [
        (('1.31.0', t(1), alle('1.31.0')), False),                                     # alt ens
        (('1.33.0', t(20, 9), alle('1.31.0')), False),                                 # 3 timer: udgivelsen er i gang
        (('1.33.0', t(18), {**alle('1.33.0'), 'browsermcp.dev': '1.31.0'}), True),     # 2 dage: siden glemt
        (('1.31.0', t(1), {**alle('1.31.0'), 'GitHub release': '1.33.0'}), True),      # GitHub foran npm
        (('1.31.0', t(1), {**alle('1.31.0'), 'MCP-registret': None}), True),           # ukendt = roed
        ((None, None, alle('1.31.0')), True),
        (('1.33.0', t(20, 9), {**alle('1.33.0'), 'browsermcp.dev': None}), True),      # ukendt er roed, ogsaa i udgivelsen
        (('latest', t(20, 9), alle('1.31.0')), True),                                  # npm-svaret er ikke en version
        (('1.31.0', t(21), alle('1.31.0')), True),                                     # udgivet i fremtiden
        (('1.31.0', datetime.datetime(2026, 11, 1), alle('1.31.0')), True),            # uden tidszone
    ]
    fejl = [f'{a[0]} {a[2]} -> roed={dom(*a, nu)[0]}, forventet {r}' for a, r in forventet if dom(*a, nu)[0] != r]
    for ind, ud in [('v1.33.0', '1.33.0'), ('1.33.0', '1.33.0'), ('1.34.0-beta.1', '1.34.0-beta.1'), ('', None), ('latest', None)]:
        if ren(ind) != ud:
            fejl.append(f'ren({ind!r}) = {ren(ind)!r}, forventet {ud!r}')
    for ind, ud in [('41 tools, MIT ... 41 tools', 41), ('40 tools · 41 tools', None), ('ingen tal', None), ('', None)]:
        if vaerktoejstal(ind) != ud:
            fejl.append(f'vaerktoejstal({ind!r}) = {vaerktoejstal(ind)!r}, forventet {ud!r}')
    for ind, ud in [((41, 41, '1.33.0'), '1.33.0'), ((41, 40, '1.31.0'), '41 tools (npm latest har 40)'),
                    ((None, 40, '1.31.0'), None), ((41, None, '1.31.0'), None), ((41, 41, 'latest'), None)]:
        if tal_flade(*ind) != ud:
            fejl.append(f'tal_flade{ind!r} = {tal_flade(*ind)!r}, forventet {ud!r}')
    # 11/12: de fire nye flader
    profil = '| **[browser-mcp](x)** | ... 41 tools. | y |\n| **[computer-mcp](z)** | ... 32 tools: ... |'
    for ind, ud in [(profil, 41), (profil.replace('[browser-mcp](', '[andet]('), None), (profil + '\n' + profil, None), ('', None)]:
        if org_vaerktoejstal(ind) != ud:
            fejl.append(f'org_vaerktoejstal({ind[:30]!r}...) = {org_vaerktoejstal(ind)!r}, forventet {ud!r}')
    m = lambda v: {'plugins': [{'name': 'browser-mcp', 'version': v}]}
    for ind, ud in [(({'version': '1.35.0'}, m('1.35.0')), '1.35.0'), (({'version': '1.35.0'}, m('1.33.0')), 'plugin.json 1.35.0, markedspladsen 1.33.0'),
                    (({}, m('1.35.0')), None), (({'version': '1.35.0'}, {'plugins': []}), None), ((None, None), None)]:
        if plugin_flade(*ind) != ud:
            fejl.append(f'plugin_flade{ind!r} = {plugin_flade(*ind)!r}, forventet {ud!r}')
    u = lambda *n: {'tag_name': 'v1.35.0', 'assets': [{'name': x} for x in n]}
    for ind, ud in [(u('agent360-browser-mcp-1.35.0.zip', 'browser-mcp-1.35.0.mcpb'), '1.35.0'),
                    (u('agent360-browser-mcp-1.35.0.zip'), '1 fil(er) paa v1.35.0 uden browser-mcp-1.35.0.mcpb (Gemini henter den forkerte fil)'),
                    (u('agent360-browser-mcp-1.35.0.zip', 'browser-mcp-1.33.0.mcpb'),
                     '2 fil(er) paa v1.35.0 uden browser-mcp-1.35.0.mcpb (Gemini henter den forkerte fil)'),
                    ({'tag_name': 'v1.35.0'}, None), (None, None)]:
        if gemini_flade(ind) != ud:
            fejl.append(f'gemini_flade({ind!r}) = {gemini_flade(ind)!r}, forventet {ud!r}')
    # 26/11: siden lover 41, npm 1.31.0 (29/10) har 40 -> roed
    if not dom('1.31.0', t(1), {**alle('1.31.0'), TAL_NAVN: tal_flade(41, 40, '1.31.0')}, nu)[0]:
        fejl.append('siden med 41 tools mod npm 1.31.0 med 40 blev ikke roed')
    return fejl


def hent(url, navn, json_svar=True):
    """Tre forsoeg. GitHubs API faar arbejdsgangens noegle (GH_TOKEN), saa delte loebere ikke rammer graensen for
    anonyme kald; andre adresser faar den aldrig. Fejlede alle tre, gemmes aarsagen i GRUND[navn]."""
    hoved = dict(UA)
    if url.startswith('https://api.github.com/') and os.environ.get('GH_TOKEN'):
        hoved['Authorization'] = 'Bearer ' + os.environ['GH_TOKEN']
    for forsoeg in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=hoved), timeout=30) as r:
                tekst = r.read().decode('utf-8', 'replace')
            GRUND.pop(navn, None)
            return json.loads(tekst) if json_svar else tekst
        except urllib.error.HTTPError as e:
            GRUND[navn] = f'HTTP {e.code}'
            vent = e.headers.get('Retry-After') if e.code in (403, 429) and e.headers else None
            if forsoeg < 2:
                time.sleep(min(int(vent), 60) if vent and vent.isdigit() else 2)
        except Exception as e:
            GRUND[navn] = type(e).__name__
            if forsoeg < 2:
                time.sleep(2)
    return None


def hent_npm():
    d = hent('https://registry.npmjs.org/' + PAKKE.replace('/', '%2f'), 'npm')
    try:
        v = d['dist-tags']['latest']
        return v, datetime.datetime.fromisoformat(d['time'][v].replace('Z', '+00:00'))
    except Exception:
        return None, None


def hent_register():
    """Versionen under det nye navn; findes det navn ikke i registret endnu, saa versionen under det gamle. UMAALT - ogsaa
    selv om det andet navn svarede - naar et svar ikke kunne laeses, ikke har formen {servers: [...]}, har flere sider
    uden vores raekke, eller har flere latest-raekker for samme navn."""
    def umaalt(grund):
        GRUND['MCP-registret'] = grund
        return None
    for navn in (REGISTER_NAVN, REGISTER_NAVN_FOER):
        d = hent(f'https://registry.modelcontextprotocol.io/v0/servers?search={navn}&version=latest', 'MCP-registret')
        if d is None:
            return None                                    # hent() har gemt aarsagen
        if not isinstance(d, dict) or not isinstance(d.get('servers'), list):
            return umaalt('uventet svar uden servers-liste')
        try:                                               # en raekke, der ikke har formen {server: {name, version}}, er et
            raekker = [s.get('server', s) for s in d['servers']]       # uventet svar - ikke «navnet findes ikke»
            v = [r.get('version') for r in raekker if r.get('name') == navn]
            flere_sider = bool((d.get('metadata') or {}).get('nextCursor'))
        except AttributeError:
            return umaalt('uventet form paa registrets raekker')
        if len(v) == 1:
            return (ren(v[0]) if isinstance(v[0], str) else None) or umaalt(f'{navn} har ingen gyldig version ({v[0]!r})')
        if v:
            return umaalt(f'{len(v)} latest-raekker for {navn}')
        if flere_sider:
            return umaalt(f'registrets svar for {navn} har flere sider')
    return umaalt(f'hverken {REGISTER_NAVN} eller {REGISTER_NAVN_FOER} staar i registret')


def hent_github(d=None):
    d = d if d is not None else hent(f'https://api.github.com/repos/{REPO}/releases/latest', 'GitHub release')
    try:
        return ren(d['tag_name'])
    except Exception:
        return None


def hent_side():
    """(version, vaerktoejstal) fra browsermcp.dev."""
    t = hent(SIDE, 'browsermcp.dev', json_svar=False)
    if t is None:
        return None, None
    v = side_version(t)
    if v is None:
        GRUND['browsermcp.dev'] = 'ingen gyldig ld+json med Browser MCP\'s version'
    return v, vaerktoejstal(t)


def hent_npm_readme():
    """(vaerktoejstal i npm latest's README, npm latest). npm-dokumentets readme er den seneste udgaves."""
    d = hent('https://registry.npmjs.org/' + PAKKE.replace('/', '%2f'), 'npm README')
    try:
        return vaerktoejstal(d.get('readme') or ''), d['dist-tags']['latest']
    except Exception:
        return None, None


def hent_flader():
    side_v, side_tal = hent_side()
    npm_tal, npm_v = hent_npm_readme()
    tal = tal_flade(side_tal, npm_tal, npm_v)
    if tal is None:
        GRUND.setdefault(TAL_NAVN, f'siden: {side_tal}, npm README: {npm_tal} (et entydigt «N tools» hvert sted kraeves)')
    udgivelse = hent(f'https://api.github.com/repos/{REPO}/releases/latest', 'GitHub release')
    repo = hent(f'https://api.github.com/repos/{REPO}', BESKRIVELSE_NAVN)
    beskrivelse = tal_flade(vaerktoejstal((repo or {}).get('description') if isinstance(repo, dict) else None), npm_tal, npm_v)
    if beskrivelse is None:
        GRUND.setdefault(BESKRIVELSE_NAVN, 'intet entydigt «N tools» i beskrivelsen eller i npm-README\'en')
    org = tal_flade(org_vaerktoejstal(hent(ORG_README, ORG_NAVN, json_svar=False)), npm_tal, npm_v)
    if org is None:
        GRUND.setdefault(ORG_NAVN, 'ingen entydig browser-mcp-raekke med «N tools» i profile/README.md')
    plugin = plugin_flade(hent(PLUGIN_URL, PLUGIN_NAVN), hent(MARKED_URL, PLUGIN_NAVN))
    if plugin is None:
        GRUND.setdefault(PLUGIN_NAVN, 'plugin.json eller markedspladsens browser-mcp-raekke kunne ikke laeses')
    gemini = gemini_flade(udgivelse)
    if gemini is None:
        GRUND.setdefault(GEMINI_NAVN, 'udgivelsens filer kunne ikke laeses')
    return {'MCP-registret': hent_register(), 'GitHub release': hent_github(udgivelse), 'browsermcp.dev': side_v, TAL_NAVN: tal,
            BESKRIVELSE_NAVN: beskrivelse, ORG_NAVN: org, PLUGIN_NAVN: plugin, GEMINI_NAVN: gemini}


def maal(hent_npm_f, hent_flader_f, nu_f):
    """Maal og doem. Er dommen roed, og har npm flyttet sig siden foerste aflaesning (en udgivelse midt i maalingen),
    laeses fladerne igen og doemmes mod den nye npm-version. Returnerer (npm, roed, linjer)."""
    npm, npm_tid = hent_npm_f()
    flader = hent_flader_f()
    roed, linjer = dom(npm, npm_tid, flader, nu_f(), GRUND)
    if roed:
        npm2, tid2 = hent_npm_f()
        if npm2 and (npm2, tid2) != (npm, npm_tid):
            npm, npm_tid = npm2, tid2
            flader = hent_flader_f()
            roed, linjer = dom(npm, npm_tid, flader, nu_f(), GRUND)
    return npm, roed, linjer


if __name__ == '__main__':
    f = selvtest()
    if f:
        print('FLADER-ENS · selvtesten fejlede - ingen dom:', *f, sep='\n  ✗ ')
        sys.exit(1)
    if '--selvtest' in sys.argv:
        print('FLADER-ENS · selvtest groen')
        sys.exit(0)
    npm, roed, linjer = maal(hent_npm, hent_flader, lambda: datetime.datetime.now(datetime.timezone.utc))
    print(f'FLADER-ENS · {REPO} · npm latest {npm or "?"}   (selvtest groen)', *linjer, sep='\n  ')
    sys.exit(1 if roed else 0)
