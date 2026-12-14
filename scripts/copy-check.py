#!/usr/bin/env python3
"""教材の記述が、過去の本試験の記述に似すぎていないかを機械で確かめる（宅建）。

content/takken/AUTHORING.md の決まり「過去問は読まない・写さない」を守れているかの点検に使う。
人が過去問を読んで比べるのではなく、機械が文字の並びだけを比べる。

比べるもの:
  - 教材の側: 単元の選択肢、個数型のア〜エ、暗記カードの裏
  - 過去の側: content/takken/resources.json に載せている e-takken 講義編のページの
    「過去の出題例」の表（年度-問-肢 と記述）。ページは node_modules/.cache/etakken/ に保存する
  - 条文の側: その分野の法令の全文（scripts/law-extract.py で取る）

出すもの:
  似ている記述（文字の一致の割合 ratio が大きいもの）を、割合の大きい順に出す。
  過去の記述と続けて一致する長さ（lcs）が、条文と続けて一致する長さ（statuteLcs）より 8 字以上長いものに
  EXAM-WORDING の印を付ける（条文どおりの言い回しは写しではないので、印を付けない）。

使い方:
  python3 scripts/copy-check.py <単元 id の接頭辞 ...> [--min 0.55] [--refresh] [--extra <ファイル,ファイル,...>]
  例: python3 scripts/copy-check.py seigen- zei-
      python3 scripts/copy-check.py gyoho-kantoku
      python3 scripts/copy-check.py menjo- --extra kiyaku.txt,gyomu-hohosho.txt
  --extra には、e-Gov に無い資料（公正競争規約、機構の業務方法書、国の資料など）を文字にしたファイルを渡す。
  条文と同じ扱いで比べる（資料どおりの言い回しには印を付けない）。
  --min より ratio が小さいものは、数だけ出す。印が付いたものは、過去の記述の言い回し・事例・誤りの作り方から
  離れるように、正誤を変えずに言い換える。割合が 0.65 より小さいものは、同じ論点を同じ語で書いただけのことが多い。

終了コードは、--min 以上の EXAM-WORDING が1つでもあれば 1。
"""
import glob, html, json, os, re, subprocess, sys, unicodedata
from difflib import SequenceMatcher

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACK = os.path.join(ROOT, 'content', 'takken')
CACHE = os.path.join(ROOT, 'node_modules', '.cache', 'etakken')
CODE = re.compile(r'[RH]\d{2}s?-\d{2}-(?:\d|[ア-オ])')

# 分野ごとの法令（content/takken/AUTHORING.md の法令 ID と同じ）
LAWS = {
    'gyoho-': ['327AC1000000176', '339CO0000000383', '332M50004000012', '332M50004010001', '348M50004010002',
               '419AC0000000066', '419CO0000000395', '420M60000800010', '421M60000810001', '411AC0000000081'],
    'seigen-': ['343AC0000000100', '344CO0000000158', '325AC0000000201', '325CO0000000338', '336AC0000000191',
                '337CO0000000016', '329AC0000000119', '330CO0000000047', '327AC0000000229', '327CO0000000445',
                '349AC1000000092', '349CO0000000387'],
    'kenri-': ['129AC0000000089', '403AC0000000090', '337AC0000000069', '416AC0000000123'],
    'zei-': ['325AC0000000226', '332AC0000000026', '340AC0000000033', '342AC0000000023', '342AC0000000035',
             '325AC0000000073', '344AC0000000049'],
    'menjo-': ['417AC0000000082', '419CO0000000030', '419M60000840001', '330AC0000000063', '337AC0000000134',
               '329M50000002050', '325AC0000000201', '325CO0000000338'],
}


KAN = {c: i for i, c in enumerate('〇一二三四五六七八九')}
UNIT = {'十': 10, '百': 100, '千': 1000}


def kan2num(m):
    """漢数字の並びを算用数字にする（条文は「二十年」、教材は「20年」と書くので、そろえて比べる）。"""
    total = section = num = 0
    for ch in m.group(0):
        if ch in KAN:
            num = num * 10 + KAN[ch]
        elif ch in UNIT:
            section += (num or 1) * UNIT[ch]
            num = 0
        else:  # 万
            total += (section + num or 1) * 10000
            section = num = 0
    return str(total + section + num)


def norm(s):
    s = unicodedata.normalize('NFKC', re.sub(r'\*\*', '', s))  # 全角の数字・英字を半角に
    s = re.sub(r'[〇一二三四五六七八九十百千万]+', kan2num, s)
    return re.sub(r'[\s、。，．,.・「」『』（）()〔〕［］\[\]：:；;！!？?…―－\-]', '', s)


def fetch(url, refresh):
    name = re.sub(r'[^a-z0-9]+', '_', url.split('//', 1)[1].strip('/')) + '.html'
    path = os.path.join(CACHE, name)
    if refresh or not os.path.exists(path) or os.path.getsize(path) < 2000:
        os.makedirs(CACHE, exist_ok=True)
        r = subprocess.run(['curl', '-sL', '--max-time', '40', '-o', path, url])
        if r.returncode != 0 or not os.path.exists(path):
            print(f'取得できません: {url}', file=sys.stderr)
            return ''
    return open(path, encoding='utf-8', errors='replace').read()


