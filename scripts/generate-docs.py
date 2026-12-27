#!/usr/bin/env python3
# generate-docs.py - regenerates the /docs and /compare HTML pages on browsermcp.dev
# from their markdown sources in content/. The committed HTML under docs/ is BUILD OUTPUT:
# never hand-edit it - edit the markdown source (or this generator) and re-run:
#   python3 scripts/generate-docs.py
# Output is deterministic; a clean run leaves `git status` unchanged.
import re, html, os, json, datetime, pathlib, subprocess

REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','docs')+os.sep  # site root (build output)

# 1.30.2 skive 13 (D3): css/js havde ingen cachenoegle - Cloudflare holder dem i 10 min, og en browser kan holde
# dem laengere, saa en aendret docs.css kunne mode en side, der forventede den gamle. Noeglen er de foerste 8 tegn af
# filens sha256, saa den skifter praecis naar filen gor, og en regenerering er deterministisk.
import hashlib
import urllib.parse
def _noegle(navn):
    return hashlib.sha256(open(os.path.join(REPO, 'assets', navn), 'rb').read()).hexdigest()[:8]
CSS_V = _noegle('docs.css')
JS_V = _noegle('docs.js')
HOP_V = _noegle('hop.js')   # 30/11-2026: hop paa siden lander med indholdet i midten (samme regel som detdanskefolk.dk)

# De haandskrevne sider (privacy, 404) faar samme noegle, saa de ikke halter efter de genererede. R56 (Astra, MAALT):
# det skal ske FOER sitemappet beregnes - ellers saa sitemappet foerst privacy-sidens nye dato ved naeste koersel, og en
# CSS-aendring kraevede to genereringer. Enhver noegle og begge slags anfoerselstegn erstattes (R56: '...' og ?v=old slap).
# R56b/R58 (Astra, MAALT): at fortolke alle taenkelige URL-former (relative, entiteter, <base href>, vaert med store
# bogstaver, :443, fragmenter) blev et voksende maskineri for to haandskrevne sider. I stedet er der EN kanonisk form,
# href="/assets/docs.css?v=<noegle>" (og src= for js). Generatoren retter kun den; test/forside.test.mjs afviser enhver
# anden omtale af de to filer i docs/, saa en afvigende form stopper bygget i stedet for at blive gaettet.
_KANON = re.compile(r'(?<![\w-])((?:href|src)=")/assets/docs\.(css|js)(?:\?v=[0-9A-Za-z]*)?"')
def _saet_noegle(t):
    return _KANON.sub(lambda m: '%s/assets/docs.%s?v=%s"' % (m.group(1), m.group(2), CSS_V if m.group(2) == 'css' else JS_V), t)
# Keep the shared template dormant until the M09 recipient is ready.
FOLLOW_FORM_ENABLED = False
DRAFTS=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','content')+os.sep  # markdown sources
_FORM = pathlib.Path(DRAFTS, 'follow-form.html').read_text(encoding='utf-8').strip()
FOLLOW_KILDER = ('browsermcp.dev', 'browser-mcp-popup')   # kontrakten (M09) tillader fire kilder; de to andre hoerer til computermcp.dev
def follow_form(kilde='browsermcp.dev'):
    if not FOLLOW_FORM_ENABLED:
        return ''
    if kilde not in FOLLOW_KILDER:
        raise ValueError('ukendt kilde til tilmeldingen: %r' % kilde)
    return _FORM.replace('{{SOURCE}}', kilde)
_FOLLOW_MAERKE = re.compile(r'(<!--follow-form source="([^"]+)"-->)(.*?)(<!--/follow-form-->)', re.S)
def _fyld_formularer(t):
    if not FOLLOW_FORM_ENABLED:
        return _FOLLOW_MAERKE.sub('', t)
    return _FOLLOW_MAERKE.sub(lambda m: m.group(1) + '\n' + follow_form(m.group(2)) + '\n' + m.group(4), t)
_KANON_HOP = re.compile(r'(?<![\w-])(src=")/assets/hop\.js(?:\?v=[0-9A-Za-z]*)?"')
# 30/11-2026: hop.js faar sin egen noegle i samme kanoniske form (src="/assets/hop.js?v=<noegle>").
def _saet_hop_noegle(t):
    return _KANON_HOP.sub(lambda m: '%s/assets/hop.js?v=%s"' % (m.group(1), HOP_V), t)
FOLLOW_SIDER = ('follow/index.html', 'follow/sent/index.html', 'follow/error/index.html', 'welcome/index.html')
for _haand in ('privacy.html', '404.html', 'index.html') + FOLLOW_SIDER:
    _sti = REPO + _haand
    _t = open(_sti, encoding='utf-8').read()
    _ny = _fyld_formularer(_saet_hop_noegle(_saet_noegle(_t)))
    if _ny != _t:
        open(_sti, 'w', encoding='utf-8').write(_ny)
# 1.34: de offentlige Markdown-filer og forsidens opdateringsafsnit har ogsaa kilder i content/.
# Kun installationsafsnittet erstattes paa forsiden; versionstal og maalte tal vedligeholdes separat.
for _navn in ('the-long-version.md', 'llms-install.md'):
    pathlib.Path(REPO, _navn).write_text(pathlib.Path(DRAFTS, _navn).read_text(encoding='utf-8'), encoding='utf-8')
pathlib.Path(DRAFTS, '..', 'llms-install.md').write_text(
    pathlib.Path(DRAFTS, 'llms-install.md').read_text(encoding='utf-8'), encoding='utf-8')
_forside = pathlib.Path(REPO, 'index.html')
_install = pathlib.Path(DRAFTS, 'home-extension.html').read_text(encoding='utf-8').strip()
_ny, _antal = re.subn(r'(<h3>Add the Chrome extension</h3>)<p>.*?</p>',
                     lambda m: m.group(1) + _install, _forside.read_text(encoding='utf-8'))
if _antal != 1:
    raise ValueError('Forsidens installationsafsnit blev ikke fundet entydigt')
# The hand-written home header needs the same narrow-screen limit as docs.css.
_home_narrow = '@media (max-width:26rem){.top .nav a.navcta{display:none}}'
if _home_narrow not in _ny:
    _ny = _ny.replace('</style>', _home_narrow + '\n</style>', 1)
