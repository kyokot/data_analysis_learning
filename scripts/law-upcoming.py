#!/usr/bin/env python3
"""公布済みで、まだ施行されていない改正を、e-Gov 法令検索から拾う。

宅建試験は、試験の年度の4月1日に施行されている法令で出題される。教材はいまの条文で書くので、
基準日までに施行される改正があると、教材の数字や正誤が変わることがある。
この道具は、教材の根拠にした法令（scripts/takken-laws.txt）について、
  1. これから施行される改正の一覧
  2. いまの条文と、基準日の時点の条文で、文面が違う条
  3. 施行日が「政令で定める日」などで決まっておらず、期限が基準日より後（既定では1年以内）の改正について、
     その期限の日までに文面が変わる条
を出す（docs/TAKKEN.md 7節「施行前の改正の点検」）。

使い方:
  python3 scripts/law-upcoming.py <基準日 YYYY-MM-DD> [法令ID …] [--show] [--all]
    法令ID を省くと、scripts/takken-laws.txt の法令をすべて調べる。
    --show  違う条ごとに、変わる箇所の前後を出す
    --all   これから施行される改正が無い法令も1行で出す
    --within=<日数>  3. で調べる期限の範囲（基準日からの日数。既定は 366）
  例: python3 scripts/law-upcoming.py 2027-04-01
      python3 scripts/law-upcoming.py 2027-04-01 325AC0000000226 --show

読み方:
  - 比べるのは、本則の条・制定時の附則の条・別表。改正法の附則（経過措置）は比べない。
    いつの分から当てはまるかは、改正法の附則を読んで確かめる
    （python3 scripts/law-extract.py <法令ID> full --asof=<基準日> には出ないので、e-Gov の画面で読む）。
  - 施行日が決まっていない改正は、e-Gov では期限の日付で入っている。基準日より前に施行されることがあるので、
    3. に出た条を教材が使っていたら、施行日が決まるまで見張る。
  - 違う条を教材が根拠にしているかは、条の番号で content/takken を検索して確かめる。
    項の番号だけがずれる改正もある（根拠の書き方を直す）。

取得した結果は node_modules/.cache/law/ に 1 日だけ保存する（取り直すときは --refresh）。
"""
import datetime, difflib, json, os, re, signal, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, '..', 'node_modules', '.cache', 'law')
API = 'https://laws.e-gov.go.jp/api/2'


def fetch(name, url, refresh):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, name + '.json')
    fresh = os.path.exists(path) and time.time() - os.path.getmtime(path) < 86400
    if refresh or not fresh:
        # curl は、環境のプロキシと証明書の設定をそのまま使える
        r = subprocess.run(['curl', '-sS', '-f', '-m', '240', '-o', path + '.tmp', url])
        if r.returncode != 0:
            sys.exit(f'取得できませんでした: {url}')
        os.replace(path + '.tmp', path)
    return json.load(open(path, encoding='utf8'))


def text_of(node):
    if isinstance(node, str):
        return node
    if isinstance(node, list):
        return ''.join(text_of(c) for c in node)
    if isinstance(node, dict):
        if node.get('tag') == 'Rt':  # ルビの読みは捨てる
            return ''
        return ''.join(text_of(c) for c in node.get('children', []))
    return ''


def articles(node, out, where='本則'):
    """条ごとの文面を集める。キーは「本則351」「附則11_2」「本則/別表:…」"""
    if not isinstance(node, dict):
        return
    tag = node.get('tag') or ''
    if tag == 'SupplProvision':
        if node.get('attr', {}).get('AmendLawNum'):
            return  # 改正法の附則は比べない
        where = '附則'
    if tag == 'Article':
        out[where + node.get('attr', {}).get('Num', '?')] = re.sub(r'\s+', '', text_of(node))
        return
    if tag.startswith('Appdx'):
        title = re.sub(r'\s+', '', text_of([c for c in node.get('children', []) if isinstance(c, dict) and (c.get('tag') or '').endswith('Title')]))[:30]
        out[where + '/別表:' + title] = re.sub(r'\s+', '', text_of(node))
        return
    for c in node.get('children', []):
        articles(c, out, where)


