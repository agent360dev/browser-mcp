"""Read HTML and the generator's actual Markdown renderer without running its build.

Only pure definitions are compiled from the Python AST. No generator top-level
code, git commands, writes, privacy processing or network calls are executed.
"""
import ast
import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import urllib.parse

sys.stdout.reconfigure(encoding='utf-8')
root = Path(sys.argv[1]).resolve()


class Node:
    def __init__(self, tag='', attrs=()):
        self.tag, self.attrs, self.children = tag, dict(attrs), []

    def text(self):
        if self.tag in ('script', 'style'):
            return ''
        return ''.join(c if isinstance(c, str) else c.text() for c in self.children)

    def walk(self):
        yield self
        for c in self.children:
            if isinstance(c, Node):
                yield from c.walk()


class Parser(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.root = Node('root')
        self.stack = [self.root]
        self.feed(text)

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs)
        self.stack[-1].children.append(n)
        if tag not in ('area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
                       'link', 'meta', 'param', 'source', 'track', 'wbr'):
            self.stack.append(n)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, text):
        self.stack[-1].children.append(text)


def norm(t):
    return re.sub(r'\s+', ' ', t).strip()


def describe(text, article=False):
    tree = Parser(text).root
    all_nodes = list(tree.walk())
    links = [{'tag': n.tag, 'attr': a, 'value': n.attrs[a]}
             for n in all_nodes for a in ('href', 'src', 'poster') if a in n.attrs]
    main = next((n for n in all_nodes if n.tag == 'main'), tree)
    sections = [{'heading': '(intro)', 'id': '', 'blocks': []}]

    def visit(n):
        if n.tag in ('script', 'style', 'nav', 'pre'):
            return
        if set(n.attrs.get('class', '').split()) & {'viz', 'related', 'crumb', 'code'}:
            return
        if n.tag == 'h2':
            sections.append({'heading': norm(n.text()), 'id': n.attrs.get('id', ''), 'blocks': []})
        elif n.tag in ('p', 'li', 'tr', 'blockquote', 'h3', 'h4'):
            sections[-1]['blocks'].append({
                'tag': n.tag, 'text': norm(n.text()),
                'cells': [norm(c.text()) for c in n.children
                          if isinstance(c, Node) and c.tag in ('th', 'td')],
                'links': [c.attrs['href'] for c in n.walk() if 'href' in c.attrs]})
            return
        for c in n.children:
            if isinstance(c, Node):
                visit(c)

    visit(main)
    paste = next((n for n in all_nodes if n.attrs.get('id') == 'paste-ai'), None)
    return {'sections': sections, 'links': links,
            'ids': [n.attrs['id'] for n in all_nodes if 'id' in n.attrs],
            'paste': None if paste is None else {
                'text': norm(paste.text()),
                'links': [n.attrs['href'] for n in paste.walk() if 'href' in n.attrs],
                'code': [norm(n.text()) for n in paste.walk() if n.tag == 'code'],
                'copyTargets': [n.attrs['data-for'] for n in paste.walk() if 'data-for' in n.attrs],
                'codeIds': [n.attrs.get('id') for n in paste.walk() if n.tag == 'code']}}


script = root / 'scripts' / 'generate-docs.py'
parsed = ast.parse(script.read_text(encoding='utf-8'), filename=str(script))
pages = next(ast.literal_eval(n.value) for n in parsed.body if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'PAGES' for t in n.targets))
names = {'front_matter', '_husets', 'inline', 'strip_md', 'clean_lines',
         'split_tabelrække', '_liste', 'md_to_html'}
definitions = [n for n in parsed.body if isinstance(n, ast.FunctionDef) and n.name in names]
if {n.name for n in definitions} != names:
    raise ValueError('Generatorens rene Markdown-funktioner er ændret; gennemgå læseselen')
scope = {'re': re, 'html': html, 'urllib': urllib,
         'HUSETS_DOMAENER': ('agent360.dk', 'jesperai.com', 'forbrugeragenten.dk', 'computermcp.dev'),
         '_LI': re.compile(r'^(\s*)([-*]|\d+\.)\s+(.*)$')}
exec(compile(ast.Module(body=definitions, type_ignores=[]), str(script), 'exec'), scope)
comparisons = []
for filename, group, label, route in pages:
    if not route.startswith('/compare/'):
        continue
    source = (root / 'content' / filename).read_text(encoding='utf-8')
    _, source = scope['front_matter'](source)
    rendered = scope['md_to_html'](scope['clean_lines'](source))
    comparisons.append({'source': filename, 'route': route,
                        'expected': describe(rendered),
                        'actual': describe((root / 'docs' / route.lstrip('/') / 'index.html')
                                           .read_text(encoding='utf-8'))})
site = {}
for f in sorted((root / 'docs').rglob('*.html')):
    site[f.relative_to(root / 'docs').as_posix()] = describe(f.read_text(encoding='utf-8'))
print(json.dumps({'comparisons': comparisons, 'site': site}, ensure_ascii=False))