_forside.write_text(_fyld_formularer(_ny), encoding='utf-8')
OG='https://browsermcp.dev/og-image.jpg'
PAGES=[
 ('browsermcp-docs-install-claude-code.md','Docs','Claude Code','/docs/install-claude-code'),
 ('browsermcp-docs-install-claude-desktop.md','Docs','Claude Desktop','/docs/install-claude-desktop'),
 ('browsermcp-docs-install-chatgpt.md','Docs','ChatGPT desktop app','/docs/install-chatgpt'),
 ('browsermcp-docs-install-codex.md','Docs','Codex','/docs/install-codex'),
 ('browsermcp-docs-install-cursor.md','Docs','Cursor','/docs/install-cursor'),
 ('browsermcp-docs-install-vscode.md','Docs','VS Code','/docs/install-vscode'),
 ('browsermcp-docs-install-cline.md','Docs','Install for Cline','/docs/install-cline'),
 ('browsermcp-docs-install-gemini-cli.md','Docs','Install for Gemini CLI','/docs/install-gemini-cli'),
 ('browsermcp-docs-install-copilot.md','Docs','Install for Copilot','/docs/install-copilot'),
 ('browsermcp-docs-install-zed.md','Docs','Install for Zed','/docs/install-zed'),
 ('browsermcp-docs-install-kiro.md','Docs','Install for Kiro','/docs/install-kiro'),
 ('browsermcp-docs-install-windsurf.md','Docs','Install for Windsurf','/docs/install-windsurf'),
 ('browsermcp-docs-install-trae.md','Docs','Install for Trae','/docs/install-trae'),
 ('browsermcp-docs-install-opencode.md','Docs','Install for opencode','/docs/install-opencode'),
 ('browsermcp-docs-install-continue.md','Docs','Install for Continue.dev','/docs/install-continue'),
 ('browsermcp-docs-install-zcode.md','Docs','ZCode','/docs/install-zcode'),
 ('browsermcp-docs-install-qwen-code.md','Docs','Install for Qwen Code','/docs/install-qwen-code'),
 ('browsermcp-docs-what-is-browser-mcp.md','Docs','What is Browser MCP','/docs/what-is-browser-mcp'),
 ('browsermcp-docs-tools.md','Docs','Tools','/docs/tools'),
 ('browsermcp-docs-uninstall.md','Docs','Uninstall & data','/docs/uninstall'),
 ('browsermcp-docs-when-not-to-use.md','Docs','When NOT to use','/docs/when-not-to-use'),
 ('browsermcp-docs-capability-matrix.md','Docs','What it can get past','/docs/capability-matrix'),
 ('browsermcp-docs-troubleshooting.md','Docs','Troubleshooting','/docs/troubleshooting'),
 ('browsermcp-faq.md','Docs','FAQ','/faq'),
 ('browsermcp-migrate-from-browsermcp-io.md','Compare','Migrate from browsermcp.io','/migrate/from-browsermcp-io'),
 ('browsermcp-compare-browsermcp-io.md','Compare','vs browsermcp.io','/compare/browsermcp-io'),
 ('browsermcp-compare-playwright-mcp.md','Compare','vs Playwright MCP','/compare/playwright-mcp'),
 ('browsermcp-compare-mcp-servers.md','Compare','All servers compared','/compare/browser-automation-mcp-servers'),
 ('browsermcp-compare-alternatives.md','Compare','Browser MCP alternatives','/compare/browser-mcp-alternatives'),
 ('browsermcp-compare-browser-use.md','Compare','vs browser-use','/compare/browser-use'),
 ('browsermcp-compare-mcp-chrome.md','Compare','vs mcp-chrome','/compare/mcp-chrome'),
 ('browsermcp-usecase-claude-code-loginvaeg.md','Use cases','Claude Code + login wall','/use-cases/claude-code-login-wall'),
 ('browsermcp-usecase-cursor-captcha.md','Use cases','Cursor + CAPTCHA','/use-cases/cursor-captcha'),
 ('browsermcp-usecase-vscode-samtidige.md','Use cases','VS Code + concurrent sessions','/use-cases/vscode-concurrent-sessions'),
 ('browsermcp-usecase-codex-2fa.md','Use cases','Codex + 2FA','/use-cases/codex-2fa'),
 ('browsermcp-usecase-2fa-gmail.md','Use cases','Read a 2FA code from Gmail','/use-cases/read-2fa-from-gmail'),
 ('browsermcp-usecase-concurrent-sessions.md','Use cases','Concurrent sessions','/use-cases/concurrent-sessions'),
 ('browsermcp-usecase-signup-qa.md','Use cases','Test your signup','/use-cases/test-your-signup-flow'),
 ('browsermcp-usecase-dashboards.md','Use cases','Dashboard numbers','/use-cases/pull-numbers-from-dashboards'),
 ('browsermcp-learn-model-context-protocol.md','Learn','Model Context Protocol','/learn/model-context-protocol'),
 ('browsermcp-learn-what-is-an-mcp-server.md','Learn','What is an MCP server','/learn/what-is-an-mcp-server'),
 ('browsermcp-learn-check-ai-mentions-brand.md','Learn','Check if AI mentions you','/learn/check-if-ai-mentions-your-brand'),
 ('browsermcp-learn-react-controlled-forms.md','Learn','Automating React forms','/learn/browser-automation-react-forms'),
 ('browsermcp-learn-tools-that-lie.md','Learn','Tools that said yes','/learn/tools-that-lie'),
 ('browsermcp-learn-control-your-real-chrome.md','Learn','Control your real Chrome','/learn/control-your-real-chrome'),
]

# Antallet af vaerktoejer udledes af kilden. Stod det haardkodet her, paastod hver
# eneste genererede side "34 browser tools" laenge efter at der var 43 - og
# check-docs.py faldt paa det ved hver eneste koersel.
TOOL_COUNT=len(set(re.findall(r"name:\s*['\"](browser_[a-z0-9_]+)['\"]",
    (pathlib.Path(__file__).resolve().parent.parent/'mcp-server'/'tools.js').read_text(encoding='utf-8'))))

INSTALL=['/docs/install-claude-code','/docs/install-codex','/docs/install-cursor','/docs/install-vscode','/docs/install-zcode']
CTX={'/docs/what-is-browser-mcp':'The concept, architecture, and how it works',
 '/docs/tools':f'Full reference for all {TOOL_COUNT} browser tools',
 '/compare/browsermcp-io':'How it differs from the similarly-named browsermcp.io',
 '/docs/install-claude-code':'Add Browser MCP to Claude Code','/docs/install-codex':'Add Browser MCP to OpenAI Codex',
 '/docs/install-cursor':'Add Browser MCP to Cursor','/docs/install-vscode':'Add Browser MCP to VS Code agent mode',
 '/docs/install-zcode':'Add Browser MCP to z.ai ZCode',
 '/docs/capability-matrix':'Every wall, and whether we clear it',
 '/docs/uninstall':'Full removal + every permission explained','/docs/when-not-to-use':'When another tool is the right choice','/docs/troubleshooting':'Real bugs, causes and fixes',
 '/compare/playwright-mcp':'Real logged-in Chrome vs managed profiles','/compare/browser-automation-mcp-servers':'The full field, compared and dated','/compare/mcp-chrome':'Works the same way - dated activity compared',
 '/use-cases/read-2fa-from-gmail':'The move headless browsers can\'t make','/use-cases/concurrent-sessions':'Several agents in one Chrome, isolated',
 '/learn/model-context-protocol':'The standard, explained plainly','/learn/what-is-an-mcp-server':'What a server is and how to pick one',
 '/learn/check-if-ai-mentions-your-brand':'Measure your visibility in AI answers','/learn/browser-automation-react-forms':'Why value-setting fails, and the fix',
 '/learn/tools-that-lie':'Nine tools that reported success without doing anything'}
def front_matter(md):
    # optional leading '---' block of 'key: value' lines; a future publish_date holds a page back until that date
    if md.startswith('---\n'):
        end=md.find('\n---',4)
        if end!=-1:
            fm={}
            for ln in md[4:end].split('\n'):
                if ':' in ln: k,v=ln.split(':',1); fm[k.strip()]=v.strip()
            return fm, md[end+4:].lstrip('\n')
    return {}, md

def _citatfelt(v):
    # Front matter gemmer vaerdien som skrevet, med eller uden anfoerselstegn.
    v=(v or '').strip()
    if len(v)>=2 and v[0]==v[-1] and v[0] in '"\'':
        v=v[1:-1].strip()
    return v

TODAY=datetime.date.today().isoformat()
SOURCES={}; LIVE=[]; FM={}
for _fn,_grp,_label,_url in PAGES:
    _fm,_body=front_matter(open(DRAFTS+_fn, encoding='utf-8').read())
    if _fm.get('publish_date','')>TODAY:
        print('  %-32s scheduled %s - held back' % (_url,_fm['publish_date']))
        continue
    _sti=_citatfelt(_fm.get('path','')).rstrip('/')
    if _sti and _sti!=_url:
        raise SystemExit('content/%s path %s matcher ikke ruten %s' % (_fn,_sti,_url))
    _kanon=_citatfelt(_fm.get('canonical',''))
    if _kanon and _kanon!='https://browsermcp.dev%s/'%_url:
        raise SystemExit('content/%s canonical %s matcher ikke ruten %s' % (_fn,_kanon,_url))
    SOURCES[_url]=_body; FM[_url]=_fm; LIVE.append((_fn,_grp,_label,_url))
