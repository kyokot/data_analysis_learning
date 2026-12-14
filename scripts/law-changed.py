#!/usr/bin/env python3
"""2つの日付の間に施行された改正で、文面が変わった条を、e-Gov 法令検索から拾う。

年に1回の見直し（content/takken/AUTHORING.md「いまの決まり」）で、前に確かめた日から変わった条を出すのに使う。
最近の改正は試験に出やすいので、変わった条を教材が教えているかも、この一覧で確かめる
（docs/TAKKEN.md 7節「ここ2年の改正の点検」）。

使い方:
  python3 scripts/law-changed.py <古い日付 YYYY-MM-DD> <新しい日付 YYYY-MM-DD | now> [法令ID …] [--show]
    法令ID を省くと、scripts/takken-laws.txt の法令をすべて調べる。
    --show  違う条ごとに、変わる箇所の前後を出す（長い法令では量が多い。法令ID を指定して使う）
  例: python3 scripts/law-changed.py 2026-04-01 now
      python3 scripts/law-changed.py 2025-04-01 2026-04-01 332M50004000012 --show

読み方:
  - 古い日付の条文と、新しい日付（now なら、いま施行されている条文）の条文を、条ごとに比べる。
    古い日付の当日に施行された改正は、古い側に入っている（比べる対象にならない）。
  - 比べるのは、本則の条・制定時の附則の条・別表。改正法の附則（経過措置）は比べない。
  - 懲役・禁錮を拘禁刑に改めた改正（2025年6月1日施行）のように、文面だけが変わる条も出る。
  - 条の全文は python3 scripts/law-extract.py <法令ID> <条> [--asof=<日付>] で読む。

取得した結果は node_modules/.cache/law/ に保存する（law-upcoming.py と同じ場所）。
"""
import importlib.util, os, re, signal, sys

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location('law_upcoming', os.path.join(HERE, 'law-upcoming.py'))
up = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(up)


def main():
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    date = r'\d{4}-\d{2}-\d{2}'
    if len(args) < 2 or not re.fullmatch(date, args[0]) or not re.fullmatch(date + '|now', args[1]):
        sys.exit(__doc__)
    old, new, laws = args[0], args[1], args[2:]
    refresh, detail = '--refresh' in sys.argv, '--show' in sys.argv
    if not laws:
        for line in open(os.path.join(HERE, 'takken-laws.txt'), encoding='utf8'):
            line = line.split('#')[0].strip()
            if line:
                laws.append(line.split()[0])
    hi = '9999' if new == 'now' else new
    found = 0
    for law in laws:
        rev = up.fetch('rev-' + law, f'{up.API}/law_revisions/{law}?response_format=json', refresh)['revisions']
        done = ('CurrentEnforced', 'PreviousEnforced') if new == 'now' else ('CurrentEnforced', 'PreviousEnforced', 'UnEnforced')
        hits = sorted((r for r in rev if r.get('current_revision_status') in done and old < (r.get('amendment_enforcement_date') or '') <= hi),
                      key=lambda r: r['amendment_enforcement_date'])
        if not hits:
            continue
        a = up.texts(law, old, refresh)
        b = up.texts(law, None if new == 'now' else new, refresh)
        keys = up.changed(a, b)
        if not keys:
            continue
        found += 1
        print(f"\n■ {rev[0].get('law_title')}（{law}）")
        for r in hits:
            print(f"  {r['amendment_enforcement_date']} {r.get('amendment_law_title')}（{r.get('amendment_law_num')}）")
        print(f'  → 文面が違う条（{len(keys)}）: ' + ' '.join(keys))
        if detail:
            up.show(a, b, keys)
    print(f'\n調べた法令 {len(laws)}、文面が変わった法令 {found}')


if __name__ == '__main__':
    main()
