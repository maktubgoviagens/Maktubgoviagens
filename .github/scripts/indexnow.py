"""Avisa o Bing (e os outros buscadores do IndexNow) das páginas públicas que mudaram.

Só envia endereços que estão no sitemap.xml: área do cliente, app da equipe e
orçamentos de cliente nunca entram. Se o próprio sitemap, a chave ou este aviso
mudarem, ou se o envio for disparado à mão, manda todas as páginas do sitemap.
"""
import glob, json, os, re, subprocess, sys, urllib.request

BASE = 'https://www.maktubgo.com.br/'
HOST = 'www.maktubgo.com.br'

chaves = [f for f in glob.glob('*.txt') if re.fullmatch(r'[0-9a-f]{32}\.txt', f)]
if len(chaves) != 1:
    sys.exit('Arquivo de chave do IndexNow não encontrado na raiz.')
chave = chaves[0][:-4]

no_mapa = re.findall(r'<loc>([^<]+)</loc>', open('sitemap.xml', encoding='utf-8').read())

# Arquivos que mudaram nesta publicação. Num merge, a lista de commits do evento
# vem sem arquivos, então a comparação é feita pelo git: o commit publicado contra
# o anterior do main (o primeiro pai).
saida = subprocess.run(['git', 'diff', '--name-only', '--diff-filter=AM', 'HEAD^1', 'HEAD'],
                       capture_output=True, text=True)
mudou = set(l.strip() for l in saida.stdout.splitlines() if l.strip())
if saida.returncode != 0:
    evento = json.load(open(os.environ['GITHUB_EVENT_PATH'], encoding='utf-8'))
    for c in evento.get('commits', []):
        mudou.update(c.get('added', []) + c.get('modified', []))

tudo = os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch' or any(
    f in ('sitemap.xml', chaves[0]) or f.startswith('.github/') for f in mudou)

if tudo:
    urls = no_mapa
else:
    def endereco(f):
        if f == 'index.html':
            return BASE
        if f.endswith('/index.html'):
            return BASE + f[:-len('index.html')]
        return None
    urls = [u for u in (endereco(f) for f in sorted(mudou)) if u in no_mapa]

if not urls:
    print('Nenhuma página pública do sitemap mudou. Nada a avisar.')
    sys.exit(0)

corpo = json.dumps({'host': HOST, 'key': chave, 'keyLocation': BASE + chave + '.txt',
                    'urlList': urls}).encode()
req = urllib.request.Request('https://api.indexnow.org/indexnow', data=corpo,
                             headers={'Content-Type': 'application/json; charset=utf-8'})
with urllib.request.urlopen(req, timeout=30) as r:
    print('IndexNow respondeu', r.status, 'para', len(urls), 'páginas:')
for u in urls:
    print(' ', u)