LABELS={url:label for _,_,label,url in LIVE}
# <title> overrides (SEO length fixes applied directly to the tag; H1/og:title keep the draft's long form).
# 8/10-2026: synlige h1 er kortet til <=7 ord (Gustav: «mindre tekst i h1»). Sider der ikke havde en title-override,
# fik deres gamle h1 her, saa <title> og dermed SEO-titlen er uaendret.
# MAALT 4/11 og 13/11-2026: denne tabel vinder over markdown-filens egen «Suggested title tag», saa den der
# retter KILDEN kan tro at titlen foelger med. browsermcp-io-titlen sagde «which is maintained?» laenge efter
# at tesen var doed (browsermcp.io udgav igen fra 26/10-2026) - paa den flade Google og enhver AI laeser FOERST.
# Retter du en sides vinkel, saa ret dens linje HER i samme commit.
# 10/12-2026: en eksplicit front matter `seo_title` er sidens titel og vinder over tabellen. Den gamle
# kursivlinje «Suggested title tag» er stadig kun et forslag og vinder ikke.
TITLE_TAG={'/compare/browsermcp-io':'Looking for BrowserMCP.io? Two projects, one name',
 '/compare/browser-automation-mcp-servers':'Best Browser Automation MCP Servers (2026) - Compared',
 '/docs/install-claude-code':'Browser MCP for Claude Code - Give Claude Your Real, Logged-In Chrome',
 '/compare/playwright-mcp':'Playwright MCP vs Browser MCP: your logged-in Chrome',
 '/compare/mcp-chrome':'Browser MCP vs mcp-chrome (2026): Is mcp-chrome Still Maintained?',
 '/docs/uninstall':'Uninstall Browser MCP + Exactly What Data It Touches (2026)',
 '/docs/when-not-to-use':'When NOT to Use Browser MCP (Honest Guide, 2026)',
 '/docs/troubleshooting':'Browser MCP Troubleshooting: Real Bugs, Real Fixes (2026)',
 '/use-cases/read-2fa-from-gmail':'How an AI Agent Reads a 2FA Code From Gmail Mid-Login (Browser MCP)',
 '/use-cases/concurrent-sessions':'Run Multiple AI Agent Sessions in One Chrome (Browser MCP)',
 '/learn/model-context-protocol':'Model Context Protocol (MCP), Explained Simply (2026)',
 '/learn/what-is-an-mcp-server':'What Is an MCP Server? A Practical Explanation (2026)',
 '/learn/check-if-ai-mentions-your-brand':'How to Check if ChatGPT & Perplexity Mention Your Brand (2026)',
 '/learn/browser-automation-react-forms':'Why Browser Automation Fails on React Forms (And How to Fix It)',
 '/learn/tools-that-lie':'Nine Browser Tools That Reported Success Without Doing Anything',
 '/use-cases/claude-code-login-wall':'Claude Code behind a login wall: use the session you already have · Browser MCP',
 '/learn/control-your-real-chrome':'How to control your real, logged-in Chrome from an AI coding agent · Browser MCP',
 '/use-cases/test-your-signup-flow':'Test Your Signup Flow With an AI Agent in Your Real Chrome (Browser MCP)',
 '/use-cases/pull-numbers-from-dashboards':'Pull Numbers From Any Dashboard With an AI Agent, No API Key (Browser MCP)',
 '/compare/browser-use':'Browser MCP vs browser-use: they are not the same kind of thing · Browser MCP',
 '/use-cases/codex-2fa':'Codex and 2FA: let the agent ask you for the code · Browser MCP',
 '/use-cases/vscode-concurrent-sessions':'Several VS Code agents, one browser, no fighting over tabs · Browser MCP',
 '/use-cases/cursor-captcha':'Cursor and CAPTCHAs: your agent tries, and you solve what it cannot · Browser MCP',
 '/migrate/from-browsermcp-io':'Moving from @browsermcp/mcp to Browser MCP by Agent360 · Browser MCP',
 '/docs/install-vscode':'Add Browser MCP to VS Code (Agent Mode) · Browser MCP',
 '/docs/install-copilot':'Install Browser MCP for GitHub Copilot agent mode · Browser MCP',
 '/docs/capability-matrix':'What Browser MCP can and cannot get past · Browser MCP',
 '/compare/browser-mcp-alternatives':'Browser MCP alternatives: eight options, measured · Browser MCP'}
def related(url):
    if url=='/docs/what-is-browser-mcp': links=INSTALL+['/docs/tools','/compare/browsermcp-io']
    elif url in INSTALL: links=['/docs/what-is-browser-mcp','/docs/tools','/compare/browsermcp-io']+[u for u in INSTALL if u!=url][:2]
    elif url=='/docs/tools': links=['/docs/install-claude-code','/docs/what-is-browser-mcp','/compare/browsermcp-io']
    else: links=['/docs/install-claude-code','/docs/what-is-browser-mcp','/docs/tools']
    links=[u for u in links if u in LABELS]
    lis=''.join('<li><a href="%s/">%s</a><span>%s</span></li>'%(u,html.escape(LABELS.get(u,u)),html.escape(CTX.get(u,''))) for u in links)
    return '<div class="related"><h2>Related</h2><ul>'+lis+'</ul></div>'

# Husets andre domaener (Gustav 8/11-2026, SEO-planens punkt 2): links, der hjaelper brugeren, er tilladt mellem
# domaenerne, men ikke som krydslinkning. Et link fra en kildefil til et af dem faar derfor rel="nofollow".
# test/husets-domaener.test.mjs skanner alle sider i docs/, ogsaa de haandskrevne.
HUSETS_DOMAENER = ('agent360.dk', 'jesperai.com', 'forbrugeragenten.dk', 'computermcp.dev')
def _husets(adr):
    vaert = (urllib.parse.urlsplit(adr).hostname or '').lower()
    return any(vaert == d or vaert.endswith('.' + d) for d in HUSETS_DOMAENER)
def inline(t):
    t=html.escape(t,quote=False)
    # Kode tages ud foerst og saettes ind til sidst: stjernerne i `*.pem`, `*.key` blev ellers laest som kursiv og forsvandt.
    koder=[]
    def _kode(m): koder.append(m.group(1)); return '\x00%d\x00' % (len(koder)-1)
    t=re.sub(r'`([^`]+)`',_kode,t)
    # Enkelt-stjerner inde i fed skrift (fx «**Chrome *and* Playwright**») maa ikke efterlade stjernerne.
    t=re.sub(r'\*\*((?:[^*]|\*(?!\*))+?)\*\*',r'<b>\1</b>',t)
    t=re.sub(r'(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)',r'<i>\1</i>',t)
    # Sitet serverer hver side paa en adresse der ender paa skraastreg; uden den svarer
    # serveren 301 og sender laeser og crawler et ekstra hop. Maalt 8/9-2026: 18 links paa
    # 22 sider ramte forbi. "Related"-blokken nedenfor har altid haft skraastregen -
    # markdown-links fra kildefilerne kom aldrig forbi den, og det var halvdelen af fejlen.
    def _sti(m):
        tekst, adr = m.group(1), m.group(2)
        if adr.startswith('/') and '.' not in adr.split('/')[-1].split('#')[0]:
            sti, _, anker = adr.partition('#')
            if not sti.endswith('/'):
                adr = sti + '/' + (('#' + anker) if anker else '')
        return '<a href="%s"%s>%s</a>' % (adr, ' rel="nofollow"' if _husets(adr) else '', tekst)
    t=re.sub(r'\[([^\]]+)\]\(([^)]+)\)', _sti, t)
    return re.sub('\x00(\\d+)\x00', lambda m: '<code translate="no">%s</code>' % koder[int(m.group(1))], t)