def texts(law, asof, refresh):
    """asof の時点の条文。asof が None なら、いま施行されている条文"""
    name = law + ('@' + asof if asof else '')
    url = f'{API}/law_data/{law}?' + (f'asof={asof}&' if asof else '') + 'response_format=json'
    out = {}
    articles(fetch(name, url, refresh)['law_full_text'], out)
    return out


def changed(a, b):
    return [k for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)]


def show(a, b, keys):
    for k in keys:
        x, y = a.get(k, ''), b.get(k, '')
        print(f'    --- {k}（{len(x)}字 → {len(y)}字）')
        if not x:
            print('      [新設] ' + y[:400])
            continue
        if not y:
            print('      [削除] ' + x[:200])
            continue
        for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, x, y, autojunk=False).get_opcodes():
            if tag != 'equal':
                print(f'      …{x[max(0, i1 - 40):i1]}【{x[i1:i2][:200]}】→【{y[j1:j2][:200]}】{y[j2:j2 + 30]}…')


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', args[0]):
        sys.exit(__doc__)
    base, laws = args[0], args[1:]
    refresh, detail, every = '--refresh' in sys.argv, '--show' in sys.argv, '--all' in sys.argv
    within = int(next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--within=')), '366'))
    limit = (datetime.date.fromisoformat(base) + datetime.timedelta(days=within)).isoformat()
    if not laws:
        for line in open(os.path.join(HERE, 'takken-laws.txt'), encoding='utf8'):
            line = line.split('#')[0].strip()
            if line:
                laws.append(line.split()[0])
    found = 0
    for law in laws:
        rev = fetch('rev-' + law, f'{API}/law_revisions/{law}?response_format=json', refresh)['revisions']
        cur = [r for r in rev if r.get('current_revision_status') == 'CurrentEnforced']
        title = (cur[0] if cur else rev[0]).get('law_title')
        up = sorted((r for r in rev if r.get('current_revision_status') == 'UnEnforced'), key=lambda r: r.get('amendment_enforcement_date') or '')
        if not up:
            if every:
                print(f'{title}（{law}）: これから施行される改正は無い')
            continue
        found += 1
        print(f'\n■ {title}（{law}）')
        for r in up:
            note = r.get('amendment_enforcement_comment')
            print(f"  {r.get('amendment_enforcement_date')} {'〔' + note + '〕' if note else ''} {r.get('amendment_law_title')}（{r.get('amendment_law_num')}）")
        now = texts(law, None, refresh)
        early = [r for r in up if (r.get('amendment_enforcement_date') or '') <= base]
        at_base = texts(law, base, refresh) if early else now
        if early:
            keys = changed(now, at_base)
            print(f'  → {base} までに文面が変わる条（{len(keys)}）: ' + ' '.join(keys))
            if detail:
                show(now, at_base, keys)
        # 施行日が決まっていない改正（期限の日付で入っている）。その日までの、日付の決まった改正の分も一緒に出る
        open_dates = sorted({r['amendment_enforcement_date'] for r in up if (r.get('amendment_enforcement_date') or '') > base and r.get('amendment_enforcement_comment')})
        for d in [d for d in open_dates if d <= limit]:
            later = texts(law, d, refresh)
            keys = changed(at_base, later)
            if keys:
                print(f'  → 基準日の後、施行日が未定の改正の期限 {d} までに変わる条（{len(keys)}）: ' + ' '.join(keys))
                if detail:
                    show(at_base, later, keys)
            at_base = later
        if [d for d in open_dates if d > limit]:
            print(f'  （期限が {limit} より後の、施行日が未定の改正は、条を比べていない: ' + ' '.join(d for d in open_dates if d > limit) + '）')
    print(f'\n調べた法令 {len(laws)}、これから施行される改正がある法令 {found}')


if __name__ == '__main__':
    main()