def past_statements(refresh):
    res = json.load(open(os.path.join(PACK, 'resources.json'), encoding='utf-8'))
    urls = sorted({l['url'] for l in res['links'] if l.get('providerId') == 'e-takken'})
    out, seen = [], set()
    for url in urls:
        page = fetch(url, refresh)
        for row in re.findall(r'<tr[^>]*>(.*?)</tr>', page, flags=re.S):
            cells = [re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', c))).strip()
                     for c in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', row, flags=re.S)]
            for j, c in enumerate(cells[:-1]):
                if CODE.fullmatch(c) and len(cells[j + 1]) > 15:
                    key = (c, cells[j + 1])
                    if key not in seen:
                        seen.add(key)
                        out.append((c, cells[j + 1], url.rstrip('/').rsplit('/', 1)[-1], norm(cells[j + 1])))
    return out


def statements(unit):
    d = json.load(open(os.path.join(PACK, 'units', unit + '.json'), encoding='utf-8'))
    out = []
    for q in d['questions']:
        for i, c in enumerate(q['choices']):
            if len(c) > 15:
                out.append((f"{q['id']}[{i}]", c))
        for line in q['stem'].split('\n'):
            m = re.match(r'^([アイウエオ])\s*(.+)$', line)
            if m:
                out.append((f"{q['id']} {m.group(1)}", m.group(2)))
    cp = os.path.join(PACK, 'cards', unit + '.json')
    if os.path.exists(cp):
        for c in json.load(open(cp, encoding='utf-8'))['cards']:
            out.append((c['id'], c['back']))
    return out


EXTRA = []  # --extra で渡された資料のファイル


def statute_corpus(unit):
    ids = next((v for k, v in LAWS.items() if unit.startswith(k)), [])
    parts = []
    for path in EXTRA:
        t = open(path, encoding='utf-8').read()
        parts.extend(norm(x) for x in re.split(r'[。\n]', t) if len(x) > 8)
    for law in ids:
        r = subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'law-extract.py'), law, 'full'],
                           capture_output=True, text=True)
        if r.returncode != 0:
            print(f'条文を取得できません: {law}', file=sys.stderr)
            continue
        t = re.sub(r'\[[０-９0-9]+項\]', '', r.stdout)
        parts.extend(norm(x) for x in re.split(r'[。\n]', t) if len(x) > 8)
    return '\n'.join(parts)  # 文の境目をまたいだ一致を数えないように、改行で区切る


def longest_in(text, corpus):
    """text の中で、corpus にそのまま現れる最も長い部分の長さ。"""
    best = cur = 0
    for i in range(len(text)):
        cur = max(cur - 1, 0)
        while i + cur < len(text) and text[i:i + cur + 1] in corpus:
            cur += 1
        best = max(best, cur)
    return best


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    refresh = '--refresh' in sys.argv
    lo = 0.55
    if '--min' in sys.argv:
        lo = float(sys.argv[sys.argv.index('--min') + 1])
        args = [a for a in args if a != sys.argv[sys.argv.index('--min') + 1]]
    if '--extra' in sys.argv:
        v = sys.argv[sys.argv.index('--extra') + 1]
        args = [a for a in args if a != v]
        EXTRA.extend(x for x in v.split(',') if x)
    if not args:
        print(__doc__)
        return 2
    units = sorted(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(PACK, 'units', '*.json')))
    units = [u for u in units if any(u.startswith(p) for p in args)]
    past = past_statements(refresh)
    print(f'過去の記述 {len(past)} 件、単元 {len(units)} 個', file=sys.stderr)
    if not past:
        print('過去の記述を1件も読めませんでした（e-takken に届かない環境では使えません）。', file=sys.stderr)
        return 2
    # 12 字の並びが1つも重ならない組は比べない（速くするため）
    N = 12
    index = {}
    for k, (_, _, _, pn) in enumerate(past):
        for i in range(len(pn) - N + 1):
            index.setdefault(pn[i:i + N], set()).add(k)
    hits = []
    for u in units:
        for sid, text in statements(u):
            n = norm(text)
            cand = set()
            for i in range(len(n) - N + 1):
                cand |= index.get(n[i:i + N], set())
            best = None
            for k in cand:
                code, pt, page, pn = past[k]
                sm = SequenceMatcher(None, n, pn, autojunk=False)
                m = sm.find_longest_match(0, len(n), 0, len(pn))
                r = sm.ratio()
                score = max(r, m.size / max(1, min(len(n), len(pn))))
                if best is None or score > best[0]:
                    best = (score, r, m.size, code, pt, page)
            if best and (best[1] >= 0.6 or best[2] >= 25 or best[2] / max(1, min(len(n), len(norm(best[4])))) >= 0.6):
                hits.append((u, sid, text, best))
    corpora, flagged, low = {}, 0, 0
    for u, sid, text, (score, r, lcs, code, pt, page) in sorted(hits, key=lambda h: -h[3][1]):
        prefix = next((k for k in LAWS if u.startswith(k)), u)
        if prefix not in corpora:
            corpora[prefix] = statute_corpus(u)
        slcs = longest_in(norm(text), corpora[prefix])
        exam = lcs >= slcs + 8
        if r < lo:
            low += 1
            continue
        if exam:
            flagged += 1
        print(f"{'EXAM-WORDING' if exam else 'statute-like'} {sid} | ratio={r:.2f} lcs={lcs} statuteLcs={slcs} | {code} ({page})\n  教材: {text}\n  過去: {pt}")
    print(f'似ている記述 {len(hits)} 件（うち ratio {lo} 未満 {low} 件は省略）。EXAM-WORDING（ratio {lo} 以上）{flagged} 件', file=sys.stderr)
    return 1 if flagged else 0


if __name__ == '__main__':
    sys.exit(main())