def strip_md(t):
    # {#anker} paa en overskrift er sidens stabile id. Det maa ikke med i synlig tekst eller i FAQPage.
    t=re.sub(r'\s*\{#[a-z0-9-]+\}\s*$','',t)
    t=re.sub(r'`([^`]+)`',r'\1',t); t=re.sub(r'\*\*([^*]+)\*\*',r'\1',t)
    t=re.sub(r'\*([^*\n]+)\*',r'\1',t)
    t=re.sub(r'\[([^\]]+)\]\([^)]+\)',r'\1',t); return t.strip()
def clean_lines(md):
    lines=md.split('\n')
    while lines and lines[0].strip().startswith('//'): lines.pop(0)
    while lines and lines[0].strip()=='': lines.pop(0)
    NOTE=re.compile(r'Suggested (URL|title|meta)|Last verified:', re.I)
    lines=[x for x in lines if not NOTE.search(x)]
    while lines and lines[0].strip()=='': lines.pop(0)
    return lines
def split_tabelrække(linje):
    """Deler en markdown-tabelrække paa | og respekterer escapet \\|.

    MAALT 13/9 af Astra: raekken "Custom dropdown that opens on a plain click" i
    capability-matrix indeholder en maaling skrevet som 11\\|53\\|...\\|0. Et bart split('|')
    hakkede den i ni celler i en tabel med tre kolonner, saa den laa i stykker paa den
    offentlige side - med synlige backslashes - fra 10/9. Docs-spaerren saa det ikke,
    fordi den sammenligner genereret output med sig selv og ikke tjekker tabelform.
    """
    celler = [];  aktuel = '';  i = 0
    while i < len(linje):
        if linje[i] == '\\' and i + 1 < len(linje) and linje[i+1] == '|':
            aktuel += '|'; i += 2; continue
        if linje[i] == '|':
            celler.append(aktuel); aktuel = ''; i += 1; continue
        aktuel += linje[i]; i += 1
    celler.append(aktuel)
    return [c.strip() for c in celler]

_LI=re.compile(r'^(\s*)([-*]|\d+\.)\s+(.*)$')
def _liste(lines, i):
    """En liste fra linje i, med underlister efter en indrykningsstak.

    Mac/Windows/Linux stod indrykket under trin 4 i «Unpacked install», men
    listen blev fladet ud, saa de tre stod paa siden som trin 5-7. En liste uden indrykning giver samme HTML som foer.
    Den foerste udgave fulgte den raa indrykning og gik galt i tre tilfaelde, som
    stakken nu daekker. Hvert aabent niveau er [indrykning, ordnet, punkter]:
      - et punkt rykket mere ind end det aabne niveau er en underliste under punktet foer det;
      - et punkt ikke mere ind end det aabne niveau lukker de niveauer, der ligger dybere end punktet, og er
        et soeskende i det niveau, det lander i. Falder det mellem to niveauer (4 mellemrum, saa 2), er det
        soeskende i det dybere niveau, saa der kommer EN underliste og ikke to ved siden af hinanden;
      - er foerste punkt rykket laengere ind end de naeste, er det stadig samme liste (niveauet faar de nyes indrykning);
      - en tab tael som fire mellemrum (tabulatorstop 4, som CommonMark).
    """
    n=len(lines);stak=[]
    def luk():
        sub=stak.pop();tag='ol' if sub[1] else 'ul'
        stak[-1][2][-1]=stak[-1][2][-1][:-len('</li>')]+'<%s>%s</%s>'%(tag,''.join(sub[2]),tag)+'</li>'
    while i<n:
        m=_LI.match(lines[i])
        if not m: break
        d=len(m.group(1).expandtabs(4))
        if not stak or d>stak[-1][0]:
            stak.append([d,m.group(2)[0].isdigit(),[]])
        else:
            while len(stak)>1 and stak[-2][0]>=d: luk()
            stak[-1][0]=d
        stak[-1][2].append('<li>'+inline(m.group(3))+'</li>');i+=1
    while len(stak)>1: luk()
    sub=stak[0];tag='ol' if sub[1] else 'ul'
    return '<%s>%s</%s>'%(tag,''.join(sub[2]),tag), i

def md_to_html(lines):
    out=[];i=0;n=len(lines)
    while i<n:
        line=lines[i]
        if line.strip().startswith('```'):
            i+=1;code=[]
            while i<n and not lines[i].strip().startswith('```'): code.append(lines[i]);i+=1
            i+=1;out.append('<div class="code"><pre tabindex="0" translate="no">'+html.escape('\n'.join(code))+'</pre><button class="copy">Copy</button></div>');continue
        if '|' in line and i+1<n and re.match(r'^\s*\|?[\s:|-]+\|?\s*$',lines[i+1]) and '-' in lines[i+1]:
            hd=split_tabelrække(line.strip().strip('|'));i+=2;rows=[]
            while i<n and '|' in lines[i] and lines[i].strip(): rows.append(split_tabelrække(lines[i].strip().strip('|')));i+=1
            t='<div class="scroll" tabindex="0" role="group" aria-label="Table, scrolls sideways on small screens"><table><tr>'+''.join('<th scope="col">%s</th>'%(inline(h) or '<span class="vh">Feature</span>') for h in hd)+'</tr>'
            # 5.4 (Q8): from the second column on, a cell carries its column name. docs.css shows it above the cell when a row
            # becomes a card on a phone (max-width:600px), so a comparison row stays readable without the header row.
            navne=[html.escape(strip_md(h),quote=True) for h in hd]
            def _celle(i,c): return ('<td data-label="%s">%s</td>'%(navne[i],inline(c))) if i and i<len(navne) and navne[i] else '<td>%s</td>'%inline(c)
            for r in rows: t+='<tr>'+''.join(_celle(i,c) for i,c in enumerate(r))+'</tr>'
            out.append(t+'</table></div>');continue
        m=re.match(r'^(#{1,4})\s+(.*)$',line)
        if m:
            # GitHub-style slug so in-page links like [x](#some-heading) resolve. Sources
            # already used such links; without ids they silently did nothing.
            # A trailing {#id} is an explicit anchor (FAQ). It is not shown.
            lvl=len(m.group(1)); raw=m.group(2)
            eksplicit=re.match(r'^(.*?)\s*\{#([a-z0-9-]+)\}\s*$', raw)
            if eksplicit:
                txt=eksplicit.group(1).rstrip(); slug=eksplicit.group(2)
            else:
                txt=raw
                slug=re.sub(r'[^a-z0-9 -]','',strip_md(txt).lower()).strip().replace(' ','-')
                slug=re.sub(r'-+','-',slug).strip('-')  # collapse runs left by dashes in the title
            out.append('<h%d id="%s">%s</h%d>'%(lvl,slug,inline(txt),lvl));i+=1;continue
        if re.match(r'^\s*---+\s*$',line): out.append('<hr>');i+=1;continue
        if line.strip().startswith('>'):
            bq=[]
            while i<n and lines[i].strip().startswith('>'): bq.append(lines[i].strip().lstrip('>').strip());i+=1
            out.append('<blockquote>'+inline(' '.join(bq))+'</blockquote>');continue
        if re.match(r'^\s*[-*]\s+',line) or re.match(r'^\s*\d+\.\s+',line):
            liste,i=_liste(lines,i);out.append(liste);continue
        if line.strip()=='': i+=1;continue
        para=[line];i+=1
        while i<n and lines[i].strip() and not re.match(r'^(#{1,4}\s|```|>|\s*[-*]\s|\s*\d+\.\s|\s*---+\s*$)',lines[i]) and '|' not in lines[i]: para.append(lines[i]);i+=1
        out.append('<p>'+inline(' '.join(para))+'</p>')
    return '\n'.join(out)
def title_of(lines):
    for l in lines:
        m=re.match(r'^#\s+(.*)$',l)
        if m: return strip_md(m.group(1))
    return 'Browser MCP'
def meta_desc(lines, raw='', fm=None):
    # A source may state its own meta description in front matter (`meta_description`)
    # or in the older italic line (*Suggested ... meta description: "..."*). Honour it -
    # it is hand-written for search snippets. clean_lines() has already dropped the
    # italic line from `lines`, so that form must be read from the raw source. Otherwise
    # fall back to the first real paragraph after the H1.
    eksplicit=_citatfelt((fm or {}).get('meta_description',''))
    if eksplicit:
        return ' '.join(eksplicit.split())
    m = re.search(r'meta description:\s*"(.*?)"', raw, re.S)
    if m:
        d = ' '.join(m.group(1).split())
        if len(d) > 60:
            return (d[:152].rsplit(' ', 1)[0] + '…') if len(d) > 155 else d
    started=False; in_code=False
    for l in lines:
        s=l.strip()
        if s.startswith('```'): in_code = not in_code; continue
        if in_code: continue
        if re.match(r'^#\s',l): started=True; continue
        if not started: continue
        if not s or s.startswith(('#','>','|','-','*')) or re.match(r'^\d+\.',s): continue
        d=strip_md(s)
        if len(d)>60: return (d[:152].rsplit(' ',1)[0]+'…') if len(d)>155 else d
    return 'Browser MCP - give your AI agent a real, already-logged-in Chrome.'
def extract_faq(lines):
    # find ## FAQ section, parse **Q?** + answer
    faq=[];in_faq=False;q=None;a=[]
    for l in lines:
        if re.match(r'^##\s',l):
            if in_faq and q: faq.append((q,' '.join(a).strip())); q=None;a=[]
            in_faq = bool(re.search(r'FAQ|Ofte stillede|Frequently', l, re.I))
            continue
        if not in_faq: continue
        m=re.match(r'^\*\*(.+?)\*\*\s*$', l.strip()) or re.match(r'^###\s+(.+?)\s*$', l.strip())
        if m:
            if q: faq.append((q,' '.join(a).strip()))
            q=strip_md(m.group(1)); a=[]
        elif l.strip() and q:
            a.append(strip_md(l.strip()))
    if q: faq.append((q,' '.join(a).strip()))
    return [(qq,aa) for qq,aa in faq if qq.endswith('?') and aa]

def faq_fra_overskrifter(lines, level=2):
    # Hele siden er spoergsmaalene (front matter faq_headings: h2). Hver overskrift paa
    # det niveau, der ender paa ?, er et FAQ-spoergsmaal, og teksten under den til naeste
    # overskrift er svaret. Kodehegn taelles ikke med, saa et indledende eksempel ikke
    # bliver en del af et svar. {#id} er allerede fjernet af strip_md.
    faq=[]; q=None; a=[]; i_kode=False
    for l in lines:
        if l.strip().startswith('```'):
            i_kode=not i_kode
            continue
        if i_kode: continue
        m=re.match(r'^(#{1,4})\s+(.*)$', l)
        if m:
            if q: faq.append((q,' '.join(a).strip()))
            q=None; a=[]
            if len(m.group(1))==level:
                tekst=strip_md(m.group(2))
                if tekst.endswith('?'):
                    q=tekst
            continue
        if q and l.strip():
            a.append(strip_md(l.strip()))
    if q: faq.append((q,' '.join(a).strip()))
    return [(qq,aa) for qq,aa in faq if qq.endswith('?') and aa]

# Sider vi bevidst holder UDE af Googles indeks. MAALT 19/9: den ene her fik 416
# visninger og NUL klik paa en maaned, gennemsnitsposition 77,5, og traekker et helt
# klynge-emne om brand-omtaler i Perplexity som intet har med produktet at goere.
# Paa et 22-siders domaene er det emne-fortynding: den fortaeller Google at sitet
# ogsaa handler om noget andet. 'follow' beholdes, saa dens links stadig taeller.
# En side her SKAL vaere ude af sitemap.xml - check-docs haandhaever begge veje.
NOINDEX = {'/learn/check-if-ai-mentions-your-brand'}

def head(title, desc, url, seo_title=''):
    can='https://browsermcp.dev'+url+'/'
    t=html.escape(title); d=html.escape(desc)
    vis=seo_title or TITLE_TAG.get(url, '')
    h=['<meta charset="utf-8">','<meta name="viewport" content="width=device-width,initial-scale=1">',
      (('<title>%s</title>'%html.escape(vis)) if vis else ('<title>%s &middot; Browser MCP</title>'%t)),
      '<meta name="description" content="%s">'%d,
      '<link rel="canonical" href="%s">'%can,
      *(['<meta name="robots" content="noindex,follow">'] if url in NOINDEX else []),
      '<link rel="icon" type="image/svg+xml" href="/logo.svg"><link rel="icon" type="image/x-icon" href="/favicon.ico">',
      '<meta property="og:type" content="article"><meta property="og:site_name" content="Browser MCP">',
      '<meta property="og:title" content="%s">'%t,'<meta property="og:description" content="%s">'%d,
      '<meta property="og:url" content="%s">'%can,
      '<meta property="og:image" content="%s"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">'%OG,
      '<meta name="twitter:card" content="summary_large_image">','<meta name="twitter:title" content="%s">'%t,
      '<meta name="twitter:description" content="%s">'%d,'<meta name="twitter:image" content="%s">'%OG,
      '<meta name="color-scheme" content="light dark">',
      '<meta name="theme-color" content="#F6F7F9" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121418" media="(prefers-color-scheme: dark)">',
      '<link rel="stylesheet" href="/assets/docs.css?v=%s">' % CSS_V]
    return '\n'.join(h)

# Datoer til TechArticle og sitemap udledes af kildefilens historik. Uden dem skrev
# generatoren INGEN dato, og haandindsatte datoer forsvandt ved hver koersel - det skete
# 8/9-2026, hvor 20 sider mistede deres datePublished og sitemappets lastmod ved en
# regenerering. Nu er de udledt, saa de overlever og altid passer til indholdet.
#
# MAALT 23/12: med 10 s loft og et slugt tidsudloeb fik en travl maskine forkerte datoer med groent udfald (3 af 3 koersler:
# cursor-captcha blev 2026-10-10 i stedet for 2026-09-19). Et tidsudloeb stopper nu koerslen i stedet for at blive til en dato.
GIT_FRIST = float(os.environ.get('DOCS_GIT_TIMEOUT') or 120)
_DATO_CACHE = {}
def git_datoer(fn):
    """(foerste commit, seneste commit) for en kildefil, som YYYY-MM-DD."""
    if fn in _DATO_CACHE: return _DATO_CACHE[fn]
    sti = os.path.join(DRAFTS, fn)
    def _kald(args):
        try:
            r = subprocess.run(['git','log',*args,'--format=%ad','--date=short','--',sti],
                               capture_output=True, text=True, timeout=GIT_FRIST,
                               cwd=os.path.dirname(os.path.abspath(__file__)))
            ud = [l for l in r.stdout.strip().split('\n') if l]
            return ud[0] if ud else ''
        except subprocess.TimeoutExpired:
            raise
        except Exception:
            return ''
    seneste = _kald(['-1'])
    foerste = _kald(['--reverse']) or seneste
    # ⛔ MAALT 21/9: uden de her fire linjer kunne docs-gaten ALDRIG passere paa en commit der
    # aendrer en genereret side, og fem commits (926fc49, b2c1d3d, 7adedf8, 6bb74d7, ced86e3)
    # laa roede paa CI uden at nogen saa det - vagten var groen lokalt hver gang.
    #
    # Grunden: datoen blev udledt af filens SIDSTE COMMIT. Du redigerer, genererer (faar
    # gaarsdagens dato), committer - og nu ER commit'en filens sidste, saa CI regenererer og
    # faar en anden dato. Generatoren var ikke en funktion af traeet, men af traeet OG
    # historikken, og historikken aendrede sig i selve det oejeblik man committede.
    #
    # En fil du lige har redigeret, er aendret I DAG - committet eller ej. Saa falder de to
    # koersler sammen: lokalt er filen beskidt -> i dag; paa CI er den commit'et i dag -> i dag.
    try:
        _snavs = subprocess.run(['git', 'status', '--porcelain', '--', sti],
                                capture_output=True, text=True, timeout=GIT_FRIST,
                                cwd=os.path.dirname(os.path.abspath(__file__)))
        if _snavs.stdout.strip():
            seneste = TODAY
    except subprocess.TimeoutExpired:
        raise
    except Exception:
        pass
    par = (foerste or TODAY, seneste or TODAY)
    _DATO_CACHE[fn] = par
    return par

def jsonld(title, desc, url, section, faq, datoer=None):
    can='https://browsermcp.dev'+url+'/'
    blocks=[]
    # BreadcrumbList
    sec_url='https://browsermcp.dev/docs/install-claude-code/' if section=='Docs' else 'https://browsermcp.dev/compare/browsermcp-io/'
    blocks.append({"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[
        {"@type":"ListItem","position":1,"name":"Home","item":"https://browsermcp.dev/"},
        {"@type":"ListItem","position":2,"name":section,"item":sec_url},
        {"@type":"ListItem","position":3,"name":title,"item":can}]})
    # TechArticle (Org author per author-policy)
    _ta = {"@context":"https://schema.org","@type":"TechArticle","headline":title,"description":desc,"url":can}
    if datoer:
        _ta["datePublished"], _ta["dateModified"] = datoer[0], datoer[1]
    _ta.update({
        "author":{"@type":"Organization","name":"Agent360","url":"https://agent360.dk"},
        "publisher":{"@type":"Organization","name":"Agent360","url":"https://agent360.dk"},
        "about":{"@type":"SoftwareApplication","name":"Browser MCP","applicationCategory":"DeveloperApplication",
            "operatingSystem":"Any system that runs desktop Chrome and Node.js 20 or newer","softwareRequirements":"Google Chrome (desktop), Node.js 20 or newer","offers":{"@type":"Offer","price":"0","priceCurrency":"USD"}}})
    blocks.append(_ta)
    # FAQPage
    if faq:
        blocks.append({"@context":"https://schema.org","@type":"FAQPage","mainEntity":[
            {"@type":"Question","name":q,"acceptedAnswer":{"@type":"Answer","text":a}} for q,a in faq]})
    return '\n'.join('<script type="application/ld+json">%s</script>'%json.dumps(b,ensure_ascii=False) for b in blocks)

def sidebar(active):
    groups={}
    for fn,grp,label,url in LIVE: groups.setdefault(grp,[]).append((label,url))
    h=''
    for grp,items in groups.items():
        h+='<div class="grp">%s</div>'%grp
        for label,url in items:
            cls=' class="active" aria-current="page"' if url==active else ''
            h+='<a href="%s/"%s>%s</a>'%(url,cls,label)
    return h

# ── Topsektion (6/10-2026, 3c) ───────────────────────────────────────────────
# Gustav 6/10: «hver side åbner med noget at se på, ikke en tekstvæg» - samme princip som
# computermcp.dev's undersider. Figuren bygges KUN af sidens eget indhold (kommandoen, den prompt
# siden selv beder en om at sige, værktøjskategorierne, samtalen i sidens første eksempel,
# overskrifterne), så den aldrig kan påstå noget siden ikke selv siger. Ingen billeder, intet script.
CWS_URL='https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl'
GRUPPEFARVER=['blue','green','yellow','red','pink','purple','cyan','orange']  # = SESSION_COLORS i extension/background.js
_TALER=r'(You|Claude Code|Claude|Codex|Cursor|Copilot|Gemini|Agent|Windsurf|Cline)'

def _pre_tekster(body):
    return [html.unescape(p) for p in re.findall(r'<pre[^>]*>(.*?)</pre>', body, re.S)]

def _samtale(tekst):
    """Et eksempel som «You: … / Claude: […] …» -> [(taler, [(er_handling, tekst)])], eller None."""
    ture=[]
    for linje in tekst.split('\n'):
        m=re.match(r'^%s:\s*(.*)$'%_TALER, linje)
        if m: ture.append([m.group(1), m.group(2).strip()]); continue
        if ture and linje.strip(): ture[-1][1]+='\n'+linje.strip()
    if len(ture)<2 or ture[0][0]!='You': return None
    ud=[]
    for taler,t in ture:   # alle ture: eksemplet fjernes nedenfor, saa intet maa forsvinde (R25)
        dele=[]
        for stk in re.split(r'(\[[^\]]*\])', t):
            stk=' '.join(stk.split())
            if stk: dele.append((stk.startswith('[') and stk.endswith(']'), stk.strip('[]') if stk.startswith('[') else stk))
        ud.append((taler,dele))
    return ud

def _vis_samtale(ture):
    h='<div class="chat">'
    for taler,dele in ture:
        h+='<div class="turn %s"><span class="who">%s</span><div class="say">'%('you' if taler=='You' else 'ai', html.escape(taler))
        for handling,t in dele:
            h+=('<span class="act" translate="no">%s</span>' if handling else '<span>%s</span>')%html.escape(t)
        h+='</div></div>'
    return h+'</div>'

def _gruppeliste(tekst):
    """«● blue    Claude 1  - Claude Code, reading …» -> [(farve, navn, rest)]"""
    r=[]
    for linje in tekst.split('\n'):
        m=re.match(r'^\s*●\s+(\w+)\s+((?:Claude|Codex|Kimi|Cursor|Gemini|Agent) \d+)\s+-\s+(.*)$', linje)
        if m and m.group(1) in GRUPPEFARVER: r.append(m.groups())
    return r if len(r)>=2 else None

def _boks(tekst):
    """En ASCII-tegnet spørgeboks (┌ │ └) -> beskeden indeni, ellers None."""
    if '┌' not in tekst or '│' not in tekst: return None
    inde=[l.strip().strip('│').strip() for l in tekst.split('\n') if l.strip().startswith('│')]
    besked=[l for l in inde if l and not re.fullmatch(r'\[_*\]', l)]
    return besked[0] if besked else None

def _figur(url, grp, body):
    pre=_pre_tekster(body)
    if url.startswith('/docs/install-'):
        # `npx … install` tilmelder kun Claude Code, Codex, VS Code og Cursor (cli.js:200-204); paa andre
        # klienters sider er det ikke «serveren i din klient» (R25, ZCode-siden).
        kmd=next((p for p in pre if '@agent360/browser-mcp' in p and not re.search(r'@agent360/browser-mcp(?:@latest)?\s+install\b', p)), None)
        if kmd is None: return None
        linjer=kmd.strip('\n').split('\n')
        kort='\n'.join(linjer[:9])+('\n…' if len(linjer)>9 else '')
        h='<div class="steps"><div class="step"><b>1</b><div><strong>The Chrome extension</strong><a class="pill" href="%s">Add to Chrome</a></div></div>'%CWS_URL
        h+='<div class="step"><b>2</b><div><strong>The server, in your client</strong><pre class="term" translate="no">%s</pre></div></div>'%html.escape(kort)
        if 'Open example.com and take a screenshot.' in body:
            h+='<div class="step"><b>3</b><div><strong>Then say</strong><span class="prompt">Open example.com and take a screenshot.</span></div></div>'
        return 'Two halves, both required', h+'</div>'
    if url=='/docs/tools':
        kat=[(html.unescape(re.sub(r'<[^>]+>','',a)).strip(), int(b)) for a,b in re.findall(r'<h2[^>]*>(.*?) - (\d+) tools?</h2>', body)]
        if not kat: return None
        h='<div class="big"><b>%d</b><span>tools, in %d groups</span></div><div class="cats">'%(sum(n for _,n in kat), len(kat))
        h+=''.join('<span><em>%d</em>%s</span>'%(n, html.escape(k)) for k,n in kat)
        return 'What your agent can call', h+'</div>'
    for p in pre[:3]:
        g=_gruppeliste(p)
        if g:
            h='<div class="groups">'+''.join('<div><span class="chip" style="--c:var(--g-%s);--on:var(--on-%s)">%s</span><span>%s</span></div>'%(f,f,html.escape(n),html.escape(r)) for f,n,r in g)+'</div>'
            return 'Your tab strip', h
    for p in pre[:3]:
        b=_boks(p)
        if b:
            kode=re.search(r'^You:\s*(\d{6})\s*$', p, re.M)
            h='<div class="askcard"><div class="ti">Agent360 - Action Required</div><div class="bd">%s</div><div class="ms">%s</div>'%(('Codex 1' if 'codex' in url else 'Claude 1'), html.escape(b))
            h+='<div class="in">%s</div><div class="bt"><b class="go">Submit</b><b class="sk">✗ Skip</b></div></div>'%(kode.group(1) if kode else '&nbsp;')
            return 'The box that appears in the tab', h
    if url=='/docs/troubleshooting':
        sym=[html.unescape(re.sub(r'<[^>]+>','',t)).strip() for i,t in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', body)]
        sym=[s for s in sym if s and not re.match(r'(First|Why publish|Related)', s)]
        if sym: return 'Symptoms on this page', '<div class="sym">'+''.join('<a href="#%s">%s</a>'%(i,html.escape(html.unescape(re.sub(r'<[^>]+>','',t)).strip())) for i,t in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', body) if html.unescape(re.sub(r'<[^>]+>','',t)).strip() in sym)+'</div>'
    if grp in ('Use cases','Learn','Compare'):
        # Kun et eksempel der staar foer sidens andet afsnit: saa flyttes det op i figuren og fjernes
        # nedenfor (ellers stod samme samtale to gange paa én skaerm). Et eksempel dybere nede hoerer
        # til sit afsnit og bliver der.
        h2=[m.start() for m in re.finditer(r'<h2[ >]', body)]
        graense=h2[1] if len(h2)>1 else len(body)
        for m in list(re.finditer(r'<div class="code"><pre[^>]*>(.*?)</pre><button class="copy">Copy</button></div>', body, re.S))[:2]:
            if m.start()>graense: break
            s=_samtale(html.unescape(m.group(1)))
            if s: return 'What it looks like', _vis_samtale(s), m.group(0)
    afsnit=[(i,html.unescape(re.sub(r'<[^>]+>','',t)).strip()) for i,t in re.findall(r'<h2 id="([^"]+)">(.*?)</h2>', body)]
    afsnit=[(i,t) for i,t in afsnit if t and t not in ('Related','FAQ','Frequently asked questions')]
    if len(afsnit)<3: return None
    # FAQ-siden er en liste af spoergsmaal. De foerste syv er ikke nok: hvert anker skal kunne naas fra toppen.
    vist=afsnit if url=='/faq' else afsnit[:7]
    return 'On this page', '<ol class="toc">'+''.join('<li><a href="#%s">%s</a></li>'%(i,html.escape(t)) for i,t in vist)+'</ol>'

def installer():
    # 8/10 (ekspertpanel R1, CRO 4): use case-siderne er hvor soegetrafikken lander, og flere havde ingen vej til
    # installationen. Samme to trin som forsiden; butikken aabner i ny fane, saa trin 2 bliver staaende.
    return ('<section class="install2" aria-label="Install"><h2>Install it in two steps</h2><ol>'
            '<li><b>1</b><div><a class="pill" href="%s" target="_blank" rel="noopener">Add to Chrome, free</a></div></li>'
            '<li><b>2</b><div><p>Paste this in your terminal, then restart your agent:</p>'
            '<div class="code"><pre tabindex="0" translate="no">claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest</pre><button class="copy">Copy</button></div>'
            '<p class="alt">Cursor, VS Code, Codex: <code>npx @agent360/browser-mcp@latest install --skip-extension</code>. Other clients: <a href="/docs/install-cursor/">the guides</a>.</p></div></li>'
            '</ol></section>') % CWS_URL

def subhero(url, grp, body):
    m=re.match(r'\s*(<h1[^>]*>.*?</h1>)\s*(?:<hr>\s*)?(<p>.*?</p>)?', body, re.S)
    if not m: return body
    fig=_figur(url, grp, body)
    tekst='<p class="crumb">%s</p>%s%s'%(html.escape(grp), m.group(1), m.group(2) or '')
    rest=re.sub(r'^\s*<hr>\s*', '', body[m.end():])  # topsektionens egen kant erstatter den foerste streg
    if fig is None:
        return '<header class="subhero">%s</header>'%tekst+rest
    titel,indhold=fig[0],fig[1]
    if len(fig)>2:
        # Overskriften lige over eksemplet hoerer til eksemplet, som nu staar i figuren - ellers stod
        # «What it looks like» tilbage over en kommentar til et eksempel, der var flyttet (R25).
        med_overskrift=re.compile(r'<h2[^>]*>[^<]*</h2>\s*'+re.escape(fig[2]))
        rest=med_overskrift.sub('', rest, count=1) if med_overskrift.search(rest) else rest.replace(fig[2],'',1)
        rest=re.sub(r'^\s*(<hr>\s*)+', '', rest)
        rest=re.sub(r'<hr>\s*(?=<hr>)', '', rest)
    return ('<header class="subhero">%s<figure class="viz"><div class="bar"><i></i><i></i><i></i><span>%s</span></div><div class="vin">%s</div></figure></header>'
            %(tekst, html.escape(titel), indhold))+rest

def follow_efter_trin(body):
    if not FOLLOW_FORM_ENABLED:
        return body
    # Guides without this optional section must still build when M09 is enabled.
    m = re.search(r'<h2[^>]*>[^<]*four steps[^<]*</h2>', body, re.I)
    if not m:
        return body
    n = re.compile(r'(?:<hr>\s*)*<h2[ >]').search(body, m.end())
    ind = n.start() if n else len(body)
    kasse = '<div class="follow-inline"><h2>Follow what we build</h2>' + follow_form() + '</div>'
    return body[:ind] + kasse + body[ind:]

def legacy_install_anchors(body, url):
    """Keep old install links at the matching section after steps are reordered."""
    client = url.removeprefix('/docs/install-')
    servers = {
        'claude-code': 'register-the-mcp-server-with-claude-code',
        'cursor': 'point-cursor-at-the-mcp-server',
        'vscode': 'register-the-mcp-server-with-vs-code',
        'zcode': 'add-the-mcp-server-in-zcode',
        'codex': 'add-the-mcp-server-to-codex',
    }
    if client not in servers:
        return body
    aliases = {'step-2-' + servers[client]: ['step-1-' + servers[client]]}
    if client == 'codex':
        aliases['step-1-load-the-chrome-extension-one-time'] = ['step-2-load-the-chrome-extension-one-time']
    else:
        aliases['step-1-add-the-extension-from-the-chrome-web-store'] = [
            'step-2-add-the-extension-from-the-chrome-web-store', 'no-developer-mode-chrome-web-store']
        old_files = {
            'claude-code': 'step-2-load-the-extension-in-chrome',
            'cursor': 'step-1-run-the-installer-gets-the-chrome-extension-onto-disk',
            'vscode': 'step-1-install-the-chrome-extension-files',
            'zcode': 'step-1-get-the-extension-files',
        }
        aliases['unpacked-install-developer-mode'] = [old_files[client]]
        if client != 'claude-code':
            aliases['unpacked-install-developer-mode'].append('step-3-load-the-extension-in-chrome')
        reloads = {'cursor': 'reload-cursor', 'vscode': 'start-the-server-and-switch-to-agent-mode',
                   'zcode': 'confirm-its-enabled-and-reload-zcode'}
        if client in reloads:
            aliases['step-3-' + reloads[client]] = ['step-4-' + reloads[client]]
        aliases['manual-extension-zip'] = ['no-npm-manual-zip-download']
    for current, old_names in aliases.items():
        heading = '<h3 id="%s">' % current
        if body.count(heading) != 1:
            raise ValueError('Missing install heading: %s %s' % (url, current))
        anchors = ''.join('<span class="anchor-alias" id="%s"></span>' % name for name in old_names)
        body = body.replace(heading, anchors + heading)
    return body

nfaq=0
for fn,grp,label,url in LIVE:
    lines=clean_lines(SOURCES[url])
    fm=FM.get(url, {})
    title=title_of(lines); desc=meta_desc(lines, SOURCES[url], fm)
    faq=faq_fra_overskrifter(lines, 2) if _citatfelt(fm.get('faq_headings',''))=='h2' else extract_faq(lines)
    nfaq+=1 if faq else 0
    body=legacy_install_anchors(md_to_html(lines), url)
    body=subhero(url,grp,body)
    if url.startswith('/docs/install-'):
        body=follow_efter_trin(body)
    page='<!doctype html><html lang="en"><head>\n'+head(title,desc,url,_citatfelt(fm.get('seo_title','')))+'\n'+jsonld(title,desc,url,grp,faq,git_datoer(fn))+'\n</head><body>'
    # 2/10-2026: samme header som den nye forside (rigtigt logo, skip-link, <main id>, navigation med aria-label).
    page+='<a class="skip" href="#main">Skip to content</a><header class="top"><div class="top-in"><a class="logo" href="/"><img src="/logo.svg" alt="" width="24" height="24"><span translate="no">Browser MCP</span></a><nav class="tn" aria-label="Main"><a href="/docs/install-claude-code/">Install</a><a class="opt" href="/compare/browser-automation-mcp-servers/">Compare</a><a class="opt" href="/learn/what-is-an-mcp-server/">Guides</a><a class="star opt" href="https://github.com/agent360dev/browser-mcp">GitHub</a><a class="navcta" href="'+CWS_URL+'" target="_blank" rel="noopener">Add to Chrome</a></nav></div></header>'
    page+='<div class="shell"><main class="content" id="main">'+body+(installer() if url.startswith('/use-cases/') else '')+related(url)+'</main><nav class="side" aria-label="Documentation">'+sidebar(url)+'</nav></div>'
    if FOLLOW_FORM_ENABLED:
        page+='<footer class="sitefoot"><div class="sitefoot-in"><h2>Follow what we build</h2>'+follow_form()+'</div></footer>'
    page+='<script src="/assets/docs.js?v=%s"></script><script src="/assets/hop.js?v=%s"></script></body></html>' % (JS_V, HOP_V)
    disk=REPO+url.strip('/')+'/index.html'
    os.makedirs(os.path.dirname(disk),exist_ok=True)
    open(disk, 'w', encoding='utf-8').write(page)
    print('  %-32s desc=%dch faq=%d' % (url, len(desc), len(faq)))
# MAALT 11/9 (SEO-teamet, curl 404): llms-install.md - installationsvejledningen som AI-assistenter laeser - laa i
# repo-roden og blev aldrig lagt paa sitet. Fra 1.34 kopieres begge offentlige udgaver fra content/ ovenfor.
# ── sitemap.xml ─────────────────────────────────────────────────────────────
# MAALT 19/9: sitemappet blev vedligeholdt i haanden, og elleve sider der blev skrevet 19/9
# stod med `lastmod` 2026-08-22 - altsaa AELDRE end de var. Google bruger lastmod til at
# beslutte hvornaar der skal crawles igen, saa en for gammel dato arbejder direkte imod det
# sitemappet er der for. Datoen kommer nu fra filens seneste commit, som resten af siden.
#
# De to sider der ikke har en markdown-kilde, staar her - og kun her.
FASTE_URLS = [
    ('https://browsermcp.dev/', 'weekly', '1.0', 'index.html'),
    ('https://browsermcp.dev/privacy.html', 'yearly', '0.3', 'privacy.html'),
]

def _fast_dato(relsti):
    # 26/9 (Astra, PR #31): samme fejl som git_datoer havde 21/9, bare paa de faste sider. --prepare
    # aendrer docs/index.html (softwareVersion) og regenererer: uden denne kontrol fik forsiden sin
    # GAMLE commitdato, og efter commit'en regenererede docs-gaten med den nye - regen-diff roed paa
    # en kandidat prepare lige havde kaldt faerdig. En beskidt fil er aendret I DAG.
    sti = os.path.join(REPO, relsti)
    cwd = os.path.dirname(os.path.abspath(__file__))
    try:
        snavs = subprocess.run(['git', 'status', '--porcelain', '--', sti],
                               capture_output=True, text=True, timeout=GIT_FRIST, cwd=cwd)
        if snavs.stdout.strip():
            return TODAY
        r = subprocess.run(['git','log','-1','--format=%ad','--date=short','--',sti],
                           capture_output=True, text=True, timeout=GIT_FRIST, cwd=cwd)
        return (r.stdout.strip() or TODAY)
    except subprocess.TimeoutExpired:
        raise
    except Exception:
        return TODAY

_sm = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
for _loc, _freq, _pri, _sti in FASTE_URLS:
    _sm.append('  <url><loc>%s</loc><lastmod>%s</lastmod><changefreq>%s</changefreq><priority>%s</priority></url>'
               % (_loc, _fast_dato(_sti), _freq, _pri))
for _fn, _grp, _label, _url in LIVE:
    # En noindex-side hoerer ikke hjemme i sitemappet - det ville fortaelle Google to
    # modsatte ting om samme adresse. Det haandhaever docs-gaten begge veje, og det
    # haandholdte sitemap havde praecis den fejl staaende.
    if _url in NOINDEX:
        continue
    _sm.append('  <url><loc>https://browsermcp.dev%s/</loc><lastmod>%s</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>'
               % (_url, git_datoer(_fn)[1]))
_sm.append('</urlset>')
open(REPO + 'sitemap.xml', 'w', encoding='utf-8').write('\n'.join(_sm) + '\n')
print('  sitemap.xml: %d adresser, lastmod fra sidste commit (%d noindex holdt ude)'
      % (len(FASTE_URLS) + len(LIVE) - len(NOINDEX), len(NOINDEX)))

print('Regenerated %d pages · FAQPage schema on %d' % (len(LIVE), nfaq))

